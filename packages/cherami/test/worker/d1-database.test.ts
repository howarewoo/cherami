// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { d1Database, sqlDatabase, type SqlDatabase } from "../../src/worker/d1";
import { IMAGE_UPLOAD_TTL, InvalidImages } from "../../src/worker/database";
import { databaseContract } from "./database-contract";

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

databaseContract("D1", async () => {
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  return {
    db: d1Database(env.DB),
    deletePost: async (id: number) => {
      await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id).run();
    },
  };
});

// The SQLite adapter checks images, then writes the post in one batch. A prune claiming an image
// between the two makes the batch's guard roll it back; the post is still refused with
// InvalidImages, not a database error. D1 runs one request at a time, so the claim is slipped in
// between the check and the batch here.
describe("D1: a claim between the image check and the batch", () => {
  it("refuses the post with InvalidImages and writes nothing", async () => {
    await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
    const T0 = Date.UTC(2026, 10, 1);
    const plain = d1Database(env.DB);
    const author = await plain.upsertUser({ hostUserId: "a", displayName: "A" }, T0);
    const id = "racer0000000000000000a";
    await plain.images!.add({ id, uploaderId: author, type: "image/png", size: 10, width: 1, height: 1 }, T0);
    const racing: SqlDatabase = {
      prepare: (sql) => env.DB.prepare(sql) as unknown as ReturnType<SqlDatabase["prepare"]>,
      batch: async (statements) => {
        if (statements.length > 2) await plain.images!.claimFiles(T0 + IMAGE_UPLOAD_TTL);
        return env.DB.batch(statements as unknown as D1PreparedStatement[]) as never;
      },
    };
    await expect(
      sqlDatabase(racing).createPost(author, { title: "Racing", details: "", images: [id] }, T0 + IMAGE_UPLOAD_TTL - 1),
    ).rejects.toBeInstanceOf(InvalidImages);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM posts").first<{ n: number }>())?.n).toBe(0);
  });
});
