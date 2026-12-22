import { createClient } from "redis";
import type { Heads, Notify } from "../../../shared/events.ts";
import { redisSettings } from "../config/env.ts";

type Wake = (head: Heads, committedAt: number) => void;

export function redisBridge(
  warn: (message: string) => void,
  receive?: Wake,
  reconcile?: () => void,
) {
  const { prefix, url } = redisSettings();
  const channel = prefix + ":heads";
  const publisher = createClient({
    url,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 256,
    socket: { connectTimeout: 1500 },
  });
  const subscriber = receive ? publisher.duplicate() : undefined;
  let lastError = 0;
  const report = () => {
    if (Date.now() - lastError > 10000) {
      lastError = Date.now();
      warn("Redis notice unavailable, polling durable heads");
    }
  };
  publisher.on("error", report);
  subscriber?.on("error", report).on("ready", () => reconcile?.());
  function message(raw: string) {
    try {
      const h = JSON.parse(raw);
      if (
        typeof h.matchId === "string" &&
        Number.isSafeInteger(h.lastSeq) &&
        h.lastSeq >= 0 &&
        Number.isSafeInteger(h.lastRev) &&
        h.lastRev >= 0 &&
        Number.isSafeInteger(h.committedAt)
      )
        receive?.(h, h.committedAt);
    } catch {
      report();
    }
  }
  async function start() {
    const connecting = Promise.all([
      publisher.connect(),
      subscriber?.connect().then(() => subscriber.subscribe(channel, message)),
    ]);
    await Promise.race([
      connecting.catch(report),
      new Promise<void>((resolve) => setTimeout(resolve, 2000).unref()),
    ]);
    if (!publisher.isReady || (subscriber && !subscriber.isReady)) report();
  }
  const notify: Notify = (head) => {
    if (!publisher.isReady) return;
    void publisher
      .publish(channel, JSON.stringify({ ...head, committedAt: Date.now() }))
      .catch(report);
  };
  function close() {
    if (publisher.isOpen) publisher.destroy();
    if (subscriber?.isOpen) subscriber.destroy();
  }
  return { start, notify, close };
}
