import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { database } from "../server/src/database/postgres.ts";
import { seed } from "./seed.ts";

export async function migrate(pool: Pool) {
  const dir = "db/migrations/";
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(1012026)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = await client.query<{ version: string; checksum: string }>(
      "SELECT version, checksum FROM schema_migrations ORDER BY version",
    );
    if (applied.rowCount! > files.length)
      throw new Error("An applied migration is missing");
    for (const [i, file] of files.entries()) {
      if (!file.startsWith(String(i + 1).padStart(3, "0") + "_")) {
        throw new Error("Migration order error: " + file);
      }
      const sql = await readFile(dir + file, "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = applied.rows[i];
      if (previous) {
        if (file !== previous.version || previous.checksum !== checksum) {
          throw new Error("Applied migration differs: " + file);
        }
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)",
          [file, checksum],
        );
        await client.query("COMMIT");
        console.log("Applied", file);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    await client.query("GRANT UPDATE (next_due_at) ON matches TO krikbuzz_api");
    console.log("Verified", files.length, "migration checksums");
  } finally {
    client.release(true);
  }
}

if (import.meta.main) {
  const pool = database(true);
  try {
    await migrate(pool);
    if (process.argv.includes("--seed")) await seed(pool);
  } finally {
    await pool.end();
  }
}
