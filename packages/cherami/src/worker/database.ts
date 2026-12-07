import type { Sort, Status } from "../config/types";
import type { ModerationChange, PostDetail, PostInput, PostPage } from "./posts";

/**
 * The database adapter: all of a board's storage behind one small interface. Routes and the web
 * app never talk to a database directly. D1 is the built-in adapter (`src/worker/d1/`, which also
 * owns the SQL migrations); a host can pass its own through `loadBoard`. Every adapter must pass
 * the shared contract suite in `test/worker/database-contract.ts`.
 *
 * Times are Unix epoch milliseconds. Whether a caller may use the admin options and
 * `moderatePost` is decided by the routes (`can(viewer, "admin")`), never by the adapter.
 */
export interface Database {
  // Reading the board. Hidden posts appear only in the admin views asked for below.
  /** One page of posts. Throws `InvalidCursor` for a cursor this adapter didn't issue. */
  listPosts(query: PostQuery): Promise<PostPage>;
  /**
   * A visible post, or null when it doesn't exist or is hidden. With `includeHidden` (the admin
   * view) hidden posts are returned too, with `hidden`, `moderation` and `history`.
   */
  getPost(id: number, viewerId: number | null, options?: { includeHidden?: boolean }): Promise<PostDetail | null>;

  // Moderation (admins).
  /**
   * Applies an admin's change atomically and records one event per field that really changed
   * (status, hidden or unhidden, edited), with the actor and time; a change that changes nothing
   * records nothing. Votes are untouched: hiding keeps them, unhiding brings them back. Returns
   * the admin view of the post, or null when it doesn't exist.
   */
  moderatePost(id: number, actorId: number, change: ModerationChange, now: number): Promise<PostDetail | null>;

  // Users from the host app: only their host user ID and display name.
  /** Creates the user, or refreshes their display name. Returns the board's user ID. */
  upsertUser(user: { hostUserId: string; displayName: string }, now: number): Promise<number>;

  // Posting and voting.
  /** A new post, live at once, with its author's vote. Atomic: both are written or neither is. */
  createPost(authorId: number, input: PostInput, now: number): Promise<PostDetail>;
  /** Sets one user's vote on a visible post; repeating it changes nothing. Null for a hidden or missing post. */
  setVote(
    postId: number,
    userId: number,
    voted: boolean,
    now: number,
  ): Promise<{ voted: boolean; voteCount: number } | null>;

  // Sign-in.
  /** Remembers a handoff token's ID until it expires. False when it was already used. */
  useHandoff(tokenId: string, expiresAt: number): Promise<boolean>;
  createSession(session: { idHash: string; userId: number; expiresAt: number }, now: number): Promise<void>;
  /** A live session and its user, by the hash of the cookie value. */
  findSession(idHash: string, now: number): Promise<SessionRecord | null>;
  extendSession(idHash: string, expiresAt: number): Promise<void>;
  deleteSession(idHash: string): Promise<void>;

  // Rate limits.
  /** Adds one to a fixed-window counter and returns the new count. */
  countRequest(key: string, windowStart: number, expiresAt: number): Promise<number>;

  /** Deletes expired handoff IDs, sessions and counters, a bounded number at a time. Runs after every write. */
  pruneExpired(now: number): Promise<void>;
}

export interface PostQuery {
  /**
   * `top`: most votes first. `new`: newest first. `trending`: most votes cast in the
   * `TRENDING_WINDOW` (7 days) up to `now`, then more votes in all, then the newer post, then the
   * higher id. A trending cursor pins the window: later pages count the same votes as the first
   * page, whatever `now` they're given, so paging never skips or repeats a post as time passes.
   */
  sort: Sort;
  status: Status | null;
  cursor: string | null;
  limit: number;
  /** The signed-in viewer, to mark the posts they voted for. */
  viewerId: number | null;
  /** True lists only hidden posts (the admin's Hidden filter). Default: only visible posts. */
  hidden?: boolean;
  /** The admin view: each post carries `hidden` and `moderation`, and counts carry `hidden`. */
  moderation?: boolean;
  /**
   * Words to search for. A post matches when each word appears in its title or details, ignoring
   * case; `%` and `_` are plain characters. Trimmed, and empty or absent means no filter. Callers
   * pass at most `QUERY_MAX` (200) characters. Counts are never narrowed by it.
   */
  query?: string | null;
  /** The current time (Unix epoch ms). Trending's first page counts votes in the 7 days up to it. */
  now: number;
}

/** How far back Trending counts votes: 7 days, in milliseconds. */
export const TRENDING_WINDOW = 7 * 24 * 60 * 60 * 1000;

export interface SessionRecord {
  userId: number;
  hostUserId: string;
  displayName: string;
  expiresAt: number;
}

export class InvalidCursor extends Error {}
