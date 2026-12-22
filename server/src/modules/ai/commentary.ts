import type { Pool } from "pg";
import type { Facts } from "./schemas.ts";

export async function facts(pool: Pool, id: string, seq: number) {
  const {
    rows: [ball],
  } = await pool.query<Facts>(
    `SELECT p.name AS batter,q.name AS bowler,
      b.kind,b.bat_runs AS "batRuns",b.extras,b.legal,b.wicket
    FROM balls b JOIN players p ON p.match_id=b.match_id AND p.player_id=b.batter_id
    JOIN players q ON q.match_id=b.match_id AND q.player_id=b.bowler_id
    WHERE b.match_id=$1 AND b.seq=$2`,
    [id, seq],
  );
  if (!ball) throw new Error("Source delivery missing");
  return ball;
}
