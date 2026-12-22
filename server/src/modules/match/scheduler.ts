import type { Pool } from "pg";
import type { Notify } from "../../../../shared/events.ts";
import { simulate } from "./simulate.ts";

export function startScheduler(
  pool: Pool,
  interval: number,
  notify: Notify,
  warn: (message: string) => void,
) {
  let stopped = false;
  let running = false;
  let lastWarning = 0;
  async function tick() {
    if (running || stopped) return;
    running = true;
    try {
      const due =
        await pool.query(`SELECT 1 FROM matches WHERE id='demo' AND scheduled
        AND next_due_at<=clock_timestamp()`);
      if (due.rowCount && !stopped)
        await simulate(pool, "demo", { scheduled: true, interval, notify });
    } catch {
      if (Date.now() - lastWarning > 3000) {
        warn("Delivery attempt failed, rechecking durable deadline");
        lastWarning = Date.now();
      }
    } finally {
      running = false;
    }
  }
  const timer = setInterval(tick, 100);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
