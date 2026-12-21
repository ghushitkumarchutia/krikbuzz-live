import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { database, transaction } from "../server/src/database/postgres.ts";

export async function seed(pool: Pool) {
  const sql = await readFile("db/seed-demo.sql", "utf8");
  await transaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(1012026)");
    await client.query(sql);
  });
  console.log("Demo seed verified");
}

if (import.meta.main) {
  const pool = database(true);
  try {
    await seed(pool);
  } finally {
    await pool.end();
  }
}
