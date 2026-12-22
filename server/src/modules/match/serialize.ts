import type { QueryResultRow } from "pg";
import type { Ball, Heads, Update } from "../../../../shared/events.ts";

export function counter(raw: unknown) {
  const value = Number(raw);
  if (raw == null || !Number.isSafeInteger(value) || value < 0)
    throw new RangeError("Invalid database counter");
  return value;
}

export function heads(row: QueryResultRow): Heads {
  return {
    matchId: row.id,
    lastSeq: counter(row.last_seq),
    lastRev: counter(row.last_rev),
  };
}

export function serialize(row: QueryResultRow): Ball {
  return {
    type: "ball",
    matchId: row.match_id,
    seq: counter(row.seq),
    innings: row.innings,
    over: row.over_no,
    delivery: row.delivery,
    legal: row.legal,
    kind: row.kind,
    batterId: row.batter_id,
    bowlerId: row.bowler_id,
    batRuns: row.bat_runs,
    extras: row.extras,
    runs: row.runs,
    wicket: row.wicket,
    generatedAtMs: row.generated_at.getTime(),
    score: row.score,
    predictionTarget: row.prediction_target,
  };
}

export function serializeUpdate(row: QueryResultRow): Update {
  return {
    matchId: row.match_id,
    type: row.type,
    rev: counter(row.rev),
    throughSeq: counter(row.through_seq),
    payload: row.payload,
  };
}
