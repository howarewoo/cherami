// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Hono, type Context } from "hono";
import { SORTS, STATUSES, type BoardConfig, type Sort, type Status } from "../config/types";
import { InvalidHandoff, SignInUnavailable, type Launch } from "./auth";
import { loadBoard, STORAGE_FIX, workerInputs, type Adapters, type Board, type Env, type InputsFor } from "./board";
import { InvalidCursor, InvalidImages, type CommentRecord, type TimelineEventRecord } from "./database";
import { renderShell } from "./html";
import { checkImage, IMAGE_MAX_BYTES, isImageId, newImageId } from "./images";
import { handleMcp } from "./mcp";
import { can, getViewer, publicViewer, type Action, type Viewer } from "./identity";
import {
  COMMENT_PAGE_SIZE,
  PAGE_SIZE,
  QUERY_MAX,
  parseCommentInput,
  parseModerationInput,
  parsePostInput,
  PUBLIC_EVENT_KINDS,
  withoutNul,
  type PostComment,
  type PostDetail,
  type TimelineEntry,
  type TimelineEvent,
} from "./posts";
import { consume, type LimitName } from "./rate-limit";
import { clearedSessionCookie, readSessionToken, sessionCookie, sha256, startSession } from "./session";
import { emit, type WebhookEvent } from "./webhooks";
import type { WebhookComment, WebhookEventType } from "../host/webhook";

const isSort = (value: string): value is Sort => (SORTS as readonly string[]).includes(value);
const isStatus = (value: string): value is Status => (STATUSES as readonly string[]).includes(value);

/** What a platform entry passes with each request. */
export interface Platform {
  /** The board's database, sign-in and static files, for its config (see `loadBoard`). */
  inputs: InputsFor;
  /** Keeps background work (pruning, webhooks) going after the response, where the platform has it. */
  waitUntil?: ((promise: Promise<unknown>) => void) | undefined;
  /** The client's IP address, for the per-address rate limits. */
  clientIp?: string | null | undefined;
  /** How this platform gets file storage, for the error when `images` is on without it (`STORAGE_FIX`). */
  storageFix?: string | undefined;
}

type AppEnv = { Bindings: Platform & { board: Board }; Variables: { board: Board; viewer: Viewer } };

/**
 * Where a request lands on a board at `basePath` (such as "/feedback"; "" at the root of its host):
 * the same request with the base path taken off, for the routes; a redirect from the bare base path
 * to it with a trailing slash ("/feedback" to "/feedback/"); or a 404 for any path not under it.
 */
export function underBasePath(request: Request, basePath: string): Request | Response {
  if (!basePath) return request;
  const url = new URL(request.url);
  if (url.pathname === basePath) {
    return new Response(null, { status: 307, headers: { location: `${basePath}/${url.search}` } });
  }
  if (!url.pathname.startsWith(`${basePath}/`)) {
    return Response.json({ error: "not found" }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  url.pathname = url.pathname.slice(basePath.length);
  return new Request(url, request);
}

/** A redirect the routes answered (a clean URL for a file, say) moved under the base path. */
function withBasePath(response: Response, basePath: string): Response {
  const location = response.headers.get("location");
  if (!basePath || !location?.startsWith("/") || location.startsWith("//")) return response;
  const moved = new Response(response.body, response);
  moved.headers.set("location", `${basePath}${location}`);
  return moved;
}

/**
 * The board's routes, on any platform: a standard Request in, a Response out. Platform entries
 * (`createHandler` in ./handler.ts, `createApp` below for Workers) pass the board's inputs and
 * the platform's extras with each request. A board under a path gets requests at its full public
 * path; the routes below see them with the base path taken off.
 */
export function boardRoutes(boardConfig?: BoardConfig) {
  const app = new Hono<AppEnv>();

  const noStore = { "cache-control": "no-store" };
  const viewerId = (viewer: Viewer) => (viewer.kind === "user" ? viewer.userId : null);

  app.use(async (c, next) => {
    const { board } = c.env;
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
    // Every change must come from the board's own pages (CSRF); bodies are JSON, except an image
    // upload's, which is the image file itself.
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.get("board").config.origin ?? new URL(c.req.url).origin;
      if (c.req.header("origin") !== origin) return c.json({ error: "forbidden" }, 403);
      const type = c.req.header("content-type") ?? "";
      const upload = c.req.method === "POST" && c.req.path === "/api/images";
      if ((c.req.method === "POST" || c.req.method === "PATCH") && !upload && !type.startsWith("application/json")) {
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

  /**
   * Deletes a bounded batch of expired rows after a write, without delaying the response. Every
   * write adds at most a couple of rows, so pruning on each one keeps the tables bounded. With
   * file storage it also deletes the files of expired unattached uploads and of images removed
   * long enough ago that Undo can't bring them back: that's when an image's removal is final, so
   * it sends `image.removed` then. Without the platform's `waitUntil` (a Node server, say) it
   * still runs, just unawaited; either way a failure is logged and never reaches the response.
   */
  function pruneAfterWrite(c: Context<AppEnv>) {
    const { db, storage } = c.get("board");
    const pruning = Promise.resolve()
      .then(async () => {
        const now = Date.now();
        await db.pruneExpired(now);
        if (!storage || !db.images) return;
        const ids = await db.images.claimFiles(now);
        if (!ids.length) return;
        await storage.delete(ids);
        await db.images.forgetFiles(ids, now);
        await sendFinalRemovals(c, ids);
      })
      .catch((error: unknown) => {
        console.error("cherami: pruning expired rows failed", error);
      });
    c.env.waitUntil?.(pruning);
  }

  /**
   * Sends a saved change to the board's webhooks after the response (see ./webhooks.ts). The actor
   * is the signed-in viewer who made it, unless the event names its own. Nothing runs when no
   * webhook wants the event.
   */
  function sendEvent(c: Context<AppEnv>, event: Omit<WebhookEvent, "actor"> & { actor?: WebhookEvent["actor"] }) {
    const { config, webhooks } = c.get("board");
    const viewer = c.get("viewer");
    const actor =
      event.actor ??
      (viewer.kind === "user"
        ? { displayName: viewer.displayName, hostUserId: viewer.hostUserId, admin: viewer.admin }
        : null);
    if (!webhooks.length || !actor) return Promise.resolve();
    const url = config.url ?? `${new URL(c.req.url).origin}${config.basePath}`;
    return emit(webhooks, { ...event, actor }, { name: config.name, url }, c.env.waitUntil);
  }

  /**
   * `image.removed` for the removed images among files just deleted: their Undo window has
   * passed, so the removal is final. The actor is the admin who removed each one. Uploads that
   * expired unattached send nothing, and nothing is read without a webhook that wants the event.
   * The prune running this is already after the response, so it waits for the deliveries.
   */
  async function sendFinalRemovals(c: Context<AppEnv>, ids: string[]) {
    const { db, webhooks } = c.get("board");
    const wanted = webhooks.some((target) => target.events === null || target.events.includes("image.removed"));
    if (!wanted || !db.images) return;
    const deliveries: Promise<unknown>[] = [];
    for (const id of ids) {
      const record = await db.images.find(id);
      if (record?.postId == null || !record.removed || !record.removedBy) continue;
      const post = await db.getPost(record.postId, null, { includeHidden: true });
      if (!post) continue;
      // Only admins remove images.
      const actor = { ...record.removedBy, admin: true };
      deliveries.push(sendEvent(c, { type: "image.removed", post, image: { id }, actor }));
    }
    await Promise.all(deliveries);
  }

  /** The board's comments, or null when they're off (then every comment route answers 404). */
  const commentsOf = (c: Context<AppEnv>) => {
    const { config, db } = c.get("board");
    return config.comments && db.comments ? db.comments : null;
  };

  /**
   * The post with `canComment`, whether this viewer may add a comment now, when comments are on.
   * The page shows the comment box from it, so the rules stay here, in `can`.
   */
  async function withCanComment<T extends PostDetail | null>(c: Context<AppEnv>, post: T): Promise<T> {
    const comments = commentsOf(c);
    if (!post || !comments) return post;
    const state = await comments.postState(post.id);
    const setting = c.get("board").config.comments;
    return { ...post, canComment: state ? can(c.get("viewer"), "comment", { setting, post: state }) : false };
  }

  /** A recorded change as a timeline row, marked when only admins see its kind. */
  function timelineEvent(record: TimelineEventRecord): TimelineEntry {
    const { status, ...rest } = record;
    const event: TimelineEvent = {
      ...rest,
      ...(status ? { status } : {}),
      ...((PUBLIC_EVENT_KINDS as readonly string[]).includes(record.kind) ? {} : { adminOnly: true as const }),
    };
    return { type: "event", event };
  }

  /** A timeline cursor's comment cursor and the time its changes start after, or null when it isn't one. */
  function decodeTimelineCursor(cursor: string): { comments: string; after: number } | null {
    try {
      const value: unknown = JSON.parse(atob(cursor));
      if (
        Array.isArray(value) &&
        value.length === 3 &&
        value[0] === "t" &&
        typeof value[1] === "string" &&
        Number.isSafeInteger(value[2])
      ) {
        return { comments: value[1], after: value[2] as number };
      }
    } catch {
      // Not base64 or not JSON: not a cursor.
    }
    return null;
  }

  /** Whether a comment's author is one of the board's admins: the auth adapter's answer, as for sign-in. */
  const authorIsAdmin = (c: Context<AppEnv>, record: CommentRecord) =>
    c.get("board").auth?.isAdmin({ hostUserId: record.author.hostUserId, displayName: record.author.displayName }) ??
    false;

  /** A comment as this viewer may see it: whether it's theirs, and for admins whether it's hidden. */
  function publicComment(c: Context<AppEnv>, record: CommentRecord): PostComment {
    const viewer = c.get("viewer");
    return {
      id: record.id,
      body: record.body,
      author: { displayName: record.author.displayName, ...(authorIsAdmin(c, record) ? { admin: true as const } : {}) },
      createdAt: record.createdAt,
      ...(can(viewer, "delete_comment", { authorId: record.author.userId }) ? { mine: true as const } : {}),
      ...(record.hidden && can(viewer, "admin") ? { hidden: record.hidden } : {}),
    };
  }

  /**
   * Sends a comment event to the webhooks that want it, after the response: it reads the post
   * (hidden or not) there, so the request never waits on it. Nothing is read when no webhook wants it.
   */
  /** With `hidden`, the comment is sent as this request left it, whatever a later read says. */
  function sendCommentEvent(c: Context<AppEnv>, type: WebhookEventType, record: CommentRecord, hidden?: boolean) {
    const { db, webhooks } = c.get("board");
    if (!webhooks.some((target) => target.events === null || target.events.includes(type))) return;
    const comment: WebhookComment = {
      id: record.id,
      body: record.body,
      author: {
        displayName: record.author.displayName,
        hostUserId: record.author.hostUserId,
        admin: authorIsAdmin(c, record),
      },
      createdAt: record.createdAt,
      hidden: hidden ?? record.hidden !== null,
    };
    const sending = db
      .getPost(record.postId, null, { includeHidden: true })
      .then((post) => (post ? sendEvent(c, { type, post, comment }) : undefined))
      .catch((error: unknown) => console.error(`cherami: webhook ${type} for comment ${record.id} failed`, error));
    c.env.waitUntil?.(sending);
  }

  async function readJson(c: Context<AppEnv>): Promise<unknown> {
    try {
      return await c.req.json();
    } catch {
      return undefined;
    }
  }

  // Health, for `cherami check` and uptime checks: whether the database answers with the tables
  // this release's migrations make. It reads one page of posts the admin way and a session that
  // can't exist, which touch every migration's tables, and says only "ok" or why not: no counts,
  // posts, names or settings.
  app.get("/api/health", async (c) => {
    const { db } = c.get("board");
    const now = Date.now();
    try {
      await db.listPosts({
        sort: "trending",
        status: null,
        cursor: null,
        limit: 1,
        viewerId: 0,
        moderation: true,
        now,
      });
      await db.findSession("", now);
    } catch (error) {
      console.error("cherami: health check failed", error);
      const missing = /no such (table|column)|does not exist/i.test(errorText(error));
      return c.json({ error: missing ? "database_not_migrated" : "database_unavailable" }, 503, noStore);
    }
    return c.json({ status: "ok" }, 200, noStore);
  });

  // Session: who is signed in, the token exchange, and sign-out.

  app.get("/api/session", (c) => c.json({ viewer: publicViewer(c.get("viewer")) }, 200, noStore));

  app.post("/api/session", async (c) => {
    const { auth } = c.get("board");
    if (!auth) return c.json({ error: "sign_in_not_configured" }, 404, noStore);
    // The token, and the state of the sign-in this tab started (from the return URL).
    const body = (await readJson(c)) as { token?: unknown; state?: unknown } | undefined;
    const state = body?.state;
    if (typeof state !== "string" || state.length === 0 || state.length > 255) {
      return c.json({ error: "state required" }, 400, noStore);
    }
    return signInWith(c, body?.token, "handoff", async (token, now) => {
      const handoff = await auth.verifyHandoff(token, now);
      // A token answers one sign-in: the one this tab started, and nobody else's (login CSRF).
      if (handoff.state !== state) throw new InvalidHandoff("it answers a different sign-in");
      return handoff;
    });
  });

  // A launch link (`createLaunchUrl` in cherami/host): an app opens the board already signed in.
  // No tab started it, so there's no state to match; the token is its own kind, lives at most 60
  // seconds and works once, and the page shows who it signed in (the trade-off in the docs).
  app.post("/api/session/launch", async (c) => {
    const { auth } = c.get("board");
    if (!auth) return c.json({ error: "sign_in_not_configured" }, 404, noStore);
    const body = (await readJson(c)) as { token?: unknown } | undefined;
    return signInWith(c, body?.token, "launch", async (token, now) => {
      if (!auth.verifyLaunch) throw new InvalidHandoff("this board's auth adapter doesn't accept launch tokens");
      return auth.verifyLaunch(token, now);
    });
  });

  /**
   * Exchanges a verified token for a session: what the handoff and the launch sign-ins share.
   * `verify` answers the token's user and ID, or why it's refused.
   */
  async function signInWith(
    c: Context<AppEnv>,
    token: unknown,
    kind: "handoff" | "launch",
    verify: (token: string, now: number) => Promise<Launch>,
  ) {
    const { db, auth } = c.get("board");
    if (typeof token !== "string" || token.length === 0 || token.length > 8192) {
      return c.json({ error: "token required" }, 400, noStore);
    }
    const ip = c.env.clientIp ?? "unknown";
    const tooMany = await limited(c, "exchange", await sha256(`cherami ${ip}`));
    if (tooMany) return tooMany;

    const refuse = (why: string) => {
      console.warn(kind === "handoff" ? "cherami: rejected handoff token:" : "cherami: rejected launch token:", why);
      return c.json({ error: "sign_in_again" }, 401, noStore);
    };
    const now = Date.now();
    let verified;
    try {
      verified = await verify(token, now);
    } catch (error) {
      if (error instanceof SignInUnavailable) {
        console.error("cherami: sign-in unavailable", error.cause);
        return c.json({ error: "sign_in_unavailable" }, 503, noStore);
      }
      if (error instanceof InvalidHandoff) return refuse(error.message);
      throw error;
    }

    // IDs are stored and matched exactly, and Postgres can't store NUL (U+0000), so an ID with
    // one is refused on every database. A display name just loses it, as typed text does.
    if (verified.tokenId.includes("\0") || verified.user.hostUserId.includes("\0")) {
      return refuse("an ID has a NUL character");
    }
    const user = { ...verified.user, displayName: withoutNul(verified.user.displayName) };

    // Each token works once: its ID is kept until the token would have expired anyway. Handoff and
    // launch tokens share the one store of used IDs; their kinds are told apart by `typ`.
    if (!(await db.useHandoff(verified.tokenId, verified.expiresAt))) return refuse("already used");

    // Only the host user ID and display name are stored; the name is refreshed on every sign-in.
    const userId = await db.upsertUser(user, now);
    const previous = readSessionToken(c.req.raw, c.get("board").config.basePath);
    if (previous) await db.deleteSession(await sha256(previous));
    const session = await startSession(db, userId, now);
    pruneAfterWrite(c);

    return c.json({ viewer: { displayName: user.displayName, admin: auth!.isAdmin(verified.user) } }, 200, {
      ...noStore,
      "set-cookie": sessionCookie(session.token, session.expiresAt, now, c.get("board").config.basePath),
    });
  }

  app.delete("/api/session", async (c) => {
    const viewer = c.get("viewer");
    const board = c.get("board");
    if (viewer.kind === "user") await board.db.deleteSession(viewer.sessionHash);
    return c.json({ viewer: null }, 200, { ...noStore, "set-cookie": clearedSessionCookie(board.config.basePath) });
  });

  // Posts

  // The public list. Admins get the admin view (hidden flags, latest changes, the hidden count),
  // and `hidden=true` lists only hidden posts, for admins alone. `q` searches the titles and details.
  app.get("/api/posts", async (c) => {
    const sort = c.req.query("sort") ?? "top";
    const status = c.req.query("status") ?? "all";
    const cursorParam = c.req.query("cursor");
    const hidden = c.req.query("hidden");
    const query = c.req.query("q")?.trim() ?? "";
    if (!isSort(sort)) return c.json({ error: "sort must be top, trending or new" }, 400);
    if (status !== "all" && !isStatus(status)) return c.json({ error: "unknown status" }, 400);
    if (hidden !== undefined && hidden !== "true") return c.json({ error: "hidden must be true" }, 400);
    if (query.length > QUERY_MAX) return c.json({ error: `q must be at most ${QUERY_MAX} characters` }, 400);
    if (hidden) {
      const refused = denied(c, "admin");
      if (refused) return refused;
    }
    try {
      const page = await c.get("board").db.listPosts({
        sort,
        status: status === "all" ? null : status,
        query: query || null,
        cursor: cursorParam ?? null,
        limit: PAGE_SIZE,
        viewerId: viewerId(c.get("viewer")),
        hidden: Boolean(hidden),
        moderation: can(c.get("viewer"), "admin"),
        now: Date.now(),
      });
      return c.json(page, 200, noStore);
    } catch (error) {
      if (error instanceof InvalidCursor) return c.json({ error: "invalid cursor" }, 400);
      throw error;
    }
  });

  app.post("/api/posts", async (c) => {
    const refused = denied(c, "post");
    if (refused) return refused;
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const input = parsePostInput(await readJson(c));
    if (!input.ok) return c.json({ error: "invalid", fields: input.errors }, 400, noStore);
    const { config, db } = c.get("board");
    const badImages = c.json({ error: "invalid", fields: [{ field: "images", error: "invalid" }] }, 400, noStore);
    // Images attach only while uploads are on.
    if (input.value.images && (!config.images || !db.images)) return badImages;
    const tooMany = await limited(c, "post", String(viewer.userId));
    if (tooMany) return tooMany;
    let post;
    try {
      post = await db.createPost(viewer.userId, input.value, Date.now());
    } catch (error) {
      if (error instanceof InvalidImages) return badImages;
      throw error;
    }
    pruneAfterWrite(c);
    sendEvent(c, { type: "post.created", post });
    return c.json({ post }, 201, noStore);
  });

  // Images: a signed-in person uploads one image at a time, before posting, as the request body
  // itself. The board checks its type from its bytes, strips its metadata and stores it under a
  // random ID, which the new post then names in `images`.
  app.post("/api/images", async (c) => {
    const { config, db, storage } = c.get("board");
    if (!config.images || !storage || !db.images) return c.json({ error: "not found" }, 404, noStore);
    const refused = denied(c, "post");
    if (refused) return refused;
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const tooLarge = () => c.json({ error: "too_large", max: IMAGE_MAX_BYTES }, 413, noStore);
    if (Number(c.req.header("content-length") ?? 0) > IMAGE_MAX_BYTES) return tooLarge();
    const tooMany = await limited(c, "upload", String(viewer.userId));
    if (tooMany) return tooMany;
    const bytes = await readAtMost(c.req.raw, IMAGE_MAX_BYTES);
    if (!bytes) return tooLarge();
    const image = checkImage(bytes);
    if (!image) return c.json({ error: "unsupported_image" }, 415, noStore);
    const id = newImageId();
    await storage.put(id, image.bytes, { contentType: image.type });
    const record = { id, uploaderId: viewer.userId, type: image.type, size: image.bytes.length };
    try {
      await db.images.add({ ...record, width: image.width, height: image.height }, Date.now());
    } catch (error) {
      await storage.delete([id]).catch(() => {});
      throw error;
    }
    pruneAfterWrite(c);
    return c.json({ image: { id, width: image.width, height: image.height } }, 201, noStore);
  });

  // An image on a post, from the board's own origin. Unattached uploads, removed images and the
  // images of missing posts are 404 for everyone, and a hidden post's for everyone but admins.
  app.on(["GET", "HEAD"], "/api/images/:id", async (c) => {
    const { db, storage } = c.get("board");
    const id = c.req.param("id");
    const notFound = () => c.json({ error: "not found" }, 404, noStore);
    if (!storage || !db.images || !isImageId(id)) return notFound();
    const record = await db.images.find(id);
    if (!record || record.postId === null || record.removed) return notFound();
    if (record.hidden && !can(c.get("viewer"), "admin")) return notFound();
    const file = await storage.get(id);
    if (!file) return notFound();
    // A HEAD sends no body: let the storage close its download.
    if (c.req.method === "HEAD") await file.body.cancel();
    return new Response(c.req.method === "HEAD" ? null : file.body, {
      headers: {
        "content-type": record.type,
        // Left off when the storage can't tell the size, so a download is never cut short.
        ...(file.size === null ? {} : { "content-length": String(file.size) }),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        // The file under an ID never changes. Private, so no shared cache keeps serving it after
        // its post is hidden or the image removed.
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  });

  const postId = (value: string) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  app.get("/api/posts/:id", async (c) => {
    const id = postId(c.req.param("id"));
    if (!id) return c.json({ error: "not found" }, 404);
    const viewer = c.get("viewer");
    // Admins also see hidden posts, with their record; everyone else gets 404 for them.
    const post = await c.get("board").db.getPost(id, viewerId(viewer), { includeHidden: can(viewer, "admin") });
    if (!post) return c.json({ error: "not found" }, 404);
    return c.json({ post: await withCanComment(c, post) }, 200, noStore);
  });

  // Moderation: an admin changes a post's status, visibility, title or details. The change and
  // its record (who and when) are written together.
  app.patch("/api/posts/:id", async (c) => {
    const refused = denied(c, "admin");
    if (refused) return refused;
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const id = postId(c.req.param("id"));
    if (!id) return c.json({ error: "not found" }, 404, noStore);
    const input = parseModerationInput(await readJson(c));
    if (!input.ok) return c.json({ error: "invalid", fields: input.errors }, 400, noStore);
    // Comments lock only while they're on.
    if (input.value.commentsLocked !== undefined && !commentsOf(c)) {
      return c.json({ error: "invalid", fields: [{ field: "commentsLocked", error: "invalid" }] }, 400, noStore);
    }
    const { db, webhooks } = c.get("board");
    // With webhooks, the post as it was, to tell which events the change makes.
    const before = webhooks.length ? await db.getPost(id, null, { includeHidden: true }) : null;
    const post = await db.moderatePost(id, viewer.userId, input.value, Date.now());
    if (!post) return c.json({ error: "not found" }, 404, noStore);
    if (before) {
      if (post.status !== before.status) {
        sendEvent(c, { type: "post.status_changed", post, previousStatus: before.status });
      }
      if (Boolean(post.hidden) !== Boolean(before.hidden)) {
        sendEvent(c, { type: post.hidden ? "post.hidden" : "post.unhidden", post });
      }
      if (post.title !== before.title || post.details !== before.details) sendEvent(c, { type: "post.edited", post });
    }
    return c.json({ post: await withCanComment(c, post) }, 200, noStore);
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
      const result = await c.get("board").db.setVote(id, viewer.userId, method === "put", Date.now());
      if (!result) return c.json({ error: "not found" }, 404, noStore);
      pruneAfterWrite(c);
      return c.json(result, 200, noStore);
    });
  }

  // Moderation: an admin removes one image from a post (DELETE), or undoes that within a few
  // seconds (PUT). The file is deleted later, by a prune after the Undo window has passed.
  for (const method of ["put", "delete"] as const) {
    app[method]("/api/posts/:id/images/:image", async (c) => {
      const refused = denied(c, "admin");
      if (refused) return refused;
      const viewer = c.get("viewer");
      if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
      const { db } = c.get("board");
      const id = postId(c.req.param("id"));
      const image = c.req.param("image");
      if (!id || !isImageId(image) || !db.images) return c.json({ error: "not found" }, 404, noStore);
      const now = Date.now();
      const post =
        method === "delete"
          ? await db.images.remove(id, image, viewer.userId, now)
          : await db.images.restore(id, image, viewer.userId, now);
      if (!post) return c.json({ error: "not found" }, 404, noStore);
      pruneAfterWrite(c);
      return c.json({ post: await withCanComment(c, post) }, 200, noStore);
    });
  }

  // Comments, when the board has them on (`comments` in the config): flat, oldest first, under a
  // post. Everyone who can see the post sees its visible comments; `can(viewer, "comment", …)`
  // decides who may add one. Admins also see hidden ones, marked.
  app.get("/api/posts/:id/comments", async (c) => {
    const comments = commentsOf(c);
    const id = postId(c.req.param("id"));
    if (!comments || !id) return c.json({ error: "not found" }, 404, noStore);
    const viewer = c.get("viewer");
    const admin = can(viewer, "admin");
    // A hidden post hides its comments, as it hides everything else, from everyone but admins.
    const state = await comments.postState(id);
    if (!state || (state.hidden && !admin)) return c.json({ error: "not found" }, 404, noStore);
    try {
      const page = await comments.list(id, {
        cursor: c.req.query("cursor") ?? null,
        limit: COMMENT_PAGE_SIZE,
        includeHidden: admin,
      });
      return c.json(
        {
          comments: page.comments.map((record) => publicComment(c, record)),
          nextCursor: page.nextCursor,
          count: page.count,
        },
        200,
        noStore,
      );
    } catch (error) {
      if (error instanceof InvalidCursor) return c.json({ error: "invalid cursor" }, 400, noStore);
      throw error;
    }
  });

  // A post's timeline: its comments and its recorded changes in one list, oldest first, a page of
  // comments at a time with the changes among them. Everyone sees new statuses, locking and
  // unlocking comments and edits, with who made them; admins see every change, marked admin-only.
  app.get("/api/posts/:id/timeline", async (c) => {
    const comments = commentsOf(c);
    const id = postId(c.req.param("id"));
    if (!comments || !id) return c.json({ error: "not found" }, 404, noStore);
    const admin = can(c.get("viewer"), "admin");
    const state = await comments.postState(id);
    if (!state || (state.hidden && !admin)) return c.json({ error: "not found" }, 404, noStore);
    const cursor = c.req.query("cursor");
    const from = cursor === undefined ? { comments: null, after: null } : decodeTimelineCursor(cursor);
    if (!from) return c.json({ error: "invalid cursor" }, 400, noStore);
    try {
      const page = await comments.list(id, { cursor: from.comments, limit: COMMENT_PAGE_SIZE, includeHidden: admin });
      // The page ends just before the next page's first comment: the changes up to it come now.
      const next = page.nextCursor
        ? (await comments.list(id, { cursor: page.nextCursor, limit: 1, includeHidden: admin })).comments[0]
        : undefined;
      const upTo = next ? Date.parse(next.createdAt) : null;
      const events = await comments.events(id, { after: from.after, upTo, includeAdminOnly: admin });
      const entries: TimelineEntry[] = [];
      let e = 0;
      for (const record of page.comments) {
        const at = Date.parse(record.createdAt);
        while (events[e] && Date.parse(events[e]!.at) <= at) entries.push(timelineEvent(events[e++]!));
        entries.push({ type: "comment", comment: publicComment(c, record) });
      }
      while (events[e]) entries.push(timelineEvent(events[e++]!));
      const nextCursor = page.nextCursor && upTo !== null ? btoa(JSON.stringify(["t", page.nextCursor, upTo])) : null;
      return c.json({ entries, nextCursor, count: page.count }, 200, noStore);
    } catch (error) {
      if (error instanceof InvalidCursor) return c.json({ error: "invalid cursor" }, 400, noStore);
      throw error;
    }
  });

  app.post("/api/posts/:id/comments", async (c) => {
    const comments = commentsOf(c);
    const id = postId(c.req.param("id"));
    if (!comments || !id) return c.json({ error: "not found" }, 404, noStore);
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const state = await comments.postState(id);
    if (!state || (state.hidden && !viewer.admin)) return c.json({ error: "not found" }, 404, noStore);
    if (state.locked) return c.json({ error: "comments_locked" }, 403, noStore);
    if (!can(viewer, "comment", { setting: c.get("board").config.comments, post: state })) {
      return c.json({ error: "forbidden" }, 403, noStore);
    }
    const input = parseCommentInput(await readJson(c));
    if (!input.ok) return c.json({ error: "invalid", fields: input.errors }, 400, noStore);
    const tooMany = await limited(c, "comment", String(viewer.userId));
    if (tooMany) return tooMany;
    // Null when the post was hidden or its comments locked since the check above.
    const record = await comments.add(id, viewer.userId, input.value, Date.now());
    if (!record) return c.json({ error: "comments_locked" }, 403, noStore);
    pruneAfterWrite(c);
    sendCommentEvent(c, "comment.created", record);
    return c.json({ comment: publicComment(c, record) }, 201, noStore);
  });

  // The author deletes their own comment, for good. Nobody else can, admins included: they hide.
  app.delete("/api/comments/:id", async (c) => {
    const comments = commentsOf(c);
    const id = postId(c.req.param("id"));
    if (!comments || !id) return c.json({ error: "not found" }, 404, noStore);
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const record = await comments.find(id);
    if (!record) return c.json({ error: "not found" }, 404, noStore);
    // The author can always delete their own, even one an admin hid. Anyone else is refused, with
    // 404 for a comment they can't see (hidden, or on a hidden post).
    if (!can(viewer, "delete_comment", { authorId: record.author.userId })) {
      const state = await comments.postState(record.postId);
      const seen = viewer.admin || (!record.hidden && state !== null && !state.hidden);
      return seen ? c.json({ error: "forbidden" }, 403, noStore) : c.json({ error: "not found" }, 404, noStore);
    }
    if (!(await comments.delete(id, viewer.userId))) return c.json({ error: "not found" }, 404, noStore);
    pruneAfterWrite(c);
    sendCommentEvent(c, "comment.deleted", record);
    return c.json({ deleted: true }, 200, noStore);
  });

  // Moderation: an admin hides or unhides a comment. Each change goes in the post's record.
  // Answers the comment and the admin view of the post, with its record.
  app.patch("/api/comments/:id", async (c) => {
    const comments = commentsOf(c);
    const id = postId(c.req.param("id"));
    if (!comments || !id) return c.json({ error: "not found" }, 404, noStore);
    const refused = denied(c, "admin");
    if (refused) return refused;
    const viewer = c.get("viewer");
    if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
    const body = (await readJson(c)) as { hidden?: unknown } | undefined;
    if (typeof body?.hidden !== "boolean") {
      return c.json({ error: "invalid", fields: [{ field: "hidden", error: "invalid" }] }, 400, noStore);
    }
    const result = await comments.setHidden(id, body.hidden, viewer.userId, Date.now());
    if (!result) return c.json({ error: "not found" }, 404, noStore);
    // The event is the change this request made, not the comment as read back after it: another
    // admin's hide or unhide landing in between must not turn this one into theirs.
    if (result.changed) {
      sendCommentEvent(c, body.hidden ? "comment.hidden" : "comment.unhidden", result.comment, body.hidden);
    }
    const post = await c.get("board").db.getPost(result.comment.postId, viewer.userId, { includeHidden: true });
    return c.json({ comment: publicComment(c, result.comment), post: await withCanComment(c, post) }, 200, noStore);
  });

  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  // The read-only MCP server, for agents. It always answers as the anonymous viewer (see ./mcp.ts).
  app.all("/mcp", async (c) => {
    const board = c.get("board");
    if (!board.config.mcp) return c.json({ error: "not found" }, 404);
    const origin = board.config.origin ?? new URL(c.req.url).origin;
    // Browsers on other sites may not use it (DNS rebinding); agents send no Origin.
    const from = c.req.header("origin");
    if (from && from !== origin) return c.json({ error: "forbidden" }, 403);
    const ip = c.env.clientIp ?? "unknown";
    const tooMany = await limited(c, "mcp", await sha256(`cherami ${ip}`));
    if (tooMany) return tooMany;
    pruneAfterWrite(c);
    // Links in its answers are under the board's address: its origin and base path.
    const response = await handleMcp(c.req.raw, board, board.config.url ?? `${origin}${board.config.basePath}`);
    response.headers.set("cache-control", "no-store");
    return response;
  });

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

  return {
    /** Answers one request, at the board's full public path. */
    fetch: async (request: Request, platform: Platform): Promise<Response> => {
      // The one config loader, with the request as sent (see `loadBoard`). A board that can't run
      // as configured answers 500 and logs why, as an error in a route does.
      let board: Board;
      try {
        board = loadBoard(platform.inputs, request, boardConfig, platform.storageFix);
      } catch (error) {
        console.error(error);
        return new Response("Internal Server Error", { status: 500 });
      }
      const { basePath } = board.config;
      const routed = underBasePath(request, basePath);
      if (routed instanceof Response) return routed;
      return withBasePath(await app.fetch(routed, { ...platform, board }), basePath);
    },
  };
}

/** An error's message and its causes' messages. */
function errorText(error: unknown): string {
  const parts: string[] = [];
  for (let cause = error, depth = 0; cause && depth < 5; depth++) {
    parts.push(cause instanceof Error ? cause.message : String(cause));
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return parts.join("\n");
}

/** The request's body, or null when it's longer than `max` bytes. */
async function readAtMost(request: Request, max: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * The board as a Worker: `env` gives the board its D1 database and assets binding, or the host's
 * adapters make them from it (`createWorker` in ./factory.ts passes the host's board config).
 */
export function createApp(adapters: Adapters = {}, boardConfig?: BoardConfig) {
  const routes = boardRoutes(boardConfig);
  return {
    fetch: (request: Request, env: Env, ctx?: Pick<ExecutionContext, "waitUntil">) =>
      routes.fetch(request, {
        inputs: workerInputs(env, adapters),
        storageFix: STORAGE_FIX.worker,
        waitUntil: ctx && ((promise: Promise<unknown>) => ctx.waitUntil(promise)),
        clientIp: request.headers.get("cf-connecting-ip"),
      }),
  };
}

export const app = createApp();
