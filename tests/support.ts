import type { Pool } from "pg";
import { transaction } from "../server/src/database/postgres.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { secret } from "../server/src/config/env.ts";
import { database } from "../server/src/database/postgres.ts";

export function localDatabase(owner = false) {
  const url = new URL(
    secret(owner ? "MIGRATION_DATABASE_URL_FILE" : "DATABASE_URL_FILE"),
  );
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== "/krikbuzz" ||
    url.search ||
    process.env.NODE_ENV === "production"
  )
    throw new Error("Local test database required");
  return database(owner);
}

export function registration() {
  return {
    name: "Test Fan",
    email: randomUUID() + "@example.invalid",
    password: randomBytes(24).toString("hex"),
  };
}

export const address = () => "2001:db8::" + randomBytes(2).toString("hex");

export async function fixture(owner: Pool) {
  const id = "test_" + randomUUID();
  await transaction(owner, async (client) => {
    await client.query(
      "INSERT INTO matches(id,team_a,team_b,scheduled) VALUES($1,'RIV','HIL',false)",
      [id],
    );
    await client.query(
      `INSERT INTO players SELECT $1,player_id,team,name,batting_order,can_bowl
      FROM players WHERE match_id='demo'`,
      [id],
    );
    await client.query(
      `INSERT INTO innings(match_id,innings,batting_team,striker,non_striker,status)
      VALUES($1,1,'RIV',1,2,'active')`,
      [id],
    );
    await client.query(
      "INSERT INTO overs(match_id,innings,over_no,state) VALUES($1,1,1,'open')",
      [id],
    );
  });
  async function remove() {
    await transaction(owner, async (client) => {
      for (const table of [
        "chat_messages",
        "chat_reservations",
        "summaries",
        "push_subscriptions",
        "commentaries",
        "jobs",
        "match_updates",
        "standings",
        "predictions",
        "balls",
        "overs",
        "innings",
        "players",
      ])
        await client.query("DELETE FROM " + table + " WHERE match_id=$1", [id]);
      await client.query("DELETE FROM matches WHERE id=$1", [id]);
      await client.query(
        "DELETE FROM request_keys WHERE operation=ANY($1::text[])",
        [["simulate/" + id, "predict/" + id, "chat/" + id]],
      );
    });
  }
  return { id, remove };
}
