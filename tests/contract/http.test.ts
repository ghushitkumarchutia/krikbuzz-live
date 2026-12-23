import { after, test } from "node:test";
import assert from "node:assert/strict";
import spec from "../fixtures/contract.json" with { type: "json" };
import { address, fixture, localDatabase, registration } from "../support.ts";
import { secret } from "../../server/src/config/env.ts";
import { buildApp } from "../../server/src/app.ts";
import { buckets } from "../../shared/cricket.ts";

const pool = localDatabase();
const app = await buildApp(pool, undefined, false);
const person = registration();
const post = (url: string, payload: object) =>
  app.inject({ method: "POST", url, payload, remoteAddress: address() });
after(async () => {
  await app.close();
  await pool.end();
});

test("public bucket labels match the independent contract fixture", () => {
  assert.deepEqual(buckets, spec.predictions.buckets);
});

test("C1 health responds over actual HTTP with exactly the required JSON", async () => {
  const base = await app.listen({ port: 0, host: "127.0.0.1" });
  const response = await fetch(base + spec.health.path, {
    method: spec.health.method,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /^application\/json/);
  assert.deepEqual(await response.json(), spec.health.response);
  assert.equal((await fetch(base + "/readyz")).status, 200);
});

test("C1 signup and login produce only the public user and a fresh Bearer token", async () => {
  const { email, password } = person;
  const created = await post(spec.signup.path, person);
  assert.equal(created.statusCode, 200);
  const logged = await post(spec.login.path, {
    email: email.toUpperCase(),
    password,
  });
  assert.equal(logged.statusCode, 200);
  for (const res of [created, logged]) {
    const data = res.json();
    assert.deepEqual(Object.keys(data).sort(), spec.authResponse);
    assert.deepEqual(Object.keys(data.user).sort(), spec.user);
    assert.equal(data.user.email, email);
    assert.equal(data.user.role, "fan");
    assert.equal(data.user.name, person.name);
    assert.equal(typeof data.token, "string");
    assert.ok(data.token.length >= 43);
    assert.ok(!res.body.includes(password));
    assert.equal(res.headers["cache-control"], "no-store");
    assert.ok(res.headers["x-request-id"]);
  }
  assert.equal(logged.json().user.id, created.json().user.id);
  assert.ok(created.json().token !== logged.json().token);
  assert.equal((await post(spec.signup.path, person)).statusCode, 409);
});

test("C1 malformed data, type coercion, role injection, bad origins and unsupported media are rejected", async () => {
  for (const change of [
    { role: "admin" },
    { password: "x".repeat(14) },
    { name: "  " },
    { name: "a\nb" },
    { name: 7 },
    { email: "bad" },
    { password: "x".repeat(129) },
  ]) {
    const res = await post(spec.signup.path, { ...person, ...change });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json()), ["error"]);
    assert.ok(!res.body.includes(person.password));
  }
  const req = { method: "POST", url: spec.signup.path } as const;
  assert.equal(
    (await app.inject({ ...req, headers: { origin: "null" }, payload: person }))
      .statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        ...req,
        headers: { "content-type": "application/json" },
        payload: "{",
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await app.inject({
        ...req,
        headers: { "content-type": "application/xml" },
        payload: "<x/>",
      })
    ).statusCode,
    415,
  );
  assert.equal(
    (await post(spec.signup.path, { ...person, name: "a".repeat(17000) }))
      .statusCode,
    413,
  );
  assert.equal(
    (
      await app.inject({
        ...req,
        headers: { "content-type": "text/plain" },
        payload: "ignored",
      })
    ).statusCode,
    415,
  );
  assert.equal((await app.inject("/api/no-such-route")).statusCode, 404);
});

test("C1 exact chat and Ask contracts, roles, throttling, unknown matches and dependencies", async (t) => {
  const owner = localDatabase(true);
  const { id, remove } = await fixture(owner);
  let allow = true;
  const api = await buildApp(
    pool,
    undefined,
    false,
    undefined,
    async (task) => {
      if (task === "ask")
        return {
          intent: "score",
          scope: "current",
          playerId: null,
          over: null,
          wording: "{team} are {score}.",
        };
      return allow
        ? { decision: "allow", category: "safe" }
        : { decision: "block", category: "threat" };
    },
  );
  t.after(async () => {
    await api.close();
    await remove();
    await owner.end();
  });
  const user = await post(spec.signup.path, registration());
  const auth = { authorization: "Bearer " + user.json().token };
  const call = (
    url: string,
    payload: object,
    headers: Record<string, string> = {},
  ) =>
    api.inject({
      url,
      method: "POST",
      payload,
      headers,
      remoteAddress: address(),
    });
  const chat = spec.chat.path.replace(":id", id),
    ask = spec.ask.path.replace(":id", id);
  const body = { text: "Nice bowling!" };
  assert.deepEqual(Object.keys(body), spec.chat.keys);
  assert.equal((await call(chat, body)).statusCode, 401);
  const { email, password } = JSON.parse(secret("PROVISION_USERS_FILE")).find(
    (account: { role: string }) => account.role === "admin",
  );
  const admin = await post(spec.login.path, { email, password });
  assert.equal(admin.statusCode, 200);
  assert.equal(
    (await call(chat, body, { authorization: "Bearer " + admin.json().token }))
      .statusCode,
    403,
  );
  assert.equal(
    (await call(chat.replace(id, "missing"), body, auth)).statusCode,
    404,
  );
  for (const payload of [
    { text: 3 },
    { text: "  " },
    { text: "\u200b" },
    { text: "x".repeat(501) },
    { ...body, userId: "fake" },
    { text: "\u0000" },
  ])
    assert.equal((await call(chat, payload, auth)).statusCode, 400);
  allow = false;
  const rejected = await call(chat, body, auth);
  assert.equal(rejected.statusCode, spec.chat.blocked);
  assert.ok(!rejected.body.includes(body.text));
  allow = true;
  for (let i = 0; i < spec.chat.limit; i++) {
    const result = await call(chat, body, auth);
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(Object.keys(result.json()), [spec.chat.envelope]);
    assert.deepEqual(
      Object.keys(result.json().message).sort(),
      [...spec.chat.fields].sort(),
    );
  }
  const sixth = await call(chat, body, auth);
  assert.equal(sixth.statusCode, spec.chat.throttled);
  assert.ok(Number(sixth.headers["retry-after"]) >= 1);
  const question = { question: "What is the score?" };
  assert.deepEqual(Object.keys(question), spec.ask.keys);
  for (const headers of [auth, {}]) {
    const res = await call(ask, question, headers);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { [spec.ask.envelope]: spec.ask.refusal });
  }
  assert.equal(
    (await call(ask, question, { authorization: "invalid" })).statusCode,
    401,
  );
  assert.equal(
    (await call(ask.replace(id, "unknown"), question)).statusCode,
    404,
  );
  for (const payload of [
    { question: false },
    { question: " " },
    { ...question, sql: "SELECT 1" },
  ])
    assert.equal((await call(ask, payload)).statusCode, 400);
  const wrong = await api.inject({
    url: ask,
    method: "POST",
    headers: { "content-type": "text/plain" },
    payload: "hello",
  });
  assert.equal(wrong.statusCode, 415);
  const broken = await api.inject({
    url: chat,
    method: "POST",
    headers: { "content-type": "application/json" },
    payload: "{",
  });
  assert.equal(broken.statusCode, 400);
  const board = await api.inject(spec.leaderboard.path.replace(":id", id));
  assert.deepEqual(board.json(), { [spec.leaderboard.envelope]: [] });
});
