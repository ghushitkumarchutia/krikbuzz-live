import { test } from "node:test";
import assert from "node:assert/strict";
import deliveries from "../fixtures/deliveries.json" with { type: "json" };
import {
  predictionTarget,
  scoreboard,
  scoreDelivery,
  startInnings,
  type Outcome,
} from "../../server/src/modules/match/scoring.ts";
import {
  bucketFor,
  buckets,
  pointsFor,
} from "../../server/src/modules/predictions/targets.ts";

test("D1 eight attempts, legal-ball notation, rate and batting order", () => {
  let state = startInnings(1);
  for (const [
    outcome,
    runs,
    wickets,
    legal,
    overs,
    rate,
    striker,
    partner,
  ] of deliveries) {
    const event = scoreDelivery(Object.freeze(state), outcome as Outcome);
    state = event.score;
    const card = scoreboard(state);
    assert.deepEqual(
      [
        card.runs,
        card.wickets,
        card.legalBalls,
        card.overs,
        card.runRate === null ? null : Number(card.runRate.toFixed(2)),
        state.striker,
        state.nonStriker,
      ],
      [runs, wickets, legal, overs, rate, striker, partner],
    );
    if (event.overState === "completed") {
      assert.equal(event.ball.delivery, 8);
      assert.equal(bucketFor(event.overRuns), "6–10");
    }
  }
});

test("D1 a wide or no-ball locks the over even at 0.0. A sixth-ball wicket replaces then swaps", () => {
  for (const extra of ["wide", "no-ball"] as const) {
    const event = scoreDelivery(startInnings(1), extra);
    assert.equal(event.locksOver, true);
    assert.equal(event.score.legalBalls, 0);
    assert.deepEqual(event.nextTarget, { innings: 1, over: 2 });
    assert.equal(scoreDelivery(event.score, extra).locksOver, false);
  }
  const five = { ...startInnings(1), legalBalls: 5, attempts: 5 };
  const wicket = scoreDelivery(five, "bowled");
  assert.deepEqual([wicket.score.striker, wicket.score.nonStriker], [2, 3]);
  const odd = scoreDelivery(five, 3);
  assert.deepEqual([odd.score.striker, odd.score.nonStriker], [1, 2]);
  assert.deepEqual(predictionTarget(odd.score), { innings: 1, over: 2 });
});

test("D1 winning extra, all-out, tie, defence, final ball and new innings boundary", () => {
  const chase = scoreDelivery(startInnings(2, 1), "wide");
  assert.equal(chase.result, "chase-won");
  assert.equal(chase.overState, "partial");
  assert.deepEqual(chase.nextTarget, { innings: 3, over: 1 });
  assert.throws(() => scoreDelivery(chase.score, 0));
  let state = startInnings(1);
  for (let i = 0; i < 10; i++) state = scoreDelivery(state, "bowled").score;
  assert.equal(state.wickets, 10);
  assert.equal(state.status, "closed");
  assert.equal(state.nextBatter, 12);
  const last = { ...startInnings(2, 7), legalBalls: 29, attempts: 5 };
  assert.deepEqual(predictionTarget(last), { innings: 3, over: 1 });
  assert.equal(scoreDelivery(last, 6).result, "tie");
  assert.equal(scoreDelivery(last, 4).result, "defended");
  assert.equal(scoreDelivery(last, 6).overState, "completed");
  assert.equal(scoreboard(scoreDelivery(last, 0).score).overs, "5.0");
  assert.throws(() => startInnings(2));
  assert.throws(() => scoreDelivery(startInnings(1), 5 as Outcome));
});

test("D1 independent ledger for 10,000 delivery attempts, including strike and credited runs", () => {
  const outcomes: Outcome[] = [0, 1, 2, 3, 4, 6, "wide", "no-ball", "bowled"];
  let seed = 341;
  let attempts = 0;
  let target = 0;
  for (let innings = 1; attempts < 10000; innings++) {
    let state = startInnings(innings, innings % 2 ? null : target);
    const ends = [1, 2];
    const credits = new Map<number, number>();
    let legal = 0,
      extras = 0,
      wickets = 0,
      total = 0;
    while (attempts < 10000) {
      seed = (seed * 16807) % 2147483647;
      const outcome = outcomes[seed % outcomes.length]!;
      const { score, ball } = scoreDelivery(state, outcome);
      attempts++;
      assert.equal(ball.batterSlot, ends[0]);
      if (outcome === "wide" || outcome === "no-ball") {
        extras++;
        total++;
      } else {
        legal++;
        if (outcome === "bowled") wickets++;
        else {
          credits.set(ends[0]!, (credits.get(ends[0]!) ?? 0) + outcome);
          total += outcome;
          if (outcome % 2) ends.reverse();
        }
      }
      const end =
        legal === 30 ||
        wickets === 10 ||
        (innings % 2 === 0 && total >= target);
      const card = scoreboard(score);
      assert.deepEqual(
        [
          score.runs,
          score.extras,
          score.wickets,
          score.legalBalls,
          score.status,
          card.runRate,
        ],
        [
          total,
          extras,
          wickets,
          legal,
          end ? "closed" : "active",
          legal === 0 ? null : (total * 6) / legal,
        ],
      );
      assert.equal(
        [...credits.values()].reduce((sum, n) => sum + n, extras),
        total,
      );
      if (end) {
        if (innings % 2) target = total + 1;
        break;
      }
      if (outcome === "bowled") ends[0] = wickets + 2;
      if (outcome !== "wide" && outcome !== "no-ball" && legal % 6 === 0)
        ends.reverse();
      assert.deepEqual([score.striker, score.nonStriker], ends);
      state = score;
    }
  }
});

test("M4 invariant for exact bucket boundaries and nine score combinations", () => {
  assert.deepEqual([0, 5, 6, 10, 11, 50].map(bucketFor), [
    "0–5",
    "0–5",
    "6–10",
    "6–10",
    "11+",
    "11+",
  ]);
  assert.deepEqual(
    buckets.map((pick) => [0, 6, 11].map((n) => pointsFor(pick, n))),
    [
      [10, 3, 0],
      [3, 10, 3],
      [0, 3, 10],
    ],
  );
  assert.throws(() => bucketFor(-1));
});
