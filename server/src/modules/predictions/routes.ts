import { rankingRows } from "../match/schemas.ts";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { PickRequest, Prediction } from "../../../../shared/contract.ts";
import { requireRole } from "../auth/roles.ts";
import { reserve } from "../../middleware/limits.ts";
import { HttpError } from "../../middleware/errors.ts";
import { withLockedMatch } from "../match/transaction.ts";
import { command } from "../match/idempotency.ts";
import { readHead } from "../match/reads.ts";
import {
  keyOf,
  params,
  type MatchParams,
} from "../../middleware/validation.ts";
import { leaderboard } from "./leaderboard.ts";
import { buckets } from "./targets.ts";

const number = { type: "integer", minimum: 1, maximum: 2147483647 };
const body = {
  type: "object",
  additionalProperties: false,
  required: ["innings", "over", "bucket"],
  properties: {
    innings: number,
    over: { ...number, maximum: 5 },
    bucket: { type: "string", enum: buckets },
  },
};
const prediction = {
  type: "object",
  additionalProperties: false,
  required: ["innings", "over", "bucket", "points", "state"],
  properties: {
    ...body.properties,
    points: { type: ["integer", "null"] },
    state: { type: "string", enum: ["pending", "scored", "void"] },
  },
};

export function predictionRoutes(app: FastifyInstance, pool: Pool) {
  const path = "/api/matches/:id";
  const fan = requireRole(pool, "fan");
  app.get<MatchParams>(
    path + "/leaderboard",
    {
      schema: {
        params,
        response: {
          200: {
            type: "object",
            additionalProperties: false,
            required: ["leaderboard"],
            properties: { leaderboard: rankingRows },
          },
        },
      },
    },
    async (req) => {
      const { id } = req.params;
      await readHead(pool, id);
      return { leaderboard: await leaderboard(pool, id) };
    },
  );
  app.get<MatchParams>(
    path + "/predictions/me",
    {
      schema: {
        params,
        response: {
          200: {
            type: "object",
            additionalProperties: false,
            required: ["predictions"],
            properties: { predictions: { type: "array", items: prediction } },
          },
        },
      },
    },
    async (req) => {
      const { user } = await fan(req);
      await readHead(pool, req.params.id);
      const { rows } = await pool.query<Prediction>(
        `SELECT innings, over_no AS "over",bucket,state,points
      FROM predictions WHERE match_id=$1 AND user_id=$2 ORDER BY innings DESC,over_no DESC`,
        [req.params.id, user.id],
      );
      return { predictions: rows };
    },
  );
  app.post<MatchParams & { Body: PickRequest }>(
    path + "/predictions",
    {
      schema: {
        params,
        body,
        response: {
          200: {
            type: "object",
            required: ["prediction"],
            additionalProperties: false,
            properties: { prediction },
          },
        },
      },
    },
    async (req) => {
      const { user } = await fan(req);
      const { id } = req.params;
      const { innings, over, bucket } = req.body;
      const key = keyOf(req);
      await reserve(pool, "prediction", user.id, 120, 60);
      return withLockedMatch(pool, id, async (client) => {
        const retry = await command(client, user.id, "predict/" + id, key, {
          innings,
          over,
          bucket,
        });
        if (!retry.prior) {
          const saved = await client.query(
            `INSERT INTO predictions(match_id,innings,over_no,user_id,bucket)
          SELECT match_id,innings,over_no,$4,$5 FROM overs
          WHERE match_id=$1 AND innings=$2 AND over_no=$3 AND state='open'
          ON CONFLICT DO NOTHING`,
            [id, innings, over, user.id, bucket],
          );
          if (!saved.rowCount)
            throw new HttpError(
              409,
              "LOCKED",
              "Over locked or already predicted.",
            );
          await retry.save!(innings + "-" + over);
        }
        return {
          prediction: { innings, over, bucket, state: "pending", points: null },
        };
      }).catch(async (error) => {
        if (!key && error?.code === "55P03") {
          const committed = await pool.query(
            `SELECT 1 FROM predictions WHERE match_id=$1 AND innings=$2
          AND over_no=$3 AND user_id=$4`,
            [id, innings, over, user.id],
          );
          if (committed.rowCount)
            throw new HttpError(
              409,
              "LOCKED",
              "Over locked or already predicted.",
            );
        }
        throw error;
      });
    },
  );
}
