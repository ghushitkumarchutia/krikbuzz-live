import { randomInt } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { Notify, Target } from "../../../../shared/events.ts";
import { settle } from "../predictions/settle.ts";
import { command } from "./idempotency.ts";
import {
  scoreboard,
  scoreDelivery,
  type Score,
  type Outcome,
} from "./scoring.ts";
import { counter, serialize } from "./serialize.ts";
import { withLockedMatch } from "./transaction.ts";

const outcomes: [number, Outcome][] = [
  [27, 0],
  [54, 1],
  [66, 2],
  [68, 3],
  [80, 4],
  [87, 6],
  [93, "bowled"],
  [97, "wide"],
  [100, "no-ball"],
];

export function draw(ticket = randomInt(100)): Outcome {
  return outcomes.find(([limit]) => ticket < limit)![1];
}

type Step = {
  scheduled?: boolean;
  admin?: { id: string; key?: string };
  interval?: number;
  notify?: Notify;
  outcome?: Outcome;
};

async function prepareNext(
  client: PoolClient,
  id: string,
  target: Target,
  finished: Score,
) {
  if (target.innings !== finished.innings) {
    const active = finished.status === "closed";
    const chase = target.innings % 2 === 0;
    await client.query(
      `INSERT INTO innings(match_id,innings,batting_team,target,striker,non_striker,status)
      SELECT m.id,$2,p.team,$3,p.player_id,q.player_id,$4 FROM matches m
      JOIN players p ON p.match_id=m.id AND p.team=CASE WHEN $5 THEN m.team_b ELSE m.team_a END AND p.batting_order=1
      JOIN players q ON q.match_id=m.id AND q.team=p.team AND q.batting_order=2
      WHERE m.id=$1
      ON CONFLICT(match_id,innings) DO UPDATE SET status=excluded.status,target=excluded.target
      WHERE innings.status='planned'`,
      [
        id,
        target.innings,
        active && chase ? finished.runs + 1 : null,
        active ? "active" : "planned",
        chase,
      ],
    );
  }
  await client.query(
    `INSERT INTO overs(match_id,innings,over_no,state)
    VALUES($1,$2,$3,'open') ON CONFLICT(match_id,innings,over_no) DO NOTHING`,
    [id, target.innings, target.over],
  );
}

export async function simulate(pool: Pool, id: string, step: Step = {}) {
  const result = await withLockedMatch(pool, id, async (client, match) => {
    const admin = step.admin;
    const retry =
      admin &&
      (await command(client, admin.id, "simulate/" + id, admin.key, {}));
    if (retry?.prior) {
      const prior = await client.query(
        "SELECT * FROM balls WHERE match_id=$1 AND seq=$2",
        [id, retry.prior],
      );
      return {
        ball: serialize(prior.rows[0]),
        lastRev: match.lastRev,
        replay: true,
      };
    }
    const {
      rows: [clock],
    } = await client.query(
      `SELECT clock_timestamp() AS stamp
      FROM matches WHERE id=$1 AND (NOT $2::boolean OR (scheduled AND next_due_at<=clock_timestamp()))`,
      [id, !!step.scheduled],
    );
    if (!clock) return null;
    const generated: Date = clock.stamp;
    const outcome = step.outcome ?? draw();
    const seq = counter(match.lastSeq + 1);
    const { innings } = match;
    const {
      rows: [row],
    } = await client.query(
      `SELECT i.*,p.batting_order AS on_slot,q.batting_order AS off_slot,
        o.runs AS over_runs,o.over_no,o.state,o.legal_balls AS over_legal,
        coalesce((SELECT b.delivery FROM balls b WHERE b.match_id=i.match_id AND b.seq=o.last_seq),0) AS attempts
      FROM innings i JOIN players p ON p.match_id=i.match_id AND p.player_id=i.striker
      JOIN players q ON q.match_id=i.match_id AND q.player_id=i.non_striker
      JOIN overs o ON o.match_id=i.match_id AND o.innings=i.innings AND o.over_no=i.legal_balls/6+1
      WHERE i.match_id=$1 AND i.innings=$2 AND i.status='active' FOR UPDATE OF i,o`,
      [id, innings],
    );
    if (!row || row.state !== (row.attempts ? "started" : "open"))
      throw new Error("Invalid active over");
    const before: Score = {
      innings,
      target: row.target,
      runs: row.runs,
      wickets: row.wickets,
      legalBalls: row.legal_balls,
      extras: row.extras,
      striker: row.on_slot,
      nonStriker: row.off_slot,
      nextBatter: row.next_batter,
      overRuns: row.over_runs,
      attempts: row.attempts,
      status: "active",
    };
    const { score, ball, overState, overRuns, nextTarget, result, locksOver } =
      scoreDelivery(before, outcome);
    const { rows: players } = await client.query(
      `SELECT player_id, batting_order, team, can_bowl FROM players
      WHERE match_id=$1 ORDER BY batting_order`,
      [id],
    );
    const batting = players.filter((p) => p.team === row.batting_team);
    const previous = (
      await client.query(
        "SELECT bowler_id FROM balls WHERE match_id=$1 AND seq=$2",
        [id, match.lastSeq],
      )
    ).rows[0];
    const choices = players.filter(
      (p) =>
        p.team !== row.batting_team &&
        p.can_bowl &&
        p.player_id !== previous?.bowler_id,
    );
    const bowler = locksOver
      ? choices[randomInt(choices.length)].player_id
      : previous.bowler_id;
    const stored = await client.query(
      `INSERT INTO balls
      (match_id,seq,innings,over_no,delivery,batter_id,bowler_id,kind,bat_runs,extras,runs,legal,
        wicket,generated_at,score,prediction_target,actor_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
      [
        id,
        seq,
        innings,
        ball.over,
        ball.delivery,
        row.striker,
        bowler,
        ball.kind,
        ball.batRuns,
        ball.extras,
        ball.runs,
        ball.legal,
        ball.wicket,
        generated,
        {
          ...scoreboard(score),
          battingTeam: row.batting_team,
          target: row.target,
          result,
        },
        nextTarget,
        admin?.id ?? null,
      ],
    );
    await client.query(
      `UPDATE innings SET runs=$3,wickets=$4,legal_balls=$5,extras=$6,striker=$7,
      non_striker=$8,next_batter=$9,status=$10,first_seq=coalesce(first_seq,$11),last_seq=$11
      WHERE match_id=$1 AND innings=$2`,
      [
        id,
        innings,
        score.runs,
        score.wickets,
        score.legalBalls,
        score.extras,
        batting[score.striker - 1].player_id,
        batting[score.nonStriker - 1].player_id,
        score.nextBatter,
        score.status,
        seq,
      ],
    );
    await client.query(
      `UPDATE overs SET state=$4,legal_balls=$5,runs=$6,first_seq=coalesce(first_seq,$7),last_seq=$7
      WHERE match_id=$1 AND innings=$2 AND over_no=$3`,
      [
        id,
        innings,
        ball.over,
        overState,
        row.over_legal + Number(ball.legal),
        overRuns,
        seq,
      ],
    );
    const closed = score.status === "closed";
    const voided = closed
      ? (
          await client.query(
            `UPDATE overs SET state='void'
      WHERE match_id=$1 AND innings=$2 AND state='open' RETURNING over_no`,
            [id, innings],
          )
        ).rows[0]
      : null;
    if (locksOver || closed) await prepareNext(client, id, nextTarget, score);
    await client.query("SELECT advance_delivery($1,$2,$3,$4)", [
      id,
      seq,
      closed ? innings + 1 : innings,
      new Date(generated.getTime() + (step.interval ?? 2400)),
    ]);
    let lastRev = match.lastRev;
    if (overState !== "started")
      lastRev = await settle(
        client,
        id,
        { innings, over: ball.over },
        overState === "completed" ? overRuns : null,
      );
    if (voided)
      lastRev = await settle(
        client,
        id,
        { innings, over: voided.over_no },
        null,
      );
    const kinds = ["commentary"];
    if (ball.wicket) kinds.push("wicket");
    if (closed) kinds.push("summary");
    await client.query(
      `INSERT INTO jobs(match_id,kind,source_key)
      SELECT $1,kind,CASE WHEN kind='summary' THEN $2 ELSE $3 END FROM unnest($4::text[]) AS kind`,
      [id, String(innings), String(seq), kinds],
    );
    await retry?.save?.(String(seq));
    return { ball: serialize(stored.rows[0]), lastRev, replay: false };
  });
  if (result && !result.replay)
    step.notify?.({
      matchId: id,
      lastSeq: result.ball.seq,
      lastRev: result.lastRev,
    });
  return result?.ball ?? null;
}
