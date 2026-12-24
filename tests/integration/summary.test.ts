import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, localDatabase } from "../support.ts";
import { database } from "../../server/src/database/postgres.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { state } from "../../server/src/modules/match/reads.ts";
import { serializeUpdate } from "../../server/src/modules/match/serialize.ts";
import {
  evidence,
  verifySummary,
  summarize,
} from "../../server/src/modules/ai/summary.ts";
import {
  claim,
  complete,
  restoreSummaries,
} from "../../server/src/workers/jobs.ts";
import { matchReducer } from "../../web/src/features/match/matchReducer.ts";
import { secret } from "../../server/src/config/env.ts";
import { launch, observe, until } from "../hubs.ts";
import spec from "../fixtures/contract.json" with { type: "json" };

test("I4 closed totals, one-wide chase, all out, missing job repair and fenced summary revisions", async (t) => {
  assert.equal(
    new URL(secret("WORKER_DATABASE_URL_FILE")).host,
    "127.0.0.1:55432",
  );
  const owner = localDatabase(true),
    api = localDatabase(),
    worker = database(false, 4, "WORKER_DATABASE_URL_FILE");
  const { id, remove } = await fixture(owner);
  const origin = await launch(api, "summary-a");
  const replica = await launch(api, "summary-b");
  const app = origin.app;
  t.after(async () => {
    await Promise.all([origin.close(), replica.close()]);
    await remove();
    await Promise.all([owner.end(), api.end(), worker.end()]);
  });
  await assert.rejects(evidence(worker, id, 1));
  for (let i = 0; i < 30; i++) await simulate(api, id, { outcome: 0 });
  await simulate(api, id, { outcome: "wide" });
  const before = await state(api, id);
  assert.equal(before.previous?.result, "chase-won");
  await owner.query(
    "DELETE FROM jobs WHERE match_id=$1 AND kind='summary' AND source_key='2'",
    [id],
  );
  assert.equal(await restoreSummaries(worker, id), 1);
  assert.equal(await restoreSummaries(worker, id), 0);
  const facts = await evidence(worker, id, 2);
  assert.equal(facts.total![0], "HIL finished on 1/0.");
  assert.equal(facts.balls![0], "Legal balls faced: 0.");
  assert.equal(facts.extras![0], "Extras contributed 1.");
  const highlights = ["extras", "balls", "result"].map((id) => ({
    id,
    text: facts[id]![0]!,
  }));
  const summary = facts.total![0] + " " + facts.result![0];
  for (const bad of [
    { summary: "Invented", highlights },
    { summary, highlights: highlights.slice(1) },
    { summary, highlights: highlights.map(() => highlights[0]) },
    {
      summary,
      highlights: [
        ...highlights.slice(0, 2),
        { id: "result", text: "Won by 200." },
      ],
    },
  ])
    assert.throws(() => verifySummary(facts, bad));
  t.mock.method(globalThis, "fetch", async (_url: string, req: RequestInit) => {
    assert.deepEqual(JSON.parse(JSON.parse(String(req.body)).input), facts);
    return Response.json({
      model: "gpt-6-luna",
      status: "completed",
      output: [
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({ summary, highlights }),
            },
          ],
        },
      ],
    });
  });
  const result = await summarize("test", "gpt-6-luna", facts);
  const jobs = await claim(worker, 2, 30000, id, "summary");
  const job = jobs.find((j) => j.source_key === "2")!;
  const path = "matchId=" + id + "&since=" + before.lastSeq;
  const updates = observe(
    replica.url + path + "&updatesSince=" + before.lastRev,
  );
  const plain = observe(origin.url + path);
  await until(() => !!updates.connection && !!plain.connection);
  assert.ok(await complete(worker, job, result, origin.redis.notify));
  assert.equal(await complete(worker, job, result, () => assert.fail()), false);
  const event = serializeUpdate(
    (
      await api.query(
        "SELECT * FROM match_updates WHERE match_id=$1 AND type='summary'",
        [id],
      )
    ).rows[0],
  );
  await until(() => updates.frames.length === 1);
  assert.deepEqual(updates.frames, [event]);
  assert.equal(event.type, "summary");
  assert.ok(spec.socket.updates.includes(event.type));
  assert.deepEqual(
    Object.keys(event).sort(),
    [...spec.socket.revisionFields].sort(),
  );
  const replay = observe(origin.url + path + "&updatesSince=" + before.lastRev);
  await until(() => replay.frames.length === 1);
  assert.deepEqual(replay.frames, [event]);
  assert.deepEqual(plain.frames, []);
  for (const listener of [replay, updates, plain]) listener.socket.close();
  assert.deepEqual(matchReducer(before, event).previous?.recap, {
    innings: 2,
    summary,
    highlights,
  });
  const snapshot = await app.inject({ url: "/api/matches/" + id + "/state" });
  assert.deepEqual(snapshot.json().previous.recap, {
    innings: 2,
    summary,
    highlights,
  });
  for (let i = 0; i < 10; i++) await simulate(api, id, { outcome: "bowled" });
  for (const n of [1, 3]) {
    const source = await evidence(worker, id, n);
    assert.equal(
      source.total![0],
      "RIV finished on 0/" + (n === 1 ? 0 : 10) + ".",
    );
    const checked = verifySummary(source, {
      summary: source.total![0] + " " + source.balls![0],
      highlights: ["over", "wickets", "extras"].map((id) => ({
        id,
        text: source[id]![0],
      })),
    });
    const pending =
      n === 1
        ? jobs.find((j) => j.source_key === "1")!
        : (await claim(worker, 1, 30000, id, "summary"))[0]!;
    await complete(worker, pending, { ...checked, model: "test" }, () => {});
  }
  assert.equal(
    (await api.query("SELECT FROM summaries WHERE match_id=$1", [id])).rowCount,
    3,
  );
  assert.equal((await state(api, id)).previous?.recap?.innings, 3);
});
