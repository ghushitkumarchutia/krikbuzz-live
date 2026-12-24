import type { Pool } from "pg";
import type { Notify } from "../../../shared/events.ts";
import { version } from "../modules/ai/prompts.ts";
import type { ProviderError } from "../modules/ai/provider.ts";
import { counter } from "../modules/match/serialize.ts";
import { withLockedMatch } from "../modules/match/transaction.ts";
import { appendUpdate } from "../realtime/updates.ts";

export type Job = {
  id: string;
  match_id: string;
  source_key: string;
  lease_token: string;
  attempts: number;
};

export async function claim(
  pool: Pool,
  free: number,
  leaseMs: number,
  onlyMatch?: string,
  kind: "commentary" | "summary" | "push" = "commentary",
) {
  if (!Number.isInteger(free) || free < 1 || free > 4)
    throw new RangeError("Invalid worker capacity");
  const { rows } = await pool.query<Job>(
    `WITH available AS (
    SELECT id FROM jobs WHERE kind=$4 AND ($3::text IS NULL OR match_id=$3)
      AND ((state='pending' AND available_at<=now()) OR (state='running' AND lease_expires_at<=now()))
      AND attempts<5 ORDER BY available_at,id LIMIT $1 FOR UPDATE SKIP LOCKED)
    UPDATE jobs j SET state='running',attempts=attempts+1,lease_token=gen_random_uuid(),
      lease_expires_at=clock_timestamp()+$2*interval '1 millisecond'
    FROM available a WHERE j.id=a.id RETURNING j.*`,
    [free, leaseMs, onlyMatch, kind],
  );
  return rows;
}

export async function complete(
  pool: Pool,
  job: Job,
  result:
    | { line: string; model: string }
    | Awaited<ReturnType<typeof import("../modules/ai/summary.ts").summarize>>,
  notify: Notify,
) {
  const id = job.match_id;
  const ballSeq = counter(job.source_key);
  const head = await withLockedMatch(pool, id, async (client, match) => {
    const done = await client.query(
      `UPDATE jobs SET state='done',lease_token=NULL,lease_expires_at=NULL,
        error_code=NULL,available_at=clock_timestamp()
      WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_expires_at>clock_timestamp()`,
      [job.id, job.lease_token],
    );
    if (!done.rowCount) return;
    if ("summary" in result) {
      const { summary, highlights, model } = result;
      const innings = ballSeq;
      const saved = await client.query(
        `INSERT INTO summaries(match_id,innings,summary,highlights,model,prompt_version)
        VALUES ($1,$2,$3,$4,$5,'innings-v1') ON CONFLICT DO NOTHING`,
        [id, innings, summary, JSON.stringify(highlights), model],
      );
      if (!saved.rowCount) return;
      const rev = await appendUpdate(client, id, job.source_key, {
        type: "summary",
        payload: { innings, summary, highlights },
      });
      return { matchId: id, lastSeq: match.lastSeq, lastRev: rev };
    }
    const saved = await client.query(
      `INSERT INTO commentaries(match_id,ball_seq,line,model,prompt_version)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [id, ballSeq, result.line, result.model, version],
    );
    if (!saved.rowCount) return;
    const rev = await appendUpdate(client, id, job.source_key, {
      type: "commentary",
      payload: { ballSeq, line: result.line },
    });
    return { matchId: id, lastSeq: match.lastSeq, lastRev: rev };
  });
  if (head) notify(head);
  return !!head;
}

export async function fail(pool: Pool, job: Job, error: ProviderError) {
  const park = job.attempts >= 5 || error.code === "configuration";
  const wait =
    Math.max(error.retryMs, park ? 60000 : 1000 * 2 ** (job.attempts - 1)) +
    Math.floor(Math.random() * 300);
  await pool.query(
    `UPDATE jobs SET state=$3,lease_token=NULL,lease_expires_at=NULL,
    available_at=clock_timestamp()+$4*interval '1 millisecond',error_code=$5
    WHERE id=$1 AND lease_token=$2 AND lease_expires_at>clock_timestamp()`,
    [job.id, job.lease_token, park ? "parked" : "pending", wait, error.code],
  );
  return { park, wait };
}

export async function maintain(pool: Pool) {
  await pool.query(`UPDATE jobs SET state='parked',error_code='transient',lease_token=NULL,lease_expires_at=NULL
    WHERE kind IN ('commentary','summary') AND state='running' AND attempts>=5 AND lease_expires_at<=now()`);
  await pool.query(`UPDATE jobs SET state='done',error_code='expired',lease_token=NULL,lease_expires_at=NULL
    WHERE kind='push' AND ((state='running' AND attempts>=5 AND lease_expires_at<=now()) OR
    (state='pending' AND available_at<now()-interval '60 seconds'))`);
  await pool.query(`UPDATE jobs SET state='done',error_code='expired'
    WHERE kind='wicket' AND state='pending' AND available_at<now()-interval '60 seconds'`);
  await pool.query(
    "DELETE FROM jobs WHERE state='done' AND available_at<now()-interval '7 days'",
  );
  const {
    rows: [row],
  } = await pool.query(`SELECT count(*)::int AS outstanding,
    count(*) FILTER (WHERE j.state='parked')::int AS parked,
    extract(epoch FROM now()-min(b.generated_at))::int AS age
    FROM jobs j JOIN balls b ON b.match_id=j.match_id AND b.seq=CASE WHEN j.kind='commentary' THEN j.source_key::bigint END
    WHERE j.kind='commentary' AND j.state<>'done'`);
  const {
    rows: [summary],
  } =
    await pool.query(`SELECT count(*)::int AS outstanding,count(*) FILTER(WHERE j.state='parked')::int AS parked,
  extract(epoch FROM now()-min(b.generated_at))::int AS age FROM jobs j JOIN innings i
  ON i.match_id=j.match_id AND j.source_key=i.innings::text JOIN balls b ON b.match_id=i.match_id AND b.seq=i.last_seq
  WHERE j.kind='summary' AND j.state<>'done'`);
  if (summary.parked || summary.age > 60)
    console.warn(JSON.stringify({ alert: "summary backlog", ...summary }));
  if (row.parked || row.age > 30)
    console.warn(JSON.stringify({ alert: "commentary backlog", ...row }));
}

export async function requeue(
  pool: Pool,
  limit: number,
  code = "transient",
  onlyMatch?: string,
  kind: "summary" | "commentary" = "commentary",
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError("Invalid retry batch");
  return pool.query(
    `WITH batch AS (SELECT id FROM jobs WHERE state='parked' AND kind=$4
    AND error_code=$2 AND available_at<=now() AND ($3::text IS NULL OR match_id=$3) ORDER BY available_at LIMIT $1 FOR UPDATE SKIP LOCKED)
    UPDATE jobs j SET state='pending',attempts=0,available_at=now(),error_code=NULL
    FROM batch WHERE j.id=batch.id`,
    [limit, code, onlyMatch, kind],
  );
}

export async function restoreMissing(pool: Pool, match: string) {
  const result = await pool.query(
    `INSERT INTO jobs(match_id,kind,source_key)
    SELECT b.match_id,'commentary',b.seq::text FROM balls b
    WHERE b.match_id=$1 AND NOT EXISTS (
      SELECT FROM commentaries c WHERE c.match_id=b.match_id AND c.ball_seq=b.seq)
    AND NOT EXISTS (
      SELECT FROM jobs j WHERE j.match_id=b.match_id AND j.kind='commentary' AND j.source_key=b.seq::text)
    ORDER BY b.seq LIMIT 100 ON CONFLICT DO NOTHING`,
    [match],
  );
  return result.rowCount;
}

export async function restoreSummaries(pool: Pool, match?: string) {
  const result = await pool.query(
    `INSERT INTO jobs(match_id,kind,source_key)
    SELECT i.match_id,'summary',i.innings::text FROM innings i
    WHERE i.status='closed' AND ($1::text IS NULL OR i.match_id=$1)
    AND NOT EXISTS(SELECT FROM summaries s WHERE s.match_id=i.match_id AND s.innings=i.innings)
    AND NOT EXISTS(SELECT FROM jobs j WHERE j.match_id=i.match_id AND j.kind='summary' AND j.source_key=i.innings::text)
    ORDER BY i.innings LIMIT 100 ON CONFLICT DO NOTHING`,
    [match],
  );
  return result.rowCount;
}
