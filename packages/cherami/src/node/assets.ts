// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, posix, relative, resolve, sep } from "node:path";
import type { Assets } from "../worker/board";

// The content types Workers static assets send for the files a board serves. Text types carry a
// charset; a file with an unknown extension gets no content type, as on Workers.
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/vnd.microsoft.icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

/** Workers static assets' default: cache, but check the ETag before every use. */
const CACHE_CONTROL = "public, max-age=0, must-revalidate";

interface File {
  body: Uint8Array<ArrayBuffer>;
  etag: string;
  type: string | undefined;
}

/**
 * The files `cherami build` wrote (the prebuilt UI and /brand/), served the way Workers static
 * assets serve them for a board: the same content types and cache headers, an ETag, 304s, a
 * redirect from `/index.html` (or `x.html`) to the clean path, and the app's index.html for any
 * other path (`not_found_handling: "single-page-application"`). The build output never changes
 * while the server runs, so the folder is listed once, here, and only those files are ever
 * served or kept in memory: one entry per file, whatever spelling a request uses.
 */
export function nodeAssets(directory: string): Assets {
  const root = resolve(directory);
  let listing: string[];
  try {
    listing = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)));
  } catch (error) {
    throw new Error(`cherami: can't read the board's files in ${directory}; run cherami build first`, {
      cause: error,
    });
  }
  // URL path (/brand/logo.svg) -> the file's contents, read on first use.
  const files = new Map<string, () => Promise<File>>();
  for (const file of listing) {
    let read: Promise<File> | undefined;
    const full = join(root, file);
    files.set(`/${file.split(sep).join("/")}`, () => {
      read ??= readFile(full).then((buffer) => {
        const body = new Uint8Array(buffer) as Uint8Array<ArrayBuffer>;
        const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
        return { body, etag, type: TYPES[extname(full).toLowerCase()] };
      });
      return read;
    });
  }
  // Only files from the listing: any other path is no file at all, and never grows the map.
  const load = async (path: string) => files.get(path)?.() ?? null;

  return {
    async fetch(request) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
      }
      const url = new URL(request.url);
      let decoded: string;
      try {
        decoded = decodeURIComponent(url.pathname);
      } catch {
        decoded = url.pathname;
      }
      const path = posix.normalize(decoded);
      // Clean URLs: /index.html and /index are /, and /page.html is /page. Another spelling of a
      // path (repeated slashes, %2f) redirects to the plain one too, in the same redirect, as on Workers.
      const html = path.endsWith(".html") ? path : path.endsWith("/index") ? `${path}.html` : null;
      const clean =
        html && files.has(html)
          ? html.endsWith("/index.html")
            ? html.slice(0, -"index.html".length)
            : html.slice(0, -".html".length)
          : path;
      const canonical = clean.split("/").map(encodeURIComponent).join("/");
      if (canonical !== url.pathname) {
        return new Response(null, { status: 307, headers: { location: canonical + url.search } });
      }
      const file =
        (path.endsWith("/") ? await load(`${path}index.html`) : ((await load(path)) ?? (await load(`${path}.html`)))) ??
        (await load("/index.html"));
      if (!file) return new Response("Not found", { status: 404 });
      const headers = new Headers({ "cache-control": CACHE_CONTROL, etag: file.etag });
      if (file.type) headers.set("content-type", file.type);
      const tags = request.headers.get("if-none-match");
      if (tags && tags.split(",").some((tag) => tag.trim().replace(/^W\//, "") === file.etag)) {
        return new Response(null, { status: 304, headers });
      }
      headers.set("content-length", String(file.body.byteLength));
      return new Response(request.method === "HEAD" ? null : file.body, { headers });
    },
  };
}
