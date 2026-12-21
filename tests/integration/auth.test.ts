import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { buildApp } from "../../server/src/app.ts";
import { requireRole } from "../../server/src/modules/auth/roles.ts";
import { address, localDatabase, registration } from "../support.ts";
import { secret } from "../../server/src/config/env.ts";
import spec from "../fixtures/contract.json" with { type: "json" };

const owner = localDatabase(true);
const api = localDatabase();
const a = await buildApp(api, undefined, false);
const b = await buildApp(api, undefined, false);
const adminProbe = "/test/role/admin";
b.get(adminProbe, { preHandler: requireRole(api, "admin") }, async (_, reply) =>
  reply.code(204).send(),
);
const guarded = (token: string) =>
  b.inject({ url: adminProbe, headers: { authorization: "Bearer " + token } });
after(async () => {
  await Promise.all([a.close(), b.close()]);
  await Promise.all([api.end(), owner.end()]);
});

test("A1 concurrent normalized signup, role checks, hashing and session lifecycle", async () => {
  const user = registration();
  const responses = await Promise.all(
    [a, b].map((app, index) =>
      app.inject({
        method: "POST",
        url: spec.signup.path,
        remoteAddress: address(),
        payload: {
          ...user,
          email: index ? user.email.toUpperCase() : user.email,
        },
      }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409]);
  const { token, user: fan } = responses
    .find((r) => r.statusCode === 200)!
    .json();
  const saved = (
    await owner.query("SELECT password_hash FROM users WHERE id=$1", [fan.id])
  ).rows[0];
  assert.ok(saved.password_hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$"));
  const hash = createHash("sha256").update(token).digest();
  assert.equal(
    (await owner.query("SELECT 1 FROM sessions WHERE token_digest=$1", [hash]))
      .rowCount,
    1,
  );
  assert.equal((await b.inject(adminProbe)).statusCode, 401);
  assert.equal((await guarded("forged")).statusCode, 401);
  assert.equal((await guarded(token)).statusCode, 403);
  await owner.query("UPDATE users SET role='admin' WHERE id=$1", [fan.id]);
  assert.equal((await guarded(token)).statusCode, 204);
  await owner.query("UPDATE users SET role='fan' WHERE id=$1", [fan.id]);
  assert.equal((await guarded(token)).statusCode, 403);
  await owner.query("UPDATE users SET disabled=true WHERE id=$1", [fan.id]);
  assert.equal((await guarded(token)).statusCode, 401);
  await owner.query("UPDATE users SET disabled=false WHERE id=$1", [fan.id]);
  const logged = await b.inject({
    method: "POST",
    url: spec.login.path,
    payload: { email: user.email, password: user.password },
  });
  assert.equal(logged.statusCode, 200);
  await owner.query(
    `UPDATE sessions SET created_at=now()-interval '14 hours',
    expires_at=now()-interval '1 hour' WHERE token_digest=$1`,
    [hash],
  );
  assert.equal((await guarded(token)).statusCode, 401);
  const headers = { authorization: "Bearer " + logged.json().token };
  const logout = () =>
    a.inject({ method: "POST", url: "/api/auth/logout", headers });
  assert.equal((await logout()).statusCode, 200);
  assert.equal((await logout()).statusCode, 401);
});

test("A1 private admin login resolves its role from the database", async () => {
  const { email, password } = JSON.parse(secret("PROVISION_USERS_FILE")).find(
    (u: { role: string }) => u.role === "admin",
  );
  const response = await a.inject({
    method: "POST",
    url: spec.login.path,
    payload: { email, password },
  });
  assert.equal(response.statusCode, 200);
  assert.equal((await guarded(response.json().token)).statusCode, 204);
});

test("conflicting administrator credentials roll back both new fans", async () => {
  const admin = JSON.parse(secret("PROVISION_USERS_FILE")).find(
    (user: { role: string }) => user.role === "admin",
  );
  const fans = [registration(), registration()].map((user) => ({
    ...user,
    role: "fan",
  }));
  const accounts = [
    ...fans,
    { ...registration(), role: "admin", email: admin.email },
  ];
  const path = ".local/provision-" + randomUUID() + ".json";
  await writeFile(path, JSON.stringify(accounts), { flag: "wx", mode: 0o600 });
  try {
    await assert.rejects(
      promisify(execFile)(process.execPath, ["scripts/provision-users.ts"], {
        env: { ...process.env, PROVISION_USERS_FILE: path },
      }),
      { code: 1, stderr: /Provisioning failed/ },
    );
    const rows = await api.query("SELECT id FROM users WHERE email=ANY($1)", [
      fans.map((user) => user.email),
    ]);
    assert.equal(rows.rowCount, 0);
  } finally {
    await unlink(path);
  }
});

test("A1 indistinguishable failed logins and shared account limit", async () => {
  const person = registration();
  const login = (email: string) =>
    a.inject({
      method: "POST",
      url: spec.login.path,
      remoteAddress: address(),
      payload: { email, password: person.password },
    });
  const unknown = await login(person.email);
  const known = registration();
  const created = await a.inject({
    method: "POST",
    url: spec.signup.path,
    remoteAddress: address(),
    payload: known,
  });
  assert.equal(created.statusCode, 200);
  const fan = await login(known.email);
  assert.equal(unknown.statusCode, 401);
  assert.equal(fan.statusCode, 401);
  assert.deepEqual(unknown.json(), fan.json());
  for (let i = 0; i < 9; i++)
    assert.equal((await login(person.email)).statusCode, 401);
  const denied = await b.inject({
    method: "POST",
    url: spec.login.path,
    remoteAddress: address(),
    payload: { email: person.email, password: person.password },
  });
  assert.equal(denied.statusCode, 429);
  assert.ok(Number(denied.headers["retry-after"]) > 0);
});
