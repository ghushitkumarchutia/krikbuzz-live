import { database } from "../server/src/database/postgres.ts";
import { restoreMissing, requeue } from "../server/src/workers/jobs.ts";

const action = process.argv[2];
const review = action === "configuration" || action === "invalid_output";
if (!review && action !== "missing" && action !== "transient")
  throw new Error(
    "Specify missing, transient, configuration or invalid_output.",
  );
if (review && process.env.REVIEWED_COMMENTARY !== "yes")
  throw new Error("Review the provider failure before retrying parked work.");
const pool =
  action === "missing"
    ? database()
    : database(false, 1, "WORKER_DATABASE_URL_FILE");
try {
  const changed =
    action === "missing"
      ? await restoreMissing(pool, "demo")
      : (await requeue(pool, 25, action, "demo")).rowCount;
  console.log({ match: "demo", action, changed });
} finally {
  await pool.end();
}
