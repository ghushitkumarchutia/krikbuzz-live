import { database, transaction } from "../server/src/database/postgres.ts";
import { secret } from "../server/src/config/env.ts";
import {
  hashPassword,
  verifyPassword,
} from "../server/src/modules/auth/passwords.ts";

const pool = database(true);

try {
  const publicFans = process.argv.includes("--public-fans");
  const accounts = publicFans
    ? [
        {
          name: "River Stand",
          email: "river-stand@example.invalid",
          password: "Public demo River Stand",
          role: "fan",
        },
        {
          name: "Hill Stand",
          email: "hill-stand@example.invalid",
          password: "Public demo Hill Stand",
          role: "fan",
        },
      ]
    : JSON.parse(secret("PROVISION_USERS_FILE"));
  if (
    !Array.isArray(accounts) ||
    accounts.length !== (publicFans ? 2 : 3) ||
    accounts.filter((user) => user.role === "admin").length !==
      (publicFans ? 0 : 1) ||
    new Set(accounts.map((user) => user.email.toLowerCase())).size !==
      accounts.length
  ) {
    throw new Error("Expected two distinct fans and one admin");
  }
  for (const user of accounts) {
    if (
      !["fan", "admin"].includes(user.role) ||
      typeof user.password !== "string" ||
      [...user.password].length < 15 ||
      [...user.password].length > 128 ||
      /\p{Cs}/u.test(user.password) ||
      !user.email.includes("@")
    ) {
      throw new Error("Invalid account input");
    }
    user.email = user.email.toLowerCase();
    user.hash = await hashPassword(user.password);
  }
  await transaction(pool, async (client) => {
    for (const user of accounts) {
      const inserted = await client.query(
        `INSERT INTO users(email,name,password_hash,role)
        VALUES($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING`,
        [user.email, user.name, user.hash, user.role],
      );
      if (inserted.rowCount === 1) continue;
      const { rows } = await client.query(
        "SELECT role, password_hash FROM users WHERE email=$1 AND NOT disabled FOR UPDATE",
        [user.email],
      );
      if (
        rows[0]?.role !== user.role ||
        !(await verifyPassword(rows[0].password_hash, user.password))
      ) {
        throw new Error("Account conflict");
      }
    }
  });
  console.log(
    publicFans
      ? "Verified two public demo fans"
      : "Provisioned two test fans and one private administrator",
  );
} catch {
  console.error(
    "Provisioning failed. Check the private accounts file and database roles.",
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
