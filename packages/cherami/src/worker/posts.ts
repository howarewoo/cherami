// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { STATUSES, type Status } from "../config/types";
import { IMAGES_PER_POST, isImageId } from "./images";

/** Posts per page in the public list. */
export const PAGE_SIZE = 50;
const EXCERPT_LENGTH = 240;
/** Length limits (characters, not bytes). Database adapters enforce the same limits. */
export const TITLE_MAX = 120;
export const DETAILS_MAX = 5000;
/** The longest comment, in characters. */
export const COMMENT_MAX = 2000;
/** Comments per page under a post. */
export const COMMENT_PAGE_SIZE = 20;
/** The longest search query `listPosts` is asked for, in characters. */
export const QUERY_MAX = 200;

/**
 * Without NUL (U+0000), which Postgres can't store in text: the board drops it from everything
 * people type, so every database adapter stores and searches the same text.
 */
export const withoutNul = (text: string) => text.replaceAll("\0", "");

/** A search query's words: split on whitespace, without repeats or NUL. Empty means no filter. */
export const queryWords = (query: string | null | undefined) => [
  ...new Set(
    withoutNul(query ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean),
  ),
];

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
  /** Admin views only: whether the post is hidden from the board. */
  hidden?: boolean;
  /** Admin views only: who last changed its status and its visibility, and when. */
  moderation?: { status: ModerationEvent | null; visibility: ModerationEvent | null };
  /** How many images the post has, not counting removed ones. Absent when it has none. */
  imageCount?: number;
  /** How many visible comments it has (hidden ones never count). Absent when it has none or comments are off. */
  commentCount?: number;
}

/** One of a post's images, served from the board's own origin. */
export interface PostImage {
  /** The image's random ID. */
  id: string;
  /** Its path on the board, like /api/images/<id>. */
  url: string;
  /** Pixels, so the page can size it before it loads. */
  width: number;
  height: number;
}

/** Where the board serves an image. */
export const imageUrl = (id: string) => `/api/images/${id}`;

export interface PostDetail extends Omit<PostSummary, "excerpt"> {
  details: string;
  updatedAt: string;
  /** The post's images in order, without removed ones. Absent when it has none. */
  images?: PostImage[];
  /** Admin views only: every recorded change, newest first (at most 50). */
  history?: ModerationEvent[];
  /** Whether an admin locked its comments: nobody can add one. Absent when they're open or comments are off. */
  commentsLocked?: true;
  /** Whether this viewer may add a comment now (`can(viewer, "comment", …)`). There only when comments are on. */
  canComment?: boolean;
}

/** One comment, as the API lists it. */
export interface PostComment {
  id: number;
  body: string;
  /** `admin` is there, as true, when its author is one of the board's admins. */
  author: { displayName: string; admin?: true };
  createdAt: string;
  /** The viewer wrote it, so they can delete it. */
  mine?: true;
  /** Admin views only: hidden, by whom and when. */
  hidden?: { by: { displayName: string }; at: string };
}

/**
 * A page of a post's comments, oldest first. The cursor carries the last comment's time and id,
 * so later pages stay in time order as comments are added.
 */
export interface CommentPage {
  comments: PostComment[];
  nextCursor: string | null;
  /** The post's visible comments, the number list rows show. */
  count: number;
}

/**
 * The recorded changes everyone sees on a post's page, among its comments: a new status, locking
 * or unlocking its comments, and an edit, each with who made it. Every other change is admin-only.
 */
export const PUBLIC_EVENT_KINDS = ["status", "comments_locked", "comments_unlocked", "edited"] as const;

/** One recorded change on a post's page, as this viewer may see it. */
export interface TimelineEvent {
  /** Stable for the row: "m" and the record entry's id, or "i" and the removed image's id. */
  id: string;
  kind: ModerationEvent["kind"];
  /** The new status, for `kind: "status"`. */
  status?: Status;
  by: { displayName: string };
  at: string;
  /** For `comment_hidden` and `comment_unhidden`: the comment, and who wrote it. */
  comment?: { id: number; author: { displayName: string } };
  /** A change only admins see (any kind outside `PUBLIC_EVENT_KINDS`). */
  adminOnly?: true;
}

/** A comment or a recorded change, in a post's timeline. */
export type TimelineEntry = { type: "comment"; comment: PostComment } | { type: "event"; event: TimelineEvent };

/**
 * A page of a post's timeline: its comments and its recorded changes in one list, oldest first. A
 * page holds up to a page of comments and the changes among them, and ends just before the next
 * page's first comment, so every later page starts with a comment. A change made at the same
 * moment as a comment comes before it.
 */
export interface TimelinePage {
  entries: TimelineEntry[];
  nextCursor: string | null;
  /** The post's visible comments, the number list rows show. */
  count: number;
}

export interface PostPage {
  posts: PostSummary[];
  nextCursor: string | null;
  /** Visible posts per status. Admin views add `hidden`, the number of hidden posts. */
  counts: Record<Status | "all", number> & { hidden?: number };
}

/**
 * One recorded admin change: a new status, hiding, unhiding, an edit to the title or details,
 * removing an image, locking or unlocking comments, or hiding or unhiding a comment.
 */
export interface ModerationEvent {
  kind:
    | "status"
    | "hidden"
    | "unhidden"
    | "edited"
    | "image_removed"
    | "comments_locked"
    | "comments_unlocked"
    | "comment_hidden"
    | "comment_unhidden";
  /** The new status, for `kind: "status"`; otherwise null. */
  status: Status | null;
  /** For `comment_hidden` and `comment_unhidden`: the comment, and who wrote it. */
  comment?: { id: number; author: { displayName: string } };
  by: { displayName: string };
  at: string;
}

/** An admin's change to a post: any of its status, visibility, title and details, and locking its comments. */
export interface ModerationChange {
  status?: Status;
  /** Lock (true) or unlock its comments. */
  commentsLocked?: boolean;
  hidden?: boolean;
  title?: string;
  details?: string;
}

/** The list's short form of a post's details: its first paragraph, at most 240 characters. */
export function excerpt(details: string) {
  const firstParagraph = details.split(/\n\s*\n/)[0]?.trim() ?? "";
  return firstParagraph.length > EXCERPT_LENGTH
    ? `${firstParagraph.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…`
    : firstParagraph;
}

const length = (text: string) => [...text].length;
/** A title is one line: runs of whitespace become one space. */
const normalizeTitle = (text: string) => withoutNul(text).replace(/\s+/g, " ").trim();
const normalizeDetails = (text: string) => withoutNul(text).replace(/\r\n?/g, "\n").trim();
const isStatus = (value: unknown): value is Status => (STATUSES as readonly unknown[]).includes(value);

/** A new post. `images` are the IDs of the author's own uploads to attach, in order. */
export type PostInput = { title: string; details: string; images?: string[] };
type TextInputError = { field: "title" | "details"; error: "required" | "too_long"; max?: number };
export type PostInputError = TextInputError | { field: "images"; error: "invalid" | "too_many"; max?: number };

/**
 * Validates and normalizes a new post: a one-line title of 1–120 characters, details up to 5,000,
 * and optionally up to 4 different image IDs.
 */
export function parsePostInput(
  body: unknown,
): { ok: true; value: PostInput } | { ok: false; errors: PostInputError[] } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const title = typeof input.title === "string" ? normalizeTitle(input.title) : "";
  const details = typeof input.details === "string" ? normalizeDetails(input.details) : "";
  const errors: PostInputError[] = [];
  if (!title) errors.push({ field: "title", error: "required" });
  else if (length(title) > TITLE_MAX) errors.push({ field: "title", error: "too_long", max: TITLE_MAX });
  if (length(details) > DETAILS_MAX) errors.push({ field: "details", error: "too_long", max: DETAILS_MAX });
  const images: string[] = [];
  if (input.images !== undefined) {
    if (
      !Array.isArray(input.images) ||
      !input.images.every(isImageId) ||
      new Set(input.images).size !== input.images.length
    ) {
      errors.push({ field: "images", error: "invalid" });
    } else if (input.images.length > IMAGES_PER_POST) {
      errors.push({ field: "images", error: "too_many", max: IMAGES_PER_POST });
    } else images.push(...input.images);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { title, details, ...(images.length ? { images } : {}) } };
}

export type ModerationInputError =
  | TextInputError
  | { field: "status" | "hidden" | "commentsLocked"; error: "invalid" }
  | { field: null; error: "empty" };

/**
 * Validates an admin's change. Every field is optional, but at least one must be given. Title and
 * details follow the same rules as a new post; status must be one of the five; hidden a boolean.
 */
export function parseModerationInput(
  body: unknown,
): { ok: true; value: ModerationChange } | { ok: false; errors: ModerationInputError[] } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const value: ModerationChange = {};
  const errors: ModerationInputError[] = [];
  if ("status" in input) {
    if (isStatus(input.status)) value.status = input.status;
    else errors.push({ field: "status", error: "invalid" });
  }
  if ("hidden" in input) {
    if (typeof input.hidden === "boolean") value.hidden = input.hidden;
    else errors.push({ field: "hidden", error: "invalid" });
  }
  if ("commentsLocked" in input) {
    if (typeof input.commentsLocked === "boolean") value.commentsLocked = input.commentsLocked;
    else errors.push({ field: "commentsLocked", error: "invalid" });
  }
  if ("title" in input) {
    const title = typeof input.title === "string" ? normalizeTitle(input.title) : "";
    if (!title) errors.push({ field: "title", error: "required" });
    else if (length(title) > TITLE_MAX) errors.push({ field: "title", error: "too_long", max: TITLE_MAX });
    else value.title = title;
  }
  if ("details" in input) {
    if (typeof input.details !== "string") errors.push({ field: "details", error: "required" });
    else {
      const details = normalizeDetails(input.details);
      if (length(details) > DETAILS_MAX) errors.push({ field: "details", error: "too_long", max: DETAILS_MAX });
      else value.details = details;
    }
  }
  if (!errors.length && Object.keys(value).length === 0) errors.push({ field: null, error: "empty" });
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export type CommentInputError = { field: "body"; error: "required" | "too_long"; max?: number };

/**
 * Validates and normalizes a new comment: plain text with the same line handling as a post's
 * details, 1–2,000 characters.
 */
export function parseCommentInput(
  body: unknown,
): { ok: true; value: string } | { ok: false; errors: CommentInputError[] } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const text = typeof input.body === "string" ? normalizeDetails(input.body) : "";
  if (!text) return { ok: false, errors: [{ field: "body", error: "required" }] };
  if (length(text) > COMMENT_MAX)
    return { ok: false, errors: [{ field: "body", error: "too_long", max: COMMENT_MAX }] };
  return { ok: true, value: text };
}
