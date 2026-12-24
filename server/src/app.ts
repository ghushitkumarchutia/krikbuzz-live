import { voiceRoutes } from "./modules/voice/routes.ts";
import { pushRoutes } from "./modules/push/routes.ts";
import type { Notify } from "../../shared/events.ts";
import { matchRoutes } from "./modules/match/routes.ts";
import { predictionRoutes } from "./modules/predictions/routes.ts";
import Fastify, { LogController } from "fastify";
import type { Pool } from "pg";
import type { HealthResponse } from "../../shared/contract.ts";
import { askRoutes } from "./modules/ai/routes.ts";
import { chatRoutes } from "./modules/chat/routes.ts";
import { interactive, type Respond } from "./modules/ai/provider.ts";
import { config, interactiveSettings } from "./config/env.ts";
import { registerErrors } from "./middleware/errors.ts";
import { registerRequestChecks } from "./middleware/validation.ts";
import { authRoutes } from "./modules/auth/routes.ts";
import {
  loggerOptions,
  registerRequestLogging,
} from "./observability/logging.ts";

export async function buildApp(
  pool: Pool,
  settings = config(),
  logging = true,
  notify?: Notify,
  transport?: Respond,
) {
  const app = Fastify({
    logger: logging && loggerOptions(settings),
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: settings.trustProxy,
    bodyLimit: 16 * 1024,
    requestTimeout: 10000,
    connectionTimeout: 15000,
    ajv: {
      customOptions: {
        coerceTypes: false,
        removeAdditional: false,
        useDefaults: false,
      },
    },
  });
  registerErrors(app);
  registerRequestChecks(app, settings.origin, settings.instance);
  registerRequestLogging(app);

  app.get<{ Reply: HealthResponse }>("/api/health", async () => ({
    status: "ok" as const,
  }));
  app.get("/readyz", async (_, reply) => {
    const result =
      await pool.query(`SELECT EXISTS(SELECT FROM matches WHERE id = 'demo')
      AND EXISTS(SELECT FROM schema_migrations WHERE version='006_push.sql') AS ready`);
    if (!result.rows[0].ready) return reply.status(503).send();
    return { status: "ready" };
  });
  await authRoutes(app, pool);
  matchRoutes(app, pool, settings.interval, notify);
  predictionRoutes(app, pool);
  pushRoutes(app, pool);
  const { key, model } = interactiveSettings();
  const respond = transport ?? interactive(key, model);
  chatRoutes(app, pool, respond, notify);
  askRoutes(app, pool, respond);
  await app.register(async (scope) => voiceRoutes(scope, pool, key));
  return app;
}
