import type { PoolClient } from "pg";
import type { Update } from "../../../shared/events.ts";
import { counter } from "../modules/match/serialize.ts";

export async function appendUpdate(
  client: PoolClient,
  matchId: string,
  source: string,
  event:
    | Pick<Extract<Update, { type: "leaderboard" }>, "type" | "payload">
    | Pick<Extract<Update, { type: "summary" }>, "type" | "payload">
    | Pick<Extract<Update, { type: "commentary" }>, "type" | "payload">,
) {
  const { rows } = await client.query(
    "SELECT publish_revision($1,$2,$3,$4) AS rev",
    [matchId, event.type, source, event.payload],
  );
  return counter(rows[0].rev);
}
