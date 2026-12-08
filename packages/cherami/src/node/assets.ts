import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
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
  ".xml": "text/xml; charset=utf-8",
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
 * while the server runs, so each file is read once and kept.
 */
export function nodeAssets(directory: string): Assets {
  const root = resolve(directory);
  const files = new Map<string, Promise<File | null>>();

  const load = (path: string) => {
    let file = files.get(path);
    if (!file) {
      file = (async () => {
        const full = join(root, path);
        if (full !== root && !full.startsWith(root + sep)) return null;
        if (!(await stat(full).catch(() => null))?.isFile()) return null;
        const body = new Uint8Array(await readFile(full)) as Uint8Array<ArrayBuffer>;
        const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
        return { body, etag, type: TYPES[extname(full).toLowerCase()] };
      })();
      files.set(path, file);
      // Only files are kept: a request for a missing path mustn't grow the map.
      void file.then(
        (found) => found ?? files.delete(path),
        () => files.delete(path),
      );
    }
    return file;
  };

  return {
    async fetch(request) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
      }
      const url = new URL(request.url);
      let path: string;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        path = url.pathname;
      }
      // Clean URLs: /index.html and /index are /, and /page.html is /page.
      const html = path.endsWith(".html") ? path : path.endsWith("/index") ? `${path}.html` : null;
      if (html && (await load(html))) {
        const clean = html.endsWith("/index.html") ? html.slice(0, -"index.html".length) : html.slice(0, -5);
        return new Response(null, { status: 307, headers: { location: clean + url.search } });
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
