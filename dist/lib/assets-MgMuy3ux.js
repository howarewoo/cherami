import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, posix, relative, resolve, sep } from "node:path";
// src/node/assets.ts
const TYPES = {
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
	".otf": "font/otf"
};
/** Workers static assets' default: cache, but check the ETag before every use. */
const CACHE_CONTROL = "public, max-age=0, must-revalidate";
/**
* The files `cherami build` wrote (the prebuilt UI and /brand/), served the way Workers static
* assets serve them for a board: the same content types and cache headers, an ETag, 304s, a
* redirect from `/index.html` (or `x.html`) to the clean path, and the app's index.html for any
* other path (`not_found_handling: "single-page-application"`). The build output never changes
* while the server runs, so the folder is listed once, here, and only those files are ever
* served or kept in memory: one entry per file, whatever spelling a request uses.
*/
function nodeAssets(directory) {
	const root = resolve(directory);
	let listing;
	try {
		listing = readdirSync(root, {
			recursive: true,
			withFileTypes: true
		}).filter((entry) => entry.isFile()).map((entry) => relative(root, join(entry.parentPath, entry.name)));
	} catch (error) {
		throw new Error(`cherami: can't read the board's files in ${directory}; run cherami build first`, { cause: error });
	}
	const files = /* @__PURE__ */ new Map();
	for (const file of listing) {
		let read;
		const full = join(root, file);
		files.set(`/${file.split(sep).join("/")}`, () => {
			read ??= readFile(full).then((buffer) => {
				const body = new Uint8Array(buffer);
				return {
					body,
					etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`,
					type: TYPES[extname(full).toLowerCase()]
				};
			});
			return read;
		});
	}
	const load = async (path) => files.get(path)?.() ?? null;
	return { async fetch(request) {
		if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, {
			status: 405,
			headers: { allow: "GET, HEAD" }
		});
		const url = new URL(request.url);
		let decoded;
		try {
			decoded = decodeURIComponent(url.pathname);
		} catch {
			decoded = url.pathname;
		}
		const path = posix.normalize(decoded);
		const html = path.endsWith(".html") ? path : path.endsWith("/index") ? `${path}.html` : null;
		const canonical = (html && files.has(html) ? html.endsWith("/index.html") ? html.slice(0, -10) : html.slice(0, -5) : path).split("/").map(encodeURIComponent).join("/");
		if (canonical !== url.pathname) return new Response(null, {
			status: 307,
			headers: { location: canonical + url.search }
		});
		const file = (path.endsWith("/") ? await load(`${path}index.html`) : await load(path) ?? await load(`${path}.html`)) ?? await load("/index.html");
		if (!file) return new Response("Not found", { status: 404 });
		const headers = new Headers({
			"cache-control": CACHE_CONTROL,
			etag: file.etag
		});
		if (file.type) headers.set("content-type", file.type);
		const tags = request.headers.get("if-none-match");
		if (tags && tags.split(",").some((tag) => tag.trim().replace(/^W\//, "") === file.etag)) return new Response(null, {
			status: 304,
			headers
		});
		headers.set("content-length", String(file.body.byteLength));
		return new Response(request.method === "HEAD" ? null : file.body, { headers });
	} };
}
export { nodeAssets as t };
