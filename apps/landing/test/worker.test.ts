// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import worker from "../worker/index.ts";

const files: Record<string, string> = {
  "/site/index.html": "home",
  "/site/404.html": "missing page",
  "/site/docs/index.html": "docs",
  "/site/docs/search-index.json": "{}",
  "/site/_astro/main.css": "css",
};
const asked: string[] = [];
const ASSETS = {
  async fetch(request: Request) {
    const path = new URL(request.url).pathname;
    asked.push(path);
    const body = files[path];
    return body === undefined ? new Response("", { status: 404 }) : new Response(body, { status: 200 });
  },
};
const env = { ASSETS, SITE_ORIGIN: "https://cherami.example" };
const get = (url: string, init?: RequestInit) => worker.fetch(new Request(url, init), env);

describe("site Worker", () => {
  it("serves root-host pages from the /site/ namespace, with noindex", async () => {
    const home = await get("https://cherami.example/");
    assert.equal(home.status, 200);
    assert.equal(await home.text(), "home");
    assert.equal(home.headers.get("x-robots-tag"), "noindex");
    assert.equal(await (await get("https://cherami.example/docs/")).text(), "docs");
    assert.equal(await (await get("https://cherami.example/docs/search-index.json")).text(), "{}");
    assert.equal(await (await get("https://cherami.example/_astro/main.css")).text(), "css");
  });

  it("redirects to the canonical trailing-slash URL, keeping the query", async () => {
    for (const path of ["/docs", "/docs/index.html"]) {
      const response = await get(`https://cherami.example${path}?q=1`);
      assert.equal(response.status, 308);
      assert.equal(response.headers.get("location"), "https://cherami.example/docs/?q=1");
    }
  });

  it("never redirects off the site, whatever the path", async () => {
    const paths = [
      "//docs",
      "///docs",
      "/\\docs",
      "//docs/",
      "//docs/index.html",
      "/%2F%2Fdocs",
      "/%2f/docs",
      "/%5Cdocs",
      "//evil.example/",
      "//evil.example/docs",
      "/.//docs",
    ];
    for (const path of paths) {
      const response = await get(`https://cherami.example${path}`);
      const location = response.headers.get("location");
      if (location !== null) assert.ok(location.startsWith("https://cherami.example/"), `${path} -> ${location}`);
      else assert.equal(response.status, 404, path);
    }
  });

  it("answers missing pages with the 404 page and missing files with a bare 404", async () => {
    const page = await get("https://cherami.example/nope/");
    assert.equal(page.status, 404);
    assert.equal(await page.text(), "missing page");
    const file = await get("https://cherami.example/_astro/gone.js");
    assert.equal(file.status, 404);
    assert.equal(await file.text(), "Not found");
  });

  it("never exposes the internal namespaces, the API path or escaping paths", async () => {
    for (const path of ["/site/index.html", "/site", "/app/", "/api/search", "/%2e%2e/site/index.html", "/docs%2F"]) {
      asked.length = 0;
      const response = await get(`https://cherami.example${path}`);
      assert.equal(response.status, 404, path);
      assert.deepEqual(
        asked.filter((p) => p !== "/site/404.html"),
        [],
        path,
      );
    }
  });

  it("rejects other methods and unknown hosts", async () => {
    assert.equal((await get("https://cherami.example/", { method: "POST" })).status, 405);
    for (const url of ["https://demo.cherami.example/", "https://other.example/", "https://cherami.example.evil/"]) {
      asked.length = 0;
      const response = await get(url);
      assert.equal(response.status, 404, url);
      assert.deepEqual(asked, [], url);
    }
  });
});
