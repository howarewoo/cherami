// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { Sort, Status } from "../config/types";
import type { ImageType } from "./images";
import type { ModerationChange, ModerationEvent, PostDetail, PostInput, PostPage } from "./posts";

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
  /**
   * A new post, live at once, with its author's vote. Atomic: both are written or neither is.
   * With `input.images`, it also attaches those images in that order, all or none: each must be
   * the author's own upload, not attached to a post, not expired and not being deleted. Otherwise
   * it throws `InvalidImages` and writes nothing.
   */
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

  /**
   * Image records, for boards with image uploads. Optional: an adapter without it works on every
   * board that leaves `images` off. The built-in adapters have it. With it, `listPosts` and
   * `getPost` give each post with images its `imageCount`, and `getPost` its `images`; removed
   * images count nowhere.
   */
  images?: ImageRecords;

  /**
   * Comments, for boards with comments on. Optional: an adapter without it works on every board
   * that leaves `comments` off. The built-in adapters have it. With it, `listPosts` and `getPost`
   * give each post with visible comments its `commentCount`, `getPost` gives a locked post
   * `commentsLocked`, and `moderatePost` takes `commentsLocked`.
   */
  comments?: CommentRecords;
}

/**
 * A board's comments: flat, oldest first, under one post. Whether a viewer may add, delete or
 * hide one is decided by the routes (`can`), never here; these methods only keep the rules that
 * must hold at the moment of writing, such as a locked post taking no new comments.
 */
export interface CommentRecords {
  /**
   * One page of a post's comments, oldest first (by time, then id). Hidden comments only with
   * `includeHidden`. `count` is the post's visible comments. Throws `InvalidCursor` for a cursor
   * this adapter didn't issue.
   */
  list(
    postId: number,
    options: { cursor: string | null; limit: number; includeHidden: boolean },
  ): Promise<{ comments: CommentRecord[]; nextCursor: string | null; count: number }>;
  /**
   * A post's recorded changes for its timeline, oldest first (by time, then id), made after
   * `after` (exclusive) and up to `upTo` (inclusive), in milliseconds; null leaves that end open.
   * Only `PUBLIC_EVENT_KINDS` unless `includeAdminOnly`, which adds every other kind and the
   * post's image removals (with ids "i" and the image's id). At most `TIMELINE_EVENTS_MAX`.
   */
  events(
    postId: number,
    options: { after: number | null; upTo: number | null; includeAdminOnly: boolean },
  ): Promise<TimelineEventRecord[]>;
  /** What the comment rules need to know about a post, or null when it doesn't exist. */
  postState(postId: number): Promise<CommentPostState | null>;
  /** A comment, hidden or not, or null when there's none. */
  find(id: number): Promise<CommentRecord | null>;
  /**
   * Adds a comment, unless its post is missing, hidden or has its comments locked at that moment
   * (then null and nothing is written).
   */
  add(postId: number, authorId: number, body: string, now: number): Promise<CommentRecord | null>;
  /** Deletes a comment if `authorId` wrote it. False when there's no such comment of theirs. */
  delete(id: number, authorId: number): Promise<boolean>;
  /**
   * An admin hides or unhides a comment. When that changes it, the post's history gets a
   * `comment_hidden` or `comment_unhidden` event with the actor and time, written together.
   * Returns the comment and whether it changed, or null when there's no such comment.
   */
  setHidden(
    id: number,
    hidden: boolean,
    actorId: number,
    now: number,
  ): Promise<{ comment: CommentRecord; changed: boolean } | null>;
}

/** A recorded change, as `CommentRecords.events` returns it: the record entry with a stable id. */
export type TimelineEventRecord = ModerationEvent & { id: string };

/** The most changes `CommentRecords.events` returns at once. */
export const TIMELINE_EVENTS_MAX = 500;

export interface CommentPostState {
  /** The board's user ID of the post's author. */
  authorId: number;
  hidden: boolean;
  /** Whether an admin locked its comments. */
  locked: boolean;
}

/** A comment as the adapter stores it. The routes decide what each viewer sees of it. */
export interface CommentRecord {
  id: number;
  postId: number;
  body: string;
  /** Its author: the board's user ID, their ID in the host app, and their display name. */
  author: { userId: number; hostUserId: string; displayName: string };
  createdAt: string;
  /** Who hid it and when, or null when it's visible. */
  hidden: { by: { displayName: string }; at: string } | null;
}

/**
 * A board's uploaded images. The files live in file storage; these are their records: who
 * uploaded each, which post it's on, and whether an admin removed it. An upload is unattached
 * until `createPost` attaches it. The file of an upload left unattached for `IMAGE_UPLOAD_TTL`,
 * or of an image removed `IMAGE_DELETE_AFTER` ago, is deleted by the prune after a write:
 * `claimFiles` marks the records, the board deletes the files, then `forgetFiles`.
 */
export interface ImageRecords {
  /** Records a new, unattached upload. */
  add(image: NewImage, now: number): Promise<void>;
  /** An image's record, or null when there's none (or its unattached upload's record is gone). */
  find(id: string): Promise<ImageRecord | null>;
  /**
   * An admin removes one of a post's images: it's no longer listed or served, and the post's
   * history gets an `image_removed` event. Returns the admin view of the post, or null when the
   * post has no such image (or it's already removed).
   */
  remove(postId: number, imageId: string, actorId: number, now: number): Promise<PostDetail | null>;
  /**
   * Undoes a removal made less than `IMAGE_UNDO_WINDOW` ago whose file isn't claimed for
   * deletion, and drops its history event. Returns the admin view of the post, with the admin's
   * own vote as `remove` gives it, or null when it can't be undone.
   */
  restore(postId: number, imageId: string, actorId: number, now: number): Promise<PostDetail | null>;
  /**
   * Marks a bounded batch of images whose files should be deleted, and returns their IDs: uploads
   * unattached for `IMAGE_UPLOAD_TTL`, removed images past `IMAGE_DELETE_AFTER`, and claims older
   * than `IMAGE_CLAIM_RETRY` whose delete never finished. Atomic with `createPost` and `restore`: a
   * claimed image can't be attached or restored, and an attached or restored one isn't claimed.
   */
  claimFiles(now: number): Promise<string[]>;
  /** After their files are deleted: drops unattached uploads' records and marks removed images' files gone. */
  forgetFiles(ids: string[], now: number): Promise<void>;
}

export interface NewImage {
  id: string;
  uploaderId: number;
  type: ImageType;
  /** Bytes. */
  size: number;
  width: number;
  height: number;
}

export interface ImageRecord {
  id: string;
  type: ImageType;
  size: number;
  /** The post it's attached to, or null for an unattached upload. */
  postId: number | null;
  /** Whether that post is hidden. */
  hidden: boolean;
  /** Whether an admin removed it (its file may already be gone). */
  removed: boolean;
  /**
   * Who removed it: their host user ID and display name, or null when it isn't removed. Optional:
   * without it, the board sends no `image.removed` webhook events.
   */
  removedBy?: { hostUserId: string; displayName: string } | null;
}

/** An unattached upload is deleted after an hour. */
export const IMAGE_UPLOAD_TTL = 60 * 60 * 1000;
/** A removed image can be put back for 20 seconds (the Undo toast shows for 6). */
export const IMAGE_UNDO_WINDOW = 20 * 1000;
/** A removed image's file is deleted by the first prune 30 seconds or more after it was removed. */
export const IMAGE_DELETE_AFTER = 30 * 1000;
/** A claimed file whose delete didn't finish is claimed again after 10 minutes. */
export const IMAGE_CLAIM_RETRY = 10 * 60 * 1000;

/** `createPost` was given an image that isn't the author's own unattached, live upload. */
export class InvalidImages extends Error {}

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
