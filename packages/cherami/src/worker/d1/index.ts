import { STATUSES, type Sort, type Status } from "../../config/types";
import { InvalidCursor, TRENDING_WINDOW, type Database, type PostQuery, type SessionRecord } from "../database";
import { excerpt, queryWords, type ModerationEvent, type PostDetail, type PostPage, type PostSummary } from "../posts";

/**
 * The part of D1's API the SQL below uses. D1 has it natively; the libSQL adapter (../libsql)
 * provides it over a libSQL client, so both SQLite dialects share this SQL and ./migrations.
 * `batch` runs its statements as one transaction.
 */
export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  batch<T = unknown>(statements: SqlStatement[]): Promise<{ results: T[] }[]>;
}

/**
 * The built-in database adapter: Cloudflare D1. Its schema lives in ./migrations (applied with
 * `wrangler d1 migrations apply`); `posts.vote_count` is kept in step with `votes` by triggers, and
 * `moderation_events` records who changed a post's status, visibility or text, and when.
 */
export function d1Database(db: D1Database): Database {
  return sqlDatabase(db);
}

/** The adapter over any `SqlDatabase`: D1, or libSQL through ../libsql. */
export function sqlDatabase(db: SqlDatabase): Database {
  return {
    listPosts: (query) => listPosts(db, query),
    getPost: (id, viewerId, options) => getPost(db, id, viewerId, options?.includeHidden ?? false),

    async moderatePost(id, actorId, change, now) {
      const exists = await db.prepare("SELECT 1 AS ok FROM posts WHERE id = ?").bind(id).first();
      if (!exists) return null;
      // One batch is one transaction. Each event is written only if its field really differs at
      // that moment, before the update that changes it, so a repeat or a no-op records nothing.
      const event = (kind: ModerationEvent["kind"], status: string | null, differs: string, ...params: unknown[]) =>
        db
          .prepare(
            `INSERT INTO moderation_events (post_id, actor_id, kind, status, created_at)
             SELECT id, ?, ?, ?, ? FROM posts WHERE id = ? AND (${differs})`,
          )
          .bind(actorId, kind, status, now, id, ...params);
      const statements: SqlStatement[] = [];
      const sets: string[] = [];
      const setValues: unknown[] = [];
      const differs: string[] = [];
      const differValues: unknown[] = [];
      const field = (column: string, value: unknown) => {
        sets.push(`${column} = ?`);
        setValues.push(value);
        differs.push(`${column} <> ?`);
        differValues.push(value);
      };
      if (change.status !== undefined) {
        statements.push(event("status", change.status, "status <> ?", change.status));
        field("status", change.status);
      }
      if (change.hidden !== undefined) {
        const hidden = change.hidden ? 1 : 0;
        statements.push(event(change.hidden ? "hidden" : "unhidden", null, "hidden <> ?", hidden));
        field("hidden", hidden);
      }
      const edits = (["title", "details"] as const).filter((key) => change[key] !== undefined);
      if (edits.length) {
        statements.push(
          event("edited", null, edits.map((key) => `${key} <> ?`).join(" OR "), ...edits.map((key) => change[key])),
        );
        for (const key of edits) field(key, change[key]);
      }
      if (!sets.length) return getPost(db, id, actorId, true);
      // SET expressions read the row as it was, so updated_at moves only when something changed.
      statements.push(
        db
          .prepare(
            `UPDATE posts SET ${sets.join(", ")}, updated_at = CASE WHEN ${differs.join(" OR ")} THEN ? ELSE updated_at END
             WHERE id = ?`,
          )
          .bind(...setValues, ...differValues, now, id),
      );
      await db.batch(statements);
      return getPost(db, id, actorId, true);
    },

    async upsertUser(user, now) {
      const row = await db
        .prepare(
          `INSERT INTO users (host_user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (host_user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at
           RETURNING id`,
        )
        .bind(user.hostUserId, user.displayName, now, now)
        .first<{ id: number }>();
      if (!row) throw new Error("user upsert returned no row");
      return row.id;
    },

    async createPost(authorId, input, now) {
      // One batch is one transaction: the post and its author's vote are written together or not at all.
      const [inserted] = await db.batch<{ id: number }>([
        db
          .prepare(
            "INSERT INTO posts (title, details, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
          )
          .bind(input.title, input.details, authorId, now, now),
        db
          .prepare("INSERT INTO votes (post_id, user_id, created_at) VALUES (last_insert_rowid(), ?, ?)")
          .bind(authorId, now),
      ]);
      const id = inserted?.results[0]?.id;
      if (id === undefined) throw new Error("post insert returned no row");
      const post = await getPost(db, id, authorId, false);
      if (!post) throw new Error("new post not found");
      return post;
    },

    async setVote(postId, userId, voted, now) {
      const visible = await db.prepare("SELECT 1 AS ok FROM posts WHERE id = ? AND hidden = 0").bind(postId).first();
      if (!visible) return null;
      const change = voted
        ? db
            .prepare("INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
            .bind(postId, userId, now)
        : db.prepare("DELETE FROM votes WHERE post_id = ? AND user_id = ?").bind(postId, userId);
      const [, count] = await db.batch<{ vote_count: number }>([
        change,
        db.prepare("SELECT vote_count FROM posts WHERE id = ?").bind(postId),
      ]);
      return { voted, voteCount: count?.results[0]?.vote_count ?? 0 };
    },

    async useHandoff(tokenId, expiresAt) {
      const result = await db
        .prepare("INSERT INTO handoff_tokens (jti, expires_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
        .bind(tokenId, expiresAt)
        .run();
      return result.meta.changes === 1;
    },

    async createSession(session, now) {
      await db
        .prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
        .bind(session.idHash, session.userId, now, session.expiresAt)
        .run();
    },

    async findSession(idHash, now): Promise<SessionRecord | null> {
      const row = await db
        .prepare(
          `SELECT s.user_id, s.expires_at, u.host_user_id, u.display_name
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id_hash = ? AND s.expires_at > ?`,
        )
        .bind(idHash, now)
        .first<{ user_id: number; expires_at: number; host_user_id: string; display_name: string }>();
      return row
        ? {
            userId: row.user_id,
            hostUserId: row.host_user_id,
            displayName: row.display_name,
            expiresAt: row.expires_at,
          }
        : null;
    },

    async extendSession(idHash, expiresAt) {
      await db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").bind(expiresAt, idHash).run();
    },

    async deleteSession(idHash) {
      await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(idHash).run();
    },

    async countRequest(key, windowStart, expiresAt) {
      const row = await db
        .prepare(
          `INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?, ?, 1, ?)
           ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
           RETURNING count`,
        )
        .bind(key, windowStart, expiresAt)
        .first<{ count: number }>();
      return row?.count ?? 0;
    },

    async pruneExpired(now) {
      await db.batch([
        db
          .prepare(
            "DELETE FROM handoff_tokens WHERE jti IN (SELECT jti FROM handoff_tokens WHERE expires_at < ? LIMIT 100)",
          )
          .bind(now),
        db
          .prepare(
            "DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at < ? LIMIT 100)",
          )
          .bind(now),
        db
          .prepare(
            "DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE expires_at < ? LIMIT 100)",
          )
          .bind(now),
      ]);
    },
  };
}

/** A post row, as both SQL dialects return it (booleans as 0 or 1). Shared with ../postgres. */
export interface PostRow {
  id: number;
  title: string;
  details: string;
  status: Status;
  vote_count: number;
  display_name: string;
  created_at: number;
  updated_at: number;
  voted?: number;
  /** Trending only: votes cast in the window. */
  recent?: number;
  hidden?: number;
  last_status?: string | null;
  last_visibility?: string | null;
}

export interface EventRow {
  kind: ModerationEvent["kind"];
  status: Status | null;
  display_name: string;
  created_at: number;
}

/**
 * Cursor: the last row's sort key and id, so pages stay stable as posts are added. Top and New
 * keep [key, id]. Trending keeps [recent votes, votes, created_at, id, window end]: the window end
 * pins "now" from the first page, so later pages count the same votes however much time passes.
 */
function encodeCursor(sort: Sort, row: PostRow, windowEnd: number) {
  const value =
    sort === "trending"
      ? [row.recent ?? 0, row.vote_count, row.created_at, row.id, windowEnd]
      : [sort === "top" ? row.vote_count : row.created_at, row.id];
  return btoa(JSON.stringify(value));
}

export function decodeCursor(sort: Sort, cursor: string): number[] {
  try {
    const value: unknown = JSON.parse(atob(cursor));
    if (Array.isArray(value) && value.length === (sort === "trending" ? 5 : 2) && value.every(Number.isSafeInteger)) {
      return value as number[];
    }
  } catch {
    // Fall through.
  }
  throw new InvalidCursor(cursor);
}

const iso = (ms: number) => new Date(ms).toISOString();

export const toEvent = (row: EventRow): ModerationEvent => ({
  kind: row.kind,
  status: row.status,
  by: { displayName: row.display_name },
  at: iso(row.created_at),
});
const parseEvent = (json: string | null | undefined) => (json ? toEvent(JSON.parse(json) as EventRow) : null);

function summary(row: PostRow): PostSummary {
  return {
    id: row.id,
    title: row.title,
    excerpt: excerpt(row.details),
    status: row.status,
    voteCount: row.vote_count,
    author: { displayName: row.display_name },
    createdAt: iso(row.created_at),
    ...(row.voted === undefined ? {} : { voted: row.voted === 1 }),
    ...(row.hidden === undefined
      ? {}
      : {
          hidden: row.hidden === 1,
          moderation: { status: parseEvent(row.last_status), visibility: parseEvent(row.last_visibility) },
        }),
  };
}

// The viewer's vote as a column, or nothing for anonymous visitors.
const votedColumn = (viewerId: number | null) =>
  viewerId === null ? "" : ", EXISTS (SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted";

// The admin view's columns: the hidden flag and the latest status and visibility changes (as JSON).
const latestEvent = (kinds: string) =>
  `(SELECT json_object('kind', e.kind, 'status', e.status, 'display_name', a.display_name, 'created_at', e.created_at)
    FROM moderation_events e JOIN users a ON a.id = e.actor_id
    WHERE e.post_id = p.id AND e.kind IN (${kinds}) ORDER BY e.id DESC LIMIT 1)`;
const moderationColumns = (moderation: boolean) =>
  moderation
    ? `, p.hidden, ${latestEvent("'status'")} AS last_status, ${latestEvent("'hidden', 'unhidden'")} AS last_visibility`
    : "";

async function listPosts(db: SqlDatabase, query: PostQuery): Promise<PostPage> {
  const { viewerId, limit, sort } = query;
  const cursor = query.cursor === null ? null : decodeCursor(sort, query.cursor);
  const trending = sort === "trending";
  // Trending counts the votes in (windowEnd - 7 days, windowEnd]; a cursor carries its windowEnd.
  const windowEnd = trending && cursor ? cursor[4]! : query.now;
  const keys = trending
    ? ["p.recent", "p.vote_count", "p.created_at", "p.id"]
    : [sort === "top" ? "p.vote_count" : "p.created_at", "p.id"];
  const moderation = query.moderation ?? false;
  const where = [query.hidden ? "p.hidden = 1" : "p.hidden = 0"];
  const params: (string | number)[] = [];
  if (query.status) {
    where.push("p.status = ?");
    params.push(query.status);
  }
  const words = queryWords(query.query);
  if (words.length) {
    // One parameter for every word (D1 limits a statement's parameters): a JSON list of LIKE
    // patterns with backslash, % and _ escaped. LIKE ignores case for A to Z.
    where.push(
      `NOT EXISTS (SELECT 1 FROM json_each(?) w WHERE NOT (p.title LIKE w.value ESCAPE '\\' OR p.details LIKE w.value ESCAPE '\\'))`,
    );
    params.push(JSON.stringify(words.map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`)));
  }
  if (cursor) {
    // Every key sorts descending, so the next page is the rows below the last one's keys.
    where.push(`(${keys.join(", ")}) < (${keys.map(() => "?").join(", ")})`);
    params.push(...cursor.slice(0, keys.length));
  }
  // Trending ranks by a per-post count of recent votes (cheap with the votes_recent index).
  const source = trending
    ? `(SELECT posts.*, (SELECT COUNT(*) FROM votes v WHERE v.post_id = posts.id AND v.created_at > ? AND v.created_at <= ?) AS recent FROM posts)`
    : "posts";
  const sourceParams = trending ? [windowEnd - TRENDING_WINDOW, windowEnd] : [];
  const list = db
    .prepare(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${trending ? ", p.recent" : ""}${votedColumn(viewerId)}${moderationColumns(moderation)}
       FROM ${source} p JOIN users u ON u.id = p.author_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${keys.map((key) => `${key} DESC`).join(", ")}
       LIMIT ?`,
    )
    .bind(...(viewerId === null ? [] : [viewerId]), ...sourceParams, ...params, limit + 1);
  // Status counts are always the public ones; the admin view adds how many posts are hidden.
  const counts = db.prepare("SELECT hidden, status, COUNT(*) AS count FROM posts GROUP BY hidden, status");
  const [rows, countRows] = await db.batch<unknown>([list, counts]);
  return postPage(query, (rows?.results ?? []) as PostRow[], (countRows?.results ?? []) as CountRow[], windowEnd);
}

export type CountRow = { hidden: number; status: Status; count: number };

/** A page from up to `limit + 1` rows in order, and the per-status counts. Shared with ../postgres. */
export function postPage(query: PostQuery, posts: PostRow[], countRows: CountRow[], windowEnd: number): PostPage {
  const page = posts.slice(0, query.limit);
  const last = page.at(-1);
  const tally = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  let hidden = 0;
  for (const row of countRows) {
    if (row.hidden) hidden += row.count;
    else tally[row.status] = row.count;
  }
  const all = Object.values(tally).reduce((sum, n) => sum + n, 0);
  return {
    posts: page.map(summary),
    nextCursor: posts.length > query.limit && last ? encodeCursor(query.sort, last, windowEnd) : null,
    counts: { all, ...tally, ...(query.moderation ? { hidden } : {}) },
  };
}

async function getPost(
  db: SqlDatabase,
  id: number,
  viewerId: number | null,
  includeHidden: boolean,
): Promise<PostDetail | null> {
  const select = db
    .prepare(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${votedColumn(viewerId)}${moderationColumns(includeHidden)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ?${includeHidden ? "" : " AND p.hidden = 0"}`,
    )
    .bind(...(viewerId === null ? [] : [viewerId]), id);
  if (!includeHidden) {
    const row = await select.first<PostRow>();
    return row ? detail(row) : null;
  }
  const [rows, events] = await db.batch<unknown>([
    select,
    db
      .prepare(
        `SELECT e.kind, e.status, a.display_name, e.created_at
         FROM moderation_events e JOIN users a ON a.id = e.actor_id
         WHERE e.post_id = ? ORDER BY e.id DESC LIMIT 50`,
      )
      .bind(id),
  ]);
  const row = rows?.results[0] as PostRow | undefined;
  if (!row) return null;
  return { ...detail(row), history: ((events?.results ?? []) as EventRow[]).map(toEvent) };
}

export function detail(row: PostRow): PostDetail {
  const { excerpt: _excerpt, ...rest } = summary(row);
  return { ...rest, details: row.details, updatedAt: iso(row.updated_at) };
}
