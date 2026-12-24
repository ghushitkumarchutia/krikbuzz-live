import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import spec from "../fixtures/contract.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { fixture, localDatabase, registration, address } from "../support.ts";
import { database } from "../../server/src/database/postgres.ts";
import { secret } from "../../server/src/config/env.ts";
import { buildApp } from "../../server/src/app.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { claim } from "../../server/src/workers/jobs.ts";
import {
  validateDevice,
  register,
  publicAddress,
} from "../../server/src/modules/push/subscriptions.ts";
import {
  expand,
  encrypted,
  dispatchPush,
} from "../../server/src/modules/push/send.ts";

const origin = "https://fcm.googleapis.com";
const signing = {
  ...generateVAPIDKeys(),
  subject: "mailto:test@example.invalid",
  origins: [origin],
};
const device = {
  endpoint: origin + "/fcm/send/test",
  keys: {
    p256dh: generateVAPIDKeys().publicKey,
    auth: randomBytes(16).toString("base64url"),
  },
};
test("B1 reject unsafe destinations, encrypt payload and sign with VAPID", () => {
  for (const address of [
    "127.0.0.1",
    "169.254.169.254",
    "10.0.0.1",
    "192.168.1.1",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "fe80::1",
    "2001:db8::1",
  ])
    assert.equal(publicAddress(address), false);
  assert.ok(publicAddress("8.8.8.8"));
  assert.ok(validateDevice(device, [origin]));
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/x",
    origin + ":9999/fcm/send/x",
    origin + "/other",
    origin + "@localhost/fcm/send/x",
    origin + "/fcm/send/x?q",
    "https://127.0.0.1/fcm/send/x",
  ])
    assert.throws(() => validateDevice({ ...device, endpoint }, [origin]));
  assert.throws(() =>
    validateDevice({ ...device, keys: { ...device.keys, auth: "bad" } }, [
      origin,
    ]),
  );
  const details = encrypted(device, "public wicket", signing, 55);
  assert.equal(details.headers.TTL, 55);
  assert.equal(details.headers["Content-Encoding"], "aes128gcm");
  assert.ok(String(details.headers.Authorization).startsWith("vapid "));
  assert.ok(!details.body.includes("public wicket"));
});
test("B1 eligibility, duplicate fanout, opt-out, lease retry and expiry", async (t) => {
  assert.equal(
    new URL(secret("WORKER_DATABASE_URL_FILE")).host,
    "127.0.0.1:55432",
  );
  const owner = localDatabase(true),
    api = localDatabase(),
    worker = database(false, 4, "WORKER_DATABASE_URL_FILE");
  const { id, remove } = await fixture(owner);
  process.env.VAPID_PUBLIC_KEY = signing.publicKey;
  process.env.VAPID_SUBJECT = signing.subject;
  process.env.PUSH_ORIGINS = origin;
  const app = await buildApp(api, undefined, false);
  t.after(async () => {
    await app.close();
    await remove();
    await Promise.all([owner.end(), api.end(), worker.end()]);
  });
  const fan = async () =>
    (
      await app.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: registration(),
        remoteAddress: address(),
      })
    ).json();
  const a = await fan(),
    b = await fan();
  const url = spec.push.path.replace(":id", id);
  const lookup = t.mock.method(dns, "lookup", async () => [
    { address: "127.0.0.1", family: 4 },
  ]);
  syncBuiltinESMExports();
  t.after(() => {
    lookup.mock.restore();
    syncBuiltinESMExports();
  });
  assert.deepEqual((await app.inject("/api/push-config")).json(), {
    publicKey: signing.publicKey,
  });
  assert.equal(
    (await app.inject({ method: "POST", url, payload: device })).statusCode,
    401,
  );
  const subscribe = () =>
    app.inject({
      url,
      method: "POST",
      payload: device,
      headers: { authorization: "Bearer " + a.token },
    });
  assert.equal((await subscribe()).statusCode, 400);
  lookup.mock.mockImplementation(async () => [
    { address: "8.8.8.8", family: 4 },
  ]);
  const success = await subscribe();
  assert.equal(success.statusCode, 200);
  const sub = success.json();
  assert.deepEqual(Object.keys(sub), [spec.push.envelope]);
  assert.deepEqual(await register(api, id, a.user.id, device), sub);
  await assert.rejects(register(api, id, b.user.id, device), { status: 409 });
  await assert.rejects(api.query("SELECT endpoint FROM push_subscriptions"), {
    code: "42501",
  });
  const revoke = async (token: string) =>
    (
      await app.inject({
        method: "DELETE",
        url: url + "/" + sub.subscriptionId,
        headers: { authorization: "Bearer " + token },
      })
    ).statusCode;
  assert.equal(await revoke(b.token), 404);
  await simulate(api, id, { outcome: "bowled" });
  await register(api, id, b.user.id, {
    ...device,
    endpoint: device.endpoint + "2",
  });
  assert.equal(await expand(worker, id), 1);
  assert.equal(await expand(worker, id), 0);
  const next = async () => (await claim(worker, 1, 30000, id, "push"))[0]!;
  const job = await next();
  await dispatchPush(
    worker,
    job,
    signing,
    async (_d, body, _k, _expiry, active) => {
      assert.equal(JSON.parse(body).seq, 1);
      assert.ok(await active());
      return { status: 429, wait: 2500 };
    },
  );
  assert.equal(
    (
      await owner.query(
        "SELECT state FROM jobs WHERE id=$1 AND available_at>now()+interval '2 seconds'",
        [job.id],
      )
    ).rows[0].state,
    "pending",
  );
  assert.equal(await revoke(a.token), 200);
  await owner.query("UPDATE jobs SET available_at=now() WHERE id=$1", [job.id]);
  await dispatchPush(worker, await next(), signing, async () => assert.fail());
  await simulate(api, id, { outcome: "bowled" });
  assert.equal(await expand(worker, id), 1);
  await dispatchPush(worker, await next(), signing, async () => ({
    status: 410,
  }));
  assert.equal(
    (
      await api.query(
        "SELECT FROM push_subscriptions WHERE match_id=$1 AND enabled",
        [id],
      )
    ).rowCount,
    0,
  );
});
