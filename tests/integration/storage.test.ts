import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "redis";
import { fixture, localDatabase } from "../support.ts";
import { withLockedMatch } from "../../server/src/modules/match/transaction.ts";
import { transaction } from "../../server/src/database/postgres.ts";
import { secret } from "../../server/src/config/env.ts";
import { migrate } from "../../scripts/migrate.ts";
import { seed } from "../../scripts/seed.ts";

const owner = localDatabase(true);
const api = localDatabase();
const sample = await fixture(owner);
after(async () => {
  await sample.remove();
  await owner.end();
  await api.end();
});

test("migrations serialize and demo seed is repeatable without changing the head", async () => {
  await Promise.all([migrate(owner), migrate(owner)]);
  const before = (
    await owner.query(
      "SELECT id,team_a,team_b,last_seq FROM matches WHERE id='demo'",
    )
  ).rows;
  await seed(owner);
  await seed(owner);
  const after = (
    await owner.query(
      "SELECT id,team_a,team_b,last_seq FROM matches WHERE id='demo'",
    )
  ).rows;
  assert.equal(before.length, 1);
  assert.ok(Number(after[0].last_seq) >= Number(before[0].last_seq));
  assert.deepEqual({ ...after[0], last_seq: 0 }, { ...before[0], last_seq: 0 });
  const counts = await api.query(`SELECT count(*)::int AS size FROM players
    WHERE match_id='demo' GROUP BY team`);
  assert.deepEqual(counts.rows, [{ size: 11 }, { size: 11 }]);
  assert.equal(
    (
      await api.query(
        "SELECT 1 FROM overs WHERE match_id='demo' AND state='open'",
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (await api.query("SELECT count(*)::int AS size FROM schema_migrations"))
      .rows[0].size,
    6,
  );
});

test("M2/M4 match lock, duplicate picks and deliveries, SQL validation and atomic rollback", async () => {
  const before = (
    await owner.query(`SELECT last_seq FROM matches WHERE id=$1`, [sample.id])
  ).rows[0].last_seq;
  await assert.rejects(
    withLockedMatch(owner, sample.id, async (client, match) => {
      assert.equal(match.lastSeq, Number(before));
      await assert.rejects(
        withLockedMatch(api, sample.id, async () => undefined),
        { code: "55P03" },
      );
      await client.query(`UPDATE matches SET last_seq=last_seq+1 WHERE id=$1`, [
        sample.id,
      ]);
      const fan = (
        await client.query("SELECT id FROM users WHERE role='fan' LIMIT 1")
      ).rows[0].id;
      const pick = `INSERT INTO predictions(match_id,innings,over_no,user_id,bucket) VALUES($3,1,1,$1,$2)`;
      const ball = `INSERT INTO balls(match_id,seq,innings,over_no,delivery,batter_id,bowler_id,kind,bat_runs,
      extras,runs,legal,wicket,generated_at,score,prediction_target)
      VALUES ($4,$1,1,1,$2,1,22,'wide',0,1,1,$3,false,now(),
      '{"runs":1,"wickets":0,"overs":"0.0","legalBalls":0,"runRate":null,"status":"active"}',
      '{"innings":1,"over":2}')`;
      await client.query(pick, [fan, "0–5", sample.id]);
      await client.query(ball, [1, 1, false, sample.id]);
      async function reject(sql: string, values: unknown[], code: string) {
        await client.query("SAVEPOINT attempt");
        await assert.rejects(client.query(sql, values), { code });
        await client.query("ROLLBACK TO SAVEPOINT attempt");
      }
      await reject(pick, [fan, "11+", sample.id], "23505");
      await reject(pick, [fan, "0-5", sample.id], "23514");
      await reject(ball, [1, 2, false, sample.id], "23505");
      await reject(ball, [2, 1, false, sample.id], "23505");
      await reject(ball, [2, 2, true, sample.id], "23514");
      await reject(
        `UPDATE overs SET state='completed' WHERE match_id=$1`,
        [sample.id],
        "23514",
      );
      await reject(
        `UPDATE predictions SET state='scored',points=5 WHERE match_id=$1`,
        [sample.id],
        "23514",
      );
      await reject(
        `INSERT INTO overs VALUES ($1,1,2,'open')`,
        [sample.id],
        "23505",
      );
      throw new Error("Intentional abort");
    }),
    /Intentional abort/,
  );
  assert.equal(
    (await owner.query(`SELECT last_seq FROM matches WHERE id=$1`, [sample.id]))
      .rows[0].last_seq,
    before,
  );
  assert.equal(
    (await owner.query(`SELECT 1 FROM balls WHERE match_id=$1`, [sample.id]))
      .rowCount,
    0,
  );
  await assert.rejects(
    withLockedMatch(api, "missing", async () => undefined),
    { status: 404 },
  );
});

test("runtime match lock retries only aborted transactions and releases the row", async () => {
  for (const code of ["40001", "40P01"]) {
    let attempts = 0;
    await assert.rejects(
      withLockedMatch(api, sample.id, async (client) => {
        attempts++;
        await client.query(`DO $$ BEGIN RAISE SQLSTATE '${code}'; END $$`);
      }),
      { code },
    );
    assert.equal(attempts, 3);
  }
  const head = await withLockedMatch(
    api,
    sample.id,
    async (_, match) => match.lastSeq,
  );
  assert.equal(head, 0);
});

test("limited runtime role cannot change roles, mutate delivery history or run DDL", async () => {
  for (const sql of [
    "UPDATE users SET role='admin' WHERE false",
    "UPDATE matches SET last_seq=1 WHERE false",
    "DELETE FROM balls WHERE false",
    "CREATE TABLE forbidden(id int)",
  ]) {
    await assert.rejects(
      transaction(api, async (client) => {
        await client.query(sql);
        throw new Error("Unexpected database permission");
      }),
      { code: "42501" },
    );
  }
});

test("real Redis Pub/Sub across two connections with restricted ACL", async () => {
  const url = secret("REDIS_URL_FILE");
  if (new URL(url).host !== "127.0.0.1:56379")
    throw new Error("Local Redis only");
  const pub = createClient({ url, socket: { reconnectStrategy: false } });
  const sub = pub.duplicate();
  for (const client of [pub, sub]) client.on("error", () => {});
  const channel = process.env.REDIS_PREFIX + ":" + randomUUID();
  try {
    await Promise.all([pub.connect(), sub.connect()]);
    const result = Promise.withResolvers<string>();
    await sub.subscribe(channel, (message) => result.resolve(message));
    assert.equal(await pub.publish(channel, "probe"), 1);
    const timer = setTimeout(
      () => result.reject(new Error("No message received")),
      2000,
    );
    try {
      assert.equal(await result.promise, "probe");
    } finally {
      clearTimeout(timer);
    }
    await assert.rejects(pub.publish("outside:room", "denied"), /NOPERM/);
    await assert.rejects(pub.get("denied"), /NOPERM/);
  } finally {
    for (const client of [pub, sub]) if (client.isOpen) client.destroy();
  }
});
