import { after, test } from "node:test";
import assert from "node:assert/strict";
import { localDatabase, fixture } from "../support.ts";
import { database } from "../../server/src/database/postgres.ts";
import { secret } from "../../server/src/config/env.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { facts } from "../../server/src/modules/ai/commentary.ts";
import { verifiedLine } from "../../server/src/modules/ai/validate.ts";
import { ProviderError } from "../../server/src/modules/ai/provider.ts";
import {
  claim,
  complete,
  fail,
  restoreMissing,
  requeue,
} from "../../server/src/workers/jobs.ts";
import { dispatch } from "../../server/src/workers/dispatch.ts";

const pool = localDatabase(),
  owner = localDatabase(true);
process.env.WORKER_DATABASE_URL_FILE ??= ".local/worker-url";
assert.equal(
  new URL(secret("WORKER_DATABASE_URL_FILE")).host,
  "127.0.0.1:55432",
);
const worker = database(false, 4, "WORKER_DATABASE_URL_FILE");
after(async () => {
  await Promise.all([pool.end(), owner.end(), worker.end()]);
});

test("I1 exclusive claims, reclaim after crash, stale result rejected, one verified patch and no feed blocking", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  await simulate(pool, id, { outcome: 0 });
  const jobs = (
    await Promise.all([
      claim(worker, 4, 30000, id),
      claim(worker, 4, 30000, id),
    ])
  ).flat();
  assert.equal(jobs.length, 1);
  const stale = jobs[0]!;
  await owner.query(
    "UPDATE jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
    [stale.id],
  );
  const job = (await claim(worker, 1, 30000, id))[0]!;
  assert.notEqual(job.lease_token, stale.lease_token);
  const input = await facts(worker, id, 1);
  const line = verifiedLine(
    { line: "{batter} faces a dot from {bowler}." },
    input,
  )!;
  const result = { line, model: "test-only" };
  const gate = Promise.withResolvers<void>();
  const began = Promise.withResolvers<void>();
  const notices: number[] = [];
  const task = dispatch(
    worker,
    job,
    (head) => notices.push(head.lastSeq),
    async (ball) => {
      assert.deepEqual(ball, input);
      began.resolve();
      await gate.promise;
      return result;
    },
  );
  await began.promise;
  assert.equal((await simulate(pool, id, { outcome: 4 }))?.seq, 2);
  assert.equal(
    await complete(worker, stale, result, () => assert.fail()),
    false,
  );
  gate.resolve();
  await task;
  assert.deepEqual(notices, [2]);
  assert.equal(await complete(worker, job, result, () => assert.fail()), false);
  const { rows } = await pool.query(
    "SELECT payload,through_seq FROM match_updates WHERE match_id=$1",
    [id],
  );
  assert.deepEqual(rows, [{ payload: { ballSeq: 1, line }, through_seq: "2" }]);
  for (const sql of [
    "UPDATE balls SET runs=9 WHERE false",
    "UPDATE users SET role='admin' WHERE false",
    "UPDATE innings SET runs=1 WHERE false",
    "DELETE FROM predictions WHERE false",
  ])
    await assert.rejects(worker.query(sql), { code: "42501" });
});
test("I1 100 consecutive jobs, no lost claims, bounded retries and parking", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  for (let i = 0; i < 100; i++) await simulate(pool, id, { outcome: 0 });
  const rows = await owner.query(
    `SELECT count(*)::int AS n FROM balls b JOIN jobs j ON
    j.match_id=b.match_id AND j.kind='commentary' AND j.source_key=b.seq::text WHERE b.match_id=$1`,
    [id],
  );
  assert.equal(rows.rows[0].n, 100);
  const jobs = await claim(worker, 4, 30000, id);
  assert.equal(jobs.length, 4);
  const { wait } = await fail(
    worker,
    jobs[0]!,
    new ProviderError("transient", 5000),
  );
  assert.ok(wait >= 5000);
  assert.ok(
    (await fail(worker, jobs[1]!, new ProviderError("configuration"))).park,
  );
  let job = jobs[2]!;
  for (let i = 1; i <= 5; i++) {
    const result = await fail(worker, job, new ProviderError("invalid_output"));
    assert.equal(result.park, i === 5);
    if (i < 5) {
      await owner.query(
        "UPDATE jobs SET available_at=now()-interval '1 day' WHERE id=$1",
        [job.id],
      );
      job = (await claim(worker, 1, 30000, id))[0]!;
    }
  }
  assert.equal(job.attempts, 5);
});

test("I1 repair missing jobs, retry transient work only and drain 100 fixture deliveries exactly once", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  for (let i = 0; i < 100; i++) await simulate(pool, id, { outcome: 0 });
  await owner.query(
    "DELETE FROM jobs WHERE match_id=$1 AND kind='commentary' AND source_key IN ('4','6')",
    [id],
  );
  assert.equal(await restoreMissing(pool, id), 2);
  assert.equal(await restoreMissing(pool, id), 0);
  const [first, second] = await claim(worker, 2, 30000, id);
  await fail(worker, first!, new ProviderError("transient"));
  await fail(worker, second!, new ProviderError("configuration"));
  await owner.query(
    "UPDATE jobs SET state='parked',available_at=now() WHERE id=ANY($1::uuid[])",
    [[first!.id, second!.id]],
  );
  assert.equal((await requeue(worker, 1, "transient", id)).rowCount, 1);
  assert.equal((await requeue(worker, 1, "transient", id)).rowCount, 0);
  assert.equal((await requeue(worker, 1, "configuration", id)).rowCount, 1);
  const revisions = new Set<number>();
  for (let batch = 0; batch < 25; batch++) {
    const leased = await claim(worker, 4, 30000, id);
    assert.equal(leased.length, 4);
    await Promise.all(
      leased.map((job) =>
        dispatch(
          worker,
          job,
          (h) => {
            revisions.add(h.lastRev);
          },
          async (ball) => {
            const line = verifiedLine(
              { line: "{batter} faces a dot from {bowler}." },
              ball,
            );
            assert.ok(line);
            return { line, model: "offline-test" };
          },
        ),
      ),
    );
  }
  assert.equal(revisions.size, 100);
  const { rows } = await owner.query(
    `SELECT count(*)::int AS n FROM balls b JOIN commentaries c ON b.match_id=c.match_id AND b.seq=c.ball_seq
      JOIN match_updates u ON u.match_id=b.match_id AND u.source_key=b.seq::text AND u.type='commentary'
      JOIN jobs j ON j.match_id=b.match_id AND j.source_key=b.seq::text AND j.kind='commentary'
      WHERE b.match_id=$1 AND j.state='done' AND c.line=u.payload->>'line'`,
    [id],
  );
  assert.equal(rows[0].n, 100);
  await owner.query("DELETE FROM jobs WHERE match_id=$1 AND state='done'", [
    id,
  ]);
  assert.equal(await restoreMissing(pool, id), 0);
});

test("I1/R2 pending inference leaves 50 local sockets current on two replicas", async (t) => {
  const { id, remove } = await fixture(owner);
  const { launch, observe, until } = await import("../hubs.ts");
  const hubs = await Promise.all([
    launch(pool, "delay-a"),
    launch(pool, "delay-b"),
  ]);
  const clients = Array.from({ length: 50 }, (_, i) =>
    observe(hubs[i % 2]!.url + "matchId=" + id + "&since=0"),
  );
  const finish = Promise.withResolvers<void>();
  t.after(async () => {
    finish.resolve();
    for (const client of clients) client.socket.terminate();
    await Promise.all(hubs.map((h) => h.close()));
    await remove();
  });
  await until(() => clients.every((c) => !!c.connection));
  await simulate(pool, id, { outcome: 0, notify: hubs[0].redis.notify });
  const [lease] = await claim(worker, 1, 30000, id);
  const started = Promise.withResolvers<void>();
  const delayed = dispatch(
    worker,
    lease!,
    hubs[0].redis.notify,
    async (ball) => {
      started.resolve();
      await finish.promise;
      const line = verifiedLine(
        { line: "{batter} faces a dot from {bowler}." },
        ball,
      );
      assert.ok(line);
      return { line, model: "offline-delay" };
    },
  );
  await started.promise;
  try {
    await until(() => clients.every((c) => c.frames.length === 1));
    const start = performance.now();
    const ball = await simulate(pool, id, {
      outcome: 1,
      notify: hubs[1].redis.notify,
    });
    await until(() => clients.every((c) => c.frames.length >= 2), 1000);
    const elapsed = performance.now() - start;
    for (const client of clients) assert.deepEqual(client.frames[1], ball);
    assert.ok(elapsed < 1000);
    console.log({
      pendingProducer: true,
      sockets: clients.length,
      observedMs: Math.ceil(elapsed),
    });
  } finally {
    finish.resolve();
    await delayed;
  }
  assert.equal(
    (await owner.query("SELECT 1 FROM commentaries WHERE match_id=$1", [id]))
      .rowCount,
    1,
  );
});
