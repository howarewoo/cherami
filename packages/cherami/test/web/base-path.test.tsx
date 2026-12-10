// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { PostDetail, PostPage } from "../../src/worker/posts";
import { App } from "../../src/web/App";
import { setBasePath } from "../../src/web/base";
import { boardHref, parseRoute, postHref } from "../../src/web/router";

// The web app under a path of an existing domain: every link, API call and image URL goes under the
// board's base path, and nothing asks the root of the host.
const post: PostDetail = {
  id: 7,
  title: "Export as CSV",
  details: "Please.",
  status: "open",
  voteCount: 3,
  author: { displayName: "Maya R." },
  createdAt: "2026-10-02T00:00:00Z",
  updatedAt: "2026-10-02T00:00:00Z",
  images: [{ id: "a1", url: "/api/images/a1", width: 800, height: 600 }],
  imageCount: 1,
};
const { details: _details, updatedAt: _updated, images: _images, ...rest } = post;
const summary = { ...rest, excerpt: "Please." };

const requests: string[] = [];
beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requests.push(url);
      const { pathname } = new URL(url, location.origin);
      if (pathname === "/feedback/api/session") return Response.json({ viewer: null });
      if (pathname === "/feedback/api/posts/7") return Response.json({ post });
      if (pathname === "/feedback/api/posts") {
        const counts = { all: 1, open: 1, planned: 0, in_progress: 0, done: 0, declined: 0 };
        return Response.json({ posts: [summary], nextCursor: null, counts } satisfies PostPage);
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
});
afterEach(() => setBasePath(""));

const config = publicConfig(resolveConfig({ url: "https://example.test/feedback", name: "Lantern" }));

describe("routes under a base path", () => {
  it("reads and writes board addresses under the path", () => {
    setBasePath("/feedback");
    expect(parseRoute({ pathname: "/feedback/", search: "?sort=new" })).toEqual({
      page: "board",
      sort: "new",
      status: "all",
      q: "",
    });
    // The search: trimmed, at most 200 characters.
    expect(parseRoute({ pathname: "/feedback/", search: "?status=planned&q=+dark+mode+" })).toEqual({
      page: "board",
      sort: "top",
      status: "planned",
      q: "dark mode",
    });
    expect(parseRoute({ pathname: "/feedback/", search: `?q=${"a".repeat(250)}` })).toMatchObject({
      q: "a".repeat(200),
    });
    expect(parseRoute({ pathname: "/feedback", search: "" })).toMatchObject({ page: "board" });
    expect(parseRoute({ pathname: "/feedback/posts/7", search: "" })).toEqual({ page: "post", id: 7 });
    for (const pathname of ["/", "/posts/7", "/feedbackx/", "/other/posts/7"]) {
      expect([pathname, parseRoute({ pathname, search: "" })]).toEqual([pathname, { page: "not-found" }]);
    }
    expect(boardHref("top", "all")).toBe("/feedback/");
    expect(boardHref("new", "planned")).toBe("/feedback/?sort=new&status=planned");
    expect(boardHref("new", "planned", " dark mode ")).toBe("/feedback/?sort=new&status=planned&q=dark+mode");
    expect(boardHref("top", "all", "  ")).toBe("/feedback/");
    expect(postHref(7)).toBe("/feedback/posts/7");
  });

  it("links, loads and shows images under the path", async () => {
    history.replaceState(null, "", "/feedback/");
    render(<App config={config} />);
    const link = await screen.findByRole("link", { name: "Export as CSV" });
    expect(link.getAttribute("href")).toBe("/feedback/posts/7");
    expect(document.querySelector('[data-ca="brand"]')?.getAttribute("href")).toBe("/feedback/");

    await userEvent.click(link);
    expect(await screen.findByRole("heading", { level: 1, name: "Export as CSV" })).toBeTruthy();
    expect(location.pathname).toBe("/feedback/posts/7");
    await vi.waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toBe("/feedback/api/images/a1"));
    expect(document.querySelector('[data-ca="post-back"]')?.getAttribute("href")).toBe("/feedback/");

    expect(requests.length).toBeGreaterThan(2);
    expect(requests.filter((url) => !url.startsWith("/feedback/api/"))).toEqual([]);
  });
});
