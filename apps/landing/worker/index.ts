// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { readOrigins } from "../origins.ts";
import { INDEXABLE } from "../src/lib/site.ts";

/** The static assets binding (Workers Static Assets). */
interface Assets {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: Assets;
  SITE_ORIGIN?: string;
}

/**
 * The `landing` Worker: Cher Ami's landing page and docs on one host. The demo board is its own
 * Worker (apps/app). This runs before any asset lookup, because the assets binding matches paths,
 * not hostnames:
 *
 * - The site's host (SITE_ORIGIN) serves the prerendered site from the internal /site/ namespace.
 * - Any other host is rejected.
 *
 * Automatic HTML handling is off, so this also owns the canonical trailing-slash redirects, the
 * 404 page, and the headers a _headers file would otherwise set.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origins = readOrigins(env);
    const url = new URL(request.url);
    const response =
      url.host === new URL(origins.site).host
        ? await site(request, url, env.ASSETS, origins.site)
        : text(404, "Not found");
    return withHeaders(response);
  },
};

async function site(request: Request, url: URL, assets: Assets, origin: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return text(405, "Method not allowed", { allow: "GET, HEAD" });
  }
  const path = url.pathname;
  if (!isPublicPath(path)) return notFound(request, url, assets);

  if (path.endsWith("/")) {
    const page = await lookup(request, url, assets, `${path}index.html`);
    return page ?? notFound(request, url, assets);
  }
  if (path.endsWith("/index.html")) {
    const page = await lookup(request, url, assets, path);
    return page ? redirect(origin, url, path.slice(0, -"index.html".length)) : notFound(request, url, assets);
  }
  const file = await lookup(request, url, assets, path);
  if (file) return file;
  // A page asked for without its trailing slash.
  const page = await lookup(request, url, assets, `${path}/index.html`);
  return page ? redirect(origin, url, `${path}/`) : notFound(request, url, assets);
}

/**
 * Paths a client may ask for: never the internal namespaces, the API, an escaping path, or an
 * empty segment (`//docs` would otherwise reach a page and redirect off-site as `//docs/`).
 */
function isPublicPath(path: string) {
  if (/%2f|%5c|\\|\/\//i.test(path)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return false;
  }
  if (decoded.split("/").some((segment) => segment === "..")) return false;
  return !/^\/(site|app|api)(\/|$)/i.test(decoded);
}

/** Looks a public path up in the /site/ namespace; null when there's no such file. */
async function lookup(request: Request, url: URL, assets: Assets, path: string): Promise<Response | null> {
  const response = await assets.fetch(
    new Request(new URL(`/site${path}`, url), { method: request.method, headers: request.headers }),
  );
  if (response.status === 404) return null;
  return response;
}

async function notFound(request: Request, url: URL, assets: Assets): Promise<Response> {
  // Missing files (scripts, styles, images) get a bare 404; only pages get the 404 page.
  if (/\.(?!html$)[a-z0-9]+$/i.test(url.pathname)) return text(404, "Not found");
  const page = await assets.fetch(new Request(new URL("/site/404.html", url), { method: request.method }));
  if (page.status === 404) return text(404, "Not found");
  return new Response(page.body, { status: 404, headers: page.headers });
}

/** A redirect to a page on the site's own origin: an absolute URL, never protocol-relative. */
function redirect(origin: string, url: URL, path: string) {
  const location = new URL(origin);
  location.pathname = path;
  location.search = url.search;
  if (location.origin !== origin) throw new Error("redirect left the site's origin");
  return new Response(null, { status: 308, headers: { location: location.href } });
}

function text(status: number, body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });
}

/** Before the first release every response says noindex (INDEXABLE in src/lib/site.ts). */
function withHeaders(response: Response) {
  const headers = new Headers(response.headers);
  if (!INDEXABLE) headers.set("x-robots-tag", "noindex");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
