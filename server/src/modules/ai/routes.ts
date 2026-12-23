import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { reserve } from "../../middleware/limits.ts";
import {
  params,
  type MatchParams,
  validateText,
} from "../../middleware/validation.ts";
import { authenticate } from "../auth/sessions.ts";
import { capacity, type Respond } from "./provider.ts";
import { capture } from "./facts.ts";
import { ask } from "./ask.ts";

export function askRoutes(app: FastifyInstance, pool: Pool, respond: Respond) {
  const run = capacity("ask");
  app.post<MatchParams & { Body: { question: string } }>(
    "/api/matches/:id/ask",
    {
      schema: {
        params,
        body: {
          type: "object",
          required: ["question"],
          additionalProperties: false,
          properties: {
            question: { type: "string", minLength: 1, maxLength: 500 },
          },
        },
        response: {
          200: {
            type: "object",
            additionalProperties: false,
            required: ["answer"],
            properties: { answer: { type: "string" } },
          },
        },
      },
    },
    async (req) => {
      const { question } = req.body;
      validateText(question);
      const user =
        req.headers.authorization === undefined
          ? null
          : (await authenticate(pool, req.headers.authorization)).user;
      await reserve(
        pool,
        user ? "ask-user" : "ask-ip",
        user?.id ?? req.ip,
        20,
        60,
      );
      const snapshot = await capture(pool, req.params.id);
      return {
        answer: await run(() => ask(pool, snapshot, question, respond)),
      };
    },
  );
}
