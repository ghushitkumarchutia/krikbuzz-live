import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { params, type MatchParams } from "../../middleware/validation.ts";
import { HttpError } from "../../middleware/errors.ts";
import { reserve } from "../../middleware/limits.ts";
import { requireRole } from "../auth/roles.ts";
import { readHead } from "../match/reads.ts";
import { capacity } from "../ai/provider.ts";
import { audioType, transcribe } from "./transcribe.ts";

export function voiceRoutes(
  app: FastifyInstance,
  pool: Pool,
  key: string | null,
) {
  const fan = requireRole(pool, "fan");
  const model = process.env.OPENAI_STT_MODEL ?? "gpt-transcribe";
  if (model !== "gpt-transcribe")
    throw new Error("Invalid transcription model");
  const run = capacity("voice");
  const bodyLimit = 1024 * 1024;
  app.addContentTypeParser(
    ["audio/webm", "audio/mp4"],
    { parseAs: "buffer", bodyLimit },
    (_req, body, done) => done(null, body),
  );
  app.post<MatchParams & { Body: Buffer }>(
    "/api/matches/:id/voice",
    {
      bodyLimit,
      onRequest: async (req) => {
        const { user } = await fan(req);
        const type = req.headers["content-type"]
          ?.split(";")[0]
          ?.trim()
          .toLowerCase();
        if (!type || !["audio/webm", "audio/mp4"].includes(type))
          throw new HttpError(415, "BAD_AUDIO", "Send WebM or MP4 audio.");
        await reserve(pool, "voice", user.id, 6, 60);
      },
      schema: {
        params,
        response: {
          200: {
            type: "object",
            additionalProperties: false,
            required: ["transcript"],
            properties: { transcript: { type: "string" } },
          },
        },
      },
    },
    async (req) => {
      const format = audioType(
        req.body,
        req.headers["content-type"]!.split(";")[0]!.trim().toLowerCase(),
      );
      await readHead(pool, req.params.id);
      return run(() => transcribe(key, model, req.body, format));
    },
  );
}
