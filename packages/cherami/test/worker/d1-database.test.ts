import { env } from "cloudflare:test";
import { d1Database } from "../../src/worker/d1";
import { databaseContract } from "./database-contract";

const TABLES = [
  "post_images",
  "moderation_events",
  "votes",
  "posts",
  "sessions",
  "handoff_tokens",
  "rate_limits",
  "users",
];

databaseContract("D1", async () => {
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  return { db: d1Database(env.DB) };
});
