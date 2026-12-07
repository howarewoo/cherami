import { STATUSES, type Sort, type Status } from "../config/types";

export const PAGE_SIZE = 50;
const EXCERPT_LENGTH = 240;

export interface PostSummary {
  id: number;
  title: string;
  excerpt: string;
  status: Status;
  voteCount: number;
  author: { displayName: string };
  createdAt: string;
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
  };
}

/** Public list: never includes hidden posts. */
export async function listPosts(
  db: D1Database,
  options: { sort: Sort; status: Status | null; cursor: [number, number] | null; limit?: number },
): Promise<PostPage> {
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
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${key} DESC, p.id DESC
       LIMIT ?`,
    )
    .bind(...params, limit + 1);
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
export async function getPost(db: D1Database, id: number): Promise<PostDetail | null> {
  const row = await db
    .prepare(
      `SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ? AND p.hidden = 0`,
    )
    .bind(id)
    .first<PostRow>();
  if (!row) return null;
  const { excerpt: _excerpt, ...rest } = summary(row);
  return { ...rest, details: row.details, updatedAt: iso(row.updated_at) };
}
