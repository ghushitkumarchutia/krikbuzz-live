import type { Pool } from "pg";
import { transaction } from "../../database/postgres.ts";
import { HttpError } from "../../middleware/errors.ts";
import { list } from "../match/reads.ts";
import type { QuestionPlan } from "./schemas.ts";

export type Player = { id: number; name: string };
export async function capture(pool: Pool, id: string) {
  return transaction(pool, async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const current = (await list(client, id))[0];
    if (!current)
      throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
    const { rows: roster } = await client.query<Player>(
      "SELECT player_id AS id,name FROM players WHERE match_id=$1 ORDER BY player_id",
      [id],
    );
    return { id, seq: current.lastSeq, innings: current.innings, roster };
  });
}
export type Snapshot = Awaited<ReturnType<typeof capture>>;
const runs = (n: number) => n + (n === 1 ? " run" : " runs");

export async function resolveFacts(
  pool: Pool,
  snapshot: Snapshot,
  plan: QuestionPlan,
) {
  const { id, seq, innings } = snapshot;
  const round = Math.ceil(innings / 2);
  const first = round * 2 - 1;
  const n =
    plan.scope === "first"
      ? first
      : plan.scope === "second"
        ? first + 1
        : plan.scope === "previous"
          ? innings - 1
          : innings;
  if (n < first || n > innings || !seq) return null;
  const from = plan.scope === "round" ? first : n;
  const label =
    "Round " +
    round +
    (plan.scope === "round"
      ? " · both teams"
      : " · innings " + (n - first + 1));
  const values = [id, from, n, seq];
  const fields: Record<string, string> = {};
  if (plan.intent === "leaders" || plan.intent === "batter") {
    const { rows } = await pool.query<{
      id: number;
      name: string;
      total: number;
    }>(
      `SELECT p.player_id AS id,p.name,sum(b.bat_runs)::int AS total
      FROM balls b JOIN players p ON p.match_id=b.match_id AND p.player_id=b.batter_id
      WHERE b.match_id=$1 AND b.innings BETWEEN $2 AND $3 AND b.seq<=$4
      GROUP BY p.player_id,p.name ORDER BY total DESC,p.player_id`,
      values,
    );
    const leader = rows[0];
    if (!leader) return null;
    if (plan.intent === "leaders") {
      fields.names = rows
        .filter((row) => row.total === leader.total)
        .map((row) => row.name)
        .join(", ");
      fields.runs = runs(leader.total);
    } else {
      const batter = rows.find((r) => r.id === plan.playerId);
      if (!batter) return null;
      fields.name = batter.name;
      fields.runs = runs(batter.total);
    }
  } else if (plan.intent === "over") {
    const {
      rows: [over],
    } = await pool.query(
      `SELECT over_no,sum(runs)::int AS total FROM balls
      WHERE match_id=$1 AND innings=$2 AND seq<=$3 AND ($4::int IS NULL OR over_no=$4)
      GROUP BY over_no HAVING count(*) FILTER(WHERE legal)=6 ORDER BY over_no DESC LIMIT 1`,
      [id, n, seq, plan.over],
    );
    if (!over) return null;
    fields.over = String(over.over_no);
    fields.runs = runs(over.total);
  } else {
    const {
      rows: [ball],
    } = await pool.query(
      `SELECT score,kind,runs FROM balls WHERE match_id=$1 AND innings=$2 AND seq<=$3 ORDER BY seq DESC LIMIT 1`,
      [id, n, seq],
    );
    if (!ball) return null;
    const score = ball.score;
    fields.team = score.battingTeam;
    switch (plan.intent) {
      case "score":
        fields.score = score.runs + " for " + score.wickets;
        break;
      case "wickets":
        fields.wickets =
          score.wickets + (score.wickets === 1 ? " wicket" : " wickets");
        break;
      case "overs":
        fields.overs =
          score.overs + (score.legalBalls === 6 ? " over" : " overs");
        break;
      case "rate":
        if (!score.legalBalls) return null;
        fields.rate =
          ((6 * score.runs) / score.legalBalls).toFixed(2) + " runs per over";
        break;
      case "last_ball":
        fields.outcome =
          ball.kind === "wide"
            ? "a wide, one extra"
            : ball.kind === "no-ball"
              ? "a no-ball, one extra"
              : ball.kind === "bowled"
                ? "a wicket, bowled"
                : ball.runs
                  ? runs(ball.runs)
                  : "a dot ball";
        break;
      case "target":
        if (score.target === null) return null;
        fields.target = runs(score.target);
        break;
      case "needed":
        if (score.target === null || score.status === "closed") return null;
        fields.needed = runs(score.target - score.runs);
        break;
      default:
        return null;
    }
  }
  return { label, fields, seq };
}
