import { env } from "cloudflare:test";
import { d1Database } from "../../src/worker/d1";
import { databaseContract } from "./database-contract";

const TABLES = ["votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"];

databaseContract("D1", async () => {
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  return {
    db: d1Database(env.DB),
    hidePost: async (id) => {
      await env.DB.prepare("UPDATE posts SET hidden = 1 WHERE id = ?").bind(id).run();
    },
  };
});
