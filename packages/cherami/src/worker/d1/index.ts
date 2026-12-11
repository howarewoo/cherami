// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { STATUSES, type Sort, type Status } from "../../config/types";
import {
  IMAGE_CLAIM_RETRY,
  IMAGE_DELETE_AFTER,
  IMAGE_UNDO_WINDOW,
  IMAGE_UPLOAD_TTL,
  InvalidCursor,
  InvalidImages,
  TIMELINE_EVENTS_MAX,
  TRENDING_WINDOW,
  type CommentRecord,
  type Database,
  type TimelineEventRecord,
  type ImageRecord,
  type PostQuery,
  type SessionRecord,
} from "../database";
import { IMAGES_PER_POST } from "../images";
import {
  excerpt,
  imageUrl,
  PUBLIC_EVENT_KINDS,
  queryWords,
  type ModerationEvent,
  type PostDetail,
  type PostPage,
  type PostSummary,
} from "../posts";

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
 * `wrangler d1 migrations apply`); `posts.vote_count` is kept in step with `votes` by triggers,
 * `moderation_events` records who changed a post's status, visibility or text, and when, and
 * `post_images` holds uploaded images' records (and who removed one, and when).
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
      if (sets.length) {
        // SET expressions read the row as it was, so updated_at moves only when something changed.
        statements.push(
          db
            .prepare(
              `UPDATE posts SET ${sets.join(", ")}, updated_at = CASE WHEN ${differs.join(" OR ")} THEN ? ELSE updated_at END
               WHERE id = ?`,
            )
            .bind(...setValues, ...differValues, now, id),
        );
      }
      // Locking comments is recorded, but it isn't a change to the post itself: updated_at stays.
      if (change.commentsLocked !== undefined) {
        const locked = change.commentsLocked ? 1 : 0;
        statements.push(
          event(change.commentsLocked ? "comments_locked" : "comments_unlocked", null, "comments_locked <> ?", locked),
          db.prepare("UPDATE posts SET comments_locked = ? WHERE id = ?").bind(locked, id),
        );
      }
      if (!statements.length) return getPost(db, id, actorId, true);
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
      const images = input.images ?? [];
      if (images.length > IMAGES_PER_POST) throw new InvalidImages();
      const allAttachable = async () => {
        const row = await db
          .prepare(
            `SELECT COUNT(*) AS n FROM post_images WHERE id IN (SELECT value FROM json_each(?)) AND ${ATTACHABLE}`,
          )
          .bind(JSON.stringify(images), authorId, now - IMAGE_UPLOAD_TTL)
          .first<{ n: number }>();
        return row?.n === images.length;
      };
      if (images.length && !(await allAttachable())) throw new InvalidImages();
      // One batch is one transaction: the post, its images and its author's vote are written
      // together or not at all. UPDATE leaves last_insert_rowid() alone, so it stays the post's id
      // until the vote is inserted.
      const attach = images.map((id, position) =>
        db
          .prepare(`UPDATE post_images SET post_id = last_insert_rowid(), position = ? WHERE id = ? AND ${ATTACHABLE}`)
          .bind(position, id, authorId, now - IMAGE_UPLOAD_TTL),
      );
      // If an image was claimed for deletion since the check above, setting the title to null
      // breaks its NOT NULL constraint, which rolls the whole batch back.
      const guard = images.length
        ? [
            db
              .prepare(
                `UPDATE posts SET title = NULL WHERE id = last_insert_rowid()
                 AND (SELECT COUNT(*) FROM post_images WHERE post_id = last_insert_rowid()) <> ?`,
              )
              .bind(images.length),
          ]
        : [];
      const statements = [
        db
          .prepare(
            "INSERT INTO posts (title, details, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
          )
          .bind(input.title, input.details, authorId, now, now),
        ...attach,
        ...guard,
        db
          .prepare("INSERT INTO votes (post_id, user_id, created_at) VALUES (last_insert_rowid(), ?, ?)")
          .bind(authorId, now),
      ];
      let inserted;
      try {
        [inserted] = await db.batch<{ id: number }>(statements);
      } catch (error) {
        // The batch rolled back. If an image stopped being attachable meanwhile (a prune claimed
        // it), that was the guard: the post loses the race like any refused image.
        if (images.length && !(await allAttachable())) throw new InvalidImages();
        throw error;
      }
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

    comments: {
      async list(postId, { cursor, limit, includeHidden }) {
        const after = cursor === null ? null : decodeCommentCursor(cursor);
        const [rows, counted] = await db.batch<unknown>([
          db.prepare(commentListSql(includeHidden, after !== null)).bind(postId, ...(after ?? []), limit + 1),
          db.prepare(COMMENT_COUNT_SQL).bind(postId),
        ]);
        return commentPage(
          (rows?.results ?? []) as CommentRow[],
          limit,
          (counted?.results[0] as { n: number } | undefined)?.n ?? 0,
        );
      },

      async events(postId, options) {
        const [listed] = await db.batch<EventRow & { id: string }>([
          db.prepare(timelineEventsSql(options.includeAdminOnly)).bind(...timelineEventsParams(postId, options)),
        ]);
        return (listed?.results ?? []).map(timelineEvent);
      },

      async postState(postId) {
        const row = await db
          .prepare("SELECT author_id, hidden, comments_locked FROM posts WHERE id = ?")
          .bind(postId)
          .first<PostStateRow>();
        return row ? postState(row) : null;
      },

      find: (id) => findComment(db, id),

      async add(postId, authorId, body, now) {
        // The post's state is checked in the same statement, so a lock or a hide that lands first wins.
        const row = await db
          .prepare(
            `INSERT INTO comments (post_id, author_id, body, created_at)
             SELECT id, ?, ?, ? FROM posts WHERE id = ? AND hidden = 0 AND comments_locked = 0
             RETURNING id`,
          )
          .bind(authorId, body, now, postId)
          .first<{ id: number }>();
        return row ? findComment(db, row.id) : null;
      },

      async delete(id, authorId) {
        // RETURNING, not the change count, which on D1 also counts the record entries deleted with it.
        const row = await db
          .prepare("DELETE FROM comments WHERE id = ? AND author_id = ? RETURNING id")
          .bind(id, authorId)
          .first();
        return row !== null;
      },

      async setHidden(id, hidden, actorId, now) {
        // One batch is one transaction: the event is written only if the comment really changes,
        // before the update that changes it.
        const kind = hidden ? "comment_hidden" : "comment_unhidden";
        const [, updated] = await db.batch([
          db
            .prepare(
              `INSERT INTO moderation_events (post_id, actor_id, kind, status, comment_id, created_at)
               SELECT post_id, ?, ?, NULL, id, ? FROM comments WHERE id = ? AND (hidden_at IS NULL) = ?`,
            )
            .bind(actorId, kind, now, id, hidden ? 1 : 0),
          hidden
            ? db
                .prepare(
                  "UPDATE comments SET hidden_at = ?, hidden_by = ? WHERE id = ? AND hidden_at IS NULL RETURNING id",
                )
                .bind(now, actorId, id)
            : db
                .prepare(
                  "UPDATE comments SET hidden_at = NULL, hidden_by = NULL WHERE id = ? AND hidden_at IS NOT NULL RETURNING id",
                )
                .bind(id),
        ]);
        const comment = await findComment(db, id);
        return comment ? { comment, changed: (updated?.results.length ?? 0) > 0 } : null;
      },
    },

    images: {
      async add(image, now) {
        await db
          .prepare(
            "INSERT INTO post_images (id, uploader_id, type, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(image.id, image.uploaderId, image.type, image.size, image.width, image.height, now)
          .run();
      },

      async find(id) {
        const row = await db
          .prepare(
            `SELECT i.id, i.type, i.size, i.post_id, p.hidden, (i.removed_at IS NOT NULL OR i.deleted_at IS NOT NULL) AS removed,
               u.host_user_id AS removed_by_host_id, u.display_name AS removed_by_name
             FROM post_images i LEFT JOIN posts p ON p.id = i.post_id LEFT JOIN users u ON u.id = i.removed_by
             WHERE i.id = ?`,
          )
          .bind(id)
          .first<ImageRow>();
        return row ? imageRecord(row) : null;
      },

      async remove(postId, imageId, actorId, now) {
        const result = await db
          .prepare(
            `UPDATE post_images SET removed_at = ?, removed_by = ?
             WHERE id = ? AND post_id = ? AND removed_at IS NULL AND deleted_at IS NULL`,
          )
          .bind(now, actorId, imageId, postId)
          .run();
        return result.meta.changes === 1 ? getPost(db, postId, actorId, true) : null;
      },

      async restore(postId, imageId, actorId, now) {
        const result = await db
          .prepare(
            `UPDATE post_images SET removed_at = NULL, removed_by = NULL
             WHERE id = ? AND post_id = ? AND removed_at > ? AND claimed_at IS NULL AND deleted_at IS NULL`,
          )
          .bind(imageId, postId, now - IMAGE_UNDO_WINDOW)
          .run();
        return result.meta.changes === 1 ? getPost(db, postId, actorId, true) : null;
      },

      async claimFiles(now) {
        const due = claimable(now);
        const { results } = (
          await db.batch<{ id: string }>([
            db
              .prepare(
                `UPDATE post_images SET claimed_at = ?
                 WHERE id IN (SELECT id FROM post_images WHERE ${due.sql} LIMIT 20) AND ${due.sql}
                 RETURNING id`,
              )
              .bind(now, ...due.params, ...due.params),
          ])
        )[0] ?? { results: [] };
        return results.map((row) => row.id);
      },

      async forgetFiles(ids, now) {
        if (!ids.length) return;
        const list = JSON.stringify(ids);
        await db.batch([
          db
            .prepare("DELETE FROM post_images WHERE id IN (SELECT value FROM json_each(?)) AND post_id IS NULL")
            .bind(list),
          db
            .prepare(
              "UPDATE post_images SET deleted_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND post_id IS NOT NULL",
            )
            .bind(now, list),
        ]);
      },
    },
  };
}

/** An image the author may attach: their own, unattached, not expired (before ?) and not being deleted. */
const ATTACHABLE = "uploader_id = ? AND post_id IS NULL AND claimed_at IS NULL AND created_at > ?";

/** Images whose files are due for deletion, as a condition with its parameters. Shared with ../postgres. */
export function claimable(now: number) {
  return {
    sql: `deleted_at IS NULL AND (claimed_at IS NULL OR claimed_at < ?)
      AND ((post_id IS NULL AND created_at <= ?) OR (removed_at IS NOT NULL AND removed_at <= ?))`,
    params: [now - IMAGE_CLAIM_RETRY, now - IMAGE_UPLOAD_TTL, now - IMAGE_DELETE_AFTER],
  };
}

export interface ImageRow {
  id: string;
  type: ImageRecord["type"];
  size: number;
  post_id: number | null;
  hidden: number | null;
  removed: number;
  removed_by_host_id: string | null;
  removed_by_name: string | null;
}

export const imageRecord = (row: ImageRow): ImageRecord => ({
  id: row.id,
  type: row.type,
  size: row.size,
  postId: row.post_id,
  hidden: row.hidden === 1,
  removed: row.removed === 1,
  removedBy:
    row.removed_by_host_id === null
      ? null
      : { hostUserId: row.removed_by_host_id, displayName: row.removed_by_name ?? "" },
});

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
  image_count?: number;
  comment_count?: number;
  comments_locked?: number;
}

export interface EventRow {
  kind: ModerationEvent["kind"];
  status: Status | null;
  display_name: string;
  created_at: number;
  /** For comment events: the comment and who wrote it. */
  comment_id?: number | null;
  comment_author?: string | null;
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
  ...(row.comment_id != null
    ? { comment: { id: row.comment_id, author: { displayName: row.comment_author ?? "" } } }
    : {}),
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
    ...(row.image_count ? { imageCount: row.image_count } : {}),
    ...(row.comment_count ? { commentCount: row.comment_count } : {}),
  };
}

/** How many images a post has, not counting removed ones. Shared with ../postgres. */
export const imageCountColumn =
  ", (SELECT COUNT(*) FROM post_images i WHERE i.post_id = p.id AND i.removed_at IS NULL) AS image_count";

/** How many visible comments a post has, and whether its comments are locked. Shared with ../postgres. */
export const commentColumns =
  ", (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.hidden_at IS NULL) AS comment_count, p.comments_locked";

/** A post's history: its moderation events, newest first, with each comment event's author. Shared with ../postgres. */
export const EVENTS_SQL = `SELECT e.kind, e.status, a.display_name, e.created_at, e.comment_id, cu.display_name AS comment_author
  FROM moderation_events e JOIN users a ON a.id = e.actor_id
  LEFT JOIN comments c ON c.id = e.comment_id LEFT JOIN users cu ON cu.id = c.author_id
  WHERE e.post_id = ? ORDER BY e.id DESC LIMIT 50`;

/** A post's images, in order. */
export const IMAGES_SQL =
  "SELECT id, width, height FROM post_images WHERE post_id = ? AND removed_at IS NULL ORDER BY position";
/** A post's removed images, as history events, newest first. */
export const IMAGE_EVENTS_SQL = `SELECT 'image_removed' AS kind, NULL AS status, a.display_name, i.removed_at AS created_at
  FROM post_images i JOIN users a ON a.id = i.removed_by
  WHERE i.post_id = ? AND i.removed_at IS NOT NULL ORDER BY i.removed_at DESC LIMIT 50`;

export type ImageListRow = { id: string; width: number; height: number };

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
    // One parameter for every word (D1 limits a statement's parameters): a JSON list of the words,
    // lowered A to Z, as SQLite's lower() does. instr finds plain text (no % or _ wildcards) and,
    // unlike LIKE, has no pattern length limit (D1 refuses LIKE patterns over 50 bytes).
    where.push(
      `NOT EXISTS (SELECT 1 FROM json_each(?) w WHERE NOT (instr(lower(p.title), w.value) > 0 OR instr(lower(p.details), w.value) > 0))`,
    );
    params.push(JSON.stringify(words.map((word) => word.replace(/[A-Z]/g, (letter) => letter.toLowerCase()))));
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
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${trending ? ", p.recent" : ""}${imageCountColumn}${commentColumns}${votedColumn(viewerId)}${moderationColumns(moderation)}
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
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${imageCountColumn}${commentColumns}${votedColumn(viewerId)}${moderationColumns(includeHidden)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ?${includeHidden ? "" : " AND p.hidden = 0"}`,
    )
    .bind(...(viewerId === null ? [] : [viewerId]), id);
  const images = db.prepare(IMAGES_SQL).bind(id);
  if (!includeHidden) {
    const [rows, imageRows] = await db.batch<unknown>([select, images]);
    const row = rows?.results[0] as PostRow | undefined;
    return row ? detail(row, imageRows?.results as ImageListRow[]) : null;
  }
  const [rows, imageRows, events, imageEvents] = await db.batch<unknown>([
    select,
    images,
    db.prepare(EVENTS_SQL).bind(id),
    db.prepare(IMAGE_EVENTS_SQL).bind(id),
  ]);
  const row = rows?.results[0] as PostRow | undefined;
  if (!row) return null;
  return {
    ...detail(row, imageRows?.results as ImageListRow[]),
    history: history(events?.results as EventRow[], imageEvents?.results as EventRow[]),
  };
}

export function detail(row: PostRow, images: ImageListRow[] = []): PostDetail {
  const { excerpt: _excerpt, ...rest } = summary(row);
  return {
    ...rest,
    details: row.details,
    updatedAt: iso(row.updated_at),
    ...(row.comments_locked ? { commentsLocked: true as const } : {}),
    ...(images.length
      ? { images: images.map(({ id, width, height }) => ({ id, url: imageUrl(id), width, height })) }
      : {}),
  };
}

/**
 * A post's history, newest first, at most 50: its moderation events in their own order, with
 * image removals placed before the first event older than each.
 */
export function history(events: EventRow[] = [], imageEvents: EventRow[] = []): ModerationEvent[] {
  const merged = [...events];
  for (const image of imageEvents) {
    const at = merged.findIndex((event) => event.kind !== "image_removed" && event.created_at < image.created_at);
    merged.splice(at === -1 ? merged.length : at, 0, image);
  }
  return merged.slice(0, 50).map(toEvent);
}

// Comments. The SQL and row handling below are shared with ../postgres.

/** The kinds everyone sees, as SQL. */
const PUBLIC_KINDS_SQL = PUBLIC_EVENT_KINDS.map((kind) => `'${kind}'`).join(", ");

/**
 * A post's recorded changes for its timeline, oldest first: parameters are the post's id, the
 * exclusive start and inclusive end in milliseconds, then (with images) the same three again.
 */
export const timelineEventsSql = (includeAdminOnly: boolean) => {
  const events = `SELECT 'm' || e.id AS id, e.kind, e.status, a.display_name, e.created_at, e.comment_id,
      cu.display_name AS comment_author, 0 AS source, e.id AS seq
    FROM moderation_events e JOIN users a ON a.id = e.actor_id
    LEFT JOIN comments c ON c.id = e.comment_id LEFT JOIN users cu ON cu.id = c.author_id
    WHERE e.post_id = ? AND e.created_at > ? AND e.created_at <= ?${includeAdminOnly ? "" : ` AND e.kind IN (${PUBLIC_KINDS_SQL})`}`;
  const images = `SELECT 'i' || i.id AS id, 'image_removed' AS kind, NULL AS status, a.display_name,
      i.removed_at AS created_at, NULL AS comment_id, NULL AS comment_author, 1 AS source, 0 AS seq
    FROM post_images i JOIN users a ON a.id = i.removed_by
    WHERE i.post_id = ? AND i.removed_at > ? AND i.removed_at <= ?`;
  return `SELECT * FROM (${includeAdminOnly ? `${events} UNION ALL ${images}` : events}) timeline
    ORDER BY created_at, source, seq, id LIMIT ${TIMELINE_EVENTS_MAX}`;
};

/** The parameters for `timelineEventsSql`, with open ends as the widest bounds. */
export function timelineEventsParams(
  postId: number,
  { after, upTo, includeAdminOnly }: { after: number | null; upTo: number | null; includeAdminOnly: boolean },
) {
  const one = [postId, after ?? -1, upTo ?? Number.MAX_SAFE_INTEGER];
  return includeAdminOnly ? [...one, ...one] : one;
}

export const timelineEvent = (row: EventRow & { id: string }): TimelineEventRecord => ({ id: row.id, ...toEvent(row) });

export interface CommentRow {
  id: number;
  post_id: number;
  body: string;
  created_at: number;
  author_id: number;
  host_user_id: string;
  display_name: string;
  hidden_at: number | null;
  hidden_by_name: string | null;
}

export type PostStateRow = { author_id: number; hidden: number; comments_locked: number };

export const postState = (row: PostStateRow) => ({
  authorId: row.author_id,
  hidden: row.hidden === 1,
  locked: row.comments_locked === 1,
});

const COMMENT_SELECT = `SELECT c.id, c.post_id, c.body, c.created_at, c.author_id, u.host_user_id, u.display_name,
    c.hidden_at, h.display_name AS hidden_by_name
  FROM comments c JOIN users u ON u.id = c.author_id LEFT JOIN users h ON h.id = c.hidden_by`;

/** One comment by id. */
export const COMMENT_SQL = `${COMMENT_SELECT} WHERE c.id = ?`;

/** A post's visible comments, counted. */
export const COMMENT_COUNT_SQL = "SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND hidden_at IS NULL";

/**
 * A page of a post's comments, oldest first: parameters are the post's id, the cursor's time and
 * id when `after`, then the page size plus one.
 */
export const commentListSql = (includeHidden: boolean, after: boolean) =>
  `${COMMENT_SELECT}
   WHERE c.post_id = ?${includeHidden ? "" : " AND c.hidden_at IS NULL"}${after ? " AND (c.created_at, c.id) > (?, ?)" : ""}
   ORDER BY c.created_at, c.id LIMIT ?`;

export const commentRecord = (row: CommentRow): CommentRecord => ({
  id: row.id,
  postId: row.post_id,
  body: row.body,
  author: { userId: row.author_id, hostUserId: row.host_user_id, displayName: row.display_name },
  createdAt: iso(row.created_at),
  hidden: row.hidden_at === null ? null : { by: { displayName: row.hidden_by_name ?? "" }, at: iso(row.hidden_at) },
});

/** A page from up to `limit + 1` comments in order. Its cursor is the last one's time and id. */
export function commentPage(rows: CommentRow[], limit: number, count: number) {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    comments: page.map(commentRecord),
    nextCursor: rows.length > limit && last ? btoa(JSON.stringify(["c", last.created_at, last.id])) : null,
    count,
  };
}

/** A comment cursor's time and id. Throws `InvalidCursor` for anything else. */
export function decodeCommentCursor(cursor: string): [number, number] {
  try {
    const value: unknown = JSON.parse(atob(cursor));
    if (
      Array.isArray(value) &&
      value.length === 3 &&
      value[0] === "c" &&
      Number.isSafeInteger(value[1]) &&
      Number.isSafeInteger(value[2])
    ) {
      return [value[1] as number, value[2] as number];
    }
  } catch {
    // Fall through.
  }
  throw new InvalidCursor(cursor);
}

async function findComment(db: SqlDatabase, id: number): Promise<CommentRecord | null> {
  const row = await db.prepare(COMMENT_SQL).bind(id).first<CommentRow>();
  return row ? commentRecord(row) : null;
}
