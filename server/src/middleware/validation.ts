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

export function validateText(value: string) {
  if (
    /\p{Cs}/u.test(value) ||
    !value.replace(/[\s\p{Cf}]/gu, "") ||
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(
      value,
    )
  )
    throw new HttpError(400, "INVALID_INPUT", "Enter readable text.");
}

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
