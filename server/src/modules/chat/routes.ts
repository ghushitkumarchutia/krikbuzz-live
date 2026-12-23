import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Notify } from "../../../../shared/events.ts";
import { HttpError } from "../../middleware/errors.ts";
import {
  keyOf,
  params,
  validateText,
  type MatchParams,
} from "../../middleware/validation.ts";
import { requireRole } from "../auth/roles.ts";
import { capacity, type Respond } from "../ai/provider.ts";
import { moderate } from "../ai/moderation.ts";
import { chatMessage } from "../match/schemas.ts";
import { admit, release } from "./admission.ts";
import { publish } from "./messages.ts";

export function chatRoutes(
  app: FastifyInstance,
  pool: Pool,
  respond: Respond,
  notify?: Notify,
) {
  const fan = requireRole(pool, "fan");
  const run = capacity("moderation");
  app.post<MatchParams & { Body: { text: string } }>(
    "/api/matches/:id/chat",
    {
      schema: {
        params,
        body: {
          type: "object",
          required: ["text"],
          additionalProperties: false,
          properties: {
            text: { type: "string", minLength: 1, maxLength: 500 },
          },
        },
        response: {
          200: {
            type: "object",
            additionalProperties: false,
            required: ["message"],
            properties: { message: chatMessage },
          },
        },
      },
    },
    async (req) => {
      const session = await fan(req);
      const { id } = req.params;
      const { text } = req.body;
      validateText(text);
      const key = keyOf(req);
      const ticket = await admit(pool, id, session.user.id, key, text);
      if (ticket.prior) return { message: ticket.prior };
      try {
        const allowed = await run(() => moderate(respond, text));
        if (!allowed)
          throw new HttpError(
            422,
            "MODERATION_BLOCKED",
            "Please keep the discussion respectful.",
          );
        const message = await publish(
          pool,
          id,
          session,
          key,
          text,
          ticket,
          notify,
        );
        return { message };
      } catch (error) {
        await release(pool, ticket.id).catch(() =>
          req.log.warn("Expired chat reservation will be reclaimed"),
        );
        throw error;
      }
    },
  );
}
