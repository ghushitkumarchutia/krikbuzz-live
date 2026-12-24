import { database } from "../server/src/database/postgres.ts";
import {
  restoreMissing,
  restoreSummaries,
  requeue,
} from "../server/src/workers/jobs.ts";

const action = process.argv[2];
const kind = process.argv.includes("--summary") ? "summary" : "commentary";
const review = action === "configuration" || action === "invalid_output";
if (!review && action !== "missing" && action !== "transient")
  throw new Error(
    "Specify missing, transient, configuration or invalid_output.",
  );
if (review && process.env.REVIEWED_COMMENTARY !== "yes")
  throw new Error("Review the provider failure before retrying parked work.");
const pool =
  action === "missing" && kind === "commentary"
    ? database()
    : database(false, 1, "WORKER_DATABASE_URL_FILE");
try {
  const changed =
    action === "missing"
      ? await (kind === "summary" ? restoreSummaries : restoreMissing)(
          pool,
          "demo",
        )
      : (await requeue(pool, 25, action, "demo", kind)).rowCount;
  console.log({ match: "demo", kind, action, changed });
} finally {
  await pool.end();
}
