import { d as Status, u as Sort } from "./types-DAp-_uiT.js";
/**
 * Checking an uploaded image from its bytes alone: its type (JPEG, PNG, WebP or GIF, never SVG or
 * anything else), its size in pixels, and a copy without the metadata a phone writes into it, such
 * as the place a photo was taken. The browser's file name, type and claimed size are never used.
 */
declare const IMAGE_TYPES: readonly ["image/jpeg", "image/png", "image/webp", "image/gif"];
type ImageType = (typeof IMAGE_TYPES)[number];
interface PostSummary {
  id: number;
  title: string;
  excerpt: string;
  status: Status;
  voteCount: number;
  author: {
    displayName: string;
  };
  createdAt: string;
  /** Whether the signed-in viewer has voted for it. Absent for anonymous visitors. */
  voted?: boolean;
  /** Admin views only: whether the post is hidden from the board. */
  hidden?: boolean;
  /** Admin views only: who last changed its status and its visibility, and when. */
  moderation?: {
    status: ModerationEvent | null;
    visibility: ModerationEvent | null;
  };
  /** How many images the post has, not counting removed ones. Absent when it has none. */
  imageCount?: number;
}
/** One of a post's images, served from the board's own origin. */
interface PostImage {
  /** The image's random ID. */
  id: string;
  /** Its path on the board, like /api/images/<id>. */
  url: string;
  /** Pixels, so the page can size it before it loads. */
  width: number;
  height: number;
}
interface PostDetail extends Omit<PostSummary, "excerpt"> {
  details: string;
  updatedAt: string;
  /** The post's images in order, without removed ones. Absent when it has none. */
  images?: PostImage[];
  /** Admin views only: every recorded change, newest first (at most 50). */
  history?: ModerationEvent[];
}
interface PostPage {
  posts: PostSummary[];
  nextCursor: string | null;
  /** Visible posts per status. Admin views add `hidden`, the number of hidden posts. */
  counts: Record<Status | "all", number> & {
    hidden?: number;
  };
}
/**
 * One recorded admin change: a new status, hiding, unhiding, an edit to the title or details, or
 * removing an image.
 */
interface ModerationEvent {
  kind: "status" | "hidden" | "unhidden" | "edited" | "image_removed";
  /** The new status, for `kind: "status"`; otherwise null. */
  status: Status | null;
  by: {
    displayName: string;
  };
  at: string;
}
/** An admin's change to a post: any of its status, visibility, title and details. */
interface ModerationChange {
  status?: Status;
  hidden?: boolean;
  title?: string;
  details?: string;
}
/** A new post. `images` are the IDs of the author's own uploads to attach, in order. */
type PostInput = {
  title: string;
  details: string;
  images?: string[];
};
/**
 * The database adapter: all of a board's storage behind one small interface. Routes and the web
 * app never talk to a database directly. D1 is the built-in adapter (`src/worker/d1/`, which also
 * owns the SQL migrations); a host can pass its own through `loadBoard`. Every adapter must pass
 * the shared contract suite in `test/worker/database-contract.ts`.
 *
 * Times are Unix epoch milliseconds. Whether a caller may use the admin options and
 * `moderatePost` is decided by the routes (`can(viewer, "admin")`), never by the adapter.
 */
interface Database {
  /** One page of posts. Throws `InvalidCursor` for a cursor this adapter didn't issue. */
  listPosts(query: PostQuery): Promise<PostPage>;
  /**
   * A visible post, or null when it doesn't exist or is hidden. With `includeHidden` (the admin
   * view) hidden posts are returned too, with `hidden`, `moderation` and `history`.
   */
  getPost(id: number, viewerId: number | null, options?: {
    includeHidden?: boolean;
  }): Promise<PostDetail | null>;
  /**
   * Applies an admin's change atomically and records one event per field that really changed
   * (status, hidden or unhidden, edited), with the actor and time; a change that changes nothing
   * records nothing. Votes are untouched: hiding keeps them, unhiding brings them back. Returns
   * the admin view of the post, or null when it doesn't exist.
   */
  moderatePost(id: number, actorId: number, change: ModerationChange, now: number): Promise<PostDetail | null>;
  /** Creates the user, or refreshes their display name. Returns the board's user ID. */
  upsertUser(user: {
    hostUserId: string;
    displayName: string;
  }, now: number): Promise<number>;
  /**
   * A new post, live at once, with its author's vote. Atomic: both are written or neither is.
   * With `input.images`, it also attaches those images in that order, all or none: each must be
   * the author's own upload, not attached to a post, not expired and not being deleted. Otherwise
   * it throws `InvalidImages` and writes nothing.
   */
  createPost(authorId: number, input: PostInput, now: number): Promise<PostDetail>;
  /** Sets one user's vote on a visible post; repeating it changes nothing. Null for a hidden or missing post. */
  setVote(postId: number, userId: number, voted: boolean, now: number): Promise<{
    voted: boolean;
    voteCount: number;
  } | null>;
  /** Remembers a handoff token's ID until it expires. False when it was already used. */
  useHandoff(tokenId: string, expiresAt: number): Promise<boolean>;
  createSession(session: {
    idHash: string;
    userId: number;
    expiresAt: number;
  }, now: number): Promise<void>;
  /** A live session and its user, by the hash of the cookie value. */
  findSession(idHash: string, now: number): Promise<SessionRecord | null>;
  extendSession(idHash: string, expiresAt: number): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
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
}
/**
 * A board's uploaded images. The files live in file storage; these are their records: who
 * uploaded each, which post it's on, and whether an admin removed it. An upload is unattached
 * until `createPost` attaches it. The file of an upload left unattached for `IMAGE_UPLOAD_TTL`,
 * or of an image removed `IMAGE_DELETE_AFTER` ago, is deleted by the prune after a write:
 * `claimFiles` marks the records, the board deletes the files, then `forgetFiles`.
 */
interface ImageRecords {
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
interface NewImage {
  id: string;
  uploaderId: number;
  type: ImageType;
  /** Bytes. */
  size: number;
  width: number;
  height: number;
}
interface ImageRecord {
  id: string;
  type: ImageType;
  size: number;
  /** The post it's attached to, or null for an unattached upload. */
  postId: number | null;
  /** Whether that post is hidden. */
  hidden: boolean;
  /** Whether an admin removed it (its file may already be gone). */
  removed: boolean;
}
/** An unattached upload is deleted after an hour. */
declare const IMAGE_UPLOAD_TTL: number;
/** A removed image can be put back for 20 seconds (the Undo toast shows for 6). */
declare const IMAGE_UNDO_WINDOW: number;
/** A removed image's file is deleted by the first prune 30 seconds or more after it was removed. */
declare const IMAGE_DELETE_AFTER: number;
/** `createPost` was given an image that isn't the author's own unattached, live upload. */
declare class InvalidImages extends Error {}
interface PostQuery {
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
declare const TRENDING_WINDOW: number;
interface SessionRecord {
  userId: number;
  hostUserId: string;
  displayName: string;
  expiresAt: number;
}
declare class InvalidCursor extends Error {}
export { PostInput as _, ImageRecord as a, InvalidImages as c, SessionRecord as d, TRENDING_WINDOW as f, PostImage as g, PostDetail as h, IMAGE_UPLOAD_TTL as i, NewImage as l, ModerationEvent as m, IMAGE_DELETE_AFTER as n, ImageRecords as o, ModerationChange as p, IMAGE_UNDO_WINDOW as r, InvalidCursor as s, Database as t, PostQuery as u, PostPage as v, PostSummary as y };