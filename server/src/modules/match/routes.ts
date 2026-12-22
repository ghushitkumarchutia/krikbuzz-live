import { matchResponses } from "./schemas.ts";
import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import type { Pool } from "pg";
import type { Notify } from "../../../../shared/events.ts";
import { HttpError } from "../../middleware/errors.ts";
import { reserve } from "../../middleware/limits.ts";
import { cursor, ballStream, replayReader } from "../../realtime/replay.ts";
import { requireRole } from "../auth/roles.ts";
import { history, list, readHead, state } from "./reads.ts";
import { simulate } from "./simulate.ts";

import {
  params,
  keyOf,
  type MatchParams,
} from "../../middleware/validation.ts";

export function matchRoutes(
  app: FastifyInstance,
  pool: Pool,
  interval: number,
  notify?: Notify,
) {
  const path = "/api/matches/:id";
  const read = replayReader(pool);
  const admin = requireRole(pool, "admin");
  app.get(
    "/api/matches",
    { schema: { response: matchResponses.list } },
    async () => ({ matches: await list(pool) }),
  );
  app.get<MatchParams>(
    path + "/state",
    { schema: { params, response: matchResponses.state } },
    (req) => state(pool, req.params.id),
  );
  app.get<MatchParams & { Querystring: { before?: string } }>(
    path + "/history",
    {
      schema: {
        params,
        response: matchResponses.history,
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: { before: { type: "string" } },
        },
      },
    },
    async (req) => {
      const before = cursor(req.query.before, Number.MAX_SAFE_INTEGER);
      await readHead(pool, req.params.id);
      return { balls: await history(pool, req.params.id, before) };
    },
  );
  app.get<MatchParams & { Querystring: { since?: string } }>(
    path + "/balls",
    {
      schema: {
        params,
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: { since: { type: "string" } },
        },
      },
    },
    async (req, reply) => {
      const since = cursor(req.query.since);
      const id = req.params.id;
      const { lastSeq } = await readHead(pool, id);
      const controller = new AbortController();
      reply.raw.once("close", () => controller.abort());
      return reply
        .type("application/json")
        .send(
          Readable.from(
            ballStream(read, id, since, lastSeq, controller.signal),
          ),
        );
    },
  );
  app.post<MatchParams>(
    path + "/simulate",
    {
      schema: { params, response: matchResponses.step },
      onRequest: async (req) => {
        if (
          !req.headers["transfer-encoding"] &&
          !Number(req.headers["content-length"] ?? 0)
        )
          delete req.headers["content-type"];
      },
    },
    async (req) => {
      const { user } = await admin(req);
      if (
        req.body !== undefined &&
        (!req.body ||
          typeof req.body !== "object" ||
          Array.isArray(req.body) ||
          Object.keys(req.body).length)
      )
        throw new HttpError(
          400,
          "INVALID_INPUT",
          "Expected an empty object or no body.",
        );
      await reserve(pool, "simulate", user.id, 6, 60);
      return {
        ball: await simulate(pool, req.params.id, {
          admin: { id: user.id, key: keyOf(req) },
          interval,
          notify,
        }),
      };
    },
  );
}
