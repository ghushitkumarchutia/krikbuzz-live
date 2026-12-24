import type { Pool, PoolClient } from "pg";
import type {
  Card,
  Delivery,
  Match,
  Snapshot,
} from "../../../../shared/contract.ts";
import { transaction } from "../../database/postgres.ts";
import { HttpError } from "../../middleware/errors.ts";
import { recentMessages } from "../chat/messages.ts";
import { leaderboard } from "../predictions/leaderboard.ts";
import { scoreboard } from "./scoring.ts";
import { heads, serialize } from "./serialize.ts";

export async function readHead(db: Pool | PoolClient, id: string) {
  const { rows } = await db.query(
    "SELECT id,last_seq,last_rev FROM matches WHERE id=$1",
    [id],
  );
  if (!rows.length)
    throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
  return heads(rows[0]);
}

export async function list(
  db: Pool | PoolClient,
  id?: string,
): Promise<Match[]> {
  const { rows } = await db.query(
    `SELECT m.*, i.batting_team,i.target,i.runs,i.wickets,i.legal_balls,
    o.innings AS open_innings,o.over_no,clock_timestamp() AS stamp
    FROM matches m JOIN innings i ON m.id=i.match_id AND i.innings=m.current_innings
    JOIN overs o ON m.id=o.match_id AND o.state='open'
    WHERE ($1::text IS NULL OR m.id=$1) AND (m.scheduled OR $1 IS NOT NULL) ORDER BY m.id`,
    [id],
  );
  return rows.map((r) => ({
    id: r.id,
    teams: [r.team_a, r.team_b],
    status: "live",
    lastSeq: heads(r).lastSeq,
    lastRev: heads(r).lastRev,
    innings: r.current_innings,
    battingTeam: r.batting_team,
    target: r.target,
    score: scoreboard({
      runs: r.runs,
      wickets: r.wickets,
      legalBalls: r.legal_balls,
      status: "active",
    }),
    predictionTarget: { innings: r.open_innings, over: r.over_no },
    serverTimeMs: r.stamp.getTime(),
  }));
}

export async function history(
  db: Pool | PoolClient,
  id: string,
  before?: number,
): Promise<Delivery[]> {
  const { rows } = await db.query(
    `SELECT b.*, c.line, j.state AS job FROM
    (SELECT * FROM balls WHERE match_id=$1 AND ($2::bigint IS NULL OR seq<$2)
      ORDER BY seq DESC LIMIT 60) b
    LEFT JOIN commentaries c ON c.match_id=b.match_id AND c.ball_seq=b.seq
    LEFT JOIN jobs j ON j.match_id=b.match_id AND j.kind='commentary' AND j.source_key=b.seq::text
    ORDER BY b.seq`,
    [id, before],
  );
  return rows.map((row) => ({
    ...serialize(row),
    commentary: row.line,
    commentaryStatus: row.line
      ? "ready"
      : row.job === "parked"
        ? "failed"
        : "pending",
  }));
}

async function card(client: PoolClient, id: string, n: number): Promise<Card> {
  const {
    rows: [r],
  } = await client.query(
    `SELECT i.*,s.summary,s.highlights,j.state AS job,b.score->>'result' AS result
    FROM innings i LEFT JOIN balls b ON b.match_id=i.match_id AND b.seq=i.last_seq
    LEFT JOIN summaries s ON s.match_id=i.match_id AND s.innings=i.innings
    LEFT JOIN jobs j ON j.match_id=i.match_id AND j.kind='summary' AND j.source_key=i.innings::text
    WHERE i.match_id=$1 AND i.innings=$2`,
    [id, n],
  );
  const { rows: players } = await client.query(
    `SELECT p.player_id AS id,p.name,
    coalesce(sum(b.bat_runs),0)::int AS runs, coalesce(bool_or(b.wicket),false) AS out
    FROM players p LEFT JOIN balls b ON p.player_id=b.batter_id AND p.match_id=b.match_id AND b.innings=$2
    WHERE p.match_id=$1 AND p.team=$3 GROUP BY p.match_id,p.player_id ORDER BY p.batting_order`,
    [id, n, r.batting_team],
  );
  return {
    innings: n,
    recap: r.summary
      ? { innings: n, summary: r.summary, highlights: r.highlights }
      : null,
    summaryFailed: r.job === "parked",
    battingTeam: r.batting_team,
    target: r.target,
    extras: r.extras,
    result: r.result,
    score: scoreboard({
      runs: r.runs,
      wickets: r.wickets,
      legalBalls: r.legal_balls,
      status: r.status,
    }),
    players,
  };
}

export function state(pool: Pool, id: string): Promise<Snapshot> {
  return transaction(pool, async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const match = (await list(client, id))[0];
    if (!match) throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
    return {
      ...match,
      current: await card(client, id, match.innings),
      previous:
        match.innings > 1 ? await card(client, id, match.innings - 1) : null,
      roster: (
        await client.query(
          "SELECT player_id AS id,name,team FROM players WHERE match_id=$1 ORDER BY player_id",
          [id],
        )
      ).rows,
      balls: await history(client, id),
      leaderboard: await leaderboard(client, id),
      chat: await recentMessages(client, id),
    };
  });
}
