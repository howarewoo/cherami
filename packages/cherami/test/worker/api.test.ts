// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import type { PostDetail, PostPage } from "../../src/worker/posts";

// No fixed host: requests go to the example config's origin.
const ORIGIN = example.origin ?? "";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1);

async function seed() {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM moderation_events"),
    env.DB.prepare("DELETE FROM votes"),
    env.DB.prepare("DELETE FROM posts"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare(
      "INSERT INTO users (id, host_user_id, display_name) VALUES (1, 'h1', 'Maya R.'), (2, 'h2', 'Jonas P.'), (3, 'h3', 'Voter'), (4, 'h4', 'Voter')",
    ),
    env.DB.prepare(
      `INSERT INTO posts (id, title, details, status, hidden, author_id, created_at, updated_at) VALUES
        (1, 'Planned and popular', 'First paragraph.\n\nSecond paragraph.', 'planned', 0, 1, ?1, ?1),
        (2, 'Newest open', 'Short.', 'open', 0, 2, ?2, ?2),
        (3, 'Hidden spam', 'Spam.', 'open', 1, 2, ?3, ?3),
        (4, 'Done a while ago', '', 'done', 0, 1, ?4, ?4)`,
    ).bind(T0, T0 + 3 * DAY, T0 + 4 * DAY, T0 - DAY),
    env.DB.prepare(
      "INSERT INTO votes (post_id, user_id) VALUES (1, 1), (1, 2), (1, 3), (3, 1), (3, 2), (3, 3), (3, 4), (4, 4)",
    ),
  ]);
}

const get = (path: string) => exports.default.fetch(new Request(`${ORIGIN}${path}`));
const json = async <T>(path: string) => {
  const response = await get(path);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

beforeEach(seed);

describe("GET /api/posts", () => {
  it("sorts by votes for Top and never includes hidden posts", async () => {
    const page = await json<PostPage>("/api/posts?sort=top");
    expect(page.posts.map((p) => p.id)).toEqual([1, 4, 2]);
    expect(page.posts[0]).toMatchObject({
      title: "Planned and popular",
      excerpt: "First paragraph.",
      status: "planned",
      voteCount: 3,
      author: { displayName: "Maya R." },
    });
    expect(page.counts).toEqual({ all: 3, open: 1, planned: 1, in_progress: 0, done: 1, declined: 0 });
  });

  it("sorts by creation time for New", async () => {
    const page = await json<PostPage>("/api/posts?sort=new");
    expect(page.posts.map((p) => p.id)).toEqual([2, 1, 4]);
  });

  it("filters by status, still without hidden posts", async () => {
    const page = await json<PostPage>("/api/posts?status=open");
    expect(page.posts.map((p) => p.id)).toEqual([2]);
    expect(page.counts.all).toBe(3);
  });

  it("keeps the vote count in step with the votes table", async () => {
    await env.DB.prepare("DELETE FROM votes WHERE post_id = 1 AND user_id = 1").run();
    const page = await json<PostPage>("/api/posts?sort=top");
    expect(page.posts.find((p) => p.id === 1)?.voteCount).toBe(2);
  });

  it("pages with a cursor", async () => {
    const statements = Array.from({ length: 55 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO posts (title, status, author_id, created_at, updated_at) VALUES (?, 'open', 1, ?, ?)",
      ).bind(`Filler ${i}`, T0 + i, T0 + i),
    );
    await env.DB.batch(statements);
    const first = await json<PostPage>("/api/posts?sort=new");
    expect(first.posts).toHaveLength(50);
    expect(first.nextCursor).toBeTruthy();
    const second = await json<PostPage>(`/api/posts?sort=new&cursor=${encodeURIComponent(first.nextCursor ?? "")}`);
    expect(second.posts).toHaveLength(8);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.posts, ...second.posts].map((p) => p.id);
    expect(new Set(ids).size).toBe(58);
    expect(ids).not.toContain(3);
  });

  it("ranks Trending by votes in the last 7 days, with status filters and cursors", async () => {
    // Post 1's three votes are 8 days old; post 4's one vote is from an hour ago.
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("UPDATE votes SET created_at = ? WHERE post_id = 1").bind(now - 8 * DAY),
      env.DB.prepare("UPDATE votes SET created_at = ? WHERE post_id = 4").bind(now - DAY / 24),
    ]);
    expect((await json<PostPage>("/api/posts?sort=trending")).posts.map((p) => p.id)).toEqual([4, 1, 2]);
    expect((await json<PostPage>("/api/posts?sort=top")).posts.map((p) => p.id)).toEqual([1, 4, 2]);
    expect((await json<PostPage>("/api/posts?sort=trending&status=planned")).posts.map((p) => p.id)).toEqual([1]);
    expect((await json<PostPage>("/api/posts?sort=trending&status=open")).posts.map((p) => p.id)).toEqual([2]);

    await env.DB.batch(
      Array.from({ length: 55 }, (_, i) =>
        env.DB.prepare(
          "INSERT INTO posts (title, status, author_id, created_at, updated_at) VALUES (?, 'open', 1, ?, ?)",
        ).bind(`Filler ${i}`, T0 + i, T0 + i),
      ),
    );
    const first = await json<PostPage>("/api/posts?sort=trending");
    expect(first.posts[0]?.id).toBe(4);
    const second = await json<PostPage>(
      `/api/posts?sort=trending&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
    );
    const ids = [...first.posts, ...second.posts].map((p) => p.id);
    expect(ids).toHaveLength(58);
    expect(new Set(ids).size).toBe(58);
    expect(second.nextCursor).toBeNull();
  });

  it("searches with q: every word in the title or details, any case, counts unchanged", async () => {
    const page = await json<PostPage>(`/api/posts?q=${encodeURIComponent("  PARAGRAPH popular ")}`);
    expect(page.posts.map((p) => p.id)).toEqual([1]);
    expect(page.counts).toEqual({ all: 3, open: 1, planned: 1, in_progress: 0, done: 1, declined: 0 });
    // Both words must match; hidden posts stay out.
    expect((await json<PostPage>("/api/posts?q=newest+spam")).posts).toEqual([]);
    expect((await json<PostPage>("/api/posts?q=spam")).posts).toEqual([]);
    // With a sort and a status.
    expect((await json<PostPage>("/api/posts?sort=new&q=o")).posts.map((p) => p.id)).toEqual([2, 1, 4]);
    expect((await json<PostPage>("/api/posts?status=open&q=o")).posts.map((p) => p.id)).toEqual([2]);
    expect((await json<PostPage>("/api/posts?status=done&q=newest")).posts).toEqual([]);
    // An empty q is no filter.
    expect((await json<PostPage>("/api/posts?q=+")).posts).toHaveLength(3);
  });

  it("pages through search results with a cursor, keeping the status", async () => {
    await env.DB.batch(
      Array.from({ length: 60 }, (_, i) =>
        env.DB.prepare(
          "INSERT INTO posts (title, status, author_id, created_at, updated_at) VALUES (?, ?, 1, ?, ?)",
        ).bind(i % 2 ? `Dark mode ${i}` : `Light mode ${i}`, i < 56 ? "open" : "planned", T0 + i, T0 + i),
      ),
    );
    const path = "/api/posts?sort=new&status=open&q=dark+MODE";
    const first = await json<PostPage>(path);
    expect(first.posts).toHaveLength(28);
    expect(first.nextCursor).toBeNull();
    const all = await json<PostPage>("/api/posts?sort=new&q=mode");
    expect(all.posts).toHaveLength(50);
    const second = await json<PostPage>(
      `/api/posts?sort=new&q=mode&cursor=${encodeURIComponent(all.nextCursor ?? "")}`,
    );
    expect(second.posts).toHaveLength(10);
    expect(second.nextCursor).toBeNull();
    const ids = [...all.posts, ...second.posts].map((p) => p.id);
    expect(new Set(ids).size).toBe(60);
    expect(all.counts.all).toBe(63);
  });

  it("rejects a q over 200 characters", async () => {
    const response = await get(`/api/posts?q=${"a".repeat(201)}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "q must be at most 200 characters" });
    expect((await get(`/api/posts?q=${"a".repeat(200)}`)).status).toBe(200);
  });

  it("rejects unknown sorts, statuses and cursors", async () => {
    const unknown = await get("/api/posts?sort=hot");
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "sort must be top, trending or new" });
    expect((await get("/api/posts?status=archived")).status).toBe(400);
    expect((await get("/api/posts?cursor=nope")).status).toBe(400);
  });
});

describe("GET /api/posts/:id", () => {
  it("returns a visible post with its details", async () => {
    const { post } = await json<{ post: PostDetail }>("/api/posts/1");
    expect(post).toMatchObject({ id: 1, details: "First paragraph.\n\nSecond paragraph.", voteCount: 3 });
    expect(post.createdAt).toBe(new Date(T0).toISOString());
  });

  it("returns 404 for hidden, missing and malformed ids", async () => {
    expect((await get("/api/posts/3")).status).toBe(404);
    expect((await get("/api/posts/999")).status).toBe(404);
    expect((await get("/api/posts/abc")).status).toBe(404);
  });
});

describe("schema", () => {
  it("allows one vote per user per post", async () => {
    await expect(env.DB.prepare("INSERT INTO votes (post_id, user_id) VALUES (1, 1)").run()).rejects.toThrow(/UNIQUE/);
  });

  it("rejects an unknown status", async () => {
    await expect(
      env.DB.prepare("INSERT INTO posts (title, status, author_id) VALUES ('x', 'archived', 1)").run(),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("app shell", () => {
  it("is not served by the API router", async () => {
    expect((await get("/api/nope")).status).toBe(404);
  });
});

describe("GET /api/health", () => {
  it("says ok on a migrated database, and nothing about the board", async () => {
    const response = await get("/api/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("says the database isn't migrated when a migration's table is missing", async () => {
    await env.DB.exec("ALTER TABLE post_images RENAME TO post_images_away");
    try {
      const response = await get("/api/health");
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "database_not_migrated" });
    } finally {
      await env.DB.exec("ALTER TABLE post_images_away RENAME TO post_images");
    }
  });
});
