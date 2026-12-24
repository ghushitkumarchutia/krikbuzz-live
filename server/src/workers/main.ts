import { signingSettings } from "../modules/push/subscriptions.ts";
import { expand, dispatchPush } from "../modules/push/send.ts";
import { setTimeout as sleep } from "node:timers/promises";
import { workerSettings } from "../config/env.ts";
import { database } from "../database/postgres.ts";
import { generate } from "../modules/ai/provider.ts";
import { redisBridge } from "../realtime/redis.ts";
import { claim, maintain, requeue, restoreSummaries } from "./jobs.ts";
import { dispatch } from "./dispatch.ts";

const { model, key, leaseMs } = workerSettings();
const signing = signingSettings();
const sending = new Set<Promise<void>>();
const pool = database(false, 4, "WORKER_DATABASE_URL_FILE");
const bridge = redisBridge(console.warn);
let stopping = false;
let blocked = false;
let retryAt = 0;
let probing = false;
let recap: Promise<void> | undefined;
let maintenance = 0;
const pending = new Set<Promise<void>>();
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    stopping = true;
  });
if (key) await bridge.start();
else
  console.info(
    "Commentary and summary dispatch disabled. Jobs remain durable.",
  );
try {
  while (!stopping) {
    try {
      if (signing && sending.size < 4) {
        await expand(pool);
        const batch = await claim(
          pool,
          4 - sending.size,
          leaseMs,
          undefined,
          "push",
        );
        for (const job of batch) {
          const task = dispatchPush(pool, job, signing)
            .catch(() => console.error("Push lease update failed"))
            .finally(() => sending.delete(task));
          sending.add(task);
        }
      }
      if (Date.now() >= maintenance) {
        maintenance = Date.now() + 15000;
        await maintain(pool);
        await restoreSummaries(pool, "demo");
        if (key && !blocked && !recap && retryAt <= Date.now())
          await requeue(pool, 1, "transient", undefined, "summary");
        if (key && !blocked && !pending.size && retryAt <= Date.now())
          await requeue(pool, 1);
      }
      if (key && !blocked && !recap && !probing && Date.now() >= retryAt) {
        const [job] = await claim(pool, 1, leaseMs, undefined, "summary");
        if (job)
          recap = dispatch(pool, job, bridge.notify, { key, model })
            .then((failure) => {
              if (failure?.code === "configuration") blocked = true;
              if (failure?.code === "transient")
                retryAt = Math.max(retryAt, Date.now() + failure.wait);
            })
            .catch(() => console.error("Summary lease update failed"))
            .finally(() => {
              recap = undefined;
            });
      }
      if (
        key &&
        !blocked &&
        Date.now() >= retryAt &&
        pending.size < (probing ? 1 : 4)
      ) {
        const jobs = await claim(
          pool,
          (probing ? 1 : 4) - pending.size,
          leaseMs,
        );
        for (const job of jobs) {
          const task = dispatch(pool, job, bridge.notify, (ball) =>
            generate(key, model, ball),
          )
            .then(async (failure) => {
              if (failure?.code === "configuration") {
                blocked = true;
                return;
              }
              if (failure?.code === "transient") {
                retryAt = Math.max(retryAt, Date.now() + failure.wait);
                probing = true;
              } else if (!failure && probing && Date.now() >= retryAt) {
                probing = false;
                await requeue(pool, 25);
              }
            })
            .catch(() => console.error("Commentary lease update failed"))
            .finally(() => pending.delete(task));
          pending.add(task);
        }
      }
    } catch {
      console.error("Worker storage unavailable");
      await sleep(1000);
    }
    await sleep(signing || (key && !blocked) ? 150 : 1000);
  }
} finally {
  await Promise.allSettled([...pending, ...sending, recap]);
  bridge.close();
  await pool.end();
}
