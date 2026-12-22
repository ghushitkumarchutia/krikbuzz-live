import type { PoolClient } from "pg";
import type { Target } from "../../../../shared/events.ts";
import { appendUpdate } from "../../realtime/updates.ts";
import { buckets, pointsFor } from "./targets.ts";

export async function settle(
  client: PoolClient,
  id: string,
  target: Target,
  runs: number | null,
) {
  const key = [id, target.innings, target.over];
  if (runs === null) {
    await client.query(
      `UPDATE predictions SET state='void'
      WHERE match_id=$1 AND innings=$2 AND over_no=$3 AND state='pending'`,
      key,
    );
  } else {
    await client.query(
      `WITH changed AS (
      UPDATE predictions SET state='scored',points=($4::smallint[])[array_position($5::text[],bucket)]
      WHERE match_id=$1 AND innings=$2 AND over_no=$3 AND state='pending'
      RETURNING user_id, points)
      INSERT INTO standings(match_id,user_id,points)
      SELECT $1,user_id,points FROM changed ORDER BY user_id
      ON CONFLICT(match_id,user_id) DO UPDATE SET points=standings.points+excluded.points`,
      [...key, buckets.map((bucket) => pointsFor(bucket, runs)), buckets],
    );
  }
  const source = target.innings + "-" + target.over;
  const prior = await client.query(
    `SELECT rev FROM match_updates
    WHERE match_id=$1 AND type='leaderboard' AND source_key=$2`,
    [id, source],
  );
  if (prior.rowCount) return Number(prior.rows[0].rev);
  return appendUpdate(client, id, source, {
    type: "leaderboard",
    payload: target,
  });
}
