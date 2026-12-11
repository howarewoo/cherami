// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import demo from "../../../../examples/demo-host/cherami.config";
import { libsqlTarget, migrate } from "../../src/cli/migrate";
import { mintHandoffToken } from "../../src/host";
import { createFunction } from "../../src/vercel";
import type { Database } from "../../src/worker/database";
import { libsqlDatabase } from "../../src/worker/libsql";
import { sha256 } from "../../src/worker/session";

// The demo board has images on; these tests turn them off, with no storage (image-storage.test.ts has them).
const example = { ...demo, images: false };

const ORIGIN = example.origin!;
// The example signs in with the secret it shares with the app; the function reads it from the environment.
const SECRET = "lantern-test-secret-0123456789-abcdefghij";
process.env.CHERAMI_SECRET = SECRET;
// A stand-in for the package's prebuilt UI (dist/client), which the function brands.
const client = mkdtempSync(join(tmpdir(), "cherami-vercel-"));
mkdirSync(join(client, "assets"));
writeFileSync(
  join(client, "index.html"),
  "<!doctype html>\n<html>\n  <head>\n    <title>Feedback</title>\n  </head>\n</html>\n",
);
writeFileSync(join(client, "assets/index-abc.js"), "console.log(1)");

// Vercel's runtime gives @vercel/functions its request context through this global.
const CONTEXT = Symbol.for("@vercel/request-context");
const vercel = globalThis as Record<symbol, unknown>;
let libsql: Client;

afterEach(() => {
  delete vercel[CONTEXT];
  libsql?.close();
  vi.restoreAllMocks();
});
afterAll(() => {
  delete process.env.CHERAMI_SECRET;
  rmSync(client, { recursive: true, force: true });
});

async function migrated() {
  libsql = createClient({ url: ":memory:" });
  await migrate(libsqlTarget(libsql), "src/worker/d1/migrations");
  return libsqlDatabase(libsql);
}

// A Vercel deployment URL: the function answers as the configured origin whatever the host.
const initialize = (headers: Record<string, string> = {}) =>
  new Request("https://cherami-abc123.vercel.app/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }),
  });

describe("cherami/vercel", () => {
  it("serves the board's page from the prebuilt UI, and its redirects", async () => {
    const board = createFunction({ config: example, database: await migrated(), client });
    const page = await board.fetch(
      new Request("https://cherami-abc123.vercel.app/posts/1", { headers: { accept: "text/html" } }),
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(await page.text()).toContain("<title>Feedback, Lantern</title>");
    const index = await board.fetch(new Request("https://cherami-abc123.vercel.app/index.html"));
    expect([index.status, index.headers.get("location")]).toEqual([307, "/"]);
  });

  it("answers as the configured origin on any deployment URL", async () => {
    const board = createFunction({ config: example, database: await migrated(), client });
    const post = (origin: string) =>
      board.fetch(
        new Request("https://cherami-abc123.vercel.app/api/posts", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ title: "Idea", details: "" }),
        }),
      );
    expect((await post(ORIGIN)).status).toBe(401);
    expect((await post("https://cherami-abc123.vercel.app")).status).toBe(403);
    const mcp = await board.fetch(initialize());
    expect(mcp.status).toBe(200);
    expect(await mcp.text()).toContain(ORIGIN);
  });

  it("limits by the client address in Vercel's forwarded header", async () => {
    const keys: string[] = [];
    const db = await migrated();
    const counting: Database = {
      ...db,
      countRequest: (key, ...rest) => (keys.push(key), db.countRequest(key, ...rest)),
    };
    const board = createFunction({ config: example, database: counting, client });
    await board.fetch(initialize({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" }));
    expect(keys.pop()).toBe(`mcp:60000:${await sha256("cherami 203.0.113.9")}`);
  });

  it("hands pruning to Vercel's waitUntil, logs a failure, and never fails the response", async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    vercel[CONTEXT] = { get: () => ({ waitUntil }) };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = await migrated();
    const pruneExpired = vi.fn<Database["pruneExpired"]>(async () => Promise.reject(new Error("disk full")));
    const board = createFunction({ config: example, database: { ...db, pruneExpired }, client });
    expect((await board.fetch(initialize())).status).toBe(200);
    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
    await waitUntil.mock.calls[0]![0];
    expect(pruneExpired).toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("cherami: pruning expired rows failed", expect.any(Error));
  });

  it("refuses a short secret when it's made, and takes one in place of the environment's", async () => {
    const database = await migrated();
    expect(() => createFunction({ config: example, database, client, secret: "short" })).toThrow(
      "cherami: CHERAMI_SECRET is 5 bytes; it needs at least 32.",
    );
    const other = "another-test-secret-0123456789-abcdefghij";
    const board = createFunction({ config: example, database, client, secret: other });
    const exchange = async (secret: string) =>
      board.fetch(
        new Request(`${ORIGIN}/api/session`, {
          method: "POST",
          headers: { origin: ORIGIN, "content-type": "application/json" },
          body: JSON.stringify({
            token: await mintHandoffToken({
              boardOrigin: ORIGIN,
              user: { id: "u1", name: "Maya R." },
              state: "s1",
              secret,
            }),
            state: "s1",
          }),
        }),
      );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await exchange(SECRET)).status).toBe(401);
    expect((await exchange(other)).status).toBe(200);
  });

  it("applies no migrations when it starts or answers", async () => {
    libsql = createClient({ url: ":memory:" });
    const board = createFunction({ config: example, database: libsqlDatabase(libsql), client });
    await board.fetch(new Request("https://cherami-abc123.vercel.app/", { headers: { accept: "text/html" } }));
    const rows = await libsql.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
    expect(rows.rows).toEqual([]);
  });
});
