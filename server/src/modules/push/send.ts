import { request } from "node:https";
import type { Pool } from "pg";
import { generateRequestDetails } from "web-push";
import { transaction } from "../../database/postgres.ts";
import type { Job } from "../../workers/jobs.ts";
import {
  destination,
  validateDevice,
  type Device,
  type signingSettings,
} from "./subscriptions.ts";

type Signing = NonNullable<ReturnType<typeof signingSettings>>;
export async function expand(pool: Pool, match?: string) {
  return transaction(pool, async (client) => {
    const {
      rows: [job],
    } = await client.query(
      `SELECT id,match_id,source_key FROM jobs WHERE kind='wicket' AND state='pending'
     AND ($1::text IS NULL OR match_id=$1) ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [match],
    );
    if (!job) return 0;
    const result = await client.query(
      `INSERT INTO jobs(match_id,kind,source_key)
     SELECT b.match_id,'push',b.seq::text||':'||s.id FROM balls b JOIN push_subscriptions s ON s.match_id=b.match_id
     WHERE b.match_id=$1 AND b.seq=$2 AND b.wicket AND b.generated_at>now()-interval '60 seconds'
     AND s.enabled AND s.created_at<=b.generated_at AND NOT EXISTS(
       SELECT FROM jobs j WHERE j.match_id=b.match_id AND j.kind='push' AND j.source_key=b.seq::text||':'||s.id)
     LIMIT 100 ON CONFLICT DO NOTHING`,
      [job.match_id, job.source_key],
    );
    if (result.rowCount !== 100)
      await client.query("UPDATE jobs SET state='done' WHERE id=$1", [job.id]);
    return result.rowCount;
  });
}
export function encrypted(
  device: Device,
  body: string,
  keys: Signing,
  ttl: number,
) {
  return generateRequestDetails(device, body, {
    TTL: ttl,
    urgency: "high",
    vapidDetails: keys,
  });
}
async function deliver(
  device: Device,
  body: string,
  keys: Signing,
  expires: number,
  active: () => Promise<boolean>,
) {
  const url = validateDevice(device, keys.origins);
  const signal = AbortSignal.timeout(5000);
  const { address, family } = await destination(url, signal);
  if (!(await active())) return { status: 0 };
  const ttl = Math.min(60, Math.floor((expires - Date.now()) / 1000));
  if (ttl <= 0) return { status: 0 };
  const { headers, body: payload } = encrypted(device, body, keys, ttl);
  return new Promise<{ status: number; wait?: number }>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers,
        signal,
        agent: false,
        family,
        lookup: (_name, _opts, done) => done(null, address, family),
      },
      (res) => {
        const retry = res.headers["retry-after"];
        const wait = retry
          ? /^\d+$/.test(retry)
            ? Number(retry) * 1000
            : Date.parse(retry) - Date.now()
          : 0;
        resolve({ status: res.statusCode ?? 500, wait });
        res.destroy();
      },
    );
    req.once("error", reject);
    req.end(payload);
  });
}
export async function dispatchPush(
  pool: Pool,
  job: Job,
  keys: Signing,
  send = deliver,
) {
  const [seq, id] = job.source_key.split(":");
  const {
    rows: [r],
  } = await pool.query(
    `SELECT s.endpoint,s.p256dh,s.auth,b.generated_at,b.score,b.innings
    FROM balls b JOIN push_subscriptions s ON s.match_id=b.match_id
    WHERE b.match_id=$1 AND b.seq=$2 AND b.wicket AND s.id=$3 AND s.enabled AND s.created_at<=b.generated_at`,
    [job.match_id, seq, id],
  );
  const expires = r ? r.generated_at.getTime() + 60000 : 0;
  let status = 0,
    delay = 0;
  if (expires > Date.now()) {
    const payload = {
      matchId: job.match_id,
      seq: Number(seq),
      innings: r.innings,
      team: r.score.battingTeam,
      runs: r.score.runs,
      wickets: r.score.wickets,
      expires,
    };
    try {
      const result = await send(
        { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
        JSON.stringify(payload),
        keys,
        expires,
        async () => {
          const check = await pool.query(
            `SELECT FROM push_subscriptions s,jobs j WHERE s.id=$1 AND s.enabled
       AND s.created_at<=$2 AND j.id=$3 AND j.lease_token=$4 AND j.lease_expires_at>clock_timestamp()`,
            [id, r.generated_at, job.id, job.lease_token],
          );
          return !!check.rowCount;
        },
      );
      status = result.status;
      delay = result.wait || 0;
    } catch {
      status = 503;
    }
  }
  const retry = status === 429 || status === 408 || status >= 500;
  const wait =
    Math.max(delay, 1000 * 2 ** (job.attempts - 1)) +
    Math.floor(Math.random() * 300);
  const again = retry && job.attempts < 5 && Date.now() + wait < expires;
  await transaction(pool, async (client) => {
    const updated = await client.query(
      `UPDATE jobs SET state=$3,error_code=$4,lease_token=NULL,lease_expires_at=NULL,
     available_at=clock_timestamp()+$5*interval '1 millisecond' WHERE id=$1 AND lease_token=$2 AND lease_expires_at>clock_timestamp()`,
      [
        job.id,
        job.lease_token,
        again ? "pending" : "done",
        status >= 200 && status < 300
          ? null
          : status
            ? "push_" + status
            : "expired",
        again ? wait : 0,
      ],
    );
    if (updated.rowCount && (status === 404 || status === 410))
      await client.query(
        "UPDATE push_subscriptions SET enabled=false WHERE id=$1 AND created_at<=$2",
        [id, r.generated_at],
      );
  });
  console.info(
    JSON.stringify({ task: "push", match: job.match_id, seq, status, again }),
  );
}
