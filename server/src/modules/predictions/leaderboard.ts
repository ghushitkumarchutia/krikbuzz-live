import type { Pool, PoolClient } from "pg";
import type { Ranking } from "../../../../shared/contract.ts";
import { counter } from "../match/serialize.ts";

export async function leaderboard(
  conn: Pool | PoolClient,
  id: string,
): Promise<Ranking[]> {
  const { rows } = await conn.query(
    `SELECT rank() OVER (ORDER BY points DESC) AS rank,s.user_id,u.name,s.points
    FROM standings s JOIN users u ON u.id=s.user_id WHERE match_id=$1
    ORDER BY points DESC,user_id`,
    [id],
  );
  return rows.map((r) => ({
    rank: counter(r.rank),
    userId: r.user_id,
    name: r.name,
    points: counter(r.points),
  }));
}
