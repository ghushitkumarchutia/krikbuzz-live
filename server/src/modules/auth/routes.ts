import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type {
  LoginRequest,
  SignupRequest,
  User,
} from "../../../../shared/contract.ts";
import { transaction } from "../../database/postgres.ts";
import { HttpError } from "../../middleware/errors.ts";
import { reserve } from "../../middleware/limits.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";
import { requireRole } from "./roles.ts";
import { issueSession } from "./sessions.ts";

const credentials = {
  email: { type: "string", format: "email", maxLength: 254 },
  password: { type: "string", minLength: 15, maxLength: 128 },
};
const output = {
  200: {
    type: "object",
    required: ["token", "user"],
    additionalProperties: false,
    properties: {
      token: { type: "string" },
      user: {
        type: "object",
        required: ["id", "email", "name", "role"],
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          email: { type: "string" },
          name: { type: "string" },
          role: { type: "string", enum: ["fan", "admin"] },
        },
      },
    },
  },
};

export async function authRoutes(app: FastifyInstance, pool: Pool) {
  const dummy = await hashPassword(randomBytes(32).toString("hex"));
  app.post<{ Body: SignupRequest }>(
    "/api/auth/signup",
    {
      schema: {
        body: {
          type: "object",
          required: ["name", "email", "password"],
          additionalProperties: false,
          properties: {
            ...credentials,
            name: { type: "string", minLength: 1, maxLength: 60 },
          },
        },
        response: output,
      },
    },
    async (request) => {
      const { email, password, name } = request.body;
      if (
        !name.trim() ||
        /[\p{Cc}\p{Cs}]/u.test(name) ||
        /\p{Cs}/u.test(password)
      ) {
        throw new HttpError(400, "INVALID_INPUT", "Invalid name or password.");
      }
      await reserve(pool, "signup", request.ip, 10, 60);
      const encoded = await hashPassword(password);
      return transaction(pool, async (client) => {
        const result = await client.query<User>(
          `
        INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3)
        ON CONFLICT(email) DO NOTHING RETURNING id,email,name,role
      `,
          [email.toLowerCase(), name.trim(), encoded],
        );
        const user = result.rows[0];
        if (!user)
          throw new HttpError(409, "EMAIL_TAKEN", "Email already registered.");
        return issueSession(client, user);
      });
    },
  );

  app.post<{ Body: LoginRequest }>(
    "/api/auth/login",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          additionalProperties: false,
          properties: credentials,
        },
        response: output,
      },
    },
    async (request) => {
      const email = request.body.email.toLowerCase();
      const releaseIp = await reserve(pool, "login-ip", request.ip, 60, 600);
      const releaseAccount = await reserve(pool, "login-email", email, 10, 600);
      const { rows } = await pool.query<{ id: string; password_hash: string }>(
        "SELECT id,password_hash FROM users WHERE email = $1",
        [email],
      );
      const account = rows[0];
      const valid = await verifyPassword(
        account?.password_hash ?? dummy,
        request.body.password,
      );
      const failure = new HttpError(
        401,
        "INVALID_LOGIN",
        "Incorrect email or password.",
      );
      if (!account || !valid || /\p{Cs}/u.test(request.body.password))
        throw failure;
      return transaction(pool, async (client) => {
        const users = await client.query<User>(
          `SELECT id,email,name,role FROM users
        WHERE id = $1 AND password_hash = $2 AND NOT disabled`,
          [account.id, account.password_hash],
        );
        const user = users.rows[0];
        if (!user) throw failure;
        await releaseIp(client);
        await releaseAccount(client);
        return issueSession(client, user);
      });
    },
  );

  const signedIn = requireRole(pool, "fan", "admin");
  app.post("/api/auth/logout", async (request) => {
    const { tokenDigest } = await signedIn(request);
    await pool.query(
      "UPDATE sessions SET revoked_at = now() WHERE token_digest = $1",
      [tokenDigest],
    );
    return { status: "ok" };
  });
}
