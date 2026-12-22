import type { Pool } from "pg";
import type { Ball, Update } from "../../../shared/events.ts";
import { HttpError } from "../middleware/errors.ts";
import { serialize, serializeUpdate } from "../modules/match/serialize.ts";

export function cursor(value: unknown, fallback = 0) {
  if (value === undefined) return fallback;
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new HttpError(
      400,
      "BAD_CURSOR",
      "Expected a nonnegative integer cursor.",
    );
  return Number(value);
}

export type Stream = "balls" | "updates";
export function position(frame: Ball | Update) {
  return frame.type === "ball" ? frame.seq : frame.rev;
}

export function replayReader(pool: Pool) {
  let historyReaders = 0;
  return async function batch(
    id: string,
    stream: Stream,
    after: number,
    head: number,
  ) {
    const bulk = head - after > 8;
    if (bulk && historyReaders >= 4)
      throw new HttpError(503, "BUSY", "Replay busy. Please retry.", 1);
    if (bulk) historyReaders++;
    try {
      const upper = Math.min(head, after + 256);
      const sql =
        stream === "balls"
          ? "SELECT * FROM balls WHERE match_id=$1 AND seq>$2 AND seq<=$3 ORDER BY seq"
          : "SELECT * FROM match_updates WHERE match_id=$1 AND rev>$2 AND rev<=$3 ORDER BY rev";
      const transform = stream === "balls" ? serialize : serializeUpdate;
      const { rows } = await pool.query(sql, [id, after, upper]);
      const frames: (Ball | Update)[] = rows.map((r) => transform(r));
      for (let i = 0; i < upper - after; i++) {
        const next = after + i + 1;
        if (!frames[i] || position(frames[i]!) !== next) {
          const exact = (await pool.query(sql, [id, next - 1, next])).rows[0];
          if (!exact) throw new Error("Missing committed record");
          frames.splice(i, 0, transform(exact));
        }
      }
      return frames;
    } finally {
      if (bulk) historyReaders--;
    }
  };
}

export async function* ballStream(
  read: ReturnType<typeof replayReader>,
  id: string,
  since: number,
  head: number,
  signal: AbortSignal,
) {
  let at = since;
  yield '{"balls":[';
  while (at < head && !signal.aborted) {
    const frames = await read(id, "balls", at, head);
    yield (at === since ? "" : ",") +
      frames.map((f) => JSON.stringify(f)).join(",");
    at += frames.length;
  }
  if (!signal.aborted) yield "]}";
}
