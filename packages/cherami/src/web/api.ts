import type { Sort, Status } from "../config/types";
import type { PostDetail, PostPage } from "../worker/posts";

export type { PostDetail, PostPage, PostSummary } from "../worker/posts";

export class NotFoundError extends Error {}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal: signal ?? null, headers: { accept: "application/json" } });
  if (response.status === 404) throw new NotFoundError(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}

export function fetchPosts(
  query: { sort: Sort; status: Status | "all"; cursor?: string | null },
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ sort: query.sort, status: query.status });
  if (query.cursor) params.set("cursor", query.cursor);
  return getJson<PostPage>(`/api/posts?${params}`, signal);
}

export async function fetchPost(id: number, signal?: AbortSignal) {
  return (await getJson<{ post: PostDetail }>(`/api/posts/${id}`, signal)).post;
}
