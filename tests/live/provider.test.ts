import { generate } from "../../server/src/modules/ai/provider.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { secret } from "../../server/src/config/env.ts";

const enabled = process.env.RUN_PROVIDER_CHECKS === "yes";
const textModel = process.env.OPENAI_TEXT_MODEL;
const audioModel = process.env.OPENAI_STT_MODEL;
const skip = enabled ? false : "Live provider access requires explicit opt-in";

const sample = {
  model: textModel,
  store: false,
  reasoning: { effort: "none" },
  max_output_tokens: 64,
  input:
    "Classify a cricket delivery with zero runs and no wicket as dot or boundary.",
  text: {
    format: {
      type: "json_schema",
      name: "delivery",
      strict: true,
      schema: {
        type: "object",
        required: ["outcome"],
        additionalProperties: false,
        properties: { outcome: { type: "string", enum: ["dot", "boundary"] } },
      },
    },
  },
};

async function audioForm() {
  const audio = await readFile(".local/question.wav");
  assert.equal(audio.toString("ascii", 0, 4), "RIFF");
  assert.equal(audio.toString("ascii", 8, 12), "WAVE");
  assert.ok(audio.length > 1024 && audio.length <= 1024 * 1024);
  const form = new FormData();
  form.set("model", audioModel!);
  form.set("file", new Blob([audio], { type: "audio/wav" }), "question.wav");
  return form;
}

async function send(path: string, body: string | FormData) {
  if (!enabled) throw new Error("Provider checks disabled");
  const headers = new Headers({
    Authorization: "Bearer " + secret("OPENAI_API_KEY_FILE"),
  });
  if (typeof body === "string") headers.set("Content-Type", "application/json");
  const start = performance.now();
  const response = await fetch("https://api.openai.com/v1/" + path, {
    method: "POST",
    body,
    headers,
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!response.ok) throw new Error("Provider HTTP " + response.status);
  const data = await response.json();
  console.log({
    path,
    model: data.model ?? audioModel,
    durationMs: Math.round(performance.now() - start),
    billedUsage: data.usage ?? "unreported",
    requestsRemaining: response.headers.get("x-ratelimit-remaining-requests"),
    tokensRemaining: response.headers.get("x-ratelimit-remaining-tokens"),
  });
  return data;
}

test("Local provider preflight validates model IDs, structured schema and WAV payload", async () => {
  assert.equal(textModel, "gpt-6-luna");
  assert.equal(audioModel, "gpt-transcribe");
  assert.equal(sample.text.format.schema.additionalProperties, false);
  const form = await audioForm();
  assert.equal(form.get("model"), audioModel);
  assert.ok(form.get("file") instanceof Blob);
});

test(
  "Live structured text model returns the expected classification",
  { skip },
  async () => {
    assert.equal(textModel, "gpt-6-luna");
    const data = await send("responses", JSON.stringify(sample));
    assert.equal(data.status, "completed");
    const message = data.output.find(
      (item: { type: string }) => item.type === "message",
    );
    assert.equal(message.content[0].type, "output_text");
    const result = JSON.parse(message.content[0].text);
    assert.ok(result.outcome === "dot" && Object.keys(result).length === 1);
    assert.ok(data.usage?.total_tokens > 0);
  },
);

test(
  "Live transcription recognizes the synthetic cricket question",
  { skip },
  async () => {
    assert.equal(audioModel, "gpt-transcribe");
    const data = await send("audio/transcriptions", await audioForm());
    assert.ok(/^who is the top scorer[?.]?$/i.test(data.text.trim()));
  },
);

test(
  "I1 paid provider commentary passes factual validation",
  {
    skip:
      enabled && process.env.RUN_COMMENTARY_CHECKS === "yes"
        ? false
        : "Requires explicit commentary authorization",
  },
  async () => {
    assert.equal(textModel, "gpt-6-luna");
    const result = await generate(secret("OPENAI_API_KEY_FILE"), textModel, {
      kind: "wide",
      batter: "Arin Das",
      bowler: "Farhan Ali",
      batRuns: 0,
      extras: 1,
      legal: false,
      wicket: false,
    });
    assert.match(result.line, /Wide/);
    assert.ok(result.line.length <= 140 && result.line.includes("1 extra"));
  },
);
