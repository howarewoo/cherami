// SPDX-License-Identifier: MIT
// MIT, not the AGPL, so the host app that runs it isn't covered by the AGPL: see LICENSE.
// Where a board lives: at the root of its own host (https://feedback.example.com), or under a path
// of an existing one (https://example.com/feedback). The config's `url` names it; the board, the
// sign-in checks in `cherami/host` and the CLI all read it through these two functions.

/** A board's location: the origin it's served from and the path it's served under. */
export interface BoardLocation {
  /** Scheme, host and port, such as "https://example.com". */
  origin: string;
  /** "" at the root of the host, or the path with no trailing slash, such as "/feedback". */
  basePath: string;
  /**
   * The origin and the base path, with no trailing slash: "https://feedback.example.com" or
   * "https://example.com/feedback". It's the sign-in token's audience.
   */
  url: string;
}

// The characters a path segment may have. Anything else could change meaning somewhere the path is
// used: `;` and `,` end a cookie's `Path`, `*` is a wildcard in a Cloudflare route pattern, and a
// percent-escape or a space reads differently once decoded.
const SEGMENT_CHARACTER = /[A-Za-z0-9._-]/;
const describe = (character: string) =>
  character === " " ? "a space" : /\s/.test(character) ? "a whitespace character" : `"${character}"`;
// Escaped slashes and backslashes: another server could decode them into a path separator.
const ESCAPED_SEPARATOR = /%2f|%5c/i;

/**
 * Turns the location setting into the board's origin and base path. It must be an http(s) URL
 * with no query, fragment or user info; a path is optional, made of segments of letters, digits,
 * `-`, `_` and `.` (no `.` or `..` segments, no empty ones), and a trailing slash is dropped. Throws
 * a message naming `label` and, for a character it refuses, that character.
 */
export function parseLocation(value: string, label = "url"): BoardLocation {
  const fail = (why: string): never => {
    throw new Error(
      `cherami: \`${label}\` ${why}, such as https://feedback.example.com or https://example.com/feedback`,
    );
  };
  if (typeof value !== "string" || !URL.canParse(value)) fail("must be the board's address");
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") fail("must be an http(s) address");
  if (url.username || url.password) fail("can't have user info");
  if (url.search || url.hash || /[?#]/.test(value)) fail("can't have a query or fragment");
  if (value.includes("\\")) fail("can't have a backslash");
  // The parser resolves `.` and `..`, so look for them (and empty segments) in what was written.
  const written = value.replace(/^[a-z]+:\/\/[^/]*/i, "").replace(/\/+$/, "");
  const segments = written ? written.slice(1).split("/") : [];
  if (written && !written.startsWith("/")) fail("must be the board's address");
  for (const segment of segments) {
    if (segment === "") fail("has an empty path segment (two slashes in a row)");
    if (segment === "." || segment === "..") fail(`has a "${segment}" path segment`);
    const bad = [...segment].find((character) => !SEGMENT_CHARACTER.test(character));
    if (bad !== undefined) {
      fail(`has ${describe(bad)} in its path; a path may only have letters, digits, "-", "_" and "."`);
    }
  }
  const basePath = url.pathname.replace(/\/+$/, "");
  return { origin: url.origin, basePath, url: `${url.origin}${basePath}` };
}

/**
 * Whether a URL is on the board: exactly its origin (scheme, host and port), no user info, and a
 * path that is the base path or under it, matched by whole segments and case (a board at
 * /feedback doesn't contain /feedbackx or /Feedback). A path with an escaped slash or backslash is
 * never on the board. `..` can't climb out: the URL parser has already resolved it.
 */
export function isOnBoard(url: string | URL, location: BoardLocation): boolean {
  if (typeof url === "string" && !URL.canParse(url)) return false;
  const parsed = new URL(url);
  if (parsed.origin !== location.origin || parsed.username || parsed.password) return false;
  if (ESCAPED_SEPARATOR.test(parsed.pathname)) return false;
  const { basePath } = location;
  return basePath === "" || parsed.pathname === basePath || parsed.pathname.startsWith(`${basePath}/`);
}

/**
 * A board cookie's full name and `Path`. At the root of its host it's `__Host-<name>` with
 * `Path=/`: HTTPS only and pinned to the exact host. Under a path, `__Host-` would require
 * `Path=/` and send the cookie with every request to the rest of the site, so it's
 * `__Secure-<name>` instead, with the board's path and a trailing slash, such as `/feedback/`.
 */
export const cookieScope = (cookie: string, basePath = "") =>
  basePath ? { name: `__Secure-${cookie}`, path: `${basePath}/` } : { name: `__Host-${cookie}`, path: "/" };
