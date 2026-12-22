import { Pool, type PoolClient } from "pg";
import { secret } from "../config/env.ts";

export function database(owner = false, max = owner ? 2 : 10, file?: string) {
  const pool = new Pool({
    connectionString: secret(
      file ?? (owner ? "MIGRATION_DATABASE_URL_FILE" : "DATABASE_URL_FILE"),
    ),
    max,
    connectionTimeoutMillis: owner ? 5000 : max === 10 ? 1500 : 500,
    statement_timeout: owner ? 30000 : 2000,
    idle_in_transaction_session_timeout: owner ? 30000 : 3000,
  });
  pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
  return pool;
}

export async function transaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
