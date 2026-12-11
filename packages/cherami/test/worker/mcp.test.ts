// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { SORTS, STATUSES } from "../../src/config/types";
import { brandUrl, resolveConfig } from "../../src/config/resolve";
import { createApp } from "../../src/worker/app";
import type { AuthAdapter } from "../../src/worker/auth";
import type { PostPage } from "../../src/worker/posts";
import { LIMITS } from "../../src/worker/rate-limit";

// The MCP server against D1, through the real Worker routes and the SDK's own client. The board
// has sign-in with an admin, so the tests can show the MCP ignores an admin's session.
const ORIGIN = example.origin ?? "";
const auth: AuthAdapter = {
  verifyHandoff: async (credential, now) => ({
    user: { hostUserId: credential, displayName: "Rae T." },
    tokenId: crypto.randomUUID(),
    expiresAt: now + 60_000,
    state: "s",
  }),
  isAdmin: (user) => user.hostUserId === "admin",
};
const app = createApp({ auth: () => auth }, resolveConfig({ ...example, comments: "signed-in" }, brandUrl));
const T0 = Date.UTC(2026, 10, 1);

const fetchApp = (input: string | URL | Request, init?: RequestInit) => app.fetch(new Request(input, init), env);

const clients: Client[] = [];
async function connect(headers: Record<string, string> = {}, ip = "203.0.113.1", board = app) {
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      request.headers.set("cf-connecting-ip", ip);
      for (const [name, value] of Object.entries(headers)) request.headers.set(name, value);
      return board.fetch(request, env);
    },
  });
  await client.connect(transport);
  clients.push(client);
  return client;
}

type Listed = { posts: { id: number; title: string; status: string; url: string }[]; nextCursor: string | null };
const call = async <T>(client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { result, value: result.structuredContent as T };
};

/** Every page of list_posts, following the cursor. */
async function listAll(client: Client, args: Record<string, unknown>) {
  const posts: Listed["posts"] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const { value }: { value: Listed } = await call<Listed>(client, "list_posts", {
      ...args,
      ...(cursor ? { cursor } : {}),
    });
    posts.push(...value.posts);
    cursor = value.nextCursor;
    pages++;
  } while (cursor);
  return { posts, pages };
}

/** Every page of GET /api/posts, as an anonymous visitor. */
async function apiAll(sort: string, status: string) {
  const ids: number[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ sort, status, ...(cursor ? { cursor } : {}) });
    const page = (await (await fetchApp(`${ORIGIN}/api/posts?${query}`)).json()) as PostPage;
    ids.push(...page.posts.map((p) => p.id));
    cursor = page.nextCursor;
  } while (cursor);
  return ids;
}

let adminCookie: string;

beforeEach(async () => {
  await env.DB.batch(
    ["comments", "moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  await env.DB.prepare(
    "INSERT INTO users (id, host_user_id, display_name) VALUES (1, 'a', 'Maya R.'), (2, 'b', 'Jonas P.'), (3, 'c', 'Voter')",
  ).run();
  // 70 posts over every status, every sixth one hidden, with tied and untied vote counts.
  await env.DB.batch(
    Array.from({ length: 70 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO posts (id, title, details, status, hidden, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
      ).bind(
        i + 1,
        i % 7 === 0 ? `Dark mode ${i + 1}` : `Idea ${i + 1}`,
        i % 6 === 0 ? "Secret hidden details." : `Details of idea ${i + 1}.`,
        STATUSES[i % STATUSES.length],
        i % 6 === 0 ? 1 : 0,
        T0 + ((i * 37) % 70) * 1000,
        T0,
      ),
    ),
  );
  await env.DB.batch(
    Array.from({ length: 70 }, (_, i) =>
      env.DB.prepare("INSERT INTO votes (post_id, user_id) SELECT ?, id FROM users WHERE id <= ?").bind(i + 1, i % 4),
    ),
  );
  // Some votes are this week's and some older, so Trending differs from Top.
  await env.DB.prepare("UPDATE votes SET created_at = ? WHERE (post_id + user_id) % 3 = 0")
    .bind(Date.now() - 30 * 86_400_000)
    .run();
  const signIn = await fetchApp(`${ORIGIN}/api/session`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ token: "admin", state: "s" }),
  });
  if (!((await signIn.json()) as { viewer?: { admin?: boolean } }).viewer?.admin) throw new Error("no admin session");
  adminCookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
});

describe("/mcp", () => {
  it("explains each sort in list_posts, Trending included", async () => {
    const { tools } = await (await connect()).listTools();
    const list = tools.find((tool) => tool.name === "list_posts");
    expect(list?.description).toContain("trending");
    const properties = list?.inputSchema.properties as Record<string, { enum?: string[]; description?: string }>;
    const sort = properties.sort;
    expect(sort?.enum).toEqual(["top", "trending", "new"]);
    expect(sort?.description).toMatch(/trending: most votes cast in the last 7 days/);
  });

  it("lists exactly the three read-only tools to a client with no credentials", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(["board_info", "get_post", "list_posts"]);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint).toBe(true);
    expect(client.getServerVersion()?.name).toBe("cherami");
  });

  it("lists the same posts in the same order as GET /api/posts, for every sort and status, without hidden posts", async () => {
    const client = await connect();
    for (const sort of SORTS) {
      for (const status of ["all", ...STATUSES]) {
        const { posts } = await listAll(client, { sort, status });
        const ids = posts.map((p) => p.id);
        expect(ids, `${sort} ${status}`).toEqual(await apiAll(sort, status));
        expect(ids.some((id) => (id - 1) % 6 === 0)).toBe(false);
      }
    }
    // The seed's older votes make Trending a different order from Top.
    const top = (await listAll(client, { sort: "top" })).posts.map((p) => p.id);
    const trending = (await listAll(client, { sort: "trending" })).posts.map((p) => p.id);
    expect(trending).not.toEqual(top);
    expect(trending.toSorted()).toEqual(top.toSorted());
  });

  it("pages through the whole list with the cursor, without repeats", async () => {
    const { posts, pages } = await listAll(await connect(), { sort: "new" });
    expect(pages).toBe(2);
    expect(posts).toHaveLength(58);
    expect(new Set(posts.map((p) => p.id)).size).toBe(58);
  });

  it("gives each post its fields and its board URL from the board's origin", async () => {
    const client = await connect();
    const { value } = await call<Listed>(client, "list_posts", { sort: "top", status: "done" });
    expect(value.posts[0]).toEqual({
      id: 64,
      title: "Dark mode 64",
      excerpt: "Details of idea 64.",
      status: "done",
      statusLabel: "Shipped",
      voteCount: 3,
      createdAt: new Date(T0 + 21_000).toISOString(),
      url: `${ORIGIN}/posts/64`,
    });
  });

  it("narrows the list to posts matching every word of a query", async () => {
    const client = await connect();
    const { posts } = await listAll(client, { sort: "new", query: "  DARK mode " });
    const ids = posts.map((p) => p.id).sort((a, b) => a - b);
    // Posts 1, 8, ..., 64 are named "Dark mode"; of those 1 and 43 are hidden.
    expect(ids).toEqual([8, 15, 22, 29, 36, 50, 57, 64]);
    expect((await listAll(client, { query: "dark nowhere" })).posts).toEqual([]);
    expect((await listAll(client, { query: "secret" })).posts).toEqual([]);
    expect((await listAll(client, { query: "" })).posts).toHaveLength(58);
    const tooLong = await call(client, "list_posts", { query: "x".repeat(201) });
    expect(tooLong.result.isError).toBe(true);
  });

  it("returns a post with its details, and not-found for hidden and missing posts", async () => {
    const client = await connect();
    const { value } = await call<{ post: { details: string; url: string } }>(client, "get_post", { id: 2 });
    expect(value.post).toMatchObject({ details: "Details of idea 2.", url: `${ORIGIN}/posts/2` });
    for (const id of [1, 7, 9999]) {
      const { result } = await call(client, "get_post", { id });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: "text", text: `Post ${id} not found.` }]);
    }
  });

  it("returns a post's visible comments, oldest first, and counts them in list_posts", async () => {
    await env.DB.prepare(
      `INSERT INTO comments (post_id, author_id, body, created_at, hidden_at, hidden_by) VALUES
        (2, (SELECT id FROM users WHERE host_user_id = 'admin'), 'Second', ?, NULL, NULL),
        (2, 1, 'First', ?, NULL, NULL), (2, 2, 'Spam', ?, ?, 1),
        (1, 2, 'On a hidden post', ?, NULL, NULL)`,
    )
      .bind(T0 + 2000, T0 + 1000, T0 + 3000, T0 + 4000, T0 + 1000)
      .run();
    const client = await connect();
    const { value } = await call<{ post: { commentCount: number; comments: unknown[] } }>(client, "get_post", {
      id: 2,
    });
    expect(value.post.commentCount).toBe(2);
    expect(value.post.comments).toEqual([
      { author: "Maya R.", body: "First", createdAt: new Date(T0 + 1000).toISOString() },
      { author: "Rae T.", admin: true, body: "Second", createdAt: new Date(T0 + 2000).toISOString() },
    ]);
    const { posts } = await listAll(client, { sort: "new" });
    const counted = posts.filter((p) => "commentCount" in p);
    expect(counted).toEqual([expect.objectContaining({ id: 2, commentCount: 2 })]);
    // A post without comments has an empty list; with comments off, there's no list and no count.
    expect((await call<{ post: { comments: unknown[] } }>(client, "get_post", { id: 3 })).value.post.comments).toEqual(
      [],
    );
    const off = createApp({ auth: () => auth }, resolveConfig({ ...example, comments: false }, brandUrl));
    const plain = await connect({}, "203.0.113.2", off);
    const offPost = (await call<{ post: object }>(plain, "get_post", { id: 2 })).value.post;
    expect(offPost).not.toHaveProperty("comments");
    expect(offPost).not.toHaveProperty("commentCount");
  });

  it("answers as the anonymous visitor even with an admin's session or a bearer token", async () => {
    const client = await connect({ cookie: adminCookie, authorization: "Bearer anything" });
    expect((await call(client, "get_post", { id: 1 })).result.isError).toBe(true);
    const { posts } = await listAll(client, { sort: "top" });
    expect(posts.map((p) => p.id)).toEqual(await apiAll("top", "all"));
    expect(JSON.stringify(posts)).not.toMatch(/hidden|moderation|voted|Maya/);
    const { value } = await call<{ postCount: number }>(client, "board_info");
    expect(value.postCount).toBe(58);
  });

  it("describes the board: name, origin, address, statuses with their names and visible counts", async () => {
    const { value } = await call(await connect(), "board_info");
    expect(value).toEqual({
      name: "Lantern",
      origin: ORIGIN,
      url: ORIGIN,
      statuses: [
        { id: "open", label: "Open", postCount: 11 },
        { id: "planned", label: "Planned", postCount: 11 },
        { id: "in_progress", label: "In progress", postCount: 12 },
        { id: "done", label: "Shipped", postCount: 12 },
        { id: "declined", label: "Not planned", postCount: 12 },
      ],
      postCount: 58,
    });
  });

  it("answers 404 when the board turns it off", async () => {
    const off = createApp({ auth: () => auth }, resolveConfig({ ...example, mcp: false }));
    const response = await off.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env,
    );
    expect(response.status).toBe(404);
  });

  it("answers 429 with retry-after over the per-IP limit, and other IPs carry on", async () => {
    const max = LIMITS.mcp[0].max;
    const post = (ip: string) =>
      fetchApp(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "cf-connecting-ip": ip,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < max; i++) expect((await post("198.51.100.7")).status).toBe(200);
    const limited = await post("198.51.100.7");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post("198.51.100.8")).status).toBe(200);
  });

  it("refuses other sites' pages, other methods and batches", async () => {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const foreign = await fetchApp(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: { ...headers, origin: "https://evil.example" },
      body,
    });
    expect(foreign.status).toBe(403);
    const get = await fetchApp(`${ORIGIN}/mcp`, { headers: { accept: "text/event-stream" } });
    expect(get.status).toBe(405);
    const batch = await fetchApp(`${ORIGIN}/mcp`, { method: "POST", headers, body: `[${body},${body}]` });
    expect(batch.status).toBe(400);
  });
});
