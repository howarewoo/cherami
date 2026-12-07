import { useCallback, useSyncExternalStore } from "react";
import { SORTS, STATUSES, type Sort, type Status } from "../config/types";

/** A board filter: every status, one status, or (admins only) the hidden posts. */
export type Filter = Status | "all" | "hidden";

export type Route =
  | { page: "board"; sort: Sort; status: Filter }
  | { page: "post"; id: number }
  | { page: "not-found" };

export function parseRoute(location: { pathname: string; search: string }): Route {
  const post = /^\/posts\/(\d+)\/?$/.exec(location.pathname);
  if (post) return { page: "post", id: Number(post[1]) };
  if (location.pathname !== "/") return { page: "not-found" };
  const params = new URLSearchParams(location.search);
  const sort = params.get("sort");
  const status = params.get("status");
  return {
    page: "board",
    sort: (SORTS as readonly (string | null)[]).includes(sort) ? (sort as Sort) : "top",
    status:
      status === "hidden" || (STATUSES as readonly (string | null)[]).includes(status) ? (status as Filter) : "all",
  };
}

export function boardHref(sort: Sort, status: Filter) {
  const params = new URLSearchParams();
  if (sort !== "top") params.set("sort", sort);
  if (status !== "all") params.set("status", status);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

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
