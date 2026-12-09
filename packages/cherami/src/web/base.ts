// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The path the board is served under: "" at the root of its host, or such as "/feedback". The page
// carries it in its config; every link, API call and image URL the web app makes goes under it.
let base = "";

/** Sets the board's base path, from the page's config, before the app renders. */
export function setBasePath(basePath: string) {
  base = basePath;
}

/** A path on the board ("/", "/posts/12", "/api/posts") as a path on the page's host. */
export const onBoard = (path: string) => `${base}${path}`;

/** A path on the page's host as a path on the board, or null when it isn't under the board. */
export function boardPath(pathname: string): string | null {
  if (!base) return pathname;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
}
