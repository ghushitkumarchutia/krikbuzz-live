import { HttpError } from "../../middleware/errors.ts";
import { commentaryFormat, type Facts } from "./schemas.ts";
import { instructions } from "./prompts.ts";
import { verifiedLine } from "./validate.ts";

export class ProviderError extends Error {
  readonly code: "configuration" | "transient" | "invalid_output";
  readonly retryMs: number;
  constructor(code: ProviderError["code"], retryMs = 0) {
    super(code);
    this.code = code;
    this.retryMs = retryMs;
  }
}

export async function bounded(response: Response) {
  if (!response.body) throw new ProviderError("invalid_output");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 65536) throw new ProviderError("invalid_output");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

export function commentaryRequest(model: string, ball: Facts) {
  return {
    model,
    store: false,
    reasoning: { effort: "none" },
    max_output_tokens: 128,
    instructions: instructions(ball),
    input: JSON.stringify(ball),
    text: { format: commentaryFormat },
  };
}

type Task = "summary" | "commentary" | "moderation" | "ask";
const deadlines = {
  summary: 10000,
  commentary: 5000,
  moderation: 4000,
  ask: 6000,
};

export async function output(key: string, task: Task, request: object) {
  const start = performance.now();
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(deadlines[task]),
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body: JSON.stringify(request),
    });
    const data = await bounded(response);
    if (!response.ok) {
      if (
        ["insufficient_quota", "billing_hard_limit_reached"].includes(
          data?.error?.code,
        )
      )
        throw new ProviderError("configuration");
      if (
        response.status === 429 ||
        response.status === 408 ||
        response.status >= 500
      ) {
        const wait = response.headers.get("retry-after") ?? "0";
        const ms = /^\d+$/.test(wait)
          ? Number(wait) * 1000
          : Date.parse(wait) - Date.now();
        throw new ProviderError(
          "transient",
          Number.isFinite(ms) ? Math.max(ms, 0) : 0,
        );
      }
      throw new ProviderError("configuration");
    }
    const messages = Array.isArray(data?.output)
      ? data.output.filter((o: { type: string }) => o?.type === "message")
      : [];
    const parts = messages[0]?.content;
    if (
      data?.status !== "completed" ||
      messages.length !== 1 ||
      !Array.isArray(parts) ||
      parts.length !== 1 ||
      parts[0]?.type !== "output_text" ||
      typeof parts[0].text !== "string" ||
      typeof data.model !== "string" ||
      !/^gpt-6-luna(?:-[\d-]+)?$/.test(data.model)
    )
      throw new ProviderError("invalid_output");
    const value: unknown = JSON.parse(parts[0].text);
    const usage = data.usage?.total_tokens;
    console.info(
      JSON.stringify({
        task,
        model: data.model,
        durationMs: Math.ceil(performance.now() - start),
        tokens: Number.isSafeInteger(usage) ? usage : null,
      }),
    );
    return { value, model: data.model as string };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      error instanceof SyntaxError ? "invalid_output" : "transient",
    );
  }
}
export async function generate(key: string, model: string, ball: Facts) {
  const result = await output(
    key,
    "commentary",
    commentaryRequest(model, ball),
  );
  const line = verifiedLine(result.value, ball);
  if (!line) throw new ProviderError("invalid_output");
  return { line, model: result.model };
}

export type Respond = (
  task: "moderation" | "ask",
  instructions: string,
  data: object,
  format: object,
) => Promise<unknown>;

export function interactive(key: string | null, model: string): Respond {
  return async (task, instructions, data, format) => {
    if (!key) throw new ProviderError("configuration");
    const response = await output(key, task, {
      model,
      store: false,
      reasoning: { effort: "none" },
      max_output_tokens: task === "ask" ? 200 : 64,
      instructions,
      input: JSON.stringify(data),
      text: { format },
    });
    return response.value;
  };
}

export function capacity(task: "ask" | "moderation" | "voice") {
  const limit = task === "moderation" ? 8 : task === "voice" ? 2 : 4;
  let active = 0;
  let retryAt = 0;
  return async function run<T>(work: () => Promise<T>) {
    if (active >= limit || Date.now() < retryAt)
      throw new HttpError(
        503,
        "AI_BUSY",
        "Service busy. Please retry shortly.",
        Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)),
      );
    active++;
    try {
      return await work();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const issue =
        error instanceof ProviderError ? error : new ProviderError("transient");
      if (issue.code === "transient") {
        retryAt =
          Date.now() +
          Math.max(1000, issue.retryMs) +
          Math.floor(Math.random() * 300);
      }
      console.warn(JSON.stringify({ task, code: issue.code }));
      throw new HttpError(
        503,
        "AI_UNAVAILABLE",
        task === "voice"
          ? "Transcription unavailable. Retry or type your question."
          : task === "ask"
            ? "Answers are unavailable. Please retry shortly."
            : "Moderation is unavailable. Your message was not posted.",
        Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)),
      );
    } finally {
      active--;
    }
  };
}
