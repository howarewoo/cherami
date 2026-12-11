// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { Client as PgClient, Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import demo from "../../../../examples/demo-host/cherami.config";
import { libsqlTarget, migrate, postgresTarget } from "../../src/cli/migrate";
import type { AuthAdapter } from "../../src/worker/auth";
import type { Database } from "../../src/worker/database";
import { createHandler } from "../../src/worker/handler";
import { libsqlDatabase } from "../../src/worker/libsql";
import { postgresDatabase } from "../../src/worker/postgres";
import { parseModerationInput, parsePostInput, queryWords, type PostDetail } from "../../src/worker/posts";
import { createDatabase, POSTGRES_URL } from "./postgres";

// The demo board has images on; these tests turn them off, with no storage (image-storage.test.ts has them).
const example = { ...demo, images: false };

// Postgres text can't hold NUL (U+0000), so the board drops it from everything people type, the
// same on every adapter: a NUL in a post, an edit, a search or a display name is never a 500.
describe("NUL in what people type", () => {
  it("is dropped from titles, details, edits and search words", () => {
    expect(parsePostInput({ title: "Dark\0 mode", details: "Please\0." })).toEqual({
      ok: true,
      value: { title: "Dark mode", details: "Please." },
    });
    expect(parsePostInput({ title: "\0" })).toMatchObject({
      ok: false,
      errors: [{ field: "title", error: "required" }],
    });
    expect(parseModerationInput({ title: "Better\0", details: "\0New" })).toEqual({
      ok: true,
      value: { title: "Better", details: "New" },
    });
    expect(queryWords("da\0rk \0")).toEqual(["dark"]);
  });
});

const ORIGIN = example.origin!;
const auth: AuthAdapter = {
  verifyHandoff: async (credential, now) => ({
    user: { hostUserId: credential, displayName: "Maya\0 R." },
    tokenId: crypto.randomUUID(),
    expiresAt: now + 60_000,
    state: "s",
  }),
  isAdmin: (user) => user.hostUserId === "admin",
};

function api(database: Database) {
  const handler = createHandler(example, {
    database,
    auth,
    assets: { fetch: async () => new Response(null, { status: 404 }) },
  });
  return async (method: string, path: string, body?: unknown, cookie = "") => {
    const headers = new Headers({ origin: ORIGIN, cookie, accept: "application/json, text/event-stream" });
    if (body !== undefined) headers.set("content-type", "application/json");
    return handler(
      new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? null : JSON.stringify(body) }),
    );
  };
}

async function nulRoundTrip(database: Database) {
  const call = api(database);
  const signIn = async (who: string) => {
    const response = await call("POST", "/api/session", { token: who, state: "s" });
    expect(response.status).toBe(200);
    return (response.headers.get("set-cookie") ?? "").split(";")[0]!;
  };
  const [maya, admin] = [await signIn("maya"), await signIn("admin")];
  // A display name loses it; an ID with one is refused, since IDs are matched exactly.
  expect(await (await call("GET", "/api/session", undefined, maya)).json()).toEqual({
    viewer: { displayName: "Maya R.", admin: false },
  });
  expect((await call("POST", "/api/session", { token: "ma\0ya", state: "s" })).status).toBe(401);

  const created = await call("POST", "/api/posts", { title: "Dark\0 mode", details: "For\0 reports." }, maya);
  expect(created.status).toBe(201);
  const { post } = (await created.json()) as { post: PostDetail };
  expect(post).toMatchObject({ title: "Dark mode", details: "For reports.", author: { displayName: "Maya R." } });

  const edited = await call("PATCH", `/api/posts/${post.id}`, { title: "Dark\0 theme", details: "\0Charts." }, admin);
  expect(edited.status).toBe(200);
  expect(((await edited.json()) as { post: PostDetail }).post).toMatchObject({
    title: "Dark theme",
    details: "Charts.",
  });

  // Search is the MCP's list_posts query.
  const search = await call("POST", "/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "list_posts", arguments: { query: "the\0me cha\0rts" } },
  });
  expect(search.status).toBe(200);
  const text = await search.text();
  expect(text).toContain("Dark theme");
  expect(text).not.toContain('"isError":true');
}

describe("NUL through the API", () => {
  let client: Client | undefined;
  afterAll(() => client?.close());

  it("is dropped on create, edit and search on libSQL", async () => {
    client = createClient({ url: ":memory:" });
    await migrate(libsqlTarget(client), "src/worker/d1/migrations");
    await expect(nulRoundTrip(libsqlDatabase(client))).resolves.toBeUndefined();
  });

  describe.skipIf(!POSTGRES_URL)("on Postgres", () => {
    let database: Awaited<ReturnType<typeof createDatabase>> | undefined;
    let pool: Pool | undefined;
    afterAll(async () => {
      await pool?.end();
      await database?.drop();
    });

    it("is dropped on create, edit and search, with no 500", async () => {
      database = await createDatabase();
      pool = new Pool({ connectionString: database.url });
      const migrator = new PgClient({ connectionString: database.url });
      await migrator.connect();
      await migrate(postgresTarget(migrator), "src/worker/postgres/migrations");
      await migrator.end();
      await expect(nulRoundTrip(postgresDatabase(pool))).resolves.toBeUndefined();
    });
  });
});
