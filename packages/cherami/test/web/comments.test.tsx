// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig } from "../../src/config/types";
import { App } from "../../src/web/App";
import type { PostSummary } from "../../src/worker/posts";

// Comments in the list, against a stand-in server.
const config = (more: Partial<CheramiConfig> = {}) => publicConfig(resolveConfig({ ...example, ...more }));
const AT = "2026-12-06T12:00:00Z";
const row = (id: number, more: Partial<PostSummary> = {}): PostSummary => ({
  id,
  title: `Idea ${id}`,
  excerpt: "",
  status: "open",
  voteCount: 1,
  author: { displayName: "Maya R." },
  createdAt: AT,
  ...more,
});
let rows: PostSummary[];

beforeEach(() => {
  history.replaceState(null, "", "/");
  rows = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const { pathname } = new URL(url, location.origin);
      if (pathname === "/api/session") return Response.json({ viewer: null });
      return Response.json({
        posts: rows,
        nextCursor: null,
        counts: { all: rows.length, open: rows.length, planned: 0, in_progress: 0, done: 0, declined: 0 },
      });
    }),
  );
});

describe("list rows", () => {
  it("show a comment icon and count after the image count, read as words, only above 0", async () => {
    rows = [row(1, { imageCount: 2, commentCount: 3 }), row(2, { commentCount: 1 }), row(3)];
    render(<App config={config({ comments: "signed-in" })} />);
    const counts = await screen.findAllByTitle(/comments?$/);
    expect(counts.map((count) => count.textContent)).toEqual(["33 comments", "11 comment"]);
    expect(counts[0]!.closest("[data-ca=post-meta]")).not.toBeNull();
    // After the image count, in the same meta line.
    const meta = counts[0]!.parentElement!;
    const parts = [...meta.children].map((child) => child.getAttribute("data-ca"));
    expect(parts.indexOf("comment-count")).toBe(parts.indexOf("image-count") + 1);
    expect(document.querySelectorAll("[data-ca=comment-count]")).toHaveLength(2);
  });

  it("use the board's own words for the count", async () => {
    rows = [row(1, { commentCount: 2 })];
    render(<App config={config({ comments: "admins", labels: { commentsCount: { other: "{n} replies" } } })} />);
    expect((await screen.findByTitle("2 replies")).textContent).toBe("22 replies");
  });
});
