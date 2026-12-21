import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { AuthResponse, User } from "../../../../shared/contract.ts";
import { HttpError } from "../../middleware/errors.ts";

const digest = (token: string) => createHash("sha256").update(token).digest();

export async function issueSession(
  client: PoolClient,
  user: User,
): Promise<AuthResponse> {
  const token = randomBytes(32).toString("base64url");
  await client.query(
    "INSERT INTO sessions(token_digest,user_id,expires_at) VALUES ($1,$2,now()+interval '12 hours')",
    [digest(token), user.id],
  );
  return { token, user };
}

export async function authenticate(pool: Pool, header?: string) {
  const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
  const unauthorized = new HttpError(
    401,
    "UNAUTHORIZED",
    "Please sign in again.",
  );
  if (!token) throw unauthorized;
  const tokenDigest = digest(token);
  const { rows } = await pool.query<User>(
    `
    SELECT u.id, u.email, u.name, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_digest = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND NOT u.disabled
  `,
    [tokenDigest],
  );
  if (!rows[0]) throw unauthorized;
  return { user: rows[0], tokenDigest };
}
