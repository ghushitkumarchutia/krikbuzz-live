import { readFileSync } from "node:fs";

export function secret(key: string) {
  const path = process.env[key];
  if (!path) throw new Error("Missing file setting: " + key);
  const value = readFileSync(path, "utf8").trim();
  if (!value) throw new Error("Empty secret for " + key);
  return value;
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
