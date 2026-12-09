// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../fixtures/key-pair-config";
import { clearJwksCache } from "../../src/worker/jwks";
import type { PostDetail, PostPage } from "../../src/worker/posts";
import { SESSION_COOKIE } from "../../src/worker/session";

// The example host config ("Lantern"): no fixed domain, everything comes from config.
const ORIGIN = example.origin ?? "";
const HOST = example.host!;
const JWKS_URL = HOST.jwksUrl!;

// A test host: its own signing keys, published at the configured JWKS URL.
interface TestKey {
  privateKey: CryptoKey;
  jwk: JWK;
}
async function makeKey(kid: string, alg = "ES256"): Promise<TestKey> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  return { privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg, use: "sig" } };
}

let published: JWK[] = [];
let jwksStatus = 200;
let jwksFetches = 0;
let keyA: TestKey;
let keyB: TestKey;

const realFetch = globalThis.fetch;
beforeEach(async () => {
  keyA ??= await makeKey("key-a");
  keyB ??= await makeKey("key-b");
  published = [keyA.jwk];
  jwksStatus = 200;
  jwksFetches = 0;
  await clearJwksCache(JWKS_URL);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== JWKS_URL) return realFetch(input, init);
    jwksFetches++;
    if (jwksStatus !== 200) return new Response("unavailable", { status: jwksStatus });
    return Response.json({ keys: published }, { headers: { "cache-control": "max-age=600" } });
  });
  await env.DB.batch(
    ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  await env.DB.prepare("INSERT INTO users (id, host_user_id, display_name) VALUES (1, 'author', 'Author'); ").run();
  await env.DB.prepare(
    "INSERT INTO posts (id, title, details, status, hidden, author_id) VALUES (1, 'Visible', '', 'open', 0, 1), (2, 'Hidden', '', 'open', 1, 1)",
  ).run();
});
afterEach(() => vi.restoreAllMocks());

let counter = 0;
async function mint(
  claims: Record<string, unknown> = {},
  options: { key?: TestKey; alg?: string; lifetime?: number; issuedAgo?: number } = {},
) {
  const key = options.key ?? keyA;
  const now = Math.floor(Date.now() / 1000) - (options.issuedAgo ?? 0);
  return new SignJWT({ name: "Maya R.", email: "maya@example.com", nonce: TAB_STATE, ...claims })
    .setProtectedHeader({ alg: options.alg ?? "ES256", kid: String(key.jwk.kid) })
    .setSubject(String(claims.sub ?? "lantern-maya"))
    .setAudience(String(claims.aud ?? ORIGIN))
    .setIssuer(String(claims.iss ?? HOST.issuer))
    .setIssuedAt(now)
    .setExpirationTime(now + (options.lifetime ?? 120))
    .setJti(String(claims.jti ?? `jti-${++counter}-${Math.random()}`))
    .sign(key.privateKey);
}

function call(method: string, path: string, options: { body?: unknown; cookie?: string; origin?: string | null } = {}) {
  const headers = new Headers();
  if (options.origin !== null) headers.set("origin", options.origin ?? ORIGIN);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.cookie) headers.set("cookie", options.cookie);
  return exports.default.fetch(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    }),
  );
}

// The state this tab put in the return URL when it started the sign-in.
const TAB_STATE = "tab-state-1";
const exchange = (token: string, cookie?: string, state: string = TAB_STATE) =>
  call("POST", "/api/session", { body: { token, state }, ...(cookie ? { cookie } : {}) });

async function signIn(claims: Record<string, unknown> = {}) {
  const response = await exchange(await mint(claims));
  expect(response.status).toBe(200);
  const setCookie = response.headers.get("set-cookie") ?? "";
  return { response, cookie: setCookie.split(";")[0] ?? "", setCookie };
}

describe("token exchange", () => {
  it("signs in with a valid handoff and sets a locked-down session cookie", async () => {
    const { response, setCookie } = await signIn();
    expect(await response.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
    expect(setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[\\w-]{43};`));
    const flags = setCookie.split(";").map((part) => part.trim());
    expect(flags).toEqual(expect.arrayContaining(["Path=/", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=2592000"]));
    expect(flags.some((flag) => flag.startsWith("Domain"))).toBe(false);
  });

  it("stores only the host user ID and display name, never other claims, and only a hash of the session", async () => {
    const { cookie } = await signIn();
    const user = await env.DB.prepare("SELECT * FROM users WHERE host_user_id = 'lantern-maya'").first();
    expect(Object.keys(user ?? {}).sort()).toEqual(["created_at", "display_name", "host_user_id", "id", "updated_at"]);
    expect(JSON.stringify(user)).not.toContain("example.com");
    const token = cookie.split("=")[1] ?? "";
    const session = await env.DB.prepare("SELECT id_hash FROM sessions").first<{ id_hash: string }>();
    expect(session?.id_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(session?.id_hash).not.toBe(token);
  });

  it("refreshes the display name on each handoff", async () => {
    await signIn({ name: "Maya" });
    await signIn({ name: "  Maya   Rossi  " });
    const users = await env.DB.prepare("SELECT display_name FROM users WHERE host_user_id = 'lantern-maya'").all();
    expect(users.results).toEqual([{ display_name: "Maya Rossi" }]);
  });

  it("knows the viewer from the cookie, and admins from config", async () => {
    const { cookie } = await signIn({ sub: "lantern-admin", name: "Ada" });
    const response = await call("GET", "/api/session", { cookie });
    expect(await response.json()).toEqual({ viewer: { displayName: "Ada", admin: true } });
    expect(await (await call("GET", "/api/session")).json()).toEqual({ viewer: null });
  });

  it("accepts each token only once", async () => {
    const token = await mint();
    expect((await exchange(token)).status).toBe(200);
    const again = await exchange(token);
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: "sign_in_again" });
    expect(again.headers.get("set-cookie")).toBeNull();
  });

  it("only accepts a token for the sign-in this tab started (login CSRF)", async () => {
    // Someone else's token, minted for their own sign-in, sent to this tab.
    const theirs = await exchange(await mint({ nonce: "their-state" }));
    expect(theirs.status).toBe(401);
    expect(await theirs.json()).toEqual({ error: "sign_in_again" });
    // A token without the sign-in's state.
    expect((await exchange(await mint({ nonce: undefined }))).status).toBe(401);
    // No state from the tab at all.
    expect((await call("POST", "/api/session", { body: { token: await mint() } })).status).toBe(400);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>())?.n).toBe(0);
  });

  const rejected: [string, () => Promise<string>][] = [
    ["an expired token", () => mint({}, { issuedAgo: 200 })],
    ["a token for another board", () => mint({ aud: "https://other.example" })],
    ["a token from another issuer", () => mint({ iss: "https://evil.example" })],
    ["a token signed with an unpublished key", async () => mint({}, { key: await makeKey("key-a") })],
    ["a token that lives longer than two minutes", () => mint({}, { lifetime: 600 })],
    ["a token without a display name", () => mint({ name: " " })],
    [
      "a token signed with an algorithm the board doesn't accept",
      async () => mint({}, { key: await makeKey("key-a", "ES384"), alg: "ES384" }),
    ],
    [
      "a tampered token",
      async () => {
        const [header, , signature] = (await mint()).split(".");
        const payload = btoa(
          JSON.stringify({ sub: "someone-else", aud: ORIGIN, iss: HOST.issuer, name: "X", jti: "x", iat: 1, exp: 4e9 }),
        )
          .replace(/=+$/, "")
          .replace(/\+/g, "-")
          .replace(/\//g, "_");
        return `${header}.${payload}.${signature}`;
      },
    ],
    [
      "an unsigned token",
      async () => {
        const [, payload] = (await mint()).split(".");
        return `${btoa(JSON.stringify({ alg: "none" })).replace(/=+$/, "")}.${payload}.`;
      },
    ],
    [
      "a shared-secret (HS256) token",
      () =>
        new SignJWT({ name: "X" })
          .setProtectedHeader({ alg: "HS256", kid: "key-a" })
          .setSubject("x")
          .setAudience(ORIGIN)
          .setIssuer(String(HOST.issuer))
          .setIssuedAt()
          .setExpirationTime("1m")
          .setJti("hs")
          .sign(new TextEncoder().encode("secret")),
    ],
  ];
  for (const [name, token] of rejected) {
    it(`rejects ${name} with "sign in again" and no session`, async () => {
      const response = await exchange(await token());
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "sign_in_again" });
      expect(response.headers.get("set-cookie")).toBeNull();
      expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>())?.n).toBe(0);
    });
  }

  it("rejects a missing token and requests from other origins", async () => {
    expect((await call("POST", "/api/session", { body: {} })).status).toBe(400);
    expect(
      (await call("POST", "/api/session", { body: { token: await mint() }, origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await call("POST", "/api/session", { body: { token: await mint() }, origin: null })).status).toBe(403);
  });

  it("caches the host's keys, and refetches once for a new key ID (rotation)", async () => {
    await signIn();
    await signIn();
    expect(jwksFetches).toBe(1);
    published = [keyA.jwk, keyB.jwk];
    const rotated = await exchange(await mint({}, { key: keyB }));
    expect(rotated.status).toBe(200);
    expect(jwksFetches).toBe(2);
  });

  it("answers 503 when the host's keys can't be fetched, while reading still works", async () => {
    jwksStatus = 500;
    const response = await exchange(await mint());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "sign_in_unavailable" });
    expect((await call("GET", "/api/posts")).status).toBe(200);
  });

  it("keeps verifying with cached keys when the host goes down", async () => {
    await signIn();
    jwksStatus = 500;
    // A token with an unknown key forces a refetch, which fails; known keys keep working.
    expect((await exchange(await mint({}, { key: keyB }))).status).toBe(401);
    expect((await exchange(await mint())).status).toBe(200);
  });

  it("limits exchanges per address", async () => {
    for (let i = 0; i < 20; i++) await exchange("not-a-token");
    const response = await exchange(await mint());
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("sessions", () => {
  it("signs out: the cookie is cleared and the session no longer works", async () => {
    const { cookie } = await signIn();
    const response = await call("DELETE", "/api/session", { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`));
    expect(await (await call("GET", "/api/session", { cookie })).json()).toEqual({ viewer: null });
  });

  it("replaces the previous session when signing in again", async () => {
    const first = await signIn();
    const second = await exchange(await mint(), first.cookie);
    expect(second.status).toBe(200);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>())?.n).toBe(1);
    expect(await (await call("GET", "/api/session", { cookie: first.cookie })).json()).toEqual({ viewer: null });
  });

  it("renews a session past half its life, and ignores an expired one", async () => {
    const { cookie } = await signIn();
    const day = 86_400_000;
    await env.DB.prepare("UPDATE sessions SET expires_at = ?")
      .bind(Date.now() + 10 * day)
      .run();
    const renewed = await call("GET", "/api/session", { cookie });
    expect(renewed.headers.get("set-cookie")).toContain("Max-Age=2592000");
    const fresh = await call("GET", "/api/session", { cookie });
    expect(fresh.headers.get("set-cookie")).toBeNull();
    await env.DB.prepare("UPDATE sessions SET expires_at = ?")
      .bind(Date.now() - 1)
      .run();
    expect(await (await call("GET", "/api/session", { cookie })).json()).toEqual({ viewer: null });
  });
});

describe("posting", () => {
  it("needs a session", async () => {
    const response = await call("POST", "/api/posts", { body: { title: "Idea" } });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "sign_in_required" });
  });

  it("goes live at once with the author's vote", async () => {
    const { cookie } = await signIn();
    const response = await call("POST", "/api/posts", {
      body: { title: "  Weekly\nsummary  ", details: " Every Monday.\r\n\r\nPlease. " },
      cookie,
    });
    expect(response.status).toBe(201);
    const { post } = (await response.json()) as { post: PostDetail };
    expect(post).toMatchObject({
      title: "Weekly summary",
      details: "Every Monday.\n\nPlease.",
      status: "open",
      voteCount: 1,
      voted: true,
      author: { displayName: "Maya R." },
    });
    const page = (await (await call("GET", "/api/posts?sort=new")).json()) as PostPage;
    expect(page.posts[0]).toMatchObject({ id: post.id, voteCount: 1 });
    expect(page.posts[0]).not.toHaveProperty("voted");
  });

  it("enforces length limits in characters", async () => {
    const { cookie } = await signIn();
    const post = (body: unknown) => call("POST", "/api/posts", { body, cookie });
    expect(await (await post({ title: "" })).json()).toEqual({
      error: "invalid",
      fields: [{ field: "title", error: "required" }],
    });
    expect((await post({ title: "x".repeat(121) })).status).toBe(400);
    expect((await post({ title: "é".repeat(120), details: "😀".repeat(5000) })).status).toBe(201);
    expect(await (await post({ title: "ok", details: "x".repeat(5001) })).json()).toEqual({
      error: "invalid",
      fields: [{ field: "details", error: "too_long", max: 5000 }],
    });
  });

  it("doesn't count refused posts against the daily limit", async () => {
    const { cookie } = await signIn();
    for (let i = 0; i < 5; i++) await call("POST", "/api/posts", { body: { title: `Idea ${i}` }, cookie });
    for (let i = 0; i < 20; i++)
      expect((await call("POST", "/api/posts", { body: { title: "Retry" }, cookie })).status).toBe(429);
    const day = await env.DB.prepare("SELECT count FROM rate_limits WHERE key LIKE 'post:86400000:%'").first<{
      count: number;
    }>();
    expect(day?.count).toBe(5);
  });

  it("prunes expired rows on writes, so the tables stay bounded", async () => {
    const { cookie } = await signIn();
    const past = Date.now() - 86_400_000;
    await env.DB.batch(
      Array.from({ length: 30 }, (_, i) =>
        env.DB.prepare("INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?, ?, 1, ?)").bind(
          `old:${i}`,
          past,
          past,
        ),
      ),
    );
    expect((await call("PUT", "/api/posts/1/vote", { cookie, body: {} })).status).toBe(200);
    await vi.waitFor(async () => {
      const old = await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'old:%'").first<{
        n: number;
      }>();
      expect(old?.n).toBe(0);
    });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits").first<{ n: number }>())?.n).toBeGreaterThan(
      0,
    );
  });

  it("limits posts per user: 5 in 10 minutes", async () => {
    const { cookie } = await signIn();
    for (let i = 0; i < 5; i++)
      expect((await call("POST", "/api/posts", { body: { title: `Idea ${i}` }, cookie })).status).toBe(201);
    const response = await call("POST", "/api/posts", { body: { title: "One more" }, cookie });
    expect(response.status).toBe(429);
    const body = (await response.json()) as { retryAfter: number };
    expect(body.retryAfter).toBeGreaterThan(0);
    expect(response.headers.get("retry-after")).toBe(String(body.retryAfter));
  });

  it("rejects writes that aren't JSON", async () => {
    const { cookie } = await signIn();
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/api/posts`, {
        method: "POST",
        headers: { origin: ORIGIN, cookie, "content-type": "text/plain" },
        body: "title=x",
      }),
    );
    expect(response.status).toBe(415);
  });
});

describe("voting", () => {
  it("needs a session", async () => {
    expect((await call("PUT", "/api/posts/1/vote")).status).toBe(401);
  });

  it("toggles one vote per user, idempotently, and shows it in lists", async () => {
    const { cookie } = await signIn();
    const vote = (method: string) => call(method, "/api/posts/1/vote", { cookie, body: {} });
    expect(await (await vote("PUT")).json()).toEqual({ voted: true, voteCount: 1 });
    expect(await (await vote("PUT")).json()).toEqual({ voted: true, voteCount: 1 });
    const page = (await (await call("GET", "/api/posts", { cookie })).json()) as PostPage;
    expect(page.posts.find((p) => p.id === 1)).toMatchObject({ voteCount: 1, voted: true });
    const { post } = (await (await call("GET", "/api/posts/1", { cookie })).json()) as { post: PostDetail };
    expect(post.voted).toBe(true);
    expect(await (await vote("DELETE")).json()).toEqual({ voted: false, voteCount: 0 });
    expect(await (await vote("DELETE")).json()).toEqual({ voted: false, voteCount: 0 });
  });

  it("returns 404 for hidden and missing posts", async () => {
    const { cookie } = await signIn();
    expect((await call("PUT", "/api/posts/2/vote", { cookie, body: {} })).status).toBe(404);
    expect((await call("PUT", "/api/posts/99/vote", { cookie, body: {} })).status).toBe(404);
  });

  it("limits vote changes per user: 60 a minute", async () => {
    const { cookie } = await signIn();
    for (let i = 0; i < 60; i++) await call(i % 2 ? "DELETE" : "PUT", "/api/posts/1/vote", { cookie, body: {} });
    expect((await call("PUT", "/api/posts/1/vote", { cookie, body: {} })).status).toBe(429);
  });
});
