// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { d1Database } from "../../src/worker/d1";
import { commentRoutes } from "./comments-contract";

const TABLES = [
  "comments",
  "post_images",
  "moderation_events",
  "votes",
  "posts",
  "sessions",
  "handoff_tokens",
  "rate_limits",
  "users",
];

commentRoutes("D1", async () => {
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  return { db: d1Database(env.DB) };
});
