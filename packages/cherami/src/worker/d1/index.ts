import { STATUSES, type Sort, type Status } from "../../config/types";
import { InvalidCursor, type Database, type PostQuery, type SessionRecord } from "../database";
import { excerpt, type PostDetail, type PostPage, type PostSummary } from "../posts";

/**
 * The built-in database adapter: Cloudflare D1. Its schema lives in ./migrations (applied with
 * `wrangler d1 migrations apply`); `posts.vote_count` is kept in step with `votes` by triggers.
 */
export function d1Database(db: D1Database): Database {
  return {
    listPosts: (query) => listPosts(db, query),
    getPost: (id, viewerId) => getPost(db, id, viewerId),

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
      const post = await getPost(db, id, authorId);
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

interface PostRow {
  id: number;
  title: string;
  details: string;
  status: Status;
  vote_count: number;
  display_name: string;
  created_at: number;
  updated_at: number;
  voted?: number;
}

/** Cursor: the last row's sort key and id, so pages stay stable as posts are added. */
function encodeCursor(sort: Sort, row: PostRow) {
  return btoa(JSON.stringify([sort === "top" ? row.vote_count : row.created_at, row.id]));
}

function decodeCursor(cursor: string): [number, number] {
  try {
    const value: unknown = JSON.parse(atob(cursor));
    if (Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger)) {
      return value as [number, number];
    }
  } catch {
    // Fall through.
  }
  throw new InvalidCursor(cursor);
}

const iso = (ms: number) => new Date(ms).toISOString();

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
  };
}

// The viewer's vote as a column, or nothing for anonymous visitors.
const votedColumn = (viewerId: number | null) =>
  viewerId === null ? "" : ", EXISTS (SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted";

async function listPosts(db: D1Database, query: PostQuery): Promise<PostPage> {
  const { viewerId, limit } = query;
  const cursor = query.cursor === null ? null : decodeCursor(query.cursor);
  const key = query.sort === "top" ? "p.vote_count" : "p.created_at";
  const where = ["p.hidden = 0"];
  const params: (string | number)[] = [];
  if (query.status) {
    where.push("p.status = ?");
    params.push(query.status);
  }
  if (cursor) {
    where.push(`(${key} < ? OR (${key} = ? AND p.id < ?))`);
    params.push(cursor[0], cursor[0], cursor[1]);
  }
  const list = db
    .prepare(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${votedColumn(viewerId)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${key} DESC, p.id DESC
       LIMIT ?`,
    )
    .bind(...(viewerId === null ? [] : [viewerId]), ...params, limit + 1);
  const counts = db.prepare("SELECT status, COUNT(*) AS count FROM posts WHERE hidden = 0 GROUP BY status");
  const [rows, countRows] = await db.batch<unknown>([list, counts]);
  const posts = (rows?.results ?? []) as PostRow[];
  const page = posts.slice(0, limit);
  const last = page.at(-1);

  const tally = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const row of (countRows?.results ?? []) as { status: Status; count: number }[]) {
    tally[row.status] = row.count;
  }
  const all = Object.values(tally).reduce((sum, n) => sum + n, 0);

  return {
    posts: page.map(summary),
    nextCursor: posts.length > limit && last ? encodeCursor(query.sort, last) : null,
    counts: { all, ...tally },
  };
}

async function getPost(db: D1Database, id: number, viewerId: number | null): Promise<PostDetail | null> {
  const row = await db
    .prepare(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${votedColumn(viewerId)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ? AND p.hidden = 0`,
    )
    .bind(...(viewerId === null ? [] : [viewerId]), id)
    .first<PostRow>();
  if (!row) return null;
  const { excerpt: _excerpt, ...rest } = summary(row);
  return { ...rest, details: row.details, updatedAt: iso(row.updated_at) };
}
