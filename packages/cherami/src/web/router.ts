// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useCallback, useSyncExternalStore } from "react";
import { SORTS, STATUSES, type Sort, type Status } from "../config/types";
import { boardPath, onBoard } from "./base";

/** A board filter: every status, one status, or (admins only) the hidden posts. */
export type Filter = Status | "all" | "hidden";

/** The longest search, in characters: the API's QUERY_MAX (longer gets a 400). */
export const SEARCH_MAX = 200;

export type Route =
  | { page: "board"; sort: Sort; status: Filter; q: string }
  | { page: "post"; id: number }
  | { page: "not-found" };

export function parseRoute(location: { pathname: string; search: string }): Route {
  const path = boardPath(location.pathname);
  const post = path === null ? null : /^\/posts\/(\d+)\/?$/.exec(path);
  if (post) return { page: "post", id: Number(post[1]) };
  if (path !== "/") return { page: "not-found" };
  const params = new URLSearchParams(location.search);
  const sort = params.get("sort");
  const status = params.get("status");
  return {
    page: "board",
    sort: (SORTS as readonly (string | null)[]).includes(sort) ? (sort as Sort) : "top",
    status:
      status === "hidden" || (STATUSES as readonly (string | null)[]).includes(status) ? (status as Filter) : "all",
    // The search, trimmed, and no longer than the API takes.
    q: (params.get("q") ?? "").trim().slice(0, SEARCH_MAX).trim(),
  };
}

export function boardHref(sort: Sort, status: Filter, q = "") {
  const params = new URLSearchParams();
  if (sort !== "top") params.set("sort", sort);
  if (status !== "all") params.set("status", status);
  if (q.trim()) params.set("q", q.trim());
  const query = params.toString();
  return onBoard(query ? `/?${query}` : "/");
}

export const postHref = (id: number) => onBoard(`/posts/${id}`);

const subscribe = (callback: () => void) => {
  addEventListener("popstate", callback);
  return () => removeEventListener("popstate", callback);
};
const snapshot = () => `${location.pathname}${location.search}`;

/** The current URL as a route; state lives in the URL so links, reloads and Back keep it. */
export function useRoute(): [Route, (href: string, options?: { replace?: boolean }) => void] {
  const url = useSyncExternalStore(subscribe, snapshot, snapshot);
  const route = parseRoute(new URL(url, location.origin));
  const navigate = useCallback((href: string, options?: { replace?: boolean }) => {
    if (href === snapshot()) return;
    if (options?.replace) history.replaceState(null, "", href);
    else history.pushState(null, "", href);
    dispatchEvent(new PopStateEvent("popstate"));
  }, []);
  return [route, navigate];
}
