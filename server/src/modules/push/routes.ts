import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { requireRole } from "../auth/roles.ts";
import { reserve } from "../../middleware/limits.ts";
import { HttpError } from "../../middleware/errors.ts";
import { params, type MatchParams } from "../../middleware/validation.ts";
import { readHead } from "../match/reads.ts";
import {
  pushSettings,
  register,
  validateDevice,
  destination,
  type Device,
} from "./subscriptions.ts";

export function pushRoutes(app: FastifyInstance, pool: Pool) {
  const config = pushSettings();
  const path = "/api/matches/:id/push-subscriptions";
  const fan = requireRole(pool, "fan");
  app.get("/api/push-config", async () => ({
    publicKey: config?.publicKey ?? null,
  }));
  app.post<MatchParams & { Body: Device }>(
    path,
    {
      schema: {
        params,
        body: {
          type: "object",
          required: ["endpoint", "keys"],
          additionalProperties: false,
          properties: {
            endpoint: { type: "string", maxLength: 2048 },
            keys: {
              type: "object",
              additionalProperties: false,
              required: ["auth", "p256dh"],
              properties: {
                auth: { type: "string", maxLength: 22 },
                p256dh: { type: "string", maxLength: 87 },
              },
            },
          },
        },
      },
    },
    async (req) => {
      const { user } = await fan(req);
      await reserve(pool, "push", user.id, 12, 60);
      await readHead(pool, req.params.id);
      if (!config)
        throw new HttpError(503, "PUSH_DISABLED", "Wicket alerts unavailable.");
      const url = validateDevice(req.body, config.origins);
      try {
        await destination(url, AbortSignal.timeout(3000));
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(
          503,
          "PUSH_UNAVAILABLE",
          "Cannot verify this device. Retry later.",
        );
      }
      return register(pool, req.params.id, user.id, req.body);
    },
  );
  app.delete<{ Params: { id: string; subscriptionId: string } }>(
    path + "/:subscriptionId",
    {
      schema: {
        params: {
          ...params,
          required: ["id", "subscriptionId"],
          properties: {
            ...params.properties,
            subscriptionId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (req) => {
      const { user } = await fan(req);
      const { id, subscriptionId } = req.params;
      const result = await pool.query(
        "UPDATE push_subscriptions SET enabled=false WHERE match_id=$1 AND id=$2 AND user_id=$3",
        [id, subscriptionId, user.id],
      );
      if (!result.rowCount)
        throw new HttpError(
          404,
          "MISSING_SUBSCRIPTION",
          "Subscription not found.",
        );
      return { subscriptionId };
    },
  );
}
