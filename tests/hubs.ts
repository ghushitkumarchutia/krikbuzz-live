import { setTimeout as wait } from "node:timers/promises";
import { WebSocket } from "ws";
import type { Pool } from "pg";
import { config } from "../server/src/config/env.ts";
import { buildApp } from "../server/src/app.ts";
import { rooms } from "../server/src/realtime/rooms.ts";
import { redisBridge } from "../server/src/realtime/redis.ts";
import { upgrades } from "../server/src/realtime/upgrade.ts";
import { counters } from "../server/src/observability/metrics.ts";
import type { Ball, Update } from "../shared/events.ts";

export async function launch(
  db: Pool,
  instance: string,
  respond?: Parameters<typeof buildApp>[4],
) {
  const settings = { ...config(), instance };
  const metrics = counters();
  const hub = rooms(db, metrics, () => {});
  const redis = redisBridge(() => {}, hub.notice, hub.poll);
  await redis.start();
  const app = await buildApp(db, settings, false, redis.notify, respond);
  const stop = upgrades(app.server, db, settings, hub);
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  return {
    app,
    base,
    url: base.replace("http:", "ws:") + "/ws?",
    redis,
    metrics,
    hub,
    async close() {
      stop();
      await app.close();
      redis.close();
    },
  };
}

export async function until(check: () => boolean, ms = 5000) {
  const deadline = performance.now() + ms;
  while (!check()) {
    if (performance.now() > deadline)
      throw new Error("Timed out waiting for observation");
    await wait(10);
  }
}

export function observe(url: string) {
  const frames: (Ball | Update)[] = [];
  const socket = new WebSocket(url);
  const client = { frames, socket, connection: "" };
  socket.on("error", () => {});
  socket.on("upgrade", (r) => {
    client.connection = String(r.headers["x-connection-id"]);
  });
  socket.on("message", (bytes, binary) => {
    if (binary) throw new Error("Expected text");
    frames.push(JSON.parse(bytes.toString()));
  });
  return client;
}
