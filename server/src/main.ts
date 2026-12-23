import { buildApp } from "./app.ts";
import { config } from "./config/env.ts";
import { database } from "./database/postgres.ts";
import { startScheduler } from "./modules/match/scheduler.ts";
import { counters } from "./observability/metrics.ts";
import { redisBridge } from "./realtime/redis.ts";
import { rooms } from "./realtime/rooms.ts";
import { upgrades } from "./realtime/upgrade.ts";

const settings = config();
const pool = database();
const ticks = database(false, 1);
const metrics = counters();
const warn = (message: string) => app.log.warn(message);
const hub = rooms(pool, metrics, warn);
const bridge = redisBridge(warn, hub.notice, hub.poll);
const app = await buildApp(pool, settings, true, bridge.notify);
app.get("/internal/metrics", async () => ({
  instance: settings.instance,
  release: settings.release,
  ...metrics,
}));
const stopHub = upgrades(app.server, pool, settings, hub);
let stopTicks: () => void = () => {};
const cleanup = setInterval(async () => {
  try {
    await pool.query(
      "DELETE FROM chat_reservations WHERE expires_at <= clock_timestamp()",
    );
    await pool.query("DELETE FROM sessions WHERE expires_at <= now()");
    await pool.query("DELETE FROM rate_windows WHERE expires_at <= now()");
    await pool.query("DELETE FROM request_keys WHERE expires_at <= now()");
  } catch {
    warn("Expired session cleanup failed");
  }
}, 60000).unref();

app.addHook("preClose", async () => {
  clearInterval(cleanup);
  stopTicks();
  stopHub();
});
app.addHook("onClose", async () => {
  bridge.close();
  await Promise.all([pool.end(), ticks.end()]);
});
for (const event of ["SIGTERM", "SIGINT"]) {
  process.once(event, () => void app.close());
}
try {
  await bridge.start();
  await app.listen({ port: settings.port, host: settings.host });
  stopTicks = startScheduler(ticks, settings.interval, bridge.notify, warn);
} catch {
  app.log.error("API startup failed");
  await app.close();
  process.exitCode = 1;
}
