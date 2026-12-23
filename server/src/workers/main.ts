import { setTimeout as sleep } from "node:timers/promises";
import { workerSettings } from "../config/env.ts";
import { database } from "../database/postgres.ts";
import { generate } from "../modules/ai/provider.ts";
import { redisBridge } from "../realtime/redis.ts";
import { claim, maintain, requeue } from "./jobs.ts";
import { dispatch } from "./dispatch.ts";

const { model, key, leaseMs } = workerSettings();
const pool = database(false, 4, "WORKER_DATABASE_URL_FILE");
const bridge = redisBridge(console.warn);
let stopping = false;
let blocked = false;
let retryAt = 0;
let probing = false;
let maintenance = 0;
const pending = new Set<Promise<void>>();
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    stopping = true;
  });
if (key) await bridge.start();
else console.info("Commentary dispatch disabled. Jobs remain durable.");
try {
  while (!stopping) {
    try {
      if (Date.now() >= maintenance) {
        maintenance = Date.now() + 15000;
        await maintain(pool);
        if (key && !blocked && !pending.size && retryAt <= Date.now())
          await requeue(pool, 1);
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
    await sleep(key && !blocked ? 150 : 1000);
  }
} finally {
  await Promise.allSettled(pending);
  bridge.close();
  await pool.end();
}
