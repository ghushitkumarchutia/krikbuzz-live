import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { database } from "../server/src/database/postgres.ts";
import { seed } from "./seed.ts";

export async function migrate(pool: Pool) {
  const dir = "db/migrations/";
  const files = [
    "001_identity.sql",
    "002_match.sql",
    "003_predictions.sql",
    "004_updates_jobs.sql",
    "005_live.sql",
    "005_chat.sql",
    "006_push.sql",
  ];
  const found = (await readdir(dir)).filter((name) => name.endsWith(".sql"));
  if (
    found.length !== files.length ||
    !files.every((name) => found.includes(name))
  )
    throw new Error("Check the ordered migration list against db/migrations");
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(1012026)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = await client.query<{ version: string; checksum: string }>(
      "SELECT version, checksum FROM schema_migrations ORDER BY array_position($1::text[],version)",
      [files],
    );
    if (applied.rowCount! > files.length)
      throw new Error("An applied migration is missing");
    for (const [i, file] of files.entries()) {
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
    await client.query(
      "GRANT SELECT ON ALL TABLES IN SCHEMA public TO krikbuzz_backup",
    );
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
