import { createECDH, createHash, ECDH } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { Pool } from "pg";
import { secret } from "../../config/env.ts";
import { HttpError } from "../../middleware/errors.ts";

const services = new Map([
  ["https://fcm.googleapis.com", "/fcm/send/"],
  ["https://updates.push.services.mozilla.com", "/wpush/v2/"],
  ["https://web.push.apple.com", "/"],
]);

export function pushSettings() {
  const subject = process.env.VAPID_SUBJECT;
  if (!subject) return null;
  const origins = (process.env.PUSH_ORIGINS || "")
    .split(",")
    .map((s) => s.trim());
  const publicKey =
    process.env.VAPID_PUBLIC_KEY || secret("VAPID_PUBLIC_KEY_FILE");
  if (
    !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject) ||
    !origins.every((origin) => services.has(origin)) ||
    !validKey(publicKey)
  )
    throw new Error("Invalid push configuration");
  return { publicKey, subject, origins };
}
export function signingSettings() {
  const settings = pushSettings();
  if (!settings) return null;
  const privateKey = secret("VAPID_PRIVATE_KEY_FILE");
  const key = createECDH("prime256v1");
  key.setPrivateKey(Buffer.from(privateKey, "base64url"));
  if (key.getPublicKey().toString("base64url") !== settings.publicKey)
    throw new Error("VAPID key mismatch");
  return { ...settings, privateKey };
}
export type Device = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};
function validKey(key: string) {
  try {
    const bytes = Buffer.from(key, "base64url");
    return (
      bytes.length === 65 &&
      bytes[0] === 4 &&
      ECDH.convertKey(bytes, "prime256v1").toString("base64url") === key
    );
  } catch {
    return false;
  }
}
const blocked = new BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(ip, bits);
blocked.addSubnet("2001::", 23, "ipv6");
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("3fff::", 20, "ipv6");
export function publicAddress(address: string) {
  return isIP(address) === 4
    ? !blocked.check(address)
    : isIP(address) === 6 &&
        /^[23]/.test(address) &&
        !blocked.check(address, "ipv6");
}
export function validateDevice(device: Device, origins: string[]) {
  const invalid = new HttpError(
    400,
    "INVALID_DEVICE",
    "Invalid push subscription.",
  );
  const {
    endpoint,
    keys: { auth, p256dh },
  } = device;
  if (!URL.canParse(endpoint)) throw invalid;
  const url = new URL(endpoint);
  const prefix = services.get(url.origin);
  const bytes = Buffer.from(auth, "base64url");
  if (
    !prefix ||
    !origins.includes(url.origin) ||
    endpoint !== url.origin + url.pathname ||
    !url.pathname.startsWith(prefix) ||
    !/^[\w:=-]+$/.test(url.pathname.slice(prefix.length)) ||
    bytes.length !== 16 ||
    bytes.toString("base64url") !== auth ||
    !validKey(p256dh)
  )
    throw invalid;
  return url;
}
export async function destination(url: URL, signal: AbortSignal) {
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true }),
    new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(new Error("DNS timeout")), {
        once: true,
      }),
    ),
  ]);
  if (
    !addresses.length ||
    !addresses.every((row) => publicAddress(row.address))
  )
    throw new HttpError(400, "INVALID_DEVICE", "Invalid push destination.");
  return addresses[0]!;
}
export async function register(
  pool: Pool,
  match: string,
  user: string,
  device: Device,
) {
  const { endpoint, keys } = device;
  const digest = createHash("sha256").update(endpoint).digest();
  const { rows } = await pool.query(
    `INSERT INTO push_subscriptions AS s(match_id,user_id,fingerprint,endpoint,p256dh,auth)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(match_id,fingerprint) DO UPDATE
 SET enabled=true,created_at=CASE WHEN s.enabled THEN s.created_at ELSE clock_timestamp() END,p256dh=$5,auth=$6
 WHERE s.user_id=excluded.user_id RETURNING id`,
    [match, user, digest, endpoint, keys.p256dh, keys.auth],
  );
  if (!rows.length)
    throw new HttpError(
      409,
      "DEVICE_OWNED",
      "This browser belongs to another account. Use a separate browser profile.",
    );
  return { subscriptionId: rows[0].id as string };
}
