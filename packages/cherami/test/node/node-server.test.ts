// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { once } from "node:events";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import demo from "../../../../examples/demo-host/cherami.config";
import { buildBoard } from "../../src/cli/build";
import { libsqlTarget, migrate } from "../../src/cli/migrate";
import { serve, type BoardServer } from "../../src/node";
import type { Database } from "../../src/worker/database";
import { mintHandoffToken } from "../../src/host";
import { createHandler } from "../../src/worker/handler";
import { libsqlDatabase } from "../../src/worker/libsql";
import { sha256 } from "../../src/worker/session";

// The demo board has images on; these tests turn them off, with no storage (image-storage.test.ts has them).
const example = { ...demo, images: false };

const ORIGIN = example.origin!;
// The example signs in with the secret it shares with the app; serve reads it from the environment.
const SECRET = "lantern-test-secret-0123456789-abcdefghij";
const tmp = mkdtempSync(join(tmpdir(), "cherami-node-"));
const out = join(tmp, "client");
let client: Client;
let board: BoardServer | undefined;

beforeAll(async () => {
  process.env.CHERAMI_SECRET = SECRET;
  // A stand-in for the prebuilt UI, then the example host's brand files, as `cherami build` does.
  const prebuilt = join(tmp, "prebuilt");
  mkdirSync(join(prebuilt, "assets"), { recursive: true });
  writeFileSync(
    join(prebuilt, "index.html"),
    '<!doctype html>\n<html lang="en">\n  <head>\n    <title>Feedback</title>\n  </head>\n  <body></body>\n</html>\n',
  );
  writeFileSync(join(prebuilt, "assets/index-abc.js"), "console.log(1)");
  await buildBoard({
    configPath: resolve("../../examples/demo-host/cherami.config.ts"),
    outDir: out,
    clientDir: prebuilt,
  });
});
afterEach(async () => {
  await board?.close();
  board = undefined;
  client?.close();
  vi.restoreAllMocks();
});
afterAll(() => {
  delete process.env.CHERAMI_SECRET;
  rmSync(tmp, { recursive: true, force: true });
});

async function migrated() {
  client = createClient({ url: ":memory:" });
  await migrate(libsqlTarget(client), "src/worker/d1/migrations");
  return libsqlDatabase(client);
}

const start = async (options: Partial<Parameters<typeof serve>[0]> = {}) =>
  (board = await serve({
    config: example,
    database: await migrated(),
    assets: out,
    port: 0,
    hostname: "127.0.0.1",
    ...options,
  }));

const initialize = (url: string) =>
  new Request(`${url}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }),
  });

describe("cherami/node", () => {
  it("serves the themed board and its files from cherami build output", async () => {
    const { url } = await start();
    const page = await fetch(`${url}/posts/1`, { headers: { accept: "text/html" } });
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-cache");
    const html = await page.text();
    expect(html).toContain('<html lang="en" data-ca-scheme="system">');
    expect(html).toContain("<title>Feedback, Lantern</title>");
    expect(html).toContain('<link rel="stylesheet" href="/brand/theme.css">');
    const theme = await fetch(`${url}/brand/theme.css`);
    expect(theme.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(theme.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
  });

  it("serves pages when its own address is the origin, with no proxy", async () => {
    const free = createNetServer().listen(0, "127.0.0.1");
    await once(free, "listening");
    const { port } = free.address() as AddressInfo;
    free.close();
    const { url } = await start({ config: { ...example, origin: `http://127.0.0.1:${port}` }, port });
    const page = await fetch(`${url}/`, { headers: { accept: "text/html" } });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>Feedback, Lantern</title>");
  });

  it("answers as the configured origin behind a proxy", async () => {
    const { url } = await start();
    const post = (origin: string) =>
      fetch(`${url}/api/posts`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ title: "Idea", details: "" }),
      });
    // The board's own pages send its public origin, not the server's local address.
    expect((await post(ORIGIN)).status).toBe(401);
    expect((await post(url)).status).toBe(403);
    const mcp = await fetch(initialize(url));
    expect(mcp.status).toBe(200);
    expect(await mcp.text()).toContain(ORIGIN);
  });

  it("limits by the connection's address, or by the proxy's header when told to", async () => {
    const keys: string[] = [];
    const counting = (db: Database): Database => ({
      ...db,
      countRequest: (key, ...rest) => (keys.push(key), db.countRequest(key, ...rest)),
    });
    let { url } = await start({ database: counting(await migrated()) });
    await fetch(initialize(url));
    expect(keys.pop()).toBe(`mcp:60000:${await sha256("cherami 127.0.0.1")}`);
    await board!.close();
    client.close();
    ({ url } = await start({ database: counting(await migrated()), clientIpHeader: "X-Forwarded-For" }));
    const request = initialize(url);
    request.headers.set("x-forwarded-for", "198.51.100.7, 203.0.113.9");
    await fetch(request);
    expect(keys.pop()).toBe(`mcp:60000:${await sha256("cherami 203.0.113.9")}`);
  });

  it("applies no migrations when it starts", async () => {
    client = createClient({ url: ":memory:" });
    board = await serve({ config: example, database: libsqlDatabase(client), assets: out, port: 0 });
    const rows = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
    expect(rows.rows).toEqual([]);
  });

  it("refuses a short CHERAMI_SECRET or none when it starts, before it listens", async () => {
    await expect(start({ secret: "short" })).rejects.toThrow(
      "cherami: CHERAMI_SECRET is 5 bytes; it needs at least 32.",
    );
    process.env.CHERAMI_SECRET = "x".repeat(31);
    try {
      await expect(start()).rejects.toThrow("CHERAMI_SECRET is 31 bytes");
      delete process.env.CHERAMI_SECRET;
      await expect(start()).rejects.toThrow("`host.jwksUrl` is missing and CHERAMI_SECRET isn't set");
      process.env.CHERAMI_SECRET = "";
      await expect(start()).rejects.toThrow("`host.jwksUrl` is missing and CHERAMI_SECRET isn't set");
    } finally {
      process.env.CHERAMI_SECRET = SECRET;
    }
    expect(board).toBeUndefined();
  });

  it("signs in with an HS256 token signed with the secret from the environment", async () => {
    const { url } = await start();
    const token = await mintHandoffToken({
      boardOrigin: ORIGIN,
      user: { id: "lantern-maya", name: "Maya R." },
      state: "s1",
      secret: SECRET,
    });
    const response = await fetch(`${url}/api/session`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ token, state: "s1" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
  });
});

describe("createHandler without waitUntil", () => {
  const assets = { fetch: async () => new Response("not found", { status: 404 }) };

  it("prunes after a write, logs a failure, and never fails or holds the response", async () => {
    const db = await migrated();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = createHandler(example, {
      database: {
        ...db,
        pruneExpired: vi.fn<Database["pruneExpired"]>(async () => Promise.reject(new Error("disk full"))),
      },
      assets,
      secret: SECRET,
    });
    const response = await failing(initialize(ORIGIN));
    expect(response.status).toBe(200);
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith("cherami: pruning expired rows failed", expect.any(Error)),
    );

    // A prune that never finishes doesn't hold the response either.
    const pruneExpired = vi.fn<Database["pruneExpired"]>(() => new Promise<void>(() => {}));
    const stuck = createHandler(example, { database: { ...db, pruneExpired }, assets, secret: SECRET });
    expect((await stuck(initialize(ORIGIN))).status).toBe(200);
    expect(pruneExpired).toHaveBeenCalled();
  });

  it("hands the pruning to the platform's waitUntil when it has one", async () => {
    const db = await migrated();
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const handler = createHandler(example, { database: db, assets, secret: SECRET });
    expect((await handler(initialize(ORIGIN), { waitUntil })).status).toBe(200);
    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
  });
});
