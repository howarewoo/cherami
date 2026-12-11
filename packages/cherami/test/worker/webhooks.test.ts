// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { brandUrl, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig, WebhookConfig } from "../../src/config/types";
import { verifyWebhook, type WebhookPayload } from "../../src/host";
import { createApp } from "../../src/worker/app";
import type { AuthAdapter } from "../../src/worker/auth";
import { IMAGE_DELETE_AFTER } from "../../src/worker/database";
import type { PostDetail } from "../../src/worker/posts";
import { PNG } from "../fixtures/images";

// Webhooks on the Worker entry: the board's own routes, D1 and R2, with a stand-in receiver in
// place of `fetch`. The stand-in host signs in whoever its credential names and makes "admin" an admin.
const ORIGIN = example.origin ?? "";
const SECRET = `whsec_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;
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

const RECEIVER = "https://hooks.example.com/cherami";
const board = (webhooks?: WebhookConfig[], config: Partial<CheramiConfig> = {}) =>
  createApp(
    { auth: () => auth },
    resolveConfig({ ...example, ...config, ...(webhooks ? { webhooks } : {}) }, brandUrl),
  );
const withHooks = board([{ url: RECEIVER, secret: "HOOK_SECRET" }]);
const bindings = { ...env, HOOK_SECRET: SECRET };

/** Each request's background work (pruning, webhooks), to wait for. */
let background: Promise<unknown>[] = [];
const ctx = { waitUntil: (promise: Promise<unknown>) => background.push(promise) };
const settled = async () => {
  await Promise.all(background);
  background = [];
};

type Options = { body?: unknown; raw?: Uint8Array; cookie?: string };
function call(app: ReturnType<typeof createApp>, method: string, path: string, options: Options = {}) {
  const headers = new Headers({ origin: ORIGIN });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.raw) headers.set("content-type", "application/octet-stream");
  if (options.cookie) headers.set("cookie", options.cookie);
  const body = (options.raw ?? (options.body === undefined ? null : JSON.stringify(options.body))) as BodyInit | null;
  return app.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), bindings, ctx);
}

async function signIn(who: string) {
  const response = await call(withHooks, "POST", "/api/session", { body: { token: who, state: "s" } });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

/** What the stand-in receiver got: one entry per attempt. */
type Delivery = { url: string; method: string; headers: Headers; body: string };
let deliveries: Delivery[];
/** The receiver's answers, in turn; 200 once they run out. */
let answers: Array<number | "hang">;
let release: () => void;

beforeEach(async () => {
  await settled();
  deliveries = [];
  answers = [];
  const hung = new Promise<void>((done) => (release = done));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    deliveries.push({ url: request.url, method: request.method, headers: request.headers, body: await request.text() });
    const answer = answers.shift() ?? 200;
    if (answer === "hang") {
      await hung;
      return new Response(null, { status: 200 });
    }
    return new Response("ok", { status: answer });
  });
  await env.DB.batch(
    [
      "comments",
      "post_images",
      "moderation_events",
      "votes",
      "posts",
      "sessions",
      "handoff_tokens",
      "rate_limits",
      "users",
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
});
afterEach(() => {
  release();
  vi.restoreAllMocks();
});

async function events() {
  await settled();
  const payloads: WebhookPayload[] = [];
  for (const { url, headers, body } of deliveries) {
    payloads.push(await verifyWebhook(new Request(url, { method: "POST", headers, body }), SECRET));
  }
  return payloads;
}

async function createPost(app: ReturnType<typeof createApp>, cookie: string, body: unknown = { title: "Dark mode" }) {
  const response = await call(app, "POST", "/api/posts", { body, cookie });
  expect(response.status).toBe(201);
  return ((await response.json()) as { post: PostDetail }).post;
}

describe("with webhooks unset", () => {
  it("sends nothing, reads nothing extra and keeps the config as before", async () => {
    const plain = board();
    const member = await signIn("member");
    const admin = await signIn("admin");
    const post = await createPost(plain, member);
    for (const body of [{ status: "planned" }, { hidden: true }, { hidden: false }, { title: "Changed" }]) {
      expect((await call(plain, "PATCH", `/api/posts/${post.id}`, { body, cookie: admin })).status).toBe(200);
    }
    await settled();
    expect(deliveries).toEqual([]);
    const config = resolveConfig(example, brandUrl);
    expect(config).not.toHaveProperty("webhooks");
  });
});

describe("each event", () => {
  it("sends post.created, signed, with the post, the board and who posted it", async () => {
    const member = await signIn("member");
    const post = await createPost(withHooks, member, { title: "Dark mode", details: "Please." });
    const [event, ...more] = await events();
    expect(more).toEqual([]);
    expect(deliveries[0]!.url).toBe(RECEIVER);
    expect(deliveries[0]!.method).toBe("POST");
    expect(deliveries[0]!.headers.get("content-type")).toBe("application/json");
    expect(event).toEqual({
      id: deliveries[0]!.headers.get("webhook-id"),
      type: "post.created",
      timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      board: { name: "Lantern", url: ORIGIN },
      post: {
        id: post.id,
        title: "Dark mode",
        details: "Please.",
        status: "open",
        voteCount: 1,
        author: { displayName: "Maya R." },
        createdAt: post.createdAt,
        updatedAt: post.updatedAt,
        hidden: false,
        url: `${ORIGIN}/posts/${post.id}`,
      },
      actor: { displayName: "Maya R.", hostUserId: "member", admin: false },
    });
    expect(event!.id).toMatch(/^msg_\w+$/);
  });

  it("sends a status change with the previous status, hiding, unhiding and edits, each once", async () => {
    const member = await signIn("member");
    const admin = await signIn("admin");
    const post = await createPost(withHooks, member);
    await settled();
    deliveries = [];
    const patch = async (body: unknown) => {
      expect((await call(withHooks, "PATCH", `/api/posts/${post.id}`, { body, cookie: admin })).status).toBe(200);
      const sent = await events();
      deliveries = [];
      return sent;
    };
    const actor = { displayName: "Rae T.", hostUserId: "admin", admin: true };

    const [planned, ...noMore] = await patch({ status: "planned" });
    expect(noMore).toEqual([]);
    expect(planned).toMatchObject({ type: "post.status_changed", previousStatus: "open", actor });
    expect(planned!.post).toMatchObject({ id: post.id, status: "planned", hidden: false });
    expect(planned!.post).not.toHaveProperty("moderation");
    expect(planned!.post).not.toHaveProperty("history");
    expect(planned!.post).not.toHaveProperty("voted");

    const [hidden] = await patch({ hidden: true });
    expect(hidden).toMatchObject({ type: "post.hidden", actor, post: { hidden: true } });
    expect(hidden).not.toHaveProperty("previousStatus");
    const [unhidden] = await patch({ hidden: false });
    expect(unhidden).toMatchObject({ type: "post.unhidden", post: { hidden: false } });
    const [edited] = await patch({ title: "Dark mode, please" });
    expect(edited).toMatchObject({ type: "post.edited", post: { title: "Dark mode, please" } });

    // One request changing two things sends both events, each with its own ID.
    const both = await patch({ status: "done", details: "Shipped in 2.0." });
    expect(both.map((event) => event.type).sort()).toEqual(["post.edited", "post.status_changed"]);
    expect(new Set(both.map((event) => event.id)).size).toBe(2);
    expect(both.find((event) => event.type === "post.status_changed")).toMatchObject({ previousStatus: "planned" });

    // A change that changes nothing sends nothing.
    expect(await patch({ status: "done", hidden: false })).toEqual([]);
  });

  it("sends image.removed once, when the removal is final, and nothing for a removal that's undone", async () => {
    const member = await signIn("member");
    const admin = await signIn("admin");
    const uploaded = await call(withHooks, "POST", "/api/images", { raw: PNG, cookie: member });
    const { image } = (await uploaded.json()) as { image: { id: string } };
    const post = await createPost(withHooks, member, { title: "Look", images: [image.id] });
    const [created] = await events();
    expect(created!.post.images).toEqual([
      { id: image.id, url: `${ORIGIN}/api/images/${image.id}`, width: 3, height: 2 },
    ]);
    deliveries = [];
    const sent = async () => {
      const payloads = await events();
      deliveries = [];
      return payloads;
    };
    const path = `/api/posts/${post.id}/images/${image.id}`;
    // Any write prunes, and the prune is where a removal becomes final. Votes send no event.
    const write = async () => {
      expect((await call(withHooks, "PUT", `/api/posts/${post.id}/vote`, { cookie: member })).status).toBe(200);
      return sent();
    };
    // The removal's Undo window and file deletion, passed.
    const age = () =>
      env.DB.prepare("UPDATE post_images SET removed_at = removed_at - ? WHERE removed_at IS NOT NULL")
        .bind(IMAGE_DELETE_AFTER + 1)
        .run();

    // Removed, then undone within the window: nothing, then or later.
    expect((await call(withHooks, "DELETE", path, { cookie: admin })).status).toBe(200);
    expect(await sent()).toEqual([]);
    expect((await call(withHooks, "PUT", path, { cookie: admin })).status).toBe(200);
    expect(await sent()).toEqual([]);
    await age();
    expect(await write()).toEqual([]);

    // Removed for good: nothing until its file is deleted after the window, then one event.
    expect((await call(withHooks, "DELETE", path, { cookie: admin })).status).toBe(200);
    expect(await sent()).toEqual([]);
    expect(await write()).toEqual([]);
    await age();
    const [removed, ...noMore] = await write();
    expect(noMore).toEqual([]);
    expect(await env.IMAGES.get(image.id)).toBeNull();
    // The admin who removed it, not the member whose vote ran the prune.
    expect(removed).toMatchObject({
      type: "image.removed",
      image: { id: image.id },
      actor: { displayName: "Rae T.", hostUserId: "admin", admin: true },
      post: { id: post.id, title: "Look" },
    });
    expect(removed!.post).not.toHaveProperty("images");
    expect(await write()).toEqual([]);
  });

  it("sends comment.created, comment.hidden, comment.unhidden and comment.deleted, each once, with the comment", async () => {
    const commenting = board([{ url: RECEIVER, secret: "HOOK_SECRET" }], { comments: "signed-in" });
    const member = await signIn("member");
    const admin = await signIn("admin");
    const post = await createPost(commenting, member);
    await settled();
    deliveries = [];
    const sent = async (method: string, path: string, body?: unknown, cookie = member) => {
      const response = await call(commenting, method, path, { ...(body === undefined ? {} : { body }), cookie });
      expect(response.status).toBeLessThan(300);
      const payloads = await events();
      deliveries = [];
      return { response, payloads };
    };
    const author = { displayName: "Maya R.", hostUserId: "member", admin: false };
    const actor = { displayName: "Rae T.", hostUserId: "admin", admin: true };

    const { response, payloads: created } = await sent("POST", `/api/posts/${post.id}/comments`, { body: "Me too." });
    const { comment } = (await response.json()) as { comment: { id: number; createdAt: string } };
    const expected = { id: comment.id, body: "Me too.", author, createdAt: comment.createdAt, hidden: false };
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      type: "comment.created",
      board: { name: "Lantern", url: ORIGIN },
      comment: expected,
      actor: author,
    });
    expect(created[0]!.post).toMatchObject({ id: post.id, commentCount: 1, url: `${ORIGIN}/posts/${post.id}` });
    expect(created[0]!.post).not.toHaveProperty("canComment");

    const { payloads: hidden } = await sent("PATCH", `/api/comments/${comment.id}`, { hidden: true }, admin);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]).toMatchObject({ type: "comment.hidden", comment: { ...expected, hidden: true }, actor });
    expect(hidden[0]!.post).not.toHaveProperty("commentCount");
    // Hiding again changes nothing and sends nothing.
    expect((await sent("PATCH", `/api/comments/${comment.id}`, { hidden: true }, admin)).payloads).toEqual([]);
    const { payloads: unhidden } = await sent("PATCH", `/api/comments/${comment.id}`, { hidden: false }, admin);
    expect(unhidden).toHaveLength(1);
    expect(unhidden[0]).toMatchObject({ type: "comment.unhidden", comment: expected, actor });

    const { payloads: deleted } = await sent("DELETE", `/api/comments/${comment.id}`);
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toMatchObject({ type: "comment.deleted", comment: expected, actor: author });
    expect(deleted[0]!.post).not.toHaveProperty("commentCount");

    // An admin's comment says so; a refused one sends nothing.
    const { payloads: official } = await sent("POST", `/api/posts/${post.id}/comments`, { body: "Planned." }, admin);
    expect(official[0]).toMatchObject({ comment: { author: actor }, actor });
    expect(
      (await call(commenting, "POST", `/api/posts/${post.id}/comments`, { body: { body: "" }, cookie: member })).status,
    ).toBe(400);
    expect(await events()).toEqual([]);
  });

  it("sends comment events only to the webhooks subscribed to them, and none with comments off", async () => {
    const filtered = board(
      [
        { url: "https://comments.example.com/hook", events: ["comment.created"], secret: "HOOK_SECRET" },
        { url: "https://posts.example.com/hook", events: ["post.created"], secret: "HOOK_SECRET" },
      ],
      { comments: "signed-in" },
    );
    const member = await signIn("member");
    const post = await createPost(filtered, member);
    await call(filtered, "POST", `/api/posts/${post.id}/comments`, { body: { body: "Hi" }, cookie: member });
    const sent = await events();
    expect(sent.map((event, i) => [event.type, new URL(deliveries[i]!.url).host]).sort()).toEqual([
      ["comment.created", "comments.example.com"],
      ["post.created", "posts.example.com"],
    ]);
    deliveries = [];
    const off = board([{ url: RECEIVER, secret: "HOOK_SECRET" }], { comments: false });
    expect(
      (await call(off, "POST", `/api/posts/${post.id}/comments`, { body: { body: "Hi" }, cookie: member })).status,
    ).toBe(404);
    expect(await events()).toEqual([]);
  });

  it("sends each event only to the webhooks subscribed to it", async () => {
    const filtered = board([
      { url: "https://created.example.com/hook", events: ["post.created"], secret: "HOOK_SECRET" },
      { url: "https://status.example.com/hook", events: ["post.status_changed"], secret: "HOOK_SECRET" },
      { url: "https://all.example.com/hook", secret: "HOOK_SECRET" },
    ]);
    const member = await signIn("member");
    const admin = await signIn("admin");
    const post = await createPost(filtered, member);
    await call(filtered, "PATCH", `/api/posts/${post.id}`, { body: { status: "planned" }, cookie: admin });
    await call(filtered, "PATCH", `/api/posts/${post.id}`, { body: { hidden: true }, cookie: admin });
    const sent = await events();
    const to = (type: string) =>
      deliveries.filter((_, i) => sent[i]!.type === type).map(({ url }) => new URL(url).host);
    expect(to("post.created").sort()).toEqual(["all.example.com", "created.example.com"]);
    expect(to("post.status_changed").sort()).toEqual(["all.example.com", "status.example.com"]);
    expect(to("post.hidden")).toEqual(["all.example.com"]);
  });
});

describe("delivery", () => {
  it("retries a 500 twice, then delivers on the third attempt with the same webhook-id", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    answers = [500, 500, 200];
    const member = await signIn("member");
    await createPost(withHooks, member);
    const sent = await events();
    expect(sent).toHaveLength(3);
    expect(new Set(deliveries.map(({ headers }) => headers.get("webhook-id"))).size).toBe(1);
    expect(new Set(sent.map((event) => event.id)).size).toBe(1);
    expect(error).not.toHaveBeenCalled();
  });

  it("logs a failed delivery with the event's ID and the receiver's host, never its path", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    answers = [500, 503, 404];
    const member = await signIn("member");
    await createPost(withHooks, member);
    await settled();
    expect(deliveries).toHaveLength(3);
    const id = deliveries[0]!.headers.get("webhook-id");
    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0]![0]);
    expect(line).toContain(`post.created ${id} to hooks.example.com failed after 3 attempts: status 404`);
    expect(line).not.toContain("/cherami");
  });

  it("answers the board's request the same while a receiver never answers", async () => {
    const plain = board();
    const member = await signIn("member");
    const timed = async (app: ReturnType<typeof createApp>) => {
      const started = performance.now();
      const response = await call(app, "POST", "/api/posts", { body: { title: "Idea" }, cookie: member });
      return { status: response.status, ms: performance.now() - started };
    };
    const without = await timed(plain);
    await settled();
    answers = ["hang"];
    const pending = background.length;
    const withHang = await timed(withHooks);
    expect(withHang.status).toBe(without.status);
    expect(withHang.ms).toBeLessThan(without.ms + 500);
    // The delivery reaches the receiver after the response, and waits on it in waitUntil.
    await vi.waitFor(() => expect(deliveries).toHaveLength(1));
    expect(background.length).toBeGreaterThan(pending);
    let done = false;
    void Promise.all(background).then(() => (done = true));
    await new Promise((wait) => setTimeout(wait, 50));
    expect(done).toBe(false);
    release();
    await settled();
  });

  it("refuses to start without a webhook's secret, naming the webhook", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = board([
      { url: "https://one.example.com/a", secret: "HOOK_SECRET" },
      { url: "https://two.example.com/b", secret: "MISSING_SECRET" },
    ]);
    const response = await call(app, "GET", "/api/posts");
    expect(response.status).toBe(500);
    expect(String(error.mock.calls[0]![0])).toContain(
      "cherami: `webhooks[1]` (two.example.com) needs its secret in the MISSING_SECRET environment variable, which isn't set",
    );
  });
});
