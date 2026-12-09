// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveConfig, publicConfig } from "../../src/config/resolve";
import type { CheramiConfig, Status } from "../../src/config/types";
import type { PostPage, PostSummary } from "../../src/worker/posts";
import { App } from "../../src/web/App";
import example from "../../../../examples/demo-host/cherami.config";
import { NOTICE, notice } from "./notice";

const post = (id: number, title: string, status: Status, voteCount: number, createdAt: string): PostSummary => ({
  id,
  title,
  excerpt: `${title} details.`,
  status,
  voteCount,
  author: { displayName: "Maya R." },
  createdAt,
});

const POSTS = [
  post(1, "Export as CSV", "planned", 128, "2026-10-02T00:00:00Z"),
  post(2, "Sync with Health", "in_progress", 214, "2026-08-19T00:00:00Z"),
  post(3, "Widget for today", "open", 39, "2026-12-01T00:00:00Z"),
];

// Votes in the last 7 days, for the stand-in server's Trending order.
const RECENT: Record<number, number> = { 1: 4, 2: 0, 3: 9 };

let board = POSTS;
const requests: string[] = [];

function respond(url: string): Response {
  requests.push(url);
  const { pathname, searchParams } = new URL(url, location.origin);
  const one = /^\/api\/posts\/(\d+)$/.exec(pathname);
  if (one) {
    const found = board.find((p) => p.id === Number(one[1]));
    if (!found) return Response.json({ error: "not found" }, { status: 404 });
    return Response.json({
      post: { ...found, details: "First paragraph.\n\nSecond paragraph.", updatedAt: found.createdAt },
    });
  }
  const sort = searchParams.get("sort");
  const status = searchParams.get("status");
  const posts = board
    .filter((p) => status === "all" || p.status === status)
    .sort((a, b) =>
      sort === "new"
        ? b.createdAt.localeCompare(a.createdAt)
        : sort === "trending"
          ? (RECENT[b.id] ?? 0) - (RECENT[a.id] ?? 0) || b.voteCount - a.voteCount
          : b.voteCount - a.voteCount,
    );
  const counts = { all: board.length, open: 0, planned: 0, in_progress: 0, done: 0, declined: 0 };
  for (const p of board) counts[p.status] += 1;
  return Response.json({ posts, nextCursor: null, counts } satisfies PostPage);
}

const renderApp = (config: CheramiConfig = { name: "Acme", label: "Feedback" }) =>
  render(<App config={publicConfig(resolveConfig(config))} />);

const lastList = () => requests.filter((url) => url.startsWith("/api/posts?")).at(-1);

const titles = () =>
  within(screen.getByRole("list"))
    .getAllByRole("heading", { level: 2 })
    .map((h) => h.textContent);

beforeEach(() => {
  board = POSTS;
  requests.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => respond(url)),
  );
});

describe("board list", () => {
  it("shows posts sorted by votes, and by date after choosing New", async () => {
    renderApp();
    expect(await screen.findByText("Sync with Health")).toBeTruthy();
    expect(titles()).toEqual(["Sync with Health", "Export as CSV", "Widget for today"]);

    await userEvent.click(screen.getByRole("button", { name: "New" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Widget for today", "Export as CSV", "Sync with Health"]));
    expect(location.search).toBe("?sort=new");
    expect(screen.getByRole("button", { name: "New" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("offers Top, Trending and New, and Trending asks for this week's order", async () => {
    renderApp();
    await screen.findByText("Sync with Health");
    const group = screen.getByRole("group", { name: "Sort posts" });
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Top", "Trending", "New"]);
    expect(screen.getByRole("button", { name: "Top" }).getAttribute("aria-pressed")).toBe("true");
    expect(location.search).toBe("");

    await userEvent.click(screen.getByRole("button", { name: "Trending" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Widget for today", "Export as CSV", "Sync with Health"]));
    expect(location.search).toBe("?sort=trending");
    expect(lastList()).toContain("sort=trending");
    expect(screen.getByRole("button", { name: "Trending" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Top" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("opens ?sort=trending on Trending, keeps it through a reload and Back, and / on Top", async () => {
    history.replaceState(null, "", "/?sort=trending&status=planned");
    const first = renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Export as CSV"]));
    expect(screen.getByRole("button", { name: "Trending" }).getAttribute("aria-pressed")).toBe("true");
    expect(lastList()).toMatch(/sort=trending.*status=planned/);

    // A reload is a fresh app on the same address.
    first.unmount();
    const second = renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Export as CSV"]));
    expect(screen.getByRole("button", { name: "Trending" }).getAttribute("aria-pressed")).toBe("true");

    // Back from a post returns to the Trending list.
    await userEvent.click(screen.getByRole("link", { name: "Export as CSV" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Export as CSV" })).toBeTruthy();
    await act(async () => {
      history.back();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await vi.waitFor(() => expect(location.search).toBe("?sort=trending&status=planned"));
    expect((await screen.findByRole("button", { name: "Trending" })).getAttribute("aria-pressed")).toBe("true");

    second.unmount();
    cleanup();
    history.replaceState(null, "", "/");
    renderApp();
    await screen.findByText("Sync with Health");
    expect(screen.getByRole("button", { name: "Top" }).getAttribute("aria-pressed")).toBe("true");
    expect(lastList()).toContain("sort=top");
  });

  it("sorts from the phone menu, whose options say what each sort means", async () => {
    renderApp();
    await screen.findByText("Sync with Health");
    const menu = screen.getByRole("combobox", { name: "Sort posts" });
    expect(menu.textContent).toBe("Top");
    await userEvent.click(menu);
    const options = await screen.findAllByRole("option");
    const sortOptions = options.filter((o) => o.getAttribute("data-ca") === "sort-menu-option");
    expect(sortOptions.map((o) => o.textContent)).toEqual([
      "TopMost votes",
      "TrendingMost votes this week",
      "NewNewest first",
    ]);
    await userEvent.click(sortOptions[1]!);
    await vi.waitFor(() => expect(location.search).toBe("?sort=trending"));
    await vi.waitFor(() => expect(titles()).toEqual(["Widget for today", "Export as CSV", "Sync with Health"]));
    expect(screen.getByRole("combobox", { name: "Sort posts" }).textContent).toBe("Trending");
    expect(screen.getByRole("button", { name: "Trending" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("filters by status from the URL-backed tabs", async () => {
    renderApp();
    await screen.findByText("Sync with Health");
    const nav = screen.getByRole("navigation", { name: "Status" });
    await userEvent.click(within(nav).getByRole("link", { name: "Planned" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Export as CSV"]));
    expect(location.search).toBe("?status=planned");
    expect(within(nav).getByRole("link", { name: "Planned" }).getAttribute("aria-current")).toBe("page");
    expect(requests.at(-1)).toContain("status=planned");
  });

  it("shows only the empty state when the board has no posts", async () => {
    board = [];
    renderApp();
    expect(await screen.findByText("No feedback yet")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Status" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Top" })).toBeNull();
  });

  it("links each post to its page, with title, status and votes readable in order", async () => {
    renderApp();
    const link = await screen.findByRole("link", { name: "Export as CSV" });
    expect(link.getAttribute("href")).toBe("/posts/1");
    const row = link.closest("li");
    expect(row?.textContent).toMatch(/Export as CSV.*Status: Planned.*Maya R\..*128 votes/);
  });
});

describe("show more", () => {
  it("drops a late Show more page after the sort changes", async () => {
    let releaseMore: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        const { searchParams } = new URL(url, location.origin);
        if (searchParams.get("cursor")) {
          // The second page of Top answers only after the visitor has switched to New.
          return new Promise<Response>((resolve, reject) => {
            releaseMore = resolve;
            init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          });
        }
        const page = respond(url);
        if (searchParams.get("sort") === "new") return Promise.resolve(page);
        return (page.json() as Promise<PostPage>).then((body) => Response.json({ ...body, nextCursor: "page-2" }));
      }),
    );
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await userEvent.click(screen.getByRole("button", { name: "New" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Widget for today", "Export as CSV", "Sync with Health"]));

    const late = { posts: [post(9, "Old second page", "open", 1, "2026-01-01T00:00:00Z")], nextCursor: null };
    await act(async () => releaseMore(Response.json(late)));

    expect(titles()).toEqual(["Widget for today", "Export as CSV", "Sync with Health"]);
    expect(screen.getByRole("list").getAttribute("aria-busy")).toBeNull();
  });
});

describe("post page", () => {
  it("shows the post's details and a way back to the board", async () => {
    history.replaceState(null, "", "/posts/1");
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Export as CSV" })).toBeTruthy();
    expect(screen.getByText("Second paragraph.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All feedback" }).getAttribute("href")).toBe("/");
  });

  it("shows not found for a hidden or missing post", async () => {
    history.replaceState(null, "", "/posts/99");
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "This post isn’t here" })).toBeTruthy();
  });

  it("opens from the list without a reload", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("link", { name: "Sync with Health" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sync with Health" })).toBeTruthy();
    expect(location.pathname).toBe("/posts/2");
    await act(async () => history.back());
  });
});

describe("brand config", () => {
  it("changes the name, logo, back link, labels and footer", async () => {
    const back = example.backLink ?? { label: "missing", href: "missing" };
    renderApp({
      ...example,
      labels: { ...example.labels, sortTop: "Most wanted", sortTrending: "Hot", sortTrendingHint: "Rising this week" },
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Feedback" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Most wanted" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hot" })).toBeTruthy();
    await userEvent.click(screen.getByRole("combobox", { name: "Sort posts" }));
    expect((await screen.findByText("Rising this week")).closest('[data-ca="sort-menu-option"]')?.textContent).toBe(
      "HotRising this week",
    );
    await userEvent.keyboard("{Escape}");
    expect(
      screen
        .getByRole("link", { name: /^Lantern/ })
        .querySelector("img")
        ?.getAttribute("src"),
    ).toBe(example.logo?.src);
    expect(screen.getByRole("link", { name: back.label }).getAttribute("href")).toBe(back.href);
    expect(
      within(screen.getByRole("navigation", { name: "Status" })).getByRole("link", { name: "Shipped" }),
    ).toBeTruthy();
  });

  it("puts a logo with a dark version straight in the brand link, in a <picture>", async () => {
    renderApp({ name: "Acme", logo: { src: "./logo.svg", srcDark: "./logo-dark.svg" } });
    // The header CSS gives `[data-ca="brand"] > picture` no box, so the logo still centres on the name.
    const picture = (await screen.findByRole("link", { name: /^Acme/ })).querySelector(":scope > picture");
    expect(picture?.querySelector('source[media="(prefers-color-scheme: dark)"] + img[data-ca="logo"]')).toBeTruthy();
  });
});

describe("the Powered by Cher Ami notice", () => {
  it("is on the list, a post page and the not-found page", async () => {
    renderApp();
    await screen.findByRole("heading", { level: 2, name: "Export as CSV" });
    expect(notice()).toEqual(NOTICE);
    cleanup();
    history.replaceState(null, "", "/posts/1");
    renderApp();
    await screen.findByRole("heading", { level: 1, name: "Export as CSV" });
    expect(notice()).toEqual(NOTICE);
    cleanup();
    history.replaceState(null, "", "/posts/99");
    renderApp();
    await screen.findByRole("heading", { level: 1, name: "This post isn’t here" });
    expect(notice()).toEqual(NOTICE);
  });

  it("can't be hidden or reworded by the config or labels", async () => {
    for (const hide of [
      { poweredBy: false },
      { labels: { poweredBy: "" } },
      { labels: { poweredBy: " " } },
      { labels: { poweredBy: "Made by us" } },
    ] satisfies Partial<CheramiConfig>[]) {
      renderApp({ name: "Acme", ...hide });
      await screen.findByRole("heading", { level: 2, name: "Export as CSV" });
      expect(notice()).toEqual(NOTICE);
      cleanup();
    }
  });
});
