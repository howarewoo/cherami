// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Webhook } from "standardwebhooks";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import demo from "../../../../examples/demo-host/cherami.config";
import { libsqlTarget, migrate } from "../../src/cli/migrate";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig, WebhookConfig } from "../../src/config/types";
import { mintHandoffToken, verifyWebhook, WebhookVerificationError } from "../../src/host";
import { signWebhook, webhookKey } from "../../src/host/webhook";
import { serve, type BoardServer } from "../../src/node";
import { createFunction } from "../../src/vercel";
import type { Database } from "../../src/worker/database";
import { libsqlDatabase } from "../../src/worker/libsql";

// Webhooks on the Node entry (and Vercel's), against a real HTTP receiver, and the signatures
// against the official Standard Webhooks library.
const example = { ...demo, images: false };
const ORIGIN = example.origin!;
const SECRET = "lantern-test-secret-0123456789-abcdefghij";
const HOOK_SECRET = `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")}`;
const OTHER_SECRET = `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")}`;

// A stand-in for the board's built files: these tests only use the API.
const assets = mkdtempSync(join(tmpdir(), "cherami-webhooks-"));
writeFileSync(
  join(assets, "index.html"),
  "<!doctype html>\n<html>\n  <head>\n    <title>Feedback</title>\n  </head>\n</html>\n",
);

let client: Client | undefined;
let board: BoardServer | undefined;
let receiver: Server | undefined;

beforeAll(() => {
  process.env.CHERAMI_SECRET = SECRET;
  process.env.CHERAMI_WEBHOOK_SECRET = HOOK_SECRET;
});
afterEach(async () => {
  await board?.close();
  board = undefined;
  receiver?.closeAllConnections();
  receiver?.close();
  receiver = undefined;
  client?.close();
  client = undefined;
  vi.restoreAllMocks();
});
afterAll(() => {
  delete process.env.CHERAMI_SECRET;
  delete process.env.CHERAMI_WEBHOOK_SECRET;
  rmSync(assets, { recursive: true, force: true });
});

async function migrated() {
  client = createClient({ url: ":memory:" });
  await migrate(libsqlTarget(client), "src/worker/d1/migrations");
  return libsqlDatabase(client);
}

type Received = { headers: IncomingMessage["headers"]; body: string };

/** A receiver on 127.0.0.1 that answers each request with `answer`, after reading its body. */
async function listen(answer: (received: Received, response: ServerResponse) => void) {
  const received: Received[] = [];
  receiver = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const entry = { headers: request.headers, body };
      received.push(entry);
      answer(entry, response);
    });
  });
  receiver.listen(0, "127.0.0.1");
  await once(receiver, "listening");
  const { port } = receiver.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/hooks/cherami`, received };
}

const hooked = (url: string, more: Partial<WebhookConfig> = {}): CheramiConfig => ({
  ...example,
  webhooks: [{ url, secret: "CHERAMI_WEBHOOK_SECRET", ...more }],
});

async function startBoard(config: CheramiConfig, database?: Database) {
  board = await serve({ config, database: database ?? (await migrated()), assets, port: 0, hostname: "127.0.0.1" });
  return board.url;
}

async function signIn(url: string, user = { id: "lantern-maya", name: "Maya R." }) {
  const token = await mintHandoffToken({
    boardOrigin: ORIGIN,
    user,
    state: "s1",
    secret: SECRET,
  });
  const response = await fetch(`${url}/api/session`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ token, state: "s1" }),
  });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") ?? "").split(";")[0]!;
}

const newPost = (url: string, cookie: string) =>
  fetch(`${url}/api/posts`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", cookie },
    body: JSON.stringify({ title: "Dark mode" }),
  });

const headersOf = (received: Received) => ({
  "webhook-id": String(received.headers["webhook-id"]),
  "webhook-timestamp": String(received.headers["webhook-timestamp"]),
  "webhook-signature": String(received.headers["webhook-signature"]),
});

describe("signatures", () => {
  const key = webhookKey(HOOK_SECRET)!;
  const body = JSON.stringify({ id: "msg_1", type: "post.created" });
  const now = () => Math.floor(Date.now() / 1000);

  it("verify with the Standard Webhooks library, and fail it with a changed body or the wrong secret", async () => {
    const timestamp = now();
    const headers = {
      "webhook-id": "msg_1",
      "webhook-timestamp": String(timestamp),
      "webhook-signature": await signWebhook(key, "msg_1", timestamp, body),
    };
    expect(new Webhook(HOOK_SECRET).verify(body, headers)).toEqual(JSON.parse(body));
    expect(() => new Webhook(HOOK_SECRET).verify(`${body} `, headers)).toThrow("No matching signature found");
    expect(() => new Webhook(OTHER_SECRET).verify(body, headers)).toThrow("No matching signature found");
    // The same signature as the library's own.
    expect(headers["webhook-signature"]).toBe(new Webhook(HOOK_SECRET).sign("msg_1", new Date(timestamp * 1000), body));
  });

  it("verifyWebhook accepts the library's signatures and refuses changed, unsigned, stale or foreign ones", async () => {
    const request = (headers: Record<string, string>, text = body) =>
      new Request("https://app.example.com/hooks", { method: "POST", headers, body: text });
    const signed = (date = new Date()) => ({
      "webhook-id": "msg_1",
      "webhook-timestamp": String(Math.floor(date.getTime() / 1000)),
      "webhook-signature": new Webhook(HOOK_SECRET).sign("msg_1", date, body),
    });
    expect(await verifyWebhook(request(signed()), HOOK_SECRET)).toEqual(JSON.parse(body));
    // Several signatures, space-separated, as during a secret rotation: any one matching is enough.
    const rotating = signed();
    rotating["webhook-signature"] = `v1,${btoa("x".repeat(32))} ${rotating["webhook-signature"]}`;
    expect(await verifyWebhook(request(rotating), HOOK_SECRET)).toEqual(JSON.parse(body));

    const refused = async (promise: Promise<unknown>, message: string) => {
      await expect(promise).rejects.toThrow(WebhookVerificationError);
      await expect(promise).rejects.toThrow(message);
    };
    await refused(verifyWebhook(request(signed(), `${body} `), HOOK_SECRET), "No matching webhook signature");
    await refused(verifyWebhook(request(signed()), OTHER_SECRET), "No matching webhook signature");
    const { "webhook-signature": _, ...unsigned } = signed();
    await refused(verifyWebhook(request(unsigned), HOOK_SECRET), "Missing webhook headers");
    await refused(verifyWebhook(request(signed(new Date(Date.now() - 6 * 60_000))), HOOK_SECRET), "too old or too new");
    await expect(verifyWebhook(request(signed()), "whsec_c2hvcnQ=")).rejects.toThrow(TypeError);
  });

  it("verifyWebhook signs the body once, compares at most 10 signatures, and refuses bad headers before reading it", async () => {
    const sign = vi.spyOn(crypto.subtle, "sign");
    const verify = vi.spyOn(crypto.subtle, "verify");
    const date = new Date();
    const valid = new Webhook(HOOK_SECRET).sign("msg_1", date, body);
    const forged = `v1,${btoa("x".repeat(32))}`;
    const request = (signatures: string, headers: Record<string, string> = {}) =>
      new Request("https://app.example.com/hooks", {
        method: "POST",
        headers: {
          "webhook-id": "msg_1",
          "webhook-timestamp": String(Math.floor(date.getTime() / 1000)),
          "webhook-signature": signatures,
          ...headers,
        },
        body,
      });

    // Nine forged entries and the real one: one HMAC of the body, whatever the count.
    sign.mockClear();
    expect(await verifyWebhook(request([...Array(9).fill(forged), valid].join(" ")), HOOK_SECRET)).toEqual(
      JSON.parse(body),
    );
    expect(sign).toHaveBeenCalledTimes(1);
    expect(verify).not.toHaveBeenCalled();
    // Only the first 10 count.
    sign.mockClear();
    await expect(verifyWebhook(request([...Array(10).fill(forged), valid].join(" ")), HOOK_SECRET)).rejects.toThrow(
      "No matching webhook signature",
    );
    expect(sign).toHaveBeenCalledTimes(1);

    // Oversized or malformed headers are refused before the body is read or signed.
    sign.mockClear();
    const refusedEarly = async (bad: Request, message: string) => {
      await expect(verifyWebhook(bad, HOOK_SECRET)).rejects.toThrow(WebhookVerificationError);
      await expect(verifyWebhook(bad, HOOK_SECRET)).rejects.toThrow(message);
      expect(bad.bodyUsed).toBe(false);
    };
    await refusedEarly(request(Array(30).fill(forged).join(" ")), "Webhook headers are too long");
    await refusedEarly(request(valid, { "webhook-id": "m".repeat(257) }), "Webhook headers are too long");
    for (const timestamp of ["1e9", "-1", "12345678901234", " 1"]) {
      await refusedEarly(request(valid, { "webhook-timestamp": timestamp }), "too old or too new");
    }
    expect(sign).not.toHaveBeenCalled();
  });

  it("reads a secret with or without whsec_, and refuses one that isn't base64 or is under 24 bytes", () => {
    expect(webhookKey(HOOK_SECRET)).toHaveLength(32);
    expect(webhookKey(HOOK_SECRET.slice("whsec_".length))).toEqual(webhookKey(HOOK_SECRET));
    expect(webhookKey("whsec_not base64!")).toBeNull();
    expect(webhookKey(`whsec_${btoa("x".repeat(23))}`)).toBeNull();
  });
});

describe("config", () => {
  const { origin: _origin, ...rest } = example;
  const resolve = (webhooks: unknown, url = "https://feedback.lantern.example") =>
    resolveConfig({ ...rest, url, webhooks: webhooks as WebhookConfig[] });

  it("keeps webhooks out of the browser's config, and out of the board's when unset", () => {
    const config = resolve([{ url: "https://hooks.example.com/a", secret: "HOOK" }]);
    expect(config.webhooks).toEqual([{ url: "https://hooks.example.com/a", events: null, secret: "HOOK" }]);
    expect(publicConfig(config)).not.toHaveProperty("webhooks");
    expect(resolveConfig(example)).not.toHaveProperty("webhooks");
  });

  it("refuses http, except a localhost receiver for a board on localhost, naming the webhook", () => {
    expect(() =>
      resolve([
        { url: "https://a.example.com", secret: "A" },
        { url: "http://b.example.com/x", secret: "B" },
      ]),
    ).toThrow(
      "cherami: `webhooks[1]` (b.example.com) must use https. Only a board on localhost can send to a localhost URL over http, for development.",
    );
    expect(() => resolve([{ url: "http://localhost:8787/hook", secret: "A" }])).toThrow(
      "`webhooks[0]` (localhost:8787) must use https",
    );
    for (const url of ["http://localhost:8787/hook", "http://127.0.0.1:8787/hook"]) {
      expect(resolve([{ url, secret: "A" }], "http://localhost:5173").webhooks?.[0]?.url).toBe(url);
    }
    expect(() => resolve([{ url: "http://hooks.example.com", secret: "A" }], "http://localhost:5173")).toThrow(
      "must use https",
    );
    expect(() => resolve([{ url: "ftp://hooks.example.com", secret: "A" }])).toThrow(
      "`webhooks[0]` (hooks.example.com) needs a `url`",
    );
    expect(() => resolve([{ secret: "A" }])).toThrow("`webhooks[0]` needs a `url`");
    expect(() => resolve([{ url: "https://user:pass@hooks.example.com", secret: "A" }])).toThrow(
      "can't have a user name or password",
    );
  });

  it("refuses a secret that isn't a variable name, and unknown or no events", () => {
    expect(() => resolve([{ url: "https://hooks.example.com", secret: HOOK_SECRET }])).toThrow(
      "`webhooks[0]` (hooks.example.com) needs `secret`, the name of the environment variable holding its secret",
    );
    expect(() => resolve([{ url: "https://hooks.example.com" }])).toThrow("needs `secret`");
    expect(() =>
      resolve([{ url: "https://hooks.example.com", secret: "A", events: ["post.created", "vote.added"] }]),
    ).toThrow("`webhooks[0]` (hooks.example.com) has unknown `events` (vote.added)");
    expect(() => resolve([{ url: "https://hooks.example.com", secret: "A", events: [] }])).toThrow("has no `events`");
    expect(
      resolve([{ url: "https://hooks.example.com", secret: "A", events: ["post.hidden", "post.hidden"] }]).webhooks,
    ).toEqual([{ url: "https://hooks.example.com/", events: ["post.hidden"], secret: "A" }]);
  });
});

describe("cherami/node", () => {
  it("refuses to start without a webhook's secret, or with one that isn't a webhook secret", async () => {
    const config = hooked("https://hooks.example.com/cherami", { secret: "UNSET_WEBHOOK_SECRET" });
    await expect(startBoard(config)).rejects.toThrow(
      "cherami: `webhooks[0]` (hooks.example.com) needs its secret in the UNSET_WEBHOOK_SECRET environment variable, which isn't set",
    );
    process.env.UNSET_WEBHOOK_SECRET = "hunter2";
    try {
      await expect(startBoard(config)).rejects.toThrow(
        "`webhooks[0]` (hooks.example.com) has a secret in UNSET_WEBHOOK_SECRET that isn't a webhook secret",
      );
    } finally {
      delete process.env.UNSET_WEBHOOK_SECRET;
    }
    expect(board).toBeUndefined();
  });

  it("delivers a new post on the third attempt after two 500s, with the same webhook-id", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let answered = 0;
    const { url: hook, received } = await listen((_, response) => {
      response.writeHead(++answered < 3 ? 500 : 200).end();
    });
    const url = await startBoard(hooked(hook));
    const response = await newPost(url, await signIn(url));
    expect(response.status).toBe(201);
    await vi.waitFor(() => expect(received).toHaveLength(3), { timeout: 5000 });
    const ids = new Set(received.map((entry) => entry.headers["webhook-id"]));
    expect(ids.size).toBe(1);
    // Each attempt verifies with the Standard Webhooks library.
    const events = received.map((entry) => new Webhook(HOOK_SECRET).verify(entry.body, headersOf(entry)));
    expect(events[2]).toMatchObject({
      id: [...ids][0],
      type: "post.created",
      board: { name: "Lantern", url: ORIGIN },
      post: { title: "Dark mode", hidden: false, url: expect.stringMatching(`^${ORIGIN}/posts/\\d+$`) },
      actor: { displayName: "Maya R.", hostUserId: "lantern-maya", admin: false },
    });
    expect(error).not.toHaveBeenCalled();
  });

  it("delivers comment.created with the comment, verified by the Standard Webhooks library", async () => {
    const { url: hook, received } = await listen((_, response) => response.writeHead(200).end());
    const url = await startBoard({ ...hooked(hook, { events: ["comment.created"] }), comments: "signed-in" });
    const cookie = await signIn(url);
    const { post } = (await (await newPost(url, cookie)).json()) as { post: { id: number } };
    const response = await fetch(`${url}/api/posts/${post.id}/comments`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      body: JSON.stringify({ body: "Me too." }),
    });
    expect(response.status).toBe(201);
    await vi.waitFor(() => expect(received).toHaveLength(1), { timeout: 5000 });
    const event = new Webhook(HOOK_SECRET).verify(received[0]!.body, headersOf(received[0]!));
    expect(event).toMatchObject({
      type: "comment.created",
      post: { id: post.id, commentCount: 1 },
      comment: {
        body: "Me too.",
        author: { displayName: "Maya R.", hostUserId: "lantern-maya", admin: false },
        hidden: false,
      },
      actor: { displayName: "Maya R.", hostUserId: "lantern-maya", admin: false },
    });
  });

  it("sends the hide or unhide the request made, even when another admin's lands before the read back", async () => {
    const { url: hook, received } = await listen((_, response) => response.writeHead(200).end());
    const database = await migrated();
    const comments = database.comments!;
    // Another admin undoes each change between this request's write and its read back.
    const raced: Database = {
      ...database,
      comments: {
        ...comments,
        async setHidden(id, hidden, actorId, now) {
          const result = await comments.setHidden(id, hidden, actorId, now);
          const other = await comments.setHidden(id, !hidden, actorId, now + 1);
          return result && other ? { comment: other.comment, changed: result.changed } : result;
        },
      },
    };
    const url = await startBoard(
      { ...hooked(hook, { events: ["comment.hidden", "comment.unhidden"] }), comments: "signed-in" },
      raced,
    );
    const cookie = await signIn(url);
    const admin = await signIn(url, { id: "lantern-admin", name: "Ada Admin" });
    const { post } = (await (await newPost(url, cookie)).json()) as { post: { id: number } };
    const added = await fetch(`${url}/api/posts/${post.id}/comments`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      body: JSON.stringify({ body: "Spam" }),
    });
    const { comment } = (await added.json()) as { comment: { id: number } };
    const moderate = async (hidden: boolean) => {
      const response = await fetch(`${url}/api/comments/${comment.id}`, {
        method: "PATCH",
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: admin },
        body: JSON.stringify({ hidden }),
      });
      expect(response.status).toBe(200);
    };
    await moderate(true);
    await vi.waitFor(() => expect(received).toHaveLength(1), { timeout: 5000 });
    // The raced unhide left it visible: hide it again, then unhide it, raced by another hide.
    await comments.setHidden(comment.id, true, 1, Date.now());
    await moderate(false);
    await vi.waitFor(() => expect(received).toHaveLength(2), { timeout: 5000 });
    const events = received.map((entry) => new Webhook(HOOK_SECRET).verify(entry.body, headersOf(entry)));
    expect(events).toMatchObject([
      { type: "comment.hidden", comment: { id: comment.id, hidden: true } },
      { type: "comment.unhidden", comment: { id: comment.id, hidden: false } },
    ]);
  });

  it("answers the board's request the same while a receiver never answers", async () => {
    const plainUrl = await startBoard(example);
    const plainCookie = await signIn(plainUrl);
    let started = performance.now();
    const plain = await newPost(plainUrl, plainCookie);
    const plainMs = performance.now() - started;
    await board!.close();
    client!.close();

    const { url: hook, received } = await listen(() => {});
    const url = await startBoard(hooked(hook));
    const cookie = await signIn(url);
    started = performance.now();
    const response = await newPost(url, cookie);
    const ms = performance.now() - started;
    expect(response.status).toBe(plain.status);
    expect(ms).toBeLessThan(plainMs + 500);
    // The receiver has the event and still hasn't answered.
    await vi.waitFor(() => expect(received).toHaveLength(1));
  });
});

describe("cherami/vercel", () => {
  const CONTEXT = Symbol.for("@vercel/request-context");
  const vercel = globalThis as Record<symbol, unknown>;
  afterEach(() => {
    delete vercel[CONTEXT];
  });

  it("hands the delivery to Vercel's waitUntil", async () => {
    const { url: hook, received } = await listen((_, response) => response.writeHead(204).end());
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    vercel[CONTEXT] = { get: () => ({ waitUntil }) };
    const fn = createFunction({ config: hooked(hook), database: await migrated(), client: assets });
    const call = (path: string, init: RequestInit) =>
      fn.fetch(new Request(`https://cherami-abc123.vercel.app${path}`, init));
    const token = await mintHandoffToken({
      boardOrigin: ORIGIN,
      user: { id: "lantern-maya", name: "Maya R." },
      state: "s1",
      secret: SECRET,
    });
    const session = await call("/api/session", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ token, state: "s1" }),
    });
    const cookie = (session.headers.get("set-cookie") ?? "").split(";")[0]!;
    waitUntil.mockClear();
    const response = await call("/api/posts", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      body: JSON.stringify({ title: "Dark mode" }),
    });
    expect(response.status).toBe(201);
    // Pruning and the delivery.
    expect(waitUntil).toHaveBeenCalledTimes(2);
    await Promise.all(waitUntil.mock.calls.map(([promise]) => promise));
    expect(received).toHaveLength(1);
    expect(new Webhook(HOOK_SECRET).verify(received[0]!.body, headersOf(received[0]!))).toMatchObject({
      type: "post.created",
    });
  });
});
