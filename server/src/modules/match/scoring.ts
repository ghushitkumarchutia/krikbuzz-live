export type Outcome = 0 | 1 | 2 | 3 | 4 | 6 | "bowled" | "wide" | "no-ball";
export type Score = {
  innings: number;
  target: number | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  striker: number;
  nonStriker: number;
  nextBatter: number;
  overRuns: number;
  attempts: number;
  status: "active" | "closed";
};

export function startInnings(
  innings: number,
  target: number | null = null,
): Score {
  if (
    !Number.isSafeInteger(innings) ||
    innings < 1 ||
    (innings % 2 === 0) !== (target !== null) ||
    (target !== null && (!Number.isSafeInteger(target) || target <= 0))
  ) {
    throw new RangeError("Invalid innings or target");
  }
  return {
    innings,
    target,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    striker: 1,
    nonStriker: 2,
    nextBatter: 3,
    overRuns: 0,
    attempts: 0,
    status: "active",
  };
}

export function scoreboard(
  score: Pick<Score, "runs" | "wickets" | "legalBalls" | "status">,
) {
  const { runs, wickets, legalBalls, status } = score;
  const overs = Math.floor(legalBalls / 6) + "." + (legalBalls % 6);
  const runRate = legalBalls ? (6 * runs) / legalBalls : null;
  return { runs, wickets, legalBalls, overs, runRate, status };
}

export function predictionTarget(score: Score) {
  const over =
    Math.floor(score.legalBalls / 6) + 1 + Number(score.attempts > 0);
  if (score.status === "closed" || over > 5)
    return { innings: score.innings + 1, over: 1 };
  return { innings: score.innings, over };
}

export function scoreDelivery(before: Score, outcome: Outcome) {
  if (before.status !== "active") throw new Error("Innings closed");
  if (![0, 1, 2, 3, 4, 6, "bowled", "wide", "no-ball"].includes(outcome)) {
    throw new RangeError("Invalid delivery");
  }
  const batRuns = typeof outcome === "number" ? outcome : 0;
  const legal = outcome !== "wide" && outcome !== "no-ball";
  const extras = legal ? 0 : 1;
  const wicket = outcome === "bowled";
  const runs = batRuns + extras;
  const score = { ...before };
  const over = Math.floor(before.legalBalls / 6) + 1;
  const delivery = before.attempts + 1;
  score.runs += runs;
  score.wickets += Number(wicket);
  score.legalBalls += Number(legal);
  score.extras += extras;
  const overRuns = before.overRuns + runs;
  const completed = legal && score.legalBalls % 6 === 0;
  const chased = score.target !== null && score.runs >= score.target;
  const closed = score.legalBalls === 30 || score.wickets === 10 || chased;

  score.attempts = completed ? 0 : delivery;
  score.overRuns = completed ? 0 : overRuns;
  if (closed) {
    score.status = "closed";
  } else {
    if (wicket) score.striker = score.nextBatter++;
    if ((batRuns % 2 === 1) !== completed) {
      const previous = score.striker;
      score.striker = score.nonStriker;
      score.nonStriker = previous;
    }
  }

  const result =
    !closed || score.target === null
      ? null
      : chased
        ? "chase-won"
        : score.runs === score.target - 1
          ? "tie"
          : "defended";
  return {
    score,
    result,
    overRuns,
    locksOver: delivery === 1,
    overState: completed ? "completed" : closed ? "partial" : "started",
    nextTarget: predictionTarget(score),
    ball: {
      innings: before.innings,
      over,
      delivery,
      batterSlot: before.striker,
      kind: typeof outcome === "number" ? "runs" : outcome,
      batRuns,
      extras,
      runs,
      legal,
      wicket,
    },
  };
}
