// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { createApp } from "../../src/worker/app";
import type { AuthAdapter } from "../../src/worker/auth";
import type { PostDetail, PostPage } from "../../src/worker/posts";

// Admin comes from the auth adapter's isAdmin, the same check sign-in uses. This stand-in host
// signs in whoever its credential names and makes "admin" an admin.
const ORIGIN = example.origin ?? "";
let n = 0;
const auth: AuthAdapter = {
  verifyHandoff: async (credential, now) => ({
    user: { hostUserId: credential, displayName: credential === "admin" ? "Rae T." : "Maya R." },
    tokenId: `t-${++n}`,
    expiresAt: now + 60_000,
    state: "s",
  }),
  isAdmin: (user) => user.hostUserId === "admin",
};
const app = createApp({ auth: () => auth });

function call(method: string, path: string, options: { body?: unknown; cookie?: string; origin?: string } = {}) {
  const headers = new Headers({ origin: options.origin ?? ORIGIN });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.cookie) headers.set("cookie", options.cookie);
  const body = options.body === undefined ? null : JSON.stringify(options.body);
  return app.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), env);
}

async function signIn(who: string) {
  const response = await call("POST", "/api/session", { body: { token: who, state: "s" } });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

const getJson = async <T>(path: string, cookie?: string) => {
  const response = await call("GET", path, cookie ? { cookie } : {});
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

let admin: string;
let member: string;

beforeEach(async () => {
  await env.DB.batch(
    ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  await env.DB.prepare("INSERT INTO users (id, host_user_id, display_name) VALUES (1, 'author', 'Author')").run();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO posts (id, title, details, status, hidden, author_id) VALUES
        (1, 'Export history as CSV', 'Details.', 'open', 0, 1),
        (2, 'Already hidden', 'Spam.', 'open', 1, 1)`,
    ),
  ]);
  admin = await signIn("admin");
  member = await signIn("member");
  // Two votes on post 1 (the author's stand-in and the member).
  await env.DB.prepare("INSERT INTO votes (post_id, user_id) SELECT 1, id FROM users").run();
});

describe("admin routes refuse everyone but admins", () => {
  const routes: [string, string, unknown?][] = [
    ["PATCH", "/api/posts/1", { status: "done" }],
    ["PATCH", "/api/posts/1", { hidden: true }],
    ["PATCH", "/api/posts/1", { title: "Changed" }],
    ["GET", "/api/posts?hidden=true"],
  ];
  for (const [method, path, body] of routes) {
    it(`${method} ${path} ${JSON.stringify(body ?? "")}: 401 for visitors, 403 for signed-in non-admins`, async () => {
      const options = body === undefined ? {} : { body };
      expect((await call(method, path, options)).status).toBe(401);
      expect((await call(method, path, { ...options, cookie: member })).status).toBe(403);
      // Nothing changed.
      const { post } = await getJson<{ post: PostDetail }>("/api/posts/1");
      expect(post).toMatchObject({ title: "Export history as CSV", status: "open" });
      expect(post).not.toHaveProperty("hidden");
    });
  }

  it("keeps the record and hidden flags out of non-admin answers", async () => {
    for (const cookie of [undefined, member]) {
      const page = await getJson<PostPage>("/api/posts", cookie);
      expect(page.counts).not.toHaveProperty("hidden");
      expect(page.posts[0]).not.toHaveProperty("moderation");
      expect((await call("GET", "/api/posts/2", cookie ? { cookie } : {})).status).toBe(404);
    }
  });

  it("refuses changes from another origin or without JSON", async () => {
    expect(
      (await call("PATCH", "/api/posts/1", { body: { status: "done" }, cookie: admin, origin: "https://evil.example" }))
        .status,
    ).toBe(403);
    const plain = await app.fetch(
      new Request(`${ORIGIN}/api/posts/1`, {
        method: "PATCH",
        headers: { origin: ORIGIN, cookie: admin, "content-type": "text/plain" },
        body: JSON.stringify({ status: "done" }),
      }),
      env,
    );
    expect(plain.status).toBe(415);
  });
});

describe("status", () => {
  it("shows on the board and in the status filters right away, with who and when", async () => {
    const before = Date.now();
    const response = await call("PATCH", "/api/posts/1", { body: { status: "planned" }, cookie: admin });
    expect(response.status).toBe(200);
    const { post } = (await response.json()) as { post: PostDetail };
    expect(post).toMatchObject({ status: "planned", hidden: false });
    expect(post.moderation?.status).toMatchObject({ kind: "status", status: "planned", by: { displayName: "Rae T." } });
    expect(Date.parse(post.moderation?.status?.at ?? "")).toBeGreaterThanOrEqual(before);

    const planned = await getJson<PostPage>("/api/posts?status=planned");
    expect(planned.posts.map((p) => p.id)).toEqual([1]);
    expect(planned.counts).toMatchObject({ all: 1, open: 0, planned: 1 });
    expect((await getJson<PostPage>("/api/posts?status=open")).posts).toEqual([]);
  });

  it("rejects an unknown status, a bad body and a missing post", async () => {
    expect((await call("PATCH", "/api/posts/1", { body: { status: "archived" }, cookie: admin })).status).toBe(400);
    expect((await call("PATCH", "/api/posts/1", { body: { hidden: "yes" }, cookie: admin })).status).toBe(400);
    expect((await call("PATCH", "/api/posts/1", { body: {}, cookie: admin })).status).toBe(400);
    expect((await call("PATCH", "/api/posts/999", { body: { status: "done" }, cookie: admin })).status).toBe(404);
    expect((await call("PATCH", "/api/posts/abc", { body: { status: "done" }, cookie: admin })).status).toBe(404);
  });
});

describe("hiding", () => {
  it("drops a post from every public view and count, keeps its votes, and brings it back", async () => {
    expect((await call("PATCH", "/api/posts/1", { body: { hidden: true }, cookie: admin })).status).toBe(200);

    for (const cookie of [undefined, member]) {
      const page = await getJson<PostPage>("/api/posts", cookie);
      expect(page.posts).toEqual([]);
      expect(page.counts).toEqual({ all: 0, open: 0, planned: 0, in_progress: 0, done: 0, declined: 0 });
      expect((await call("GET", "/api/posts/1", cookie ? { cookie } : {})).status).toBe(404);
    }
    expect((await call("PUT", "/api/posts/1/vote", { cookie: member })).status).toBe(404);

    // Admins still see it, under Hidden, with the record, and its count is kept.
    const adminPage = await getJson<PostPage>("/api/posts", admin);
    expect(adminPage.counts).toMatchObject({ all: 0, hidden: 2 });
    const hidden = await getJson<PostPage>("/api/posts?hidden=true", admin);
    expect(hidden.posts.map((p) => [p.id, p.hidden])).toEqual([
      [1, true],
      [2, true],
    ]);
    // Trending works under Hidden too: post 1's votes are this week's.
    const trending = await getJson<PostPage>("/api/posts?hidden=true&sort=trending", admin);
    expect(trending.posts.map((p) => p.id)).toEqual([1, 2]);
    // And a search under Hidden.
    const searched = await getJson<PostPage>("/api/posts?hidden=true&q=spam", admin);
    expect(searched.posts.map((p) => p.id)).toEqual([2]);
    expect(searched.counts).toMatchObject({ all: 0, hidden: 2 });
    const { post } = await getJson<{ post: PostDetail }>("/api/posts/1", admin);
    expect(post).toMatchObject({ hidden: true, voteCount: 3 });
    expect(post.history?.[0]).toMatchObject({ kind: "hidden", by: { displayName: "Rae T." } });

    expect((await call("PATCH", "/api/posts/1", { body: { hidden: false }, cookie: admin })).status).toBe(200);
    const back = await getJson<PostPage>("/api/posts");
    expect(back.posts.map((p) => [p.id, p.voteCount])).toEqual([[1, 3]]);
    expect(back.counts.all).toBe(1);
    const restored = await getJson<{ post: PostDetail }>("/api/posts/1", admin);
    expect(restored.post.history?.map((e) => e.kind)).toEqual(["unhidden", "hidden"]);
  });
});

describe("editing", () => {
  it("changes the title and details with the posting rules, and records the edit", async () => {
    const response = await call("PATCH", "/api/posts/1", {
      body: { title: "  Export   your history  ", details: "Line one\r\nLine two" },
      cookie: admin,
    });
    const { post } = (await response.json()) as { post: PostDetail };
    expect(post).toMatchObject({
      title: "Export your history",
      details: "Line one\nLine two",
      author: { displayName: "Author" },
    });
    expect(post.history?.[0]).toMatchObject({ kind: "edited", by: { displayName: "Rae T." } });

    const tooLong = await call("PATCH", "/api/posts/1", { body: { title: "x".repeat(121) }, cookie: admin });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({
      error: "invalid",
      fields: [{ field: "title", error: "too_long", max: 120 }],
    });
    expect((await call("PATCH", "/api/posts/1", { body: { title: "  " }, cookie: admin })).status).toBe(400);
    expect((await call("PATCH", "/api/posts/1", { body: { details: "x".repeat(5001) }, cookie: admin })).status).toBe(
      400,
    );
  });
});

describe("admin from the auth adapter", () => {
  it("asks the adapter on every request: the built-in one reads host.adminUserIds from config", async () => {
    // "lantern-admin" is on the example config's admin list, but not an admin to the stand-in host.
    const cookie = await signIn("lantern-admin");
    const patch = (target: ReturnType<typeof createApp>) =>
      target.fetch(
        new Request(`${ORIGIN}/api/posts/1`, {
          method: "PATCH",
          headers: { origin: ORIGIN, "content-type": "application/json", cookie },
          body: JSON.stringify({ status: "done" }),
        }),
        env,
      );
    expect((await patch(app)).status).toBe(403);
    expect((await patch(createApp())).status).toBe(200);
  });
});
