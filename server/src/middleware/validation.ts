import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError } from "./errors.ts";

export type MatchParams = { Params: { id: string } };
export const params = {
  type: "object",
  required: ["id"],
  additionalProperties: false,
  properties: {
    id: { type: "string", minLength: 1, maxLength: 64, pattern: "^[^\\x00]+$" },
  },
};

export function keyOf(req: FastifyRequest) {
  const key = req.headers["idempotency-key"];
  if (Array.isArray(key) || key?.includes(","))
    throw new HttpError(400, "BAD_KEY", "Invalid request key.");
  return key;
}

export function registerRequestChecks(
  app: FastifyInstance,
  origin: string,
  instance: string,
) {
  app.removeContentTypeParser("text/plain");
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Request-Id", instance + "-" + request.id);
    reply.header("Cache-Control", "no-store");
    if (
      request.headers.origin !== undefined &&
      request.headers.origin !== origin
    ) {
      throw new HttpError(403, "ORIGIN", "Origin not permitted.");
    }
  });
}
