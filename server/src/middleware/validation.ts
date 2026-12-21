import type { FastifyInstance } from "fastify";
import { HttpError } from "./errors.ts";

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
