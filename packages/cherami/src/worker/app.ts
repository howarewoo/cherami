import { Hono, type Context } from "hono";
import { SORTS, STATUSES, type Sort, type Status } from "../config/types";
import { loadBoard, type Board, type Env } from "./board";
import { InvalidHandoff, SignInUnavailable, verifyHandoff } from "./handoff";
import { renderShell } from "./html";
import { can, getViewer, publicViewer, type Action, type Viewer } from "./identity";
import { createPost, decodeCursor, getPost, listPosts, parsePostInput, setVote } from "./posts";
import { consume, type LimitName } from "./rate-limit";
import {
  clearedSessionCookie,
  deleteSession,
  insertSession,
  newSession,
  readSessionToken,
  sessionCookie,
  sha256,
} from "./session";

const isSort = (value: string): value is Sort => (SORTS as readonly string[]).includes(value);
const isStatus = (value: string): value is Status => (STATUSES as readonly string[]).includes(value);

type AppEnv = { Bindings: Env; Variables: { board: Board; viewer: Viewer } };
export const app = new Hono<AppEnv>();

const noStore = { "cache-control": "no-store" };
const viewerId = (viewer: Viewer) => (viewer.kind === "user" ? viewer.userId : null);

app.use(async (c, next) => {
  const board = loadBoard(c.env, c.req.raw);
  c.set("board", board);
  // Pages and assets don't need to know who is asking; only the API does.
  if (!c.req.path.startsWith("/api/")) {
    c.set("viewer", { kind: "anonymous" });
    return next();
  }
  const { viewer, renewedCookie } = await getViewer(c.req.raw, board);
  c.set("viewer", viewer);
  await next();
  if (renewedCookie && !c.res.headers.has("set-cookie")) c.res.headers.append("set-cookie", renewedCookie);
});

app.use("/api/*", async (c, next) => {
  if (!can(c.get("viewer"), "read")) return c.json({ error: "forbidden" }, 403);
  // Every change must come from the board's own pages (CSRF); bodies are JSON.
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.get("board").config.origin ?? new URL(c.req.url).origin;
    if (c.req.header("origin") !== origin) return c.json({ error: "forbidden" }, 403);
    const type = c.req.header("content-type") ?? "";
    if (c.req.method === "POST" && !type.startsWith("application/json")) {
      return c.json({ error: "send JSON" }, 415);
    }
  }
  await next();
});

/** Answers 401 or 403 when the viewer may not, or null when they may. */
function denied(c: Context<AppEnv>, action: Action) {
  const viewer = c.get("viewer");
  if (can(viewer, action)) return null;
  return viewer.kind === "user"
    ? c.json({ error: "forbidden" }, 403, noStore)
    : c.json({ error: "sign_in_required" }, 401, noStore);
}

async function limited(c: Context<AppEnv>, name: LimitName, subject: string) {
  const retryAfter = await consume(c.get("board").db, name, subject);
  if (retryAfter === null) return null;
  return c.json({ error: "rate_limited", retryAfter }, 429, { ...noStore, "retry-after": String(retryAfter) });
}

async function readJson(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

// Session: who is signed in, the token exchange, and sign-out.

app.get("/api/session", (c) => c.json({ viewer: publicViewer(c.get("viewer")) }, 200, noStore));

app.post("/api/session", async (c) => {
  const { config, db } = c.get("board");
  if (!config.host || !config.origin) return c.json({ error: "sign_in_not_configured" }, 404, noStore);
  const body = (await readJson(c)) as { token?: unknown } | undefined;
  const token = body?.token;
  if (typeof token !== "string" || token.length === 0 || token.length > 8192) {
    return c.json({ error: "token required" }, 400, noStore);
  }
  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  const tooMany = await limited(c, "exchange", await sha256(`${config.origin} ${ip}`));
  if (tooMany) return tooMany;

  const now = Date.now();
  let handoff;
  try {
    handoff = await verifyHandoff(token, { origin: config.origin, host: config.host, now });
  } catch (error) {
    if (error instanceof SignInUnavailable) {
      console.error("cherami: sign-in unavailable", error.cause);
      return c.json({ error: "sign_in_unavailable" }, 503, noStore);
    }
    if (error instanceof InvalidHandoff) {
      console.warn("cherami: rejected handoff token:", error.message);
      return c.json({ error: "sign_in_again" }, 401, noStore);
    }
    throw error;
  }

  // Each token works once: the jti is kept until the token would have expired anyway.
  const recorded = await db
    .prepare("INSERT INTO handoff_tokens (jti, expires_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .bind(handoff.jti, handoff.expiresAt)
    .run();
  if (recorded.meta.changes !== 1) {
    console.warn("cherami: rejected handoff token: jti already used");
    return c.json({ error: "sign_in_again" }, 401, noStore);
  }

  // Only the host user ID and display name are stored; the name is refreshed on every handoff.
  const user = await db
    .prepare(
      `INSERT INTO users (host_user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (host_user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at
       RETURNING id`,
    )
    .bind(handoff.hostUserId, handoff.displayName, now, now)
    .first<{ id: number }>();
  if (!user) throw new Error("user upsert returned no row");

  const session = await newSession(user.id, now);
  const previous = readSessionToken(c.req.raw);
  await db.batch([
    insertSession(db, session, now),
    ...(previous ? [deleteSession(db, await sha256(previous))] : []),
    // Housekeeping: drop what has expired, a bounded number of rows at a time.
    db
      .prepare(
        "DELETE FROM handoff_tokens WHERE jti IN (SELECT jti FROM handoff_tokens WHERE expires_at < ? LIMIT 100)",
      )
      .bind(now),
    db
      .prepare("DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at < ? LIMIT 100)")
      .bind(now),
    db
      .prepare("DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE expires_at < ? LIMIT 100)")
      .bind(now),
  ]);

  const admin = config.host.adminUserIds.includes(handoff.hostUserId);
  return c.json({ viewer: { displayName: handoff.displayName, admin } }, 200, {
    ...noStore,
    "set-cookie": sessionCookie(session.token, session.expiresAt, now),
  });
});

app.delete("/api/session", async (c) => {
  const viewer = c.get("viewer");
  if (viewer.kind === "user") await deleteSession(c.get("board").db, viewer.sessionHash).run();
  return c.json({ viewer: null }, 200, { ...noStore, "set-cookie": clearedSessionCookie() });
});

// Posts

app.get("/api/posts", async (c) => {
  const sort = c.req.query("sort") ?? "top";
  const status = c.req.query("status") ?? "all";
  const cursorParam = c.req.query("cursor");
  if (!isSort(sort)) return c.json({ error: "sort must be top or new" }, 400);
  if (status !== "all" && !isStatus(status)) return c.json({ error: "unknown status" }, 400);
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) return c.json({ error: "invalid cursor" }, 400);
  const page = await listPosts(c.get("board").db, {
    sort,
    status: status === "all" ? null : status,
    cursor,
    viewerId: viewerId(c.get("viewer")),
  });
  return c.json(page, 200, noStore);
});

app.post("/api/posts", async (c) => {
  const refused = denied(c, "post");
  if (refused) return refused;
  const viewer = c.get("viewer");
  if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
  const input = parsePostInput(await readJson(c));
  if (!input.ok) return c.json({ error: "invalid", fields: input.errors }, 400, noStore);
  const tooMany = await limited(c, "post", String(viewer.userId));
  if (tooMany) return tooMany;
  const post = await createPost(c.get("board").db, viewer.userId, input.value);
  return c.json({ post }, 201, noStore);
});

const postId = (value: string) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

app.get("/api/posts/:id", async (c) => {
  const id = postId(c.req.param("id"));
  if (!id) return c.json({ error: "not found" }, 404);
  const post = await getPost(c.get("board").db, id, viewerId(c.get("viewer")));
  if (!post) return c.json({ error: "not found" }, 404);
  return c.json({ post }, 200, noStore);
});

// Votes: PUT adds the viewer's vote, DELETE removes it. Both are idempotent.
for (const method of ["put", "delete"] as const) {
  app[method]("/api/posts/:id/vote", async (c) => {
    const refused = denied(c, "vote");
    if (refused) return refused;
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const id = postId(c.req.param("id"));
    if (!id) return c.json({ error: "not found" }, 404, noStore);
    const tooMany = await limited(c, "vote", String(viewer.userId));
    if (tooMany) return tooMany;
    const result = await setVote(c.get("board").db, id, viewer.userId, method === "put");
    if (!result) return c.json({ error: "not found" }, 404, noStore);
    return c.json(result, 200, noStore);
  });
}

app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

// Everything else is the prebuilt web app. Pages get the board's brand written into the shell.
app.all("*", async (c) => {
  const { assets, config } = c.get("board");
  let request = c.req.raw;
  if (c.req.header("accept")?.includes("text/html")) {
    // The shell's file never changes when the config does, so never answer a page with 304:
    // the browser would keep a copy carrying the old config.
    const headers = new Headers(request.headers);
    headers.delete("if-none-match");
    headers.delete("if-modified-since");
    request = new Request(request, { headers });
  }
  const response = await assets.fetch(request);
  if (!response.headers.get("content-type")?.includes("text/html")) return response;
  return renderShell(response, config);
});
