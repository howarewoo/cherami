// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nodeAssets } from "../../src/node/assets";

// The same build output served by Workers static assets (Miniflare, with the asset settings a
// board's wrangler.jsonc uses) and by cherami/node: what a browser sees must match.
const dir = mkdtempSync(join(tmpdir(), "cherami-assets-"));
const FILES: Record<string, string> = {
  "index.html": "<!doctype html><html><head><title>Feedback</title></head><body></body></html>",
  "assets/index-abc.js": "console.log(1)",
  "assets/index-abc.css": "body{}",
  "brand/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
  "brand/theme.css": ":root{}",
  "brand/favicon.ico": "x",
  "brand/mark.png": "x",
  "brand/photo.jpg": "x",
  "brand/photo.webp": "x",
  "brand/font.woff2": "x",
  "brand/font.woff": "x",
  "brand/data.json": "{}",
  "brand/sitemap.xml": "<x/>",
  "brand/README": "x",
};
const PATHS = [
  "/",
  "/index.html",
  "/posts/12",
  "/missing.js",
  "/assets/",
  "/brand",
  "/index",
  "/brand//theme.css",
  "/brand%2ftheme.css",
  "/brand/./theme.css",
  "//index.html",
  "/posts//12",
  "/nope%2fthing",
  ...Object.keys(FILES).map((file) => `/${file}`),
];

let mf: Miniflare;
beforeAll(async () => {
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch: (request, env) => env.ASSETS.fetch(request) };",
      compatibilityDate: "2026-12-01",
      assets: {
        directory: dir,
        binding: "ASSETS",
        assetConfig: { not_found_handling: "single-page-application" },
      },
    }),
  );
  await mf.ready;
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
  rmSync(dir, { recursive: true, force: true });
});

const seen = (response: { status: number; headers: Headers }, body: string) => ({
  status: response.status,
  type: response.headers.get("content-type"),
  cache: response.headers.get("cache-control"),
  location: response.headers.get("location"),
  body,
});

describe("cherami/node static files", () => {
  let assets: ReturnType<typeof nodeAssets>;
  beforeAll(() => {
    assets = nodeAssets(dir);
  });

  it.each(PATHS)("serves %s as Workers static assets do", async (path) => {
    const workers = await mf.dispatchFetch(`http://localhost${path}`, { redirect: "manual" });
    const node = await assets.fetch(new Request(`http://localhost${path}`, { redirect: "manual" }));
    expect(seen(node, await node.text())).toEqual(seen(workers as unknown as Response, await workers.text()));
  });

  it.each(["POST", "HEAD"])("answers %s as Workers static assets do", async (method) => {
    const workers = await mf.dispatchFetch("http://localhost/brand/theme.css", { method });
    const node = await assets.fetch(new Request("http://localhost/brand/theme.css", { method }));
    expect(seen(node, await node.text())).toEqual(seen(workers as unknown as Response, await workers.text()));
  });

  it("answers a matching ETag with 304, as Workers does", async () => {
    const first = await assets.fetch(new Request("http://localhost/brand/theme.css"));
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]+"$/);
    const again = await assets.fetch(
      new Request("http://localhost/brand/theme.css", { headers: { "if-none-match": etag! } }),
    );
    expect(again.status).toBe(304);
    const workers = await mf.dispatchFetch("http://localhost/brand/theme.css");
    await workers.arrayBuffer();
    const workersAgain = await mf.dispatchFetch("http://localhost/brand/theme.css", {
      headers: { "if-none-match": workers.headers.get("etag")! },
    });
    expect(workersAgain.status).toBe(304);
    expect(again.headers.get("cache-control")).toBe(workersAgain.headers.get("cache-control"));
  });

  it("never serves a file outside its folder", async () => {
    const response = await assets.fetch(new Request("http://localhost/%2e%2e/%2e%2e/etc/passwd"));
    expect(await response.text()).toBe(FILES["index.html"]);
  });
});
