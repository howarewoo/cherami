import type { Status } from "../config/types";

/** Posts per page in the public list. */
export const PAGE_SIZE = 50;
const EXCERPT_LENGTH = 240;
/** Length limits (characters, not bytes). Database adapters enforce the same limits. */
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

/** The list's short form of a post's details: its first paragraph, at most 240 characters. */
export function excerpt(details: string) {
  const firstParagraph = details.split(/\n\s*\n/)[0]?.trim() ?? "";
  return firstParagraph.length > EXCERPT_LENGTH
    ? `${firstParagraph.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…`
    : firstParagraph;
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
