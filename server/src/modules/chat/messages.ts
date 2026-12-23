import type { Pool, PoolClient } from "pg";
import type { ChatMessage, Notify } from "../../../../shared/events.ts";
import { HttpError } from "../../middleware/errors.ts";
import { command } from "../match/idempotency.ts";
import { retryTransaction } from "../match/transaction.ts";

const query = `SELECT u.payload FROM chat_messages c JOIN match_updates u USING(match_id,rev)
  WHERE c.match_id=$1 AND u.type='chat'`;

export async function findMessage(
  client: PoolClient,
  match: string,
  id: string,
) {
  const { rows } = await client.query<{ payload: ChatMessage }>(
    query + " AND c.id=$2",
    [match, id],
  );
  if (!rows[0])
    throw new HttpError(
      503,
      "UNAVAILABLE",
      "Could not confirm the earlier message.",
    );
  return rows[0].payload;
}

export async function recentMessages(client: PoolClient, match: string) {
  const { rows } = await client.query<{ payload: ChatMessage }>(
    query + " ORDER BY c.rev DESC LIMIT 50",
    [match],
  );
  return rows.reverse().map((row) => row.payload);
}

export async function publish(
  pool: Pool,
  match: string,
  session: { user: { id: string }; tokenDigest: Buffer },
  key: string | undefined,
  text: string,
  ticket: { id: string; refund: (client: PoolClient) => Promise<void> },
  notify?: Notify,
) {
  const actor = session.user.id;
  const saved = await retryTransaction(pool, async (client) => {
    await client.query("SET LOCAL lock_timeout='500ms'");
    const { rows } = await client.query<{
      result: { message: ChatMessage; throughSeq: number } | null;
    }>("SELECT commit_chat($1,$2,$3,$4,$5) AS result", [
      match,
      actor,
      session.tokenDigest,
      ticket.id,
      text,
    ]);
    const result = rows[0]?.result;
    if (!result)
      throw new HttpError(401, "UNAUTHORIZED", "Please sign in again.");
    const request = await command(client, actor, "chat/" + match, key, {
      text,
    });
    if (!request.save)
      throw new HttpError(
        409,
        "CONFLICT",
        "This message has already been posted.",
      );
    await request.save(ticket.id);
    await ticket.refund(client);
    return result;
  });
  notify?.({
    matchId: match,
    lastSeq: saved.throughSeq,
    lastRev: saved.message.rev,
  });
  return saved.message;
}
