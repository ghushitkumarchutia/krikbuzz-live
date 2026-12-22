import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localDatabase, fixture, address, registration } from "../support.ts";
import { buildApp } from "../../server/src/app.ts";
import { simulate, draw } from "../../server/src/modules/match/simulate.ts";
import { state } from "../../server/src/modules/match/reads.ts";
import { secret } from "../../server/src/config/env.ts";

const owner = localDatabase(true),
  pool = localDatabase();
const app = await buildApp(pool, undefined, false);
after(async () => {
  await app.close();
  await owner.end();
  await pool.end();
});

test("D2 all draws, two complete rounds, planned chase, tie, winning extra, immutable snapshots and work", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  assert.equal(new Set(Array.from({ length: 100 }, (_, i) => draw(i))).size, 9);
  for (let i = 0; i < 60; i++) {
    const ball = await simulate(pool, id, { outcome: 0 });
    assert.equal(ball?.seq, i + 1);
    if (i === 24 || i === 54)
      assert.deepEqual(ball?.predictionTarget, {
        innings: i === 24 ? 2 : 3,
        over: 1,
      });
    if (i === 29 || i === 59) assert.equal(ball?.score.status, "closed");
    if (i === 59) assert.equal(ball?.score.result, "tie");
  }
  for (let i = 0; i < 10; i++) await simulate(pool, id, { outcome: "bowled" });
  const finish = await simulate(pool, id, { outcome: "wide" });
  assert.equal(finish?.score.result, "chase-won");
  assert.equal(finish?.score.legalBalls, 0);
  const snapshot = await state(pool, id);
  assert.equal(snapshot.innings, 5);
  assert.equal(snapshot.lastSeq, 71);
  assert.equal(snapshot.balls.length, 60);
  assert.equal(snapshot.previous?.extras, 1);
  assert.equal(snapshot.previous?.target, 1);
  assert.equal(snapshot.current.score.runs, 0);
  assert.deepEqual(snapshot.predictionTarget, { innings: 5, over: 1 });
  const { rows } = await owner.query(
    "SELECT kind,count(*)::int AS n FROM jobs WHERE match_id=$1 GROUP BY kind ORDER BY kind",
    [id],
  );
  assert.deepEqual(rows, [
    { kind: "commentary", n: 71 },
    { kind: "summary", n: 4 },
    { kind: "wicket", n: 10 },
  ]);
  const events = await app.inject("/api/matches/" + id + "/balls?since=0");
  assert.equal(events.json().balls.length, 71);
  assert.deepEqual(events.json().balls.at(-1), finish);
  assert.equal(
    (await app.inject("/api/matches/" + id + "/history?before=12")).json().balls
      .length,
    11,
  );
  const attack = await owner.query(
    `SELECT 1 FROM balls a JOIN balls b ON a.match_id=b.match_id AND a.seq+1=b.seq
    WHERE a.match_id=$1 AND a.over_no<>b.over_no AND a.bowler_id=b.bowler_id`,
    [id],
  );
  assert.equal(attack.rowCount, 0);
});

test("D2 competing tickers recheck time and roll back on an aborted write", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  await owner.query("UPDATE matches SET scheduled=true WHERE id=$1", [id]);
  const results = await Promise.all([
    simulate(pool, id, { scheduled: true }),
    simulate(pool, id, { scheduled: true }),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  await owner.query(
    "INSERT INTO jobs(match_id,kind,source_key) VALUES($1,'commentary','2')",
    [id],
  );
  let notified = false;
  await assert.rejects(
    simulate(pool, id, {
      notify: () => {
        notified = true;
      },
    }),
    { code: "23505" },
  );
  assert.equal(notified, false);
  assert.equal((await state(pool, id)).lastSeq, 1);
  assert.equal((await state(pool, id)).balls.length, 1);
});

test("A1 admin-only immediate step, empty body, audit, duplicate key and due race", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  const url = "/api/matches/" + id + "/simulate";
  const admin = JSON.parse(secret("PROVISION_USERS_FILE")).find(
    (x: { role: string }) => x.role === "admin",
  );
  const auth = async (login: boolean, payload: object) =>
    (
      await app.inject({
        method: "POST",
        url: "/api/auth/" + (login ? "login" : "signup"),
        payload,
        remoteAddress: address(),
      })
    ).json();
  const fan = await auth(false, registration());
  const actor = await auth(true, {
    email: admin.email,
    password: admin.password,
  });
  const key = randomUUID();
  const step = (token?: string, payload?: object) =>
    app.inject({
      method: "POST",
      url,
      payload,
      headers: token
        ? { authorization: "Bearer " + token, "idempotency-key": key }
        : {},
    });
  assert.equal((await step()).statusCode, 401);
  assert.equal((await step(fan.token)).statusCode, 403);
  assert.equal((await step(actor.token, { runs: 6 })).statusCode, 400);
  await owner.query("UPDATE matches SET scheduled=true WHERE id=$1", [id]);
  const [first, retry] = await Promise.all([
    step(actor.token),
    step(actor.token, {}),
    simulate(pool, id, { scheduled: true }),
    simulate(pool, id, { scheduled: true }),
  ]);
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(first.json(), retry.json());
  const result = await owner.query(
    "SELECT seq,actor_id FROM balls WHERE match_id=$1 ORDER BY seq",
    [id],
  );
  assert.equal(
    result.rows.filter((r) => r.actor_id === actor.user.id).length,
    1,
  );
  assert.ok(result.rows.length <= 2);
  assert.equal(await simulate(pool, id, { scheduled: true }), null);
  await owner.query(
    "DELETE FROM rate_windows WHERE scope='simulate' AND key=encode(sha256(convert_to($1,'UTF8')),'hex')",
    [actor.user.id],
  );
});

test("C1 strict cursors, empty ranges, unknown matches, seeded demo and exact envelopes", async () => {
  const data = (await app.inject("/api/matches")).json();
  assert.deepEqual(Object.keys(data), ["matches"]);
  assert.ok(data.matches.some((m: { id: string }) => m.id === "demo"));
  for (const query of [
    "-1",
    "1.5",
    "1&since=2",
    "9007199254740992",
    "+1",
    "abc",
    "",
  ]) {
    assert.equal(
      (await app.inject("/api/matches/demo/balls?since=" + query)).statusCode,
      400,
      query,
    );
  }
  assert.deepEqual(
    (await app.inject("/api/matches/demo/balls?since=9007199254740991")).json(),
    { balls: [] },
  );
  for (const endpoint of ["balls", "history", "leaderboard", "state"])
    assert.equal(
      (await app.inject("/api/matches/missing/" + endpoint)).statusCode,
      404,
    );
});
