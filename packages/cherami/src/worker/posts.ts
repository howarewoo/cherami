import { STATUSES, type Status } from "../config/types";

/** Posts per page in the public list. */
export const PAGE_SIZE = 50;
const EXCERPT_LENGTH = 240;
/** Length limits (characters, not bytes). Database adapters enforce the same limits. */
export const TITLE_MAX = 120;
export const DETAILS_MAX = 5000;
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
}

export interface PostDetail extends Omit<PostSummary, "excerpt"> {
  details: string;
  updatedAt: string;
  /** Admin views only: every recorded change, newest first (at most 50). */
  history?: ModerationEvent[];
}

export interface PostPage {
  posts: PostSummary[];
  nextCursor: string | null;
  /** Visible posts per status. Admin views add `hidden`, the number of hidden posts. */
  counts: Record<Status | "all", number> & { hidden?: number };
}

/** One recorded admin change: a new status, hiding, unhiding or an edit to the title or details. */
export interface ModerationEvent {
  kind: "status" | "hidden" | "unhidden" | "edited";
  /** The new status, for `kind: "status"`; otherwise null. */
  status: Status | null;
  by: { displayName: string };
  at: string;
}

/** An admin's change to a post: any of its status, visibility, title and details. */
export interface ModerationChange {
  status?: Status;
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

export type PostInput = { title: string; details: string };
export type PostInputError = { field: "title" | "details"; error: "required" | "too_long"; max?: number };

/** Validates and normalizes a new post: a one-line title of 1–120 characters, details up to 5,000. */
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
  return errors.length ? { ok: false, errors } : { ok: true, value: { title, details } };
}

export type ModerationInputError =
  | PostInputError
  | { field: "status" | "hidden"; error: "invalid" }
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
