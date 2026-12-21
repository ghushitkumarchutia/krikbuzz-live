import type { FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Role } from "../../../../shared/contract.ts";
import { HttpError } from "../../middleware/errors.ts";
import { authenticate } from "./sessions.ts";

export function requireRole(pool: Pool, ...roles: Role[]) {
  return async (request: FastifyRequest) => {
    const session = await authenticate(pool, request.headers.authorization);
    if (!roles.includes(session.user.role))
      throw new HttpError(403, "FORBIDDEN", "Insufficient permissions.");
    return session;
  };
}
