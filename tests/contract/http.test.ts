import { after, test } from "node:test";
import assert from "node:assert/strict";
import spec from "../fixtures/contract.json" with { type: "json" };
import { address, localDatabase, registration } from "../support.ts";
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
