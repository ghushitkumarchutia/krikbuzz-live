import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localDatabase, fixture, address, registration } from "../support.ts";
import { buildApp } from "../../server/src/app.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { withLockedMatch } from "../../server/src/modules/match/transaction.ts";
import { settle } from "../../server/src/modules/predictions/settle.ts";

const db = localDatabase(true),
  pool = localDatabase(),
  other = localDatabase();
const apps = await Promise.all(
  [pool, other].map((p) => buildApp(p, undefined, false)),
);
after(async () => {
  await Promise.all(apps.map((a) => a.close()));
  await Promise.all([db.end(), pool.end(), other.end()]);
});
async function signup() {
  const r = await apps[0]!.inject({
    url: "/api/auth/signup",
    method: "POST",
    remoteAddress: address(),
    payload: registration(),
  });
  assert.equal(r.statusCode, 200);
  return "Bearer " + r.json().token;
}
function pick(
  id: string,
  auth: string,
  bucket: string,
  over = 1,
  innings = 1,
  replica = 0,
  key?: string,
) {
  return apps[replica]!.inject({
    url: "/api/matches/" + id + "/predictions",
    method: "POST",
    headers: {
      authorization: auth,
      ...(key ? { "idempotency-key": key } : {}),
    },
    payload: { innings, over, bucket },
  });
}
test("P1 one winner across 100 competing requests and no late picks on an illegal ball", async (t) => {
  const { id, remove } = await fixture(db);
  t.after(remove);
  const token = await signup();
  const results = await Promise.all(
    Array.from({ length: 100 }, (_, i) => pick(id, token, "6–10", 1, 1, i % 2)),
  );
  const codes = results.map((r) => r.statusCode);
  assert.equal(codes.filter((v) => v === 200).length, 1);
  const otherCodes = codes.filter((code) => code !== 409 && code !== 200);
  assert.deepEqual(otherCodes, []);
  assert.equal(codes.filter((v) => v === 409).length, 99);
  const rival = await signup();
  await Promise.all([
    simulate(pool, id, { outcome: "no-ball" }),
    pick(id, rival, "0–5"),
  ]);
  const count = await db.query(
    `SELECT 1 FROM predictions p JOIN balls b USING(match_id,innings,over_no)
    WHERE match_id=$1 AND p.accepted_at>b.generated_at`,
    [id],
  );
  assert.equal(count.rowCount, 0);
  assert.equal((await pick(id, await signup(), "11+")).statusCode, 409);
  assert.equal((await pick(id, rival, "0-5", 2)).statusCode, 400);
  assert.equal((await pick(id, rival, "0–5", 3)).statusCode, 409);
  assert.equal((await pick(id, rival, "0–5", 1, 2)).statusCode, 409);
  assert.equal((await pick(id, "", "11+", 2)).statusCode, 401);
});
test("P2 keyed retries, all matrix entries, stable ties, partial and abandoned picks, repeat settlement", async (t) => {
  const { id, remove } = await fixture(db);
  t.after(remove);
  const auth = await Promise.all([signup(), signup(), signup()]);
  const choices = ["0–5", "6–10", "11+"];
  for (const over of [1, 2, 3]) {
    for (const [i, bucket] of choices.entries()) {
      const key = randomUUID();
      const r = await pick(id, auth[i]!, bucket, over, 1, 0, key);
      assert.equal(r.statusCode, 200, r.body);
      assert.deepEqual(
        (await pick(id, auth[i]!, bucket, over, 1, 1, key)).json(),
        r.json(),
      );
      assert.equal(
        (await pick(id, auth[i]!, choices[(i + 1) % 3]!, over, 1, 0, key))
          .statusCode,
        409,
      );
    }
    for (let i = 0; i < 6; i++)
      await simulate(pool, id, {
        outcome: over === 1 ? 0 : over === 2 ? 1 : 2,
      });
    await withLockedMatch(pool, id, (c) =>
      settle(c, id, { innings: 1, over }, 6 * (over - 1)),
    );
  }
  const board = await apps[0]!.inject("/api/matches/" + id + "/leaderboard");
  assert.deepEqual(
    board
      .json()
      .leaderboard.map((r: { rank: number; points: number }) => [
        r.rank,
        r.points,
      ]),
    [
      [1, 16],
      [2, 13],
      [2, 13],
    ],
  );
  assert.equal((await pick(id, auth[0]!, "11+", 4)).statusCode, 200);
  for (let i = 0; i < 7; i++) await simulate(pool, id, { outcome: "bowled" });
  assert.equal((await pick(id, auth[0]!, "11+", 5)).statusCode, 409);
  assert.equal((await pick(id, auth[0]!, "11+", 1, 2)).statusCode, 200);
  for (let i = 0; i < 3; i++) await simulate(pool, id, { outcome: "bowled" });
  assert.equal((await pick(id, auth[2]!, "11+", 1, 1)).statusCode, 409);
  const past = await apps[1]!.inject({
    url: "/api/matches/" + id + "/predictions/me",
    headers: { authorization: auth[0]! },
  });
  assert.equal(past.json().predictions[0].state, "pending");
  const diffs = await db.query(
    `SELECT user_id FROM predictions JOIN standings USING(match_id,user_id)
    WHERE match_id=$1 GROUP BY user_id,standings.points HAVING standings.points<>sum(predictions.points)`,
    [id],
  );
  assert.equal(diffs.rowCount, 0);
  const next = await fixture(db);
  t.after(next.remove);
  for (let i = 0; i < 6; i++)
    await simulate(pool, next.id, { outcome: "bowled" });
  await pick(next.id, auth[0]!, "0–5", 2);
  await simulate(pool, next.id, { outcome: "bowled" });
  await pick(next.id, auth[0]!, "11+", 3);
  for (let i = 0; i < 3; i++)
    await simulate(pool, next.id, { outcome: "bowled" });
  const voided = await db.query(
    "SELECT state FROM predictions WHERE match_id=$1 AND state='void' AND points IS NULL",
    [next.id],
  );
  assert.equal(voided.rowCount, 2);
});
