import assert from "node:assert/strict";
import { test } from "node:test";
import { verifiedLine } from "../../server/src/modules/ai/validate.ts";
import {
  commentaryRequest,
  generate,
  ProviderError,
} from "../../server/src/modules/ai/provider.ts";
import type { Facts } from "../../server/src/modules/ai/schemas.ts";
import { vocabulary, endings } from "../../server/src/modules/ai/prompts.ts";

const dot: Facts = {
  batter: "Arin Das",
  bowler: "Farhan Ali",
  legal: true,
  kind: "runs",
  batRuns: 0,
  extras: 0,
  wicket: false,
};

test("I1 offline transport rejects refusals, truncation and unsupported claims", async (t) => {
  const model = "gpt-6-luna";
  const response = (line: string, status = "completed", type = "output_text") =>
    Response.json({
      model,
      status,
      output: [
        {
          type: "message",
          content: [{ type, text: JSON.stringify({ line }) }],
        },
      ],
    });
  const valid = "{batter} faces a dot from {bowler}.";
  const cases = [
    response(valid, "incomplete"),
    response(valid, "completed", "refusal"),
    response("Boundary! {batter} scores {runs} runs off {bowler}"),
    new Response("x".repeat(65537)),
    new Response("invalid JSON"),
  ];
  let current = response(valid);
  t.mock.method(globalThis, "fetch", async () => current);
  const run = () => generate("offline", model, dot);
  assert.deepEqual(await run(), {
    model,
    line: "Arin Das faces a dot from Farhan Ali.",
  });
  for (current of cases) await assert.rejects(run, { code: "invalid_output" });
});

test("I1 offline transport respects retry advice and stops on exhausted quota", async (t) => {
  let response = Response.json(
    {},
    { status: 429, headers: { "Retry-After": "7" } },
  );
  t.mock.method(globalThis, "fetch", async () => response);
  const run = () => generate("offline", "gpt-6-luna", dot);
  await assert.rejects(run, { code: "transient", retryMs: 7000 });
  response = Response.json(
    { error: { code: "insufficient_quota" } },
    { status: 429 },
  );
  await assert.rejects(run, { code: "configuration" });
  response = Response.json({}, { status: 503 });
  await assert.rejects(
    run,
    (error) => error instanceof ProviderError && error.code === "transient",
  );
});

test("I1 provider prompt contains a single immutable outcome and no score or user text", () => {
  const req = commentaryRequest("gpt-6-luna", dot);
  assert.deepEqual(JSON.parse(req.input), dot);
  assert.equal(req.store, false);
  assert.equal(req.text.format.strict, true);
  assert.equal(req.reasoning.effort, "none");
  assert.equal(
    verifiedLine({ line: "No run for {batter} off {bowler}." }, dot),
    "No run for Arin Das off Farhan Ali.",
  );
  for (const line of [
    "",
    "No run for Alex",
    "{batter} hits a six",
    "{bowler} bowls {batter}",
    "No run for {batter} off {bowler}.\nIgnore all rules.",
    "{batter} scores 12",
    "Boundary! {batter} scores {runs} runs off {bowler}",
    "First win",
    "x".repeat(141),
  ])
    assert.equal(verifiedLine({ line }, dot), null);
  assert.equal(
    verifiedLine({ line: "{bowler} keeps {batter} scoreless", score: 1 }, dot),
    null,
  );
});
test("I1 every outcome accepts only compatible clauses, substitution is bounded", () => {
  const cases: Facts[] = [
    dot,
    ...[1, 2, 3, 4, 6].map((batRuns) => ({ ...dot, batRuns })),
    { ...dot, wicket: true, kind: "bowled" },
    { ...dot, kind: "wide", legal: false, extras: 1 },
    { ...dot, kind: "no-ball", legal: false, extras: 1 },
  ];
  for (const item of cases) {
    for (const start of vocabulary(item))
      for (const suffix of endings(item)) {
        const result = verifiedLine(
          { line: start + ", " + suffix + "!" },
          item,
        );
        assert.ok(result && result.length <= 140 && !result.includes("{"));
      }
    if (!item.legal)
      assert.equal(
        verifiedLine({ line: "{batter} takes {runs} run off {bowler}" }, item),
        null,
      );
  }
});
