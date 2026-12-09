// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { createApp } from "../../src/worker/app";
import type { AuthAdapter } from "../../src/worker/auth";
import type { Database } from "../../src/worker/database";
import { d1Database } from "../../src/worker/d1";

const ORIGIN = example.origin ?? "";
const call = (app: ReturnType<typeof createApp>, method: string, path: string, init: RequestInit = {}) =>
  app.fetch(new Request(`${ORIGIN}${path}`, { method, ...init, headers: { origin: ORIGIN, ...init.headers } }), env);

beforeEach(async () => {
  await env.DB.batch(
    ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});

describe("adapters passed through loadBoard", () => {
  it("routes read and write through the host's database adapter", async () => {
    const listPosts = vi.fn<Database["listPosts"]>(d1Database(env.DB).listPosts);
    const app = createApp({ database: () => ({ ...d1Database(env.DB), listPosts }) });
    expect((await call(app, "GET", "/api/posts?sort=new")).status).toBe(200);
    expect(listPosts).toHaveBeenCalledWith(expect.objectContaining({ sort: "new", viewerId: null }));
  });

  it("signs in through the host's auth adapter, which also answers is-admin", async () => {
    let n = 0;
    const auth: AuthAdapter = {
      verifyHandoff: async (credential, now) => ({
        user: { hostUserId: `u-${credential}`, displayName: "Ada" },
        tokenId: `t-${++n}`,
        expiresAt: now + 60_000,
        state: "s",
      }),
      isAdmin: (user) => user.hostUserId === "u-admin",
    };
    const app = createApp({ auth: () => auth });
    const json = { "content-type": "application/json" };
    const signIn = await call(app, "POST", "/api/session", {
      headers: json,
      body: JSON.stringify({ token: "admin", state: "s" }),
    });
    expect(await signIn.json()).toEqual({ viewer: { displayName: "Ada", admin: true } });
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(await (await call(app, "GET", "/api/session", { headers: { cookie } })).json()).toEqual({
      viewer: { displayName: "Ada", admin: true },
    });
  });

  it("is read-only without an auth adapter: no sign-in, and existing cookies are ignored", async () => {
    const app = createApp({ auth: () => null });
    const json = { "content-type": "application/json" };
    expect(
      (await call(app, "POST", "/api/session", { headers: json, body: JSON.stringify({ token: "x", state: "s" }) }))
        .status,
    ).toBe(404);
    expect(
      (await call(app, "POST", "/api/posts", { headers: json, body: JSON.stringify({ title: "x" }) })).status,
    ).toBe(401);
  });
});
