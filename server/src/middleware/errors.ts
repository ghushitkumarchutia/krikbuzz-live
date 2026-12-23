import type { FastifyInstance } from "fastify";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfter?: number,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function registerErrors(app: FastifyInstance) {
  app.setNotFoundHandler(() => {
    throw new HttpError(404, "NOT_FOUND", "Route not found.");
  });
  app.setErrorHandler(
    (error: Error & { statusCode?: number; code?: string }, req, reply) => {
      let issue: HttpError;
      if (error instanceof HttpError) {
        issue = error;
      } else if (error.statusCode === 413) {
        issue = new HttpError(413, "TOO_LARGE", "Request body too large.");
      } else if (error.statusCode === 415) {
        issue = new HttpError(415, "UNSUPPORTED_MEDIA", "Send JSON.");
      } else if (error.statusCode === 400) {
        issue = new HttpError(
          400,
          "INVALID_INPUT",
          "Check the supplied fields.",
        );
      } else {
        const dependency =
          /^(08|22P|53|57|ECONN|EHOST|ENOTFOUND|ETIMEDOUT|P0503|55P03|42P01|40P01|40001)/.test(
            error.code ?? "",
          ) ||
          error.message.includes("timeout exceeded when trying to connect");
        issue = dependency
          ? new HttpError(
              503,
              "UNAVAILABLE",
              "Service unavailable. Please retry shortly.",
            )
          : new HttpError(500, "SERVER_ERROR", "Unexpected server error.");
        req.log.error(
          { reason: issue.code, errorType: error.name },
          "Request failed",
        );
      }
      if (issue.retryAfter) reply.header("Retry-After", issue.retryAfter);
      if (issue.status === 401) reply.header("WWW-Authenticate", "Bearer");
      reply
        .status(issue.status)
        .send({ error: { code: issue.code, message: issue.message } });
    },
  );
}
