import { buildApp } from "./app.ts";
import { config } from "./config/env.ts";
import { database } from "./database/postgres.ts";

const settings = config();
const pool = database();
const app = await buildApp(pool, settings);
const cleanup = setInterval(async () => {
  try {
    await pool.query("DELETE FROM sessions WHERE expires_at <= now()");
    await pool.query("DELETE FROM rate_windows WHERE expires_at <= now()");
  } catch {
    app.log.warn("Expired session cleanup failed");
  }
}, 60000).unref();

app.addHook("onClose", async () => {
  clearInterval(cleanup);
  await pool.end();
});
for (const event of ["SIGTERM", "SIGINT"]) {
  process.once(event, () => void app.close());
}
try {
  await app.listen({ port: settings.port, host: settings.host });
} catch {
  app.log.error("API startup failed");
  await app.close();
  process.exitCode = 1;
}
