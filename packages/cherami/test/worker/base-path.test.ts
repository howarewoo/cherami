// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import type { CheramiConfig } from "../../src/config/types";
import { mintHandoffToken, signInHandler } from "../../src/host";
import { createWorker } from "../../src/worker/factory";

// The example board, Lantern, served under a path of an existing domain on Workers, the way a zone
// route (example.test/feedback*) sends it requests: at their full public path. Only the location
// setting differs from the board at the root of its own host.
const AT_PATH = "https://example.test/feedback";
const ORIGIN = "https://example.test";
const SECRET = "lantern-test-secret-0123456789-abcdefghij";
const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

// The prebuilt UI's page, with the relative file URLs vite.client.config.ts builds.
const INDEX = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Feedback</title><script type="module" crossorigin src="./assets/index-abc.js"></script><link rel="stylesheet" crossorigin href="./assets/index-abc.css"></head><body><div id="root"></div></body></html>`;

/** Workers static assets for the build, recording the paths the board asks it for. */
const assetPaths: string[] = [];
const ASSETS = {
  async fetch(input: RequestInfo | URL) {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    assetPaths.push(pathname);
    if (pathname === "/index.html") return new Response(null, { status: 307, headers: { location: "/" } });
    if (pathname.startsWith("/assets/") || pathname.startsWith("/brand/")) {
      return new Response("file", { headers: { "content-type": "text/javascript; charset=utf-8" } });
    }
    return new Response(INDEX, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
} as unknown as Fetcher;

const config = (url: string): CheramiConfig => {
  const { origin: _origin, ...rest } = example;
  return { ...rest, url, images: false };
};
const boardAt = (url: string) => {
  const worker = createWorker(config(url));
  return (path: string, init: RequestInit = {}) =>
    worker.fetch!(
      new Request(`${new URL(url).origin}${path}`, { redirect: "manual", ...init }) as never,
      { ...env, ASSETS, CHERAMI_SECRET: SECRET },
      ctx,
    );
};
const board = boardAt(AT_PATH);

const user = { id: "lantern-maya", name: "Maya R." };
const ADMIN = { id: "lantern-admin", name: "Ada Admin" };

/** Signs in through the host's signInHandler for the board at `url`; the cookie and its attributes. */
async function signIn(who = user, url = AT_PATH, at = board) {
  const handler = signInHandler({ boardUrl: url, secret: SECRET, getUser: () => who, signIn: () => new Response() });
  const state = crypto.randomUUID();
  const returnTo = `${url}/posts/1?cherami_state=${state}`;
  const redirect = await handler(new Request(`https://lantern.test/sign-in?return_to=${encodeURIComponent(returnTo)}`));
  const token = new URL(redirect.headers.get("location")!).hash.slice("#token=".length);
  const response = await at(`${new URL(url).pathname.replace(/\/$/, "")}/api/session`, {
    method: "POST",
    headers: { origin: new URL(url).origin, "content-type": "application/json" },
    body: JSON.stringify({ token, state }),
  });
  const setCookie = response.headers.get("set-cookie") ?? "";
  return { response, setCookie, cookie: setCookie.split(";")[0]! };
}

const api = (cookie: string, method: string, path: string, body?: unknown) =>
  board(`/feedback${path}`, {
    method,
    headers: { origin: ORIGIN, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(async () => {
  assetPaths.length = 0;
  await env.DB.batch(
    ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});

describe("a board under a path", () => {
  it("redirects its bare path to the path with a trailing slash, keeping the query", async () => {
    for (const method of ["GET", "HEAD", "POST"]) {
      const response = await board("/feedback?sort=new", { method });
      expect([method, response.status]).toEqual([method, 307]);
      expect(response.headers.get("location")).toBe("/feedback/?sort=new");
    }
  });

  it("answers nothing outside its path", async () => {
    for (const path of [
      "/",
      "/other",
      "/feedbackx",
      "/feedbackx/",
      "/Feedback/",
      "/api/posts",
      "/brand/theme.css",
      "/mcp",
    ]) {
      const response = await board(path);
      expect([path, response.status]).toEqual([path, 404]);
    }
    expect(assetPaths).toEqual([]);
  });

  it("serves its page with every file, link and API call under the path", async () => {
    for (const path of ["/feedback/", "/feedback/posts/12"]) {
      const response = await board(path, { headers: { accept: "text/html" } });
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('src="/feedback/assets/index-abc.js"');
      expect(html).toContain('href="/feedback/assets/index-abc.css"');
      expect(html).toContain('<link rel="stylesheet" href="/feedback/brand/theme.css">');
      expect(html).toContain('<link rel="icon" href="/feedback/brand/favicon.svg">');
      const json = /<script id="cherami-config" type="application\/json">(.*?)<\/script>/.exec(html)?.[1] ?? "";
      expect(JSON.parse(json)).toMatchObject({ basePath: "/feedback", logo: { src: "/feedback/brand/logo.svg" } });
      // No URL in the page points at the root of the host.
      const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
      expect(urls.length).toBeGreaterThan(3);
      expect(urls.filter((url) => !url.startsWith("/feedback/"))).toEqual([]);
    }
    // The static files are asked for at their place in the build, the base path taken off.
    expect(assetPaths).toEqual(["/", "/posts/12"]);
    expect((await board("/feedback/assets/index-abc.js")).status).toBe(200);
    expect(assetPaths.at(-1)).toBe("/assets/index-abc.js");
  });

  it("keeps the static files' own redirects under the path", async () => {
    const response = await board("/feedback/index.html");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/feedback/");
  });

  it("signs in with a session cookie scoped to its path, then posts, votes and moderates", async () => {
    const maya = await signIn();
    expect(maya.response.status).toBe(200);
    expect(maya.setCookie).toMatch(
      /^__Secure-cherami_session=[\w-]{43}; Path=\/feedback\/; HttpOnly; Secure; SameSite=Lax; Max-Age=\d+$/,
    );
    const session = await (await api(maya.cookie, "GET", "/api/session")).json();
    expect(session).toEqual({ viewer: { displayName: "Maya R.", admin: false } });

    const created = await api(maya.cookie, "POST", "/api/posts", { title: "Dark mode", details: "" });
    const { post } = (await created.json()) as { post: { id: number } };
    expect(created.status).toBe(201);
    const admin = await signIn(ADMIN);
    const voted = (await (await api(admin.cookie, "PUT", `/api/posts/${post.id}/vote`)).json()) as {
      voteCount: number;
    };
    expect(voted.voteCount).toBe(2);
    const planned = await api(admin.cookie, "PATCH", `/api/posts/${post.id}`, { status: "planned" });
    expect(planned.status).toBe(200);

    const out = await api(maya.cookie, "DELETE", "/api/session");
    expect(out.headers.get("set-cookie")).toBe(
      "__Secure-cherami_session=; Path=/feedback/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    );
    expect(await (await api(maya.cookie, "GET", "/api/session")).json()).toEqual({ viewer: null });
  });

  it("ignores a session cookie made for the root of the host", async () => {
    const { cookie } = await signIn();
    const value = cookie.split("=")[1];
    const response = await api(`__Host-cherami_session=${value}`, "GET", "/api/session");
    expect(await response.json()).toEqual({ viewer: null });
  });

  it("refuses writes from another origin, as at the root of a host", async () => {
    const { cookie } = await signIn();
    const response = await board("/feedback/api/posts", {
      method: "POST",
      headers: { origin: "https://evil.example", cookie, "content-type": "application/json" },
      body: JSON.stringify({ title: "x" }),
    });
    expect(response.status).toBe(403);
  });

  it("refuses a token minted for another location", async () => {
    for (const boardUrl of [ORIGIN, "https://example.test/other", "https://example.test/feedbackx"]) {
      const token = await mintHandoffToken({ boardUrl, user, state: "s1", secret: SECRET });
      const response = await board("/feedback/api/session", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ token, state: "s1" }),
      });
      expect([boardUrl, response.status]).toEqual([boardUrl, 401]);
    }
  });

  it("answers /mcp under its path, with links under it", async () => {
    const { cookie } = await signIn();
    const { post } = (await (await api(cookie, "POST", "/api/posts", { title: "Export", details: "" })).json()) as {
      post: { id: number };
    };
    const mcp = (id: number, method: string, params: unknown) =>
      board("/feedback/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
    expect(
      (
        await mcp(1, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "t", version: "1" },
        })
      ).status,
    ).toBe(200);
    const listed = await (await mcp(2, "tools/call", { name: "list_posts", arguments: {} })).text();
    expect(listed).toContain(`${AT_PATH}/posts/${post.id}`);
    const info = await (await mcp(3, "tools/call", { name: "board_info", arguments: {} })).text();
    expect(info).toContain(`"url":"${AT_PATH}"`);
  });
});

describe("the same board at the root of its own host", () => {
  const atHost = boardAt("https://feedback.example.test");
  it("keeps the __Host- cookie at Path=/ and serves from the root", async () => {
    const { setCookie } = await signIn(user, "https://feedback.example.test", atHost);
    expect(setCookie).toMatch(
      /^__Host-cherami_session=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=\d+$/,
    );
    const html = await (await atHost("/posts/1", { headers: { accept: "text/html" } })).text();
    expect(html).toContain('src="/assets/index-abc.js"');
    expect(html).toContain('href="/brand/theme.css"');
    expect((await atHost("/index.html")).headers.get("location")).toBe("/");
  });
});
