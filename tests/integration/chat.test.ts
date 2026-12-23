import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { localDatabase, fixture, address, registration } from "../support.ts";
import { launch, observe, until } from "../hubs.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import type { Respond } from "../../server/src/modules/ai/provider.ts";

const owner = localDatabase(true),
  a = localDatabase(),
  b = localDatabase();
const allowed = { decision: "allow", category: "safe" };
const blocked = { decision: "block", category: "harassment" };
let calls = 0;
let decision: Respond = async () => allowed;
const moderate: Respond = async (...args) => {
  calls++;
  return decision(...args);
};
const one = await launch(a, "api-a", moderate);
const two = await launch(b, "api-b", moderate);
after(async () => {
  await Promise.all([one.close(), two.close()]);
  await Promise.all([owner.end(), a.end(), b.end()]);
});
async function signup() {
  const res = await one.app.inject({
    url: "/api/auth/signup",
    method: "POST",
    remoteAddress: address(),
    payload: registration(),
  });
  assert.equal(res.statusCode, 200);
  return "Bearer " + res.json().token;
}
function post(
  id: string,
  authorization: string,
  text: string,
  i = 0,
  key?: string,
) {
  return (i % 2 ? two : one).app.inject({
    method: "POST",
    url: "/api/matches/" + id + "/chat",
    headers: { authorization, ...(key ? { "idempotency-key": key } : {}) },
    payload: { text },
  });
}
const state = async (id: string) =>
  (await two.app.inject("/api/matches/" + id + "/state")).json();

test("H1 shared sliding window, concurrent reservations, identical text, expiry and isolation", async (t) => {
  const { id, remove } = await fixture(owner);
  const other = await fixture(owner);
  t.after(remove);
  t.after(other.remove);
  const auth = await signup();
  const gate = Promise.withResolvers<void>();
  decision = async () => {
    await gate.promise;
    return allowed;
  };
  const before = calls;
  const attempts = Array.from({ length: 5 }, (_, i) =>
    Promise.resolve(post(id, auth, "Good play", i, "key" + i)),
  );
  await until(() => calls === before + 5);
  assert.deepEqual((await state(id)).chat, []);
  assert.equal((await post(id, auth, "Good play", 1, "key0")).statusCode, 409);
  const rejected = await post(id, auth, "Too soon");
  assert.equal(rejected.statusCode, 429);
  assert.ok(Number(rejected.headers["retry-after"]) > 0);
  assert.equal(calls, before + 5);
  gate.resolve();
  const accepted = await Promise.all(attempts);
  for (const r of accepted) assert.equal(r.statusCode, 200, r.body);
  decision = async () => allowed;
  assert.deepEqual(
    (await post(id, auth, "Good play", 1, "key0")).json(),
    accepted[0]!.json(),
  );
  assert.equal((await post(id, auth, "Different", 1, "key0")).statusCode, 409);
  assert.equal((await post(id, auth, "Sixth")).statusCode, 429);
  assert.equal((await post(other.id, auth, "New ground")).statusCode, 200);
  assert.equal((await post(id, await signup(), "Other fan")).statusCode, 200);
  assert.equal((await state(id)).chat.length, 6);
  await owner.query(
    "UPDATE chat_messages SET accepted_at=clock_timestamp()-interval '10 seconds' WHERE match_id=$1 AND id=$2",
    [id, accepted[0]!.json().message.id],
  );
  assert.equal((await post(id, auth, "Open again")).statusCode, 200);
  assert.equal((await post(id, auth, "Full again")).statusCode, 429);
});

test("H2 approved text only, once on both hubs, snapshot and reconnect, ball-only stream unchanged", async (t) => {
  const { id, remove } = await fixture(owner);
  const other = await fixture(owner);
  t.after(remove);
  t.after(other.remove);
  const auth = await signup();
  const watch = (url: string, match: string, updates = true) =>
    observe(
      url +
        "matchId=" +
        match +
        "&since=0" +
        (updates ? "&updatesSince=0" : ""),
    );
  const clients = [
    watch(one.url, id),
    watch(two.url, id),
    watch(one.url, id, false),
    watch(two.url, other.id),
  ];
  t.after(() => clients.forEach((c) => c.socket.terminate()));
  await until(() => clients.every((c) => !!c.connection));
  const key = randomUUID();
  decision = async () => blocked;
  assert.equal(
    (await post(id, auth, "blocked sample", 1, key)).statusCode,
    422,
  );
  decision = async () => ({ decision: "allow" });
  assert.equal(
    (await post(id, auth, "unknown decision", 0, key)).statusCode,
    503,
  );
  const pending = await owner.query(
    "SELECT id FROM chat_reservations WHERE match_id=$1",
    [id],
  );
  assert.equal(pending.rowCount, 0);
  assert.deepEqual((await state(id)).chat, []);
  decision = async () => allowed;
  const text = "Nice <b>stroke</b>! 🏏";
  const result = await post(id, auth, text, 0, key);
  assert.equal(result.statusCode, 200, result.body);
  const { message } = result.json();
  assert.equal(message.text, text);
  assert.deepEqual(Object.keys(message).sort(), [
    "id",
    "name",
    "rev",
    "sentAtMs",
    "text",
    "userId",
  ]);
  clients.push(watch(two.url, id));
  await until(() => [0, 1, 4].every((i) => clients[i]!.frames.length === 1));
  for (const i of [0, 1, 4])
    assert.deepEqual(clients[i]!.frames, [
      { type: "chat", matchId: id, throughSeq: 0, rev: 1, payload: message },
    ]);
  assert.deepEqual((await state(id)).chat, [message]);
  await simulate(a, id, { outcome: 0, notify: one.redis.notify });
  await until(() => clients[2]!.frames.length > 0);
  assert.equal(clients[2]!.frames[0]!.type, "ball");
  assert.deepEqual(clients[3]!.frames, []);
  assert.equal(
    (await owner.query("SELECT 1 FROM match_updates WHERE match_id=$1", [id]))
      .rowCount,
    1,
  );
});

test("H1 revoked sessions, expired leases and the separate abuse budget never publish", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  let auth = await signup();
  decision = async () => {
    await two.app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { authorization: auth },
    });
    return allowed;
  };
  assert.equal((await post(id, auth, "Before logout")).statusCode, 401);
  auth = await signup();
  decision = async () => {
    await owner.query(
      "UPDATE chat_reservations SET expires_at=now() WHERE match_id=$1",
      [id],
    );
    return allowed;
  };
  assert.equal((await post(id, auth, "Expired")).statusCode, 503);
  auth = await signup();
  decision = async () => blocked;
  for (let i = 0; i < 30; i++)
    assert.equal((await post(id, auth, "Blocked", i)).statusCode, 422);
  const prior = calls;
  assert.equal((await post(id, auth, "Cost guard")).statusCode, 429);
  assert.equal(calls, prior);
  assert.deepEqual((await state(id)).chat, []);
});

test("H1 same fan races chat finalization, prediction and tick on two hubs 100 times", async () => {
  const authorization = await signup();
  for (let i = 0; i < 100; i++) {
    const { id, remove } = await fixture(owner);
    try {
      const entered = Promise.withResolvers<void>(),
        resume = Promise.withResolvers<void>();
      decision = async () => {
        entered.resolve();
        await resume.promise;
        return allowed;
      };
      const chat = Promise.resolve(post(id, authorization, "Caught!", i));
      await entered.promise;
      const pick = Promise.resolve(
        two.app.inject({
          method: "POST",
          url: "/api/matches/" + id + "/predictions",
          headers: { authorization },
          payload: { innings: 1, over: 1, bucket: "0–5" },
        }),
      );
      resume.resolve();
      const [posted, choice, ball] = await Promise.all([
        chat,
        pick,
        simulate(a, id, { outcome: 0 }),
      ]);
      assert.equal(posted.statusCode, 200, posted.body);
      assert.ok([200, 409].includes(choice.statusCode), choice.body);
      assert.equal(ball?.seq, 1);
      const snapshot = await state(id);
      assert.equal(snapshot.chat.length, 1);
      assert.equal(snapshot.lastSeq, 1);
      assert.equal(
        (await owner.query("SELECT 1 FROM predictions WHERE match_id=$1", [id]))
          .rowCount,
        choice.statusCode === 200 ? 1 : 0,
      );
    } finally {
      await remove();
    }
  }
});
