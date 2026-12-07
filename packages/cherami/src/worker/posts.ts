import { STATUSES, type Sort, type Status } from "../config/types";

export const PAGE_SIZE = 50;
const EXCERPT_LENGTH = 240;
/** Length limits, matching the D1 checks (characters, not bytes). */
export const TITLE_MAX = 120;
export const DETAILS_MAX = 5000;

export interface PostSummary {
  id: number;
  title: string;
  excerpt: string;
  status: Status;
  voteCount: number;
  author: { displayName: string };
  createdAt: string;
  /** Whether the signed-in viewer has voted for it. Absent for anonymous visitors. */
  voted?: boolean;
}

export interface PostDetail extends Omit<PostSummary, "excerpt"> {
  details: string;
  updatedAt: string;
}

export interface PostPage {
  posts: PostSummary[];
  nextCursor: string | null;
  counts: Record<Status | "all", number>;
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

export function decodeCursor(cursor: string): [number, number] | null {
  try {
    const value: unknown = JSON.parse(atob(cursor));
    if (Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger)) {
      return value as [number, number];
    }
  } catch {
    // Fall through to null.
  }
  return null;
}

function excerpt(details: string) {
  const firstParagraph = details.split(/\n\s*\n/)[0]?.trim() ?? "";
  return firstParagraph.length > EXCERPT_LENGTH
    ? `${firstParagraph.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…`
    : firstParagraph;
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

/** Public list: never includes hidden posts. */
export async function listPosts(
  db: D1Database,
  options: {
    sort: Sort;
    status: Status | null;
    cursor: [number, number] | null;
    limit?: number;
    viewerId?: number | null;
  },
): Promise<PostPage> {
  const viewerId = options.viewerId ?? null;
  const limit = options.limit ?? PAGE_SIZE;
  const key = options.sort === "top" ? "p.vote_count" : "p.created_at";
  const where = ["p.hidden = 0"];
  const params: (string | number)[] = [];
  if (options.status) {
    where.push("p.status = ?");
    params.push(options.status);
  }
  if (options.cursor) {
    where.push(`(${key} < ? OR (${key} = ? AND p.id < ?))`);
    params.push(options.cursor[0], options.cursor[0], options.cursor[1]);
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
    nextCursor: posts.length > limit && last ? encodeCursor(options.sort, last) : null,
    counts: { all, ...tally },
  };
}

/** Public post: null when it doesn't exist or is hidden. */
export async function getPost(db: D1Database, id: number, viewerId: number | null = null): Promise<PostDetail | null> {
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

const length = (text: string) => [...text].length;

export type PostInput = { title: string; details: string };
export type PostInputError = { field: "title" | "details"; error: "required" | "too_long"; max?: number };

/** Validates and normalizes a new post: a one-line title of 1–120 characters, details up to 5,000. */
export function parsePostInput(
  body: unknown,
): { ok: true; value: PostInput } | { ok: false; errors: PostInputError[] } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim() : "";
  const details = typeof input.details === "string" ? input.details.replace(/\r\n?/g, "\n").trim() : "";
  const errors: PostInputError[] = [];
  if (!title) errors.push({ field: "title", error: "required" });
  else if (length(title) > TITLE_MAX) errors.push({ field: "title", error: "too_long", max: TITLE_MAX });
  if (length(details) > DETAILS_MAX) errors.push({ field: "details", error: "too_long", max: DETAILS_MAX });
  return errors.length ? { ok: false, errors } : { ok: true, value: { title, details } };
}

/** A new post goes live at once and starts with its author's vote. */
export async function createPost(db: D1Database, authorId: number, input: PostInput, now = Date.now()) {
  const row = await db
    .prepare(
      "INSERT INTO posts (title, details, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(input.title, input.details, authorId, now, now)
    .first<{ id: number }>();
  if (!row) throw new Error("insert returned no row");
  await db
    .prepare("INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?)")
    .bind(row.id, authorId, now)
    .run();
  const post = await getPost(db, row.id, authorId);
  if (!post) throw new Error("new post not found");
  return post;
}

/**
 * Sets the viewer's vote on a visible post. Repeating the same request changes nothing.
 * Returns null when the post doesn't exist or is hidden.
 */
export async function setVote(db: D1Database, postId: number, userId: number, voted: boolean) {
  const visible = await db.prepare("SELECT 1 AS ok FROM posts WHERE id = ? AND hidden = 0").bind(postId).first();
  if (!visible) return null;
  const change = voted
    ? db.prepare("INSERT INTO votes (post_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(postId, userId)
    : db.prepare("DELETE FROM votes WHERE post_id = ? AND user_id = ?").bind(postId, userId);
  const [, count] = await db.batch<{ vote_count: number }>([
    change,
    db.prepare("SELECT vote_count FROM posts WHERE id = ?").bind(postId),
  ]);
  return { voted, voteCount: count?.results[0]?.vote_count ?? 0 };
}
