import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError } from "../../middleware/errors.ts";

export async function command(
  client: PoolClient,
  actor: string,
  operation: string,
  key: string | undefined,
  body: unknown,
) {
  if (key !== undefined && !/^[!-~]{1,128}$/.test(key))
    throw new HttpError(400, "BAD_KEY", "Invalid idempotency key.");
  const digest = createHash("sha256").update(JSON.stringify(body)).digest();
  const values = [actor, operation, key];
  if (key) {
    await client.query(
      `DELETE FROM request_keys WHERE principal=$1 AND operation=$2
      AND key=$3 AND expires_at<=clock_timestamp()`,
      values,
    );
    const prior = (
      await client.query(
        `SELECT result_ref,request_digest FROM request_keys
      WHERE principal=$1 AND operation=$2 AND key=$3`,
        values,
      )
    ).rows[0];
    if (prior && !digest.equals(prior.request_digest))
      throw new HttpError(
        409,
        "CONFLICT",
        "This key already identifies another request.",
      );
    if (prior) return { prior: prior.result_ref as string };
  }
  return {
    save: async (ref: string) => {
      if (key)
        await client.query(
          `INSERT INTO request_keys(principal,operation,key,request_digest,result_ref,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '24 hours')`,
          [...values, digest, ref],
        );
    },
  };
}
