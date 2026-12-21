import type { FastifyInstance } from "fastify";
import type { config } from "../config/env.ts";

export function loggerOptions(settings: ReturnType<typeof config>) {
  return {
    level: settings.level,
    base: { instance: settings.instance, release: settings.release },
    redact: ["req.headers.authorization", "password", "token", "body"],
  };
}

export function registerRequestLogging(app: FastifyInstance) {
  app.addHook("onResponse", async (req, reply) => {
    if (req.routeOptions.url === "/readyz") return;
    req.log.info(
      {
        method: req.method,
        route: req.routeOptions.url ?? "unknown",
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      "Request completed",
    );
  });
}
