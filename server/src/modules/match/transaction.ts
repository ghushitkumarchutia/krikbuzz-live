import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import { transaction } from "../../database/postgres.ts";
import { HttpError } from "../../middleware/errors.ts";

type LockedMatch = {
  innings: number;
  lastSeq: number;
  lastRev: number;
  dueAt: Date;
};

export async function withLockedMatch<T>(
  pool: Pool,
  id: string,
  work: (client: PoolClient, match: LockedMatch) => Promise<T>,
) {
  async function attempt(client: PoolClient) {
    await client.query("SET LOCAL lock_timeout = '100ms'");
    const { rows } = await client.query(
      `SELECT current_innings, last_seq, last_rev, next_due_at
      FROM matches WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
    const lastSeq = Number(row.last_seq);
    const lastRev = Number(row.last_rev);
    if (!Number.isSafeInteger(lastSeq) || !Number.isSafeInteger(lastRev)) {
      throw new RangeError("Invalid match cursor");
    }
    return work(client, {
      innings: row.current_innings,
      lastSeq,
      lastRev,
      dueAt: row.next_due_at,
    });
  }

  return retryTransaction(pool, attempt);
}

export async function retryTransaction<T>(
  pool: Pool,
  attempt: (client: PoolClient) => Promise<T>,
) {
  for (let retry = 0; ; retry++) {
    try {
      return await transaction(pool, attempt);
    } catch (error) {
      if (
        retry >= 2 ||
        !(error instanceof Error) ||
        !("code" in error) ||
        (error.code !== "40001" && error.code !== "40P01")
      ) {
        throw error;
      }
      await delay(randomInt(10, 31) * (retry + 1));
    }
  }
}
