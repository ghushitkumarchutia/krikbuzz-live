import spec from "../fixtures/contract.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import { address, localDatabase, registration } from "../support.ts";
import { buildApp } from "../../server/src/app.ts";
import {
  audioType,
  transcribe,
} from "../../server/src/modules/voice/transcribe.ts";

test("B3 fan-only bounded audio, multipart transcription, silence, throttling and provider errors", async (t) => {
  const pool = localDatabase();
  process.env.INTERACTIVE_AI_ENABLED = "true";
  process.env.OPENAI_API_KEY_FILE = ".nvmrc";
  const app = await buildApp(pool, undefined, false);
  t.after(async () => {
    await app.close();
    await pool.end();
  });
  const user = await app.inject({
    method: "POST",
    url: "/api/auth/signup",
    remoteAddress: address(),
    payload: registration(),
  });
  const auth = "Bearer " + user.json().token;
  const webm = Buffer.alloc(150);
  webm.writeUInt32BE(0x1a45dfa3);
  webm.write("webm", 15);
  const mp4 = Buffer.alloc(100);
  mp4.writeUInt32BE(24);
  mp4.write("ftyp", 4);
  assert.equal(audioType(mp4, "audio/mp4"), "mp4");
  const post = (payload: Buffer, type = "audio/webm", token = auth) =>
    app.inject({
      method: "POST",
      url: spec.voice.path.replace(":id", "demo"),
      payload,
      headers: { "content-type": type, authorization: token },
    });
  let text = "What is the score?";
  let calls = 0;
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      calls++;
      assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
      assert.equal(init.redirect, "error");
      assert.ok(init.body instanceof FormData);
      assert.equal(init.body.get("model"), "gpt-transcribe");
      assert.equal((init.body.get("file") as File).size, webm.byteLength);
      return Response.json({ text });
    },
  );
  assert.equal((await post(webm, "audio/webm", "")).statusCode, 401);
  assert.equal(
    (await post(Buffer.from("https://example.invalid"), "text/plain"))
      .statusCode,
    415,
  );
  assert.equal(
    (await post(Buffer.alloc(spec.voice.maxBytes + 1))).statusCode,
    413,
  );
  assert.equal((await post(mp4)).statusCode, 415);
  assert.equal(calls, 0);
  assert.deepEqual((await post(webm)).json(), { transcript: text });
  text = " ";
  assert.equal((await post(webm)).statusCode, 422);
  mock.mock.mockImplementation(async () => {
    throw new Error("timeout");
  });
  await assert.rejects(transcribe("test", "gpt-transcribe", webm, "webm"));
  assert.equal((await post(webm)).statusCode, 503);
  assert.equal((await post(webm)).statusCode, 503);
  assert.equal((await post(webm)).statusCode, 429);
});
