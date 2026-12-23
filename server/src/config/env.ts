import { readFileSync } from "node:fs";

export function secret(key: string) {
  const path =
    process.env[key] ??
    (key === "WORKER_DATABASE_URL_FILE" && process.env.NODE_ENV !== "production"
      ? ".local/worker-url"
      : undefined);
  if (!path) throw new Error("Missing file setting: " + key);
  const value = readFileSync(path, "utf8").trim();
  if (!value) throw new Error("Empty secret for " + key);
  return value;
}

function integer(key: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error("Invalid " + key);
  return value;
}

export function redisSettings() {
  const prefix = process.env.REDIS_PREFIX ?? "krikbuzz";
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(prefix))
    throw new Error("Invalid Redis prefix");
  return { prefix, url: secret("REDIS_URL_FILE") };
}

export function interactiveSettings() {
  const enabled = process.env.INTERACTIVE_AI_ENABLED ?? "false";
  const model = process.env.OPENAI_TEXT_MODEL ?? "gpt-6-luna";
  if (!["true", "false"].includes(enabled) || model !== "gpt-6-luna")
    throw new Error("Invalid interactive AI configuration");
  return {
    model,
    key: enabled === "true" ? secret("OPENAI_API_KEY_FILE") : null,
  };
}

export function workerSettings() {
  const enabled = process.env.COMMENTARY_ENABLED ?? "false";
  const model = process.env.OPENAI_TEXT_MODEL ?? "gpt-6-luna";
  if (!["true", "false"].includes(enabled) || model !== "gpt-6-luna")
    throw new Error("Invalid worker configuration");
  return {
    leaseMs: integer("JOB_LEASE_MS", 30000, 30000, 30000),
    key: enabled === "true" ? secret("OPENAI_API_KEY_FILE") : null,
    model,
  };
}

export function config() {
  const mode = process.env.NODE_ENV ?? "development";
  const port = Number(process.env.PORT ?? "3000");
  const origin = process.env.PUBLIC_ORIGIN ?? "";
  const url = new URL(origin);
  const level = process.env.LOG_LEVEL ?? "info";
  if (!["development", "production", "test"].includes(mode))
    throw new Error("Invalid environment");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid port");
  if (!["info", "debug", "warn", "error"].includes(level))
    throw new Error("Invalid log level");
  if (
    origin !== url.origin ||
    !["http:", "https:"].includes(url.protocol) ||
    (mode === "production" && url.protocol !== "https:")
  )
    throw new Error("Invalid PUBLIC_ORIGIN");
  return {
    host: process.env.HOST ?? "127.0.0.1",
    port,
    interval: integer("DEMO_INTERVAL_MS", 2400, 1000, 2400),
    pollMs: integer("HEAD_POLL_MS", 200, 50, 200),
    origin,
    level,
    trustProxy:
      process.env.TRUST_PROXY === "true"
        ? (_address: string, hop: number) => hop === 0
        : (false as const),
    instance: process.env.INSTANCE_ID ?? "local",
    release: process.env.RELEASE_SHA ?? "local",
  };
}
