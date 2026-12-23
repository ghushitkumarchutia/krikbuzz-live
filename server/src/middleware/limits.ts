import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { HttpError } from "./errors.ts";

export async function reserve(
  pool: Pool | PoolClient,
  scope: string,
  value: string,
  limit: number,
  seconds: number,
) {
  const key = createHash("sha256").update(value).digest("hex");
  const { rows } = await pool.query<{
    hits: number;
    start: Date;
    retry: number;
  }>(
    `
    WITH period AS (SELECT date_bin($3 * interval '1 second', now(), timestamptz 'epoch') AS start)
    INSERT INTO rate_windows(scope,key,window_start,hits,expires_at)
    SELECT $1,$2,start,1,start + $3 * interval '1 second' FROM period
    ON CONFLICT (scope,key,window_start) DO UPDATE SET hits = least(rate_windows.hits + 1, $4)
    RETURNING hits, window_start AS start, ceil(extract(epoch FROM expires_at - now()))::int AS retry
  `,
    [scope, key, seconds, limit + 1],
  );
  const window = rows[0]!;
  if (window.hits > limit) {
    throw new HttpError(
      429,
      "RATE_LIMIT",
      "Too many attempts. Try again later.",
      window.retry,
    );
  }
  return async (client: PoolClient) => {
    await client.query(
      `MERGE INTO rate_windows USING (SELECT 1) AS success
      ON scope = $1 AND key = $2 AND window_start = $3
      WHEN MATCHED AND hits = 1 THEN DELETE
      WHEN MATCHED THEN UPDATE SET hits = hits - 1`,
      [scope, key, window.start],
    );
  };
}
