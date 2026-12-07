import type { Sort, Status } from "../config/types";
import type { ModerationChange, PostDetail, PostPage } from "../worker/posts";

export type { ModerationChange, ModerationEvent, PostDetail, PostPage, PostSummary } from "../worker/posts";

export class NotFoundError extends Error {}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal: signal ?? null, headers: { accept: "application/json" } });
  if (response.status === 404) throw new NotFoundError(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}

/** The board's list. `hidden` (admins only) lists hidden posts, the Hidden filter. */
export function fetchPosts(
  query: { sort: Sort; status: Status | "all" | "hidden"; cursor?: string | null },
  signal?: AbortSignal,
) {
  const params =
    query.status === "hidden"
      ? new URLSearchParams({ sort: query.sort, hidden: "true" })
      : new URLSearchParams({ sort: query.sort, status: query.status });
  if (query.cursor) params.set("cursor", query.cursor);
  return getJson<PostPage>(`/api/posts?${params}`, signal);
}

export async function fetchPost(id: number, signal?: AbortSignal) {
  return (await getJson<{ post: PostDetail }>(`/api/posts/${id}`, signal)).post;
}

export interface Viewer {
  displayName: string;
  admin: boolean;
}

/** A refused write: `status` and the server's `error` code (and `retryAfter` for 429). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error?: string; retryAfter?: number; fields?: { field: string; error: string }[] },
  ) {
    super(body.error ?? `answered ${status}`);
  }
}

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await response.json().catch(() => ({}))) as T & ApiError["body"];
  if (!response.ok) throw new ApiError(response.status, json);
  return json;
}

export const fetchViewer = async () => (await getJson<{ viewer: Viewer | null }>("/api/session")).viewer ?? null;
export const exchangeToken = async (token: string, state: string) =>
  (await send<{ viewer: Viewer }>("POST", "/api/session", { token, state })).viewer;
export const signOut = () => send<{ viewer: null }>("DELETE", "/api/session");
export const createPost = async (input: { title: string; details: string }) =>
  (await send<{ post: PostDetail }>("POST", "/api/posts", input)).post;
export const vote = (id: number, voted: boolean) =>
  send<{ voted: boolean; voteCount: number }>(voted ? "PUT" : "DELETE", `/api/posts/${id}/vote`);
/** An admin's change to a post (status, visibility, title, details). Answers the admin view. */
export const moderate = async (id: number, change: ModerationChange) =>
  (await send<{ post: PostDetail }>("PATCH", `/api/posts/${id}`, change)).post;
