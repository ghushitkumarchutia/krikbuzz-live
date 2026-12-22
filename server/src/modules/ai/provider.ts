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

async function bounded(response: Response) {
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

export async function generate(key: string, model: string, ball: Facts) {
  const start = performance.now();
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body: JSON.stringify(commentaryRequest(model, ball)),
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
    const line = verifiedLine(JSON.parse(parts[0].text), ball);
    if (!line) throw new ProviderError("invalid_output");
    const usage = data.usage?.total_tokens;
    console.info(
      JSON.stringify({
        task: "commentary",
        model: data.model,
        durationMs: Math.ceil(performance.now() - start),
        tokens: Number.isSafeInteger(usage) ? usage : null,
      }),
    );
    return { line, model: data.model as string };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      error instanceof SyntaxError ? "invalid_output" : "transient",
    );
  }
}
