// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import {
  IMAGE_UNDO_WINDOW,
  IMAGE_UPLOAD_TTL,
  InvalidImages,
  TRENDING_WINDOW,
  type Database,
  type PostQuery,
  type SessionRecord,
} from "../database";
import {
  claimable,
  COMMENT_COUNT_SQL,
  COMMENT_SQL,
  commentColumns,
  commentListSql,
  commentPage,
  commentRecord,
  decodeCommentCursor,
  decodeCursor,
  detail,
  EVENTS_SQL,
  history,
  IMAGE_EVENTS_SQL,
  imageCountColumn,
  postState,
  timelineEvent,
  timelineEventsParams,
  timelineEventsSql,
  imageRecord,
  IMAGES_SQL,
  postPage,
  type CommentRow,
  type CountRow,
  type EventRow,
  type ImageListRow,
  type ImageRow,
  type PostRow,
  type PostStateRow,
} from "../d1";
import { IMAGES_PER_POST } from "../images";
import { queryWords, type ModerationEvent, type PostDetail, type PostPage } from "../posts";

type Row = Record<string, unknown>;
interface Result {
  rows: Row[];
  rowCount: number | null;
  fields: { name: string; dataTypeID: number }[];
}
/** A connection or pool that runs one statement, as `pg` does (`$1`, `$2`… parameters). */
export interface PostgresQueryable {
  query(text: string, values?: unknown[]): Promise<Result>;
}
/**
 * The part of a `pg` Pool the adapter uses, so this package needn't depend on it: `new Pool()`
 * from `pg`, or the Pool of `@neondatabase/serverless`, which has the same API.
 */
export interface PostgresPool extends PostgresQueryable {
  connect(): Promise<PostgresQueryable & { release(destroy?: boolean | Error): void }>;
}

const INT8 = 20;
const BOOL = 16;
const AZ = "'ABCDEFGHIJKLMNOPQRSTUVWXYZ'";
const az = "'abcdefghijklmnopqrstuvwxyz'";

/**
 * The Postgres database adapter, for Neon, Supabase or any Postgres, over a `pg` Pool. Its schema
 * lives in ./migrations, the same tables as the SQLite migrations, applied with `cherami migrate`.
 * It never names a prepared statement, so it works through transaction-mode poolers (Neon's
 * pooled URL, Supabase's pooler). Writes that must happen together run in one transaction.
 */
export function postgresDatabase(pool: PostgresPool): Database {
  const query = async <T = Row>(db: PostgresQueryable, sql: string, values: unknown[] = []) =>
    rows(await db.query(numbered(sql), values)) as T[];
  const first = async <T = Row>(sql: string, values: unknown[] = []) =>
    ((await query<T>(pool, sql, values))[0] as T | undefined) ?? null;
  const findComment = async (id: number) => {
    const row = await first<CommentRow>(COMMENT_SQL, [id]);
    return row ? commentRecord(row) : null;
  };

  async function transaction<T>(work: (db: PostgresQueryable) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => (broken = true));
      throw error;
    } finally {
      client.release(broken);
    }
  }

  return {
    listPosts: (postQuery) => listPosts(pool, postQuery),
    getPost: (id, viewerId, options) => getPost(pool, id, viewerId, options?.includeHidden ?? false),

    async moderatePost(id, actorId, change, now) {
      const sets: string[] = [];
      const setValues: unknown[] = [];
      const differs: string[] = [];
      const differValues: unknown[] = [];
      const events: [kind: ModerationEvent["kind"], status: string | null, differs: string, values: unknown[]][] = [];
      const field = (column: string, value: unknown) => {
        sets.push(`${column} = ?`);
        setValues.push(value);
        differs.push(`${column} <> ?`);
        differValues.push(value);
      };
      if (change.status !== undefined) {
        events.push(["status", change.status, "status <> ?", [change.status]]);
        field("status", change.status);
      }
      if (change.hidden !== undefined) {
        events.push([change.hidden ? "hidden" : "unhidden", null, "hidden <> ?", [change.hidden]]);
        field("hidden", change.hidden);
      }
      const edits = (["title", "details"] as const).filter((key) => change[key] !== undefined);
      if (edits.length) {
        events.push(["edited", null, edits.map((key) => `${key} <> ?`).join(" OR "), edits.map((key) => change[key])]);
        for (const key of edits) field(key, change[key]);
      }
      const locked = change.commentsLocked;
      if (locked !== undefined) {
        events.push([locked ? "comments_locked" : "comments_unlocked", null, "comments_locked <> ?", [locked]]);
      }
      if (!events.length) return getPost(pool, id, actorId, true);
      const found = await transaction(async (db) => {
        // The row lock makes concurrent changes to one post take turns, as D1's batches do.
        if (!(await query(db, "SELECT 1 FROM posts WHERE id = ? FOR UPDATE", [id])).length) return false;
        // Each event is written only if its field really differs, before the update that changes
        // it, so a repeat or a no-op records nothing.
        for (const [kind, status, differ, values] of events) {
          await query(
            db,
            `INSERT INTO moderation_events (post_id, actor_id, kind, status, created_at)
             SELECT id, ?::bigint, ?::text, ?::text, ?::bigint FROM posts WHERE id = ? AND (${differ})`,
            [actorId, kind, status, now, id, ...values],
          );
        }
        // SET expressions read the row as it was, so updated_at moves only when something changed.
        if (sets.length) {
          await query(
            db,
            `UPDATE posts SET ${sets.join(", ")}, updated_at = CASE WHEN ${differs.join(" OR ")} THEN ?::bigint ELSE updated_at END
             WHERE id = ?`,
            [...setValues, ...differValues, now, id],
          );
        }
        // Locking comments is recorded, but it isn't a change to the post itself: updated_at stays.
        if (locked !== undefined) await query(db, "UPDATE posts SET comments_locked = ? WHERE id = ?", [locked, id]);
        return true;
      });
      return found ? getPost(pool, id, actorId, true) : null;
    },

    async upsertUser(user, now) {
      const row = await first<{ id: number }>(
        `INSERT INTO users (host_user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (host_user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at
         RETURNING id`,
        [user.hostUserId, user.displayName, now, now],
      );
      if (!row) throw new Error("user upsert returned no row");
      return row.id;
    },

    async createPost(authorId, input, now) {
      const images = input.images ?? [];
      if (images.length > IMAGES_PER_POST) throw new InvalidImages();
      // The post, its images and its author's vote are written together or not at all.
      const id = await transaction(async (db) => {
        const [inserted] = await query<{ id: number }>(
          db,
          "INSERT INTO posts (title, details, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
          [input.title, input.details, authorId, now, now],
        );
        if (!inserted) throw new Error("post insert returned no row");
        if (images.length) {
          // The row locks make this take turns with a prune claiming the same images.
          const attached = await query(
            db,
            `UPDATE post_images SET post_id = ?, position = array_position(?::text[], id) - 1
             WHERE id = ANY(?::text[]) AND uploader_id = ? AND post_id IS NULL AND claimed_at IS NULL AND created_at > ?
             RETURNING id`,
            [inserted.id, images, images, authorId, now - IMAGE_UPLOAD_TTL],
          );
          if (attached.length !== images.length) throw new InvalidImages();
        }
        await query(db, "INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?)", [
          inserted.id,
          authorId,
          now,
        ]);
        return inserted.id;
      });
      const post = await getPost(pool, id, authorId, false);
      if (!post) throw new Error("new post not found");
      return post;
    },

    async setVote(postId, userId, voted, now) {
      if (!(await first("SELECT 1 FROM posts WHERE id = ? AND NOT hidden", [postId]))) return null;
      const voteCount = await transaction(async (db) => {
        if (voted) {
          await query(db, "INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [
            postId,
            userId,
            now,
          ]);
        } else {
          await query(db, "DELETE FROM votes WHERE post_id = ? AND user_id = ?", [postId, userId]);
        }
        const [row] = await query<{ vote_count: number }>(db, "SELECT vote_count FROM posts WHERE id = ?", [postId]);
        return row?.vote_count ?? 0;
      });
      return { voted, voteCount };
    },

    async useHandoff(tokenId, expiresAt) {
      const result = await pool.query(
        "INSERT INTO handoff_tokens (jti, expires_at) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [tokenId, expiresAt],
      );
      return result.rowCount === 1;
    },

    async createSession(session, now) {
      await query(pool, "INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", [
        session.idHash,
        session.userId,
        now,
        session.expiresAt,
      ]);
    },

    async findSession(idHash, now): Promise<SessionRecord | null> {
      const row = await first<{ user_id: number; expires_at: number; host_user_id: string; display_name: string }>(
        `SELECT s.user_id, s.expires_at, u.host_user_id, u.display_name
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id_hash = ? AND s.expires_at > ?`,
        [idHash, now],
      );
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
      await query(pool, "UPDATE sessions SET expires_at = ? WHERE id_hash = ?", [expiresAt, idHash]);
    },

    async deleteSession(idHash) {
      await query(pool, "DELETE FROM sessions WHERE id_hash = ?", [idHash]);
    },

    async countRequest(key, windowStart, expiresAt) {
      const row = await first<{ count: number }>(
        `INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?, ?, 1, ?)
         ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
         RETURNING count`,
        [key, windowStart, expiresAt],
      );
      return row?.count ?? 0;
    },

    async pruneExpired(now) {
      await Promise.all(
        [
          "DELETE FROM handoff_tokens WHERE jti IN (SELECT jti FROM handoff_tokens WHERE expires_at < ? LIMIT 100)",
          "DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at < ? LIMIT 100)",
          `DELETE FROM rate_limits WHERE (key, window_start) IN
           (SELECT key, window_start FROM rate_limits WHERE expires_at < ? LIMIT 100)`,
        ].map((sql) => query(pool, sql, [now])),
      );
    },

    comments: {
      async list(postId, { cursor, limit, includeHidden }) {
        const after = cursor === null ? null : decodeCommentCursor(cursor);
        const [listed, counted] = await Promise.all([
          pool.query(numbered(commentListSql(includeHidden, after !== null)), [postId, ...(after ?? []), limit + 1]),
          pool.query(numbered(COMMENT_COUNT_SQL), [postId]),
        ]);
        const [count] = rows(counted) as { n: number }[];
        return commentPage(rows(listed) as unknown as CommentRow[], limit, count?.n ?? 0);
      },

      async events(postId, options) {
        const result = await pool.query(
          numbered(timelineEventsSql(options.includeAdminOnly)),
          timelineEventsParams(postId, options),
        );
        return (rows(result) as unknown as (EventRow & { id: string })[]).map(timelineEvent);
      },

      async postState(postId) {
        const row = await first<PostStateRow>("SELECT author_id, hidden, comments_locked FROM posts WHERE id = ?", [
          postId,
        ]);
        return row ? postState(row) : null;
      },

      find: (id) => findComment(id),

      async add(postId, authorId, body, now) {
        // The post's state is checked in the same statement, so a lock or a hide that lands first wins.
        const row = await first<{ id: number }>(
          `INSERT INTO comments (post_id, author_id, body, created_at)
           SELECT id, ?::bigint, ?::text, ?::bigint FROM posts WHERE id = ? AND NOT hidden AND NOT comments_locked
           RETURNING id`,
          [authorId, body, now, postId],
        );
        return row ? findComment(row.id) : null;
      },

      async delete(id, authorId) {
        const deleted = await query(pool, "DELETE FROM comments WHERE id = ? AND author_id = ? RETURNING id", [
          id,
          authorId,
        ]);
        return deleted.length === 1;
      },

      async setHidden(id, hidden, actorId, now) {
        const changed = await transaction(async (db) => {
          // The row lock makes concurrent changes to one comment take turns, as D1's batches do.
          const [row] = await query<{ hidden: number }>(
            db,
            "SELECT hidden_at IS NOT NULL AS hidden FROM comments WHERE id = ? FOR UPDATE",
            [id],
          );
          if (!row || (row.hidden === 1) === hidden) return false;
          await query(
            db,
            `INSERT INTO moderation_events (post_id, actor_id, kind, status, comment_id, created_at)
             SELECT post_id, ?::bigint, ?::text, NULL, id, ?::bigint FROM comments WHERE id = ?`,
            [actorId, hidden ? "comment_hidden" : "comment_unhidden", now, id],
          );
          await query(
            db,
            hidden
              ? "UPDATE comments SET hidden_at = ?, hidden_by = ? WHERE id = ?"
              : "UPDATE comments SET hidden_at = NULL, hidden_by = NULL WHERE id = ?",
            hidden ? [now, actorId, id] : [id],
          );
          return true;
        });
        const comment = await findComment(id);
        return comment ? { comment, changed } : null;
      },
    },

    images: {
      async add(image, now) {
        await query(
          pool,
          "INSERT INTO post_images (id, uploader_id, type, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [image.id, image.uploaderId, image.type, image.size, image.width, image.height, now],
        );
      },

      async find(id) {
        const row = await first<ImageRow>(
          `SELECT i.id, i.type, i.size, i.post_id, p.hidden, (i.removed_at IS NOT NULL OR i.deleted_at IS NOT NULL) AS removed,
             u.host_user_id AS removed_by_host_id, u.display_name AS removed_by_name
           FROM post_images i LEFT JOIN posts p ON p.id = i.post_id LEFT JOIN users u ON u.id = i.removed_by
           WHERE i.id = ?`,
          [id],
        );
        return row ? imageRecord(row) : null;
      },

      async remove(postId, imageId, actorId, now) {
        const removed = await query(
          pool,
          `UPDATE post_images SET removed_at = ?, removed_by = ?
           WHERE id = ? AND post_id = ? AND removed_at IS NULL AND deleted_at IS NULL RETURNING id`,
          [now, actorId, imageId, postId],
        );
        return removed.length ? getPost(pool, postId, actorId, true) : null;
      },

      async restore(postId, imageId, actorId, now) {
        const restored = await query(
          pool,
          `UPDATE post_images SET removed_at = NULL, removed_by = NULL
           WHERE id = ? AND post_id = ? AND removed_at > ? AND claimed_at IS NULL AND deleted_at IS NULL RETURNING id`,
          [imageId, postId, now - IMAGE_UNDO_WINDOW],
        );
        return restored.length ? getPost(pool, postId, actorId, true) : null;
      },

      async claimFiles(now) {
        // The outer condition is checked again on each row as it's locked, so a concurrent
        // attach or restore wins or loses whole.
        const due = claimable(now);
        const claimed = await query<{ id: string }>(
          pool,
          `UPDATE post_images SET claimed_at = ?
           WHERE id IN (SELECT id FROM post_images WHERE ${due.sql} LIMIT 20 FOR UPDATE SKIP LOCKED) AND ${due.sql}
           RETURNING id`,
          [now, ...due.params, ...due.params],
        );
        return claimed.map((row) => row.id);
      },

      async forgetFiles(ids, now) {
        if (!ids.length) return;
        await transaction(async (db) => {
          await query(db, "DELETE FROM post_images WHERE id = ANY(?::text[]) AND post_id IS NULL", [ids]);
          await query(db, "UPDATE post_images SET deleted_at = ? WHERE id = ANY(?::text[]) AND post_id IS NOT NULL", [
            now,
            ids,
          ]);
        });
      },
    },
  };
}

/** `?` placeholders as Postgres's `$1`, `$2`…, so the SQL reads like the SQLite adapter's. */
const numbered = (sql: string) => {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
};

/** Rows with bigints (ids, times, counts) as numbers and booleans as 0 or 1, as SQLite returns them. */
function rows(result: Result): Row[] {
  const convert = result.fields.filter((field) => field.dataTypeID === INT8 || field.dataTypeID === BOOL);
  if (convert.length) {
    for (const row of result.rows) {
      for (const { name, dataTypeID } of convert) {
        const value = row[name];
        if (value !== null) row[name] = dataTypeID === INT8 ? Number(value) : value ? 1 : 0;
      }
    }
  }
  return result.rows;
}

// The viewer's vote as a column, or nothing for anonymous visitors.
const votedColumn = (viewerId: number | null) =>
  viewerId === null ? "" : ", EXISTS (SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted";

// The admin view's columns: the hidden flag and the latest status and visibility changes (as JSON).
const latestEvent = (kinds: string) =>
  `(SELECT json_build_object('kind', e.kind, 'status', e.status, 'display_name', a.display_name, 'created_at', e.created_at)::text
    FROM moderation_events e JOIN users a ON a.id = e.actor_id
    WHERE e.post_id = p.id AND e.kind IN (${kinds}) ORDER BY e.id DESC LIMIT 1)`;
const moderationColumns = (moderation: boolean) =>
  moderation
    ? `, p.hidden, ${latestEvent("'status'")} AS last_status, ${latestEvent("'hidden', 'unhidden'")} AS last_visibility`
    : "";

/** Lower case for A to Z only, as SQLite's LIKE ignores case. */
const foldAz = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

async function listPosts(pool: PostgresPool, query: PostQuery): Promise<PostPage> {
  const { viewerId, limit, sort } = query;
  const cursor = query.cursor === null ? null : decodeCursor(sort, query.cursor);
  const trending = sort === "trending";
  // Trending counts the votes in (windowEnd - 7 days, windowEnd]; a cursor carries its windowEnd.
  const windowEnd = trending && cursor ? cursor[4]! : query.now;
  const keys = trending
    ? ["p.recent", "p.vote_count", "p.created_at", "p.id"]
    : [sort === "top" ? "p.vote_count" : "p.created_at", "p.id"];
  const where = [query.hidden ? "p.hidden" : "NOT p.hidden"];
  const params: unknown[] = [];
  if (query.status) {
    where.push("p.status = ?");
    params.push(query.status);
  }
  const words = queryWords(query.query);
  if (words.length) {
    // Every word must appear in the title or details. strpos finds plain text (no % or _
    // wildcards), and translate lowers A to Z only, matching the SQLite adapter's LIKE.
    const fold = (column: string) => `strpos(translate(${column}, ${AZ}, ${az}), w) > 0`;
    where.push(`NOT EXISTS (SELECT 1 FROM unnest(?::text[]) w WHERE NOT (${fold("p.title")} OR ${fold("p.details")}))`);
    params.push(words.map(foldAz));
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
  const list = pool.query(
    numbered(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${trending ? ", p.recent" : ""}${imageCountColumn}${commentColumns}${votedColumn(viewerId)}${moderationColumns(query.moderation ?? false)}
       FROM ${source} p JOIN users u ON u.id = p.author_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${keys.map((key) => `${key} DESC`).join(", ")}
       LIMIT ?`,
    ),
    [...(viewerId === null ? [] : [viewerId]), ...sourceParams, ...params, limit + 1],
  );
  // Status counts are always the public ones; the admin view adds how many posts are hidden.
  const counts = pool.query("SELECT hidden, status, COUNT(*) AS count FROM posts GROUP BY hidden, status");
  const [listed, counted] = await Promise.all([list, counts]);
  return postPage(query, rows(listed) as unknown as PostRow[], rows(counted) as unknown as CountRow[], windowEnd);
}

async function getPost(
  pool: PostgresPool,
  id: number,
  viewerId: number | null,
  includeHidden: boolean,
): Promise<PostDetail | null> {
  const select = pool.query(
    numbered(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${imageCountColumn}${commentColumns}${votedColumn(viewerId)}${moderationColumns(includeHidden)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ?${includeHidden ? "" : " AND NOT p.hidden"}`,
    ),
    [...(viewerId === null ? [] : [viewerId]), id],
  );
  const images = pool.query(numbered(IMAGES_SQL), [id]);
  if (!includeHidden) {
    const [selected, imageRows] = await Promise.all([select, images]);
    const [row] = rows(selected) as unknown as PostRow[];
    return row ? detail(row, imageRows.rows as ImageListRow[]) : null;
  }
  const events = pool.query(numbered(EVENTS_SQL), [id]);
  const imageEvents = pool.query(numbered(IMAGE_EVENTS_SQL), [id]);
  const [selected, imageRows, eventRows, imageEventRows] = await Promise.all([select, images, events, imageEvents]);
  const [row] = rows(selected) as unknown as PostRow[];
  if (!row) return null;
  return {
    ...detail(row, imageRows.rows as ImageListRow[]),
    history: history(rows(eventRows) as unknown as EventRow[], rows(imageEventRows) as unknown as EventRow[]),
  };
}
