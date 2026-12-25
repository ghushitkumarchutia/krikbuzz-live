import assert from "node:assert/strict";
import { database, transaction } from "../server/src/database/postgres.ts";
import { counter } from "../server/src/modules/match/serialize.ts";
import {
  scoreDelivery,
  startInnings,
  scoreboard,
} from "../server/src/modules/match/scoring.ts";

const pool = database();

try {
  await transaction(pool, async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    await client.query("SET LOCAL statement_timeout='60s'");
    const {
      rows: [head],
    } = await client.query(
      "SELECT last_seq,last_rev,current_innings FROM matches WHERE id='demo'",
    );
    const last = counter(head.last_seq);
    let score = startInnings(1);
    let after = 0,
      previous = 0,
      maxGap = 0,
      extras = 0,
      closed = 0;
    const batting = new Map<number, number>();
    const roster = (
      await client.query(
        "SELECT player_id,team,batting_order,can_bowl FROM players WHERE match_id='demo'",
      )
    ).rows;
    const player = (id: number) => roster.find((p) => p.player_id === id);
    let bowler = 0;
    while (after < last) {
      const { rows } = await client.query(
        `SELECT * FROM balls WHERE match_id='demo' AND seq>$1 AND seq<=$2 ORDER BY seq LIMIT 256`,
        [after, last],
      );
      assert.ok(rows.length);
      for (const row of rows) {
        assert.equal(counter(row.seq), ++after);
        const result = scoreDelivery(
          score,
          row.kind === "runs" ? row.bat_runs : row.kind,
        );
        const expected = result.ball;
        assert.equal(row.innings, score.innings);
        assert.equal(row.over_no, expected.over);
        assert.equal(row.delivery, expected.delivery);
        assert.equal(row.legal, expected.legal);
        assert.equal(row.wicket, expected.wicket);
        assert.equal(row.runs, expected.runs);
        assert.equal(row.extras, expected.extras);
        assert.equal(player(row.batter_id)?.batting_order, expected.batterSlot);
        assert.equal(player(row.batter_id)?.team, row.score.battingTeam);
        assert.notEqual(player(row.bowler_id)?.team, row.score.battingTeam);
        assert.ok(player(row.bowler_id)?.can_bowl);
        if (expected.delivery === 1) assert.notEqual(row.bowler_id, bowler);
        else assert.equal(row.bowler_id, bowler);
        bowler = row.bowler_id;
        const at = row.generated_at.getTime();
        if (previous) maxGap = Math.max(maxGap, at - previous);
        previous = at;
        batting.set(
          row.batter_id,
          (batting.get(row.batter_id) ?? 0) + row.bat_runs,
        );
        extras += row.extras;
        score = result.score;
        assert.equal(
          score.runs,
          [...batting.values()].reduce((n, r) => n + r, extras),
        );
        assert.deepEqual(row.prediction_target, result.nextTarget);
        assert.deepEqual(row.score, {
          ...scoreboard(score),
          battingTeam: row.score.battingTeam,
          target: score.target,
          result: result.result,
        });
        if (score.status === "closed") {
          score = startInnings(
            score.innings + 1,
            score.innings % 2 === 1 ? score.runs + 1 : null,
          );
          batting.clear();
          extras = 0;
          closed++;
        }
      }
    }
    assert.equal(score.innings, head.current_innings);
    const {
      rows: [active],
    } = await client.query(
      "SELECT * FROM innings WHERE match_id='demo' AND status='active'",
    );
    assert.deepEqual(
      [active.runs, active.wickets, active.legal_balls, active.extras],
      [score.runs, score.wickets, score.legalBalls, score.extras],
    );
    const {
      rows: [innings],
    } = await client.query(`WITH totals AS (
      SELECT innings, min(seq) AS first_seq, max(seq) AS last_seq, sum(runs) AS runs,
        sum(extras) AS extras, count(*) FILTER (WHERE legal) AS legal_balls,
        count(*) FILTER (WHERE wicket) AS wickets
      FROM balls WHERE match_id='demo' GROUP BY innings)
      SELECT count(*)::int AS closed, count(*) FILTER (WHERE
        (i.first_seq,i.last_seq,i.runs,i.extras,i.legal_balls,i.wickets)
        IS DISTINCT FROM (t.first_seq,t.last_seq,t.runs,t.extras,t.legal_balls,t.wickets)
      )::int AS mismatches
      FROM innings i LEFT JOIN totals t USING(innings)
      WHERE i.match_id='demo' AND i.status='closed'`);
    assert.equal(innings.closed, closed);
    assert.equal(
      innings.mismatches,
      0,
      "Closed innings disagree with deliveries",
    );
    const overs = await client.query(`WITH totals AS (
      SELECT innings,over_no,min(seq) AS first_seq,max(seq) AS last_seq,
        sum(runs) AS runs,count(*) FILTER (WHERE legal) AS legal_balls
      FROM balls WHERE match_id='demo' GROUP BY innings,over_no)
      SELECT innings,over_no FROM overs o LEFT JOIN totals t USING(innings,over_no)
      WHERE o.match_id='demo' AND
        (o.first_seq,o.last_seq,o.runs,o.legal_balls)
        IS DISTINCT FROM (t.first_seq,t.last_seq,coalesce(t.runs,0),coalesce(t.legal_balls,0))`);
    assert.equal(overs.rowCount, 0, "Over totals disagree with deliveries");
    const {
      rows: [picks],
    } = await client.query(`WITH results AS (
      SELECT p.state,p.points,
        CASE WHEN o.state='completed' THEN 'scored'
             WHEN o.state IN ('partial','void') THEN 'void' ELSE 'pending' END AS expected,
        CASE WHEN o.state='completed' THEN
          CASE abs((CASE p.bucket WHEN '0–5' THEN 1 WHEN '6–10' THEN 2 ELSE 3 END) -
                   (CASE WHEN o.runs<=5 THEN 1 WHEN o.runs<=10 THEN 2 ELSE 3 END))
            WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END END AS award
      FROM predictions p JOIN overs o USING(match_id,innings,over_no)
      WHERE p.match_id='demo')
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE (state,points) IS DISTINCT FROM (expected,award))::int AS mismatches
      FROM results`);
    assert.equal(picks.mismatches, 0, "Incorrect prediction settlement");
    const {
      rows: [work],
    } = await client.query(`SELECT
      count(*) FILTER(WHERE c.ball_seq IS NULL AND (j.source_key IS NULL OR j.state='done'))::int AS missing,
      count(c.ball_seq)::int AS verified, count(*) FILTER(WHERE j.state='parked')::int AS parked
      FROM balls b LEFT JOIN commentaries c ON b.match_id=c.match_id AND b.seq=c.ball_seq
      LEFT JOIN jobs j ON j.match_id=b.match_id AND j.kind='commentary' AND j.source_key=b.seq::text
      WHERE b.match_id='demo'`);
    const outstanding = await client.query(
      `SELECT b.seq,j.state FROM balls b LEFT JOIN commentaries c ON b.match_id=c.match_id AND b.seq=c.ball_seq
       LEFT JOIN jobs j ON j.match_id=b.match_id AND j.kind='commentary' AND j.source_key=b.seq::text
       WHERE b.match_id='demo' AND c.ball_seq IS NULL ORDER BY b.seq LIMIT 10`,
    );
    console.log({ unresolved: last - work.verified, oldest: outstanding.rows });
    assert.equal(work.missing, 0);
    const { rowCount } = await client.query(`WITH computed AS (
      SELECT match_id,user_id,sum(points) AS total FROM predictions WHERE state='scored' AND match_id='demo'
      GROUP BY match_id,user_id)
      SELECT * FROM computed FULL JOIN (SELECT * FROM standings WHERE match_id='demo') s USING(match_id,user_id)
      WHERE total IS DISTINCT FROM points`);
    assert.equal(rowCount, 0);
    const {
      rows: [updates],
    } =
      await client.query(`SELECT count(*)::int AS n,coalesce(max(rev),0) AS top
      FROM match_updates WHERE match_id='demo'`);
    assert.equal(updates.n, counter(head.last_rev));
    assert.equal(counter(updates.top), updates.n);
    const {
      rows: [recaps],
    } = await client.query(`SELECT count(s.innings)::int AS verified,
      count(*) FILTER(WHERE s.innings IS NULL AND (j.state IS NULL OR j.state='done'))::int AS missing,
      count(*) FILTER(WHERE j.state='parked')::int AS parked
      FROM innings i LEFT JOIN summaries s USING(match_id,innings)
      LEFT JOIN jobs j ON j.match_id=i.match_id AND j.kind='summary' AND j.source_key=i.innings::text
      WHERE i.match_id='demo' AND i.status='closed'`);
    assert.equal(recaps.missing, 0);
    if (process.argv.includes("--summaries"))
      assert.equal(recaps.verified, closed);
    console.log({
      summaries: recaps,
      lastSeq: last,
      lastRev: updates.n,
      closedInnings: closed,
      predictions: picks.total,
      maxGapMs: maxGap,
      commentary: work,
    });
    if (process.argv.includes("--cadence"))
      assert.ok(maxGap <= 3000 && closed >= 4);
    if (process.argv.includes("--commentary"))
      assert.equal(work.verified, last);
  });
} finally {
  await pool.end();
}
