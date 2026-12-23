import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { fixture, localDatabase } from "../support.ts";
import { launch, observe, until } from "../hubs.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import spec from "../fixtures/contract.json" with { type: "json" };

test("C1 raw WebSocket, origin, cursor, upgrade failure and public stream", async (t) => {
  const pool = localDatabase(),
    owner = localDatabase(true);
  const { id, remove } = await fixture(owner);
  const hub = await launch(pool, "contract");
  t.after(async () => {
    await hub.close();
    await remove();
    await pool.end();
    await owner.end();
  });
  const ball = await simulate(pool, id, { outcome: "wide" });
  const query = "matchId=" + id;
  const plain = observe(hub.url + query);
  await until(() => plain.frames.length === 1);
  assert.equal(plain.frames[0]?.type, spec.socket.type);
  assert.deepEqual(plain.frames[0], ball);
  assert.deepEqual(
    Object.keys(plain.frames[0]!).sort(),
    [...spec.balls.fields].sort(),
  );
  assert.match(plain.connection, /^contract-/);
  plain.socket.send("write");
  assert.equal((await once(plain.socket, "close"))[0], 1008);
  const cases: [string, number, string?][] = [
    ["", 400],
    ["matchId=missing", 404],
    [query + "&since=2", 400],
    [query + "&since=-1", 400],
    [query + "&updatesSince=1", 400],
    [query + "&since=2.3", 400],
    [query + "&since=1&since=1", 400],
    [query + "&since=9007199254740992", 400],
    [query + "&matchId=demo", 400],
    [query + "&token=none", 400],
    [query, 403, "null"],
    [query, 403, "https://outside.invalid"],
  ];
  for (const [suffix, status, origin] of cases) {
    const socket = new WebSocket(hub.url + suffix, { origin });
    const [, response] = await once(socket, "unexpected-response");
    assert.equal(response.statusCode, status, suffix);
    response.resume();
    socket.on("error", () => {});
    socket.terminate();
  }
  const peer = observe(hub.url + query + "&since=1");
  await once(peer.socket, "open");
  const second = await simulate(pool, id, {
    outcome: "no-ball",
    notify: hub.redis.notify,
  });
  await until(() => peer.frames.length === 1);
  assert.deepEqual(peer.frames[0], second);
  peer.socket.close();
});
