import type { Pool } from "pg";
import { HttpError } from "../../middleware/errors.ts";
import { reserve } from "../../middleware/limits.ts";
import { command } from "../match/idempotency.ts";
import { retryTransaction } from "../match/transaction.ts";
import { readHead } from "../match/reads.ts";
import { findMessage } from "./messages.ts";

export async function admit(
  pool: Pool,
  match: string,
  actor: string,
  key: string | undefined,
  text: string,
) {
  return retryTransaction(pool, async (client) => {
    await client.query("SET LOCAL lock_timeout='500ms'");
    const locked = await client.query("SELECT lock_chat_fan($1) AS ok", [
      actor,
    ]);
    if (!locked.rows[0].ok)
      throw new HttpError(403, "FORBIDDEN", "Fan access required.");
    await readHead(client, match);
    const request = await command(client, actor, "chat/" + match, key, {
      text,
    });
    if (request.prior)
      return { prior: await findMessage(client, match, request.prior) };
    const values = [actor, match];
    await client.query(
      "DELETE FROM chat_reservations WHERE user_id=$1 AND match_id=$2 AND expires_at<=clock_timestamp()",
      values,
    );
    const {
      rows: [slots],
    } = await client.query(
      `WITH moment AS MATERIALIZED (SELECT clock_timestamp() AS t),
       occupied AS (
         SELECT accepted_at+interval '10 seconds' AS expiry, false AS busy
         FROM chat_messages,moment WHERE user_id=$1 AND match_id=$2 AND accepted_at>t-interval '10 seconds'
         UNION ALL
         SELECT expires_at,request_key=$3 FROM chat_reservations,moment
         WHERE user_id=$1 AND match_id=$2 AND expires_at>t)
       SELECT count(*)::int AS n,bool_or(busy) AS busy,
         greatest(1,ceil(extract(epoch FROM min(expiry)-(SELECT t FROM moment))))::int AS retry FROM occupied`,
      [...values, key],
    );
    if (slots.busy)
      throw new HttpError(409, "IN_PROGRESS", "This message is being checked.");
    if (slots.n >= 5)
      throw new HttpError(
        429,
        "RATE_LIMIT",
        "Five messages per ten seconds. Please wait.",
        slots.retry,
      );
    const refund = await reserve(client, "chat-failures", actor, 30, 60);
    const {
      rows: [ticket],
    } = await client.query<{ id: string }>(
      "INSERT INTO chat_reservations(user_id,match_id,request_key) VALUES($1,$2,$3) RETURNING id",
      [...values, key],
    );
    return { id: ticket!.id, refund };
  });
}

export async function release(pool: Pool, id: string) {
  await pool.query("DELETE FROM chat_reservations WHERE id=$1", [id]);
}
