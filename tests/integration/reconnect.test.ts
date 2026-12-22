import { test } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { fixture, localDatabase } from "../support.ts";
import { launch, observe, until } from "../hubs.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";

test(
  "R1/R3 cross-hub replay, durable poll, duplicate notices, reconnect and revision ordering",
  { timeout: 45000 },
  async (t) => {
    const a = localDatabase(),
      b = localDatabase(),
      owner = localDatabase(true);
    const { id, remove } = await fixture(owner);
    const [one, two] = await Promise.all([
      launch(a, "api-a"),
      launch(b, "api-b"),
    ]);
    t.after(async () => {
      await Promise.all([one.close(), two.close()]);
      await remove();
      await Promise.all([a.end(), b.end(), owner.end()]);
    });
    const query = "matchId=" + id + "&since=";
    const clients = [
      observe(one.url + query + 0),
      observe(two.url + query + 0),
    ];
    await Promise.all(clients.map((c) => once(c.socket, "open")));
    const first = await simulate(a, id, {
      outcome: 1,
      notify: one.redis.notify,
    });
    await until(() => clients.every((c) => c.frames.length === 1));
    assert.deepEqual(clients[0]!.frames, [first]);
    assert.ok(one.metrics.redisNotices && two.metrics.redisNotices);
    const missed = two.metrics.pollRepairs;
    await simulate(a, id, { outcome: 2 });
    await until(() => clients.every((c) => c.frames.length === 2));
    assert.ok(two.metrics.pollRepairs > missed);
    one.redis.notify({ matchId: id, lastSeq: 1, lastRev: 0 });
    clients.forEach((c) => c.socket.close());
    for (let i = 2; i < 520; i++)
      await simulate(a, id, { outcome: i % 3 === 0 ? 4 : 0 });
    const replay = observe(two.url + query + 0);
    await once(replay.socket, "open");
    const extra = await simulate(a, id, {
      outcome: "wide",
      notify: one.redis.notify,
    });
    await until(() => replay.frames.length >= 521, 10000);
    const all = (await one.app.inject("/api/matches/" + id + "/balls")).json()
      .balls;
    assert.deepEqual(replay.frames, all);
    assert.deepEqual(all.at(-1), extra);
    replay.socket.close();
    for (const gap of [1, 10, 100]) {
      const client = observe(one.url + query + (521 - gap));
      await until(() => client.frames.length >= gap);
      assert.deepEqual(client.frames, all.slice(-gap));
      client.socket.close();
    }
    const live = observe(two.url + query + "519&updatesSince=0");
    const rev = Number(
      (await owner.query("SELECT last_rev FROM matches WHERE id=$1", [id]))
        .rows[0].last_rev,
    );
    await until(() => live.frames.length >= rev + 2);
    assert.deepEqual(live.frames.slice(0, 2), all.slice(-2));
    for (const [i, event] of live.frames.slice(2).entries()) {
      assert.ok(
        event.type === "leaderboard" &&
          event.rev === i + 1 &&
          event.throughSeq <= 521,
      );
      assert.ok(!("seq" in event));
    }
    live.socket.close();
  },
);
