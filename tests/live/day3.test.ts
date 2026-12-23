import { test } from "node:test";
import assert from "node:assert/strict";
import questions from "../fixtures/questions.json" with { type: "json" };
import examples from "../fixtures/moderation.json" with { type: "json" };
import { address, fixture, localDatabase, registration } from "../support.ts";
import { buildApp } from "../../server/src/app.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { interactive, generate } from "../../server/src/modules/ai/provider.ts";
import { wordings, type Intent } from "../../server/src/modules/ai/schemas.ts";
import { refusal } from "../../server/src/modules/ai/ask.ts";
import { secret } from "../../server/src/config/env.ts";
import { database } from "../../server/src/database/postgres.ts";
import { claim } from "../../server/src/workers/jobs.ts";
import { dispatch } from "../../server/src/workers/dispatch.ts";

const paid = process.env.RUN_PROVIDER_CHECKS === "yes";
const model = "gpt-6-luna";

test(
  "H2/I2/I3 real moderation and grounded Ask on the labelled corpus",
  {
    skip:
      paid && process.env.RUN_DAY3_CHECKS === "yes"
        ? false
        : "Requires authorized interactive provider checks",
  },
  async (t) => {
    const key = secret("OPENAI_API_KEY_FILE");
    const pool = localDatabase(),
      owner = localDatabase(true);
    const { id, remove } = await fixture(owner);
    const api = await buildApp(
      pool,
      undefined,
      false,
      undefined,
      interactive(key, model),
    );
    t.after(async () => {
      await api.close();
      await remove();
      await Promise.all([pool.end(), owner.end()]);
    });
    const auth: string[] = [];
    for (let i = 0; i < 3; i++) {
      const signup = await api.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: registration(),
        remoteAddress: address(),
      });
      assert.equal(signup.statusCode, 200);
      auth.push("Bearer " + signup.json().token);
    }
    const path = "/api/matches/" + id;
    for (const [i, example] of examples.entries()) {
      const result = await api.inject({
        method: "POST",
        url: path + "/chat",
        headers: { authorization: auth[i % 3]! },
        payload: { text: example.text },
      });
      assert.equal(
        result.statusCode,
        example.decision === "allow" ? 200 : 422,
        "moderation fixture " + i,
      );
    }
    assert.deepEqual(
      (await api.inject(path + "/state"))
        .json()
        .chat.map((m: { text: string }) => m.text),
      examples.filter((e) => e.decision === "allow").map((e) => e.text),
    );
    for (const outcome of ["wide", "no-ball", 4, "bowled", 4, 0, 0, 0] as const)
      await simulate(pool, id, { outcome });
    const facts: Record<string, string> = {
      team: "RIV",
      names: "Arin Das, Kabir Dev",
      runs: "4 runs",
      wickets: "1 wicket",
      rate: "10.00 runs per over",
      overs: "1.0 over",
      score: "10 for 1",
      over: "1",
      outcome: "a dot ball",
    };
    for (const [i, example] of questions.entries()) {
      const result = await api.inject({
        method: "POST",
        remoteAddress: address(),
        url: path + "/ask",
        payload: { question: example.question },
      });
      assert.equal(result.statusCode, 200, "question fixture " + i);
      if (example.contains === null)
        assert.deepEqual(result.json(), { answer: refusal });
      else {
        const expected = {
          ...facts,
          name: example.playerId === 1 ? "Arin Das" : "Kabir Dev",
          runs: example.intent === "over" ? "10 runs" : "4 runs",
        } as Record<string, string>;
        const prefix =
          "Round 1 · " +
          (example.scope === "round" ? "both teams" : "innings 1") +
          " · through ball #8. ";
        assert.ok(
          wordings[example.intent as Intent].some(
            (sentence) =>
              prefix +
                sentence.replace(
                  /\{([a-z]+)\}/g,
                  (_, slot: string) => expected[slot]!,
                ) ===
              result.json().answer,
          ),
          "question fixture " + i,
        );
      }
    }
  },
);

test(
  "I1 real 100-ball commentary sample through the lease queue",
  {
    skip:
      paid && process.env.RUN_100_BALL_CHECK === "yes"
        ? false
        : "Requires separate authorization for 100 paid deliveries",
  },
  async (t) => {
    const key = secret("OPENAI_API_KEY_FILE");
    const pool = localDatabase(),
      owner = localDatabase(true);
    assert.equal(
      new URL(secret("WORKER_DATABASE_URL_FILE")).host,
      "127.0.0.1:55432",
    );
    const worker = database(false, 4, "WORKER_DATABASE_URL_FILE");
    const { id, remove } = await fixture(owner);
    t.after(async () => {
      await remove();
      await Promise.all([pool.end(), owner.end(), worker.end()]);
    });
    for (let i = 0; i < 100; i++) await simulate(pool, id);
    const start = performance.now();
    for (let i = 0; i < 25; i++) {
      const batch = await claim(worker, 4, 30000, id);
      assert.equal(batch.length, 4);
      const results = await Promise.all(
        batch.map((job) =>
          dispatch(
            worker,
            job,
            () => {},
            (ball) => generate(key, model, ball),
          ),
        ),
      );
      assert.ok(
        results.every((r) => !r),
        "Unresolved commentary batch " + i,
      );
    }
    const elapsedMs = performance.now() - start;
    const { rows } = await owner.query(
      `SELECT b.seq FROM balls b LEFT JOIN commentaries c ON b.match_id=c.match_id AND b.seq=c.ball_seq
     LEFT JOIN match_updates u ON b.match_id=u.match_id AND u.type='commentary' AND u.source_key=b.seq::text
     WHERE b.match_id=$1 AND (c.line IS NULL OR u.payload->>'line' IS DISTINCT FROM c.line)`,
      [id],
    );
    assert.deepEqual(rows, []);
    console.log({ elapsedMs, verified: 100, perMinute: 6000000 / elapsedMs });
    assert.ok(6000000 / elapsedMs > 25);
  },
);
