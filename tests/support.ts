import { randomBytes, randomUUID } from "node:crypto";
import { secret } from "../server/src/config/env.ts";
import { database } from "../server/src/database/postgres.ts";

export function localDatabase(owner = false) {
  const url = new URL(
    secret(owner ? "MIGRATION_DATABASE_URL_FILE" : "DATABASE_URL_FILE"),
  );
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== "/krikbuzz" ||
    url.search ||
    process.env.NODE_ENV === "production"
  )
    throw new Error("Local test database required");
  return database(owner);
}

export function registration() {
  return {
    name: "Test Fan",
    email: randomUUID() + "@example.invalid",
    password: randomBytes(24).toString("hex"),
  };
}

export const address = () => "2001:db8::" + randomBytes(2).toString("hex");
