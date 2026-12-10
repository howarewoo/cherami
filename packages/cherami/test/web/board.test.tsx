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
  if (pathname === "/api/session") return Response.json({ viewer: null });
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
  // The adapters' search: every word in the title or details, in any case.
  const words = (searchParams.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const posts = board
    .filter((p) => status === "all" || p.status === status)
    .filter((p) => words.every((word) => `${p.title} ${p.excerpt}`.toLowerCase().includes(word)))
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

const live = () => document.querySelector('output[aria-live="polite"]')?.textContent ?? "";
const searchField = () => screen.getByRole("searchbox", { name: "Search posts" }) as HTMLInputElement;
const statusMenu = () => screen.getByRole("combobox", { name: "Status" });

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

describe("search", () => {
  it("narrows the list after a pause in typing, keeps ?q= in place and the counts unchanged", async () => {
    renderApp();
    await screen.findByText("Sync with Health");
    expect(statusMenu().textContent).toBe("All3");
    const before = history.length;
    await userEvent.type(searchField(), "export CSV");
    // Nothing is asked for until typing pauses.
    expect(lastList()).not.toContain("q=");
    await vi.waitFor(() => expect(titles()).toEqual(["Export as CSV"]));
    expect(lastList()).toContain("q=export+CSV");
    expect(location.search).toBe("?q=export+CSV");
    expect(history.length).toBe(before);
    expect(requests.filter((url) => url.includes("q=")).length).toBe(1);
    expect(statusMenu().textContent).toBe("All3");
    expect(live()).toBe("1 post matches “export CSV”");
  });

  it("searches at once on Enter, and keeps the sort and status", async () => {
    history.replaceState(null, "", "/?sort=new&status=planned");
    renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Export as CSV"]));
    await userEvent.type(searchField(), "csv{Enter}");
    expect(location.search).toBe("?sort=new&status=planned&q=csv");
    await vi.waitFor(() => expect(live()).toBe("1 post matches “csv”, Planned"));
    expect(lastList()).toMatch(/sort=new&status=planned&q=csv/);
    // The status tabs keep the search.
    const nav = screen.getByRole("navigation", { name: "Status" });
    expect(within(nav).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/?sort=new&status=open&q=csv");
  });

  it("clears with × or Escape, keeping focus in the field and bringing back the full list", async () => {
    history.replaceState(null, "", "/?q=widget");
    renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Widget for today"]));
    expect(searchField().value).toBe("widget");

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Sync with Health", "Export as CSV", "Widget for today"]));
    expect(location.search).toBe("");
    expect(searchField().value).toBe("");
    expect(document.activeElement).toBe(searchField());
    expect(live()).toBe("3 posts, All, Top");
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

    await userEvent.type(searchField(), "sync{Enter}");
    await vi.waitFor(() => expect(titles()).toEqual(["Sync with Health"]));
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(titles()).toHaveLength(3));
    expect(location.search).toBe("");
    expect(document.activeElement).toBe(searchField());
  });

  it("shows its own no-results state, with New post and Clear search", async () => {
    renderApp(example);
    await screen.findByText("Sync with Health");
    await userEvent.type(searchField(), "heart rate{Enter}");
    expect(await screen.findByRole("heading", { level: 2, name: "No ideas match “heart rate” yet" })).toBeTruthy();
    expect(screen.getByText("Try other words. If it’s new, post it so others can vote for it.")).toBeTruthy();
    expect(screen.queryByText("No feedback yet")).toBeNull();
    expect(screen.queryByText(/Nothing in/)).toBeNull();
    expect(live()).toBe("No ideas match “heart rate” yet");
    expect(statusMenu().textContent).toBe("All3");

    const empty = screen.getByRole("heading", { name: /No ideas match/ }).closest<HTMLElement>('[data-ca="empty"]')!;
    expect(empty.dataset.reason).toBe("search");
    // Signed out, New post asks to sign in first, as the board's own New post does.
    await userEvent.click(within(empty).getByRole("button", { name: "New post" }));
    const sheet = await screen.findByRole("dialog", { name: "Sign in to post" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Not now" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await userEvent.click(within(empty).getByRole("button", { name: "Clear search" }));
    await vi.waitFor(() => expect(titles()).toHaveLength(3));
    expect(searchField().value).toBe("");
    expect(document.activeElement).toBe(searchField());
  });

  it("offers every status when a search finds nothing in one status", async () => {
    history.replaceState(null, "", "/?status=open&q=csv");
    renderApp();
    expect(await screen.findByRole("heading", { level: 2, name: "No ideas match “csv” yet" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show every status" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Export as CSV"]));
    expect(location.search).toBe("?q=csv");
  });

  it("keeps the search through a reload and Back from a post", async () => {
    history.replaceState(null, "", "/?q=sync");
    const first = renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Sync with Health"]));
    first.unmount();
    renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Sync with Health"]));
    expect(searchField().value).toBe("sync");

    await userEvent.click(screen.getByRole("link", { name: "Sync with Health" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sync with Health" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All feedback" }).getAttribute("href")).toBe("/?q=sync");
    await act(async () => {
      history.back();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await vi.waitFor(() => expect(location.search).toBe("?q=sync"));
    await vi.waitFor(() => expect(titles()).toEqual(["Sync with Health"]));
    expect(searchField().value).toBe("sync");
  });

  it("pages through the results with Show more", async () => {
    board = Array.from({ length: 4 }, (_, i) =>
      post(i + 1, `Dark mode ${i + 1}`, "open", 10 - i, "2026-10-02T00:00:00Z"),
    ).concat(post(9, "Light mode", "open", 1, "2026-10-02T00:00:00Z"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const page = (await respond(url).json()) as PostPage;
        const cursor = new URL(url, location.origin).searchParams.get("cursor");
        // Two posts a page, so Show more appears.
        const start = Number(cursor ?? 0);
        const next = start + 2 < page.posts.length ? String(start + 2) : null;
        return Response.json({ ...page, posts: page.posts.slice(start, start + 2), nextCursor: next });
      }),
    );
    history.replaceState(null, "", "/?q=dark");
    renderApp();
    await vi.waitFor(() => expect(titles()).toEqual(["Dark mode 1", "Dark mode 2"]));
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await vi.waitFor(() => expect(titles()).toHaveLength(4));
    expect(lastList()).toMatch(/q=dark.*cursor=2|cursor=2.*q=dark/);
    expect(live()).toBe("4 posts match “dark”");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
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
