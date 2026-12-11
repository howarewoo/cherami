// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { Status } from "../../src/config/types";
import type { ModerationEvent, PostDetail, PostSummary } from "../../src/worker/posts";
import { App } from "../../src/web/App";
import example from "../../../../examples/demo-host/cherami.config";
import { NOTICE, notice } from "./notice";

// The example host config ("Lantern"): it renames Done to Shipped and Declined to Not planned. Its
// comments are off here: with them on, the post page's timeline replaces the record line (comments.test.tsx).
const config = publicConfig(resolveConfig({ ...example, comments: false }));

interface StoredPost extends PostSummary {
  hidden: boolean;
  details: string;
}

interface Server {
  viewer: { displayName: string; admin: boolean } | null;
  posts: StoredPost[];
  /** The next answer to a method and path, e.g. "PATCH /api/posts/1". */
  fail: Record<string, { status: number; body: unknown }>;
  patches: { id: number; body: Record<string, unknown> }[];
}
let server: Server;

const AT = "2026-12-06T12:00:00Z";
const event = (kind: ModerationEvent["kind"], status: Status | null = null): ModerationEvent => ({
  kind,
  status,
  by: { displayName: "Ada Admin" },
  at: AT,
});

const stored = (id: number, title: string, status: Status, voteCount: number, hidden = false): StoredPost => ({
  id,
  title,
  excerpt: `${title} details.`,
  details: `${title} details.`,
  status,
  voteCount,
  author: { displayName: "Maya R." },
  createdAt: "2026-11-01T00:00:00Z",
  hidden,
  moderation: { status: null, visibility: hidden ? event("hidden") : null },
});

const isAdmin = () => server.viewer?.admin === true;
function view(p: StoredPost): PostSummary {
  const { details: _details, hidden, moderation, ...rest } = p;
  return isAdmin() ? { ...rest, hidden, ...(moderation ? { moderation } : {}) } : rest;
}
const detail = (p: StoredPost): PostDetail => {
  const { excerpt: _excerpt, ...rest } = view(p);
  return { ...rest, details: p.details, updatedAt: p.createdAt, ...(isAdmin() ? { history: [] } : {}) };
};

function respond(url: string, init: RequestInit = {}): Response {
  const method = init.method ?? "GET";
  const { pathname, searchParams } = new URL(url, location.origin);
  const key = `${method} ${pathname}`;
  const failure = server.fail[key];
  if (failure) {
    delete server.fail[key];
    return Response.json(failure.body, { status: failure.status });
  }
  if (key === "GET /api/session") return Response.json({ viewer: server.viewer });
  const one = /^\/api\/posts\/(\d+)$/.exec(pathname);
  if (one) {
    const found = server.posts.find((p) => p.id === Number(one[1]));
    if (!found || (found.hidden && !isAdmin())) return Response.json({ error: "not found" }, { status: 404 });
    if (method === "PATCH") {
      if (!isAdmin()) return Response.json({ error: "forbidden" }, { status: 403 });
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      server.patches.push({ id: found.id, body });
      if (typeof body.status === "string") {
        found.status = body.status as Status;
        found.moderation = { status: event("status", found.status), visibility: found.moderation?.visibility ?? null };
      }
      if (typeof body.hidden === "boolean") {
        found.hidden = body.hidden;
        found.moderation = {
          status: found.moderation?.status ?? null,
          visibility: event(body.hidden ? "hidden" : "unhidden"),
        };
      }
      if (typeof body.title === "string") found.title = body.title;
      if (typeof body.details === "string") found.details = body.details;
      return Response.json({ post: detail(found) });
    }
    return Response.json({ post: detail(found) });
  }
  const hidden = searchParams.get("hidden") === "true";
  if (hidden && !isAdmin()) return Response.json({ error: "forbidden" }, { status: 403 });
  const status = searchParams.get("status") ?? "all";
  const posts = server.posts
    .filter((p) => (hidden ? p.hidden : !p.hidden && (status === "all" || p.status === status)))
    .sort((a, b) => b.voteCount - a.voteCount)
    .map(view);
  const counts = { all: 0, open: 0, planned: 0, in_progress: 0, done: 0, declined: 0 };
  for (const p of server.posts.filter((x) => !x.hidden)) {
    counts.all += 1;
    counts[p.status] += 1;
  }
  const hiddenCount = server.posts.filter((p) => p.hidden).length;
  return Response.json({ posts, nextCursor: null, counts: isAdmin() ? { ...counts, hidden: hiddenCount } : counts });
}

const renderApp = () => render(<App config={config} />);
const titles = () =>
  within(screen.getByRole("list"))
    .getAllByRole("heading", { level: 2 })
    .map((h) => h.textContent);
const row = (title: string) => screen.getByRole("heading", { level: 2, name: title }).closest("li") as HTMLElement;
const hiddenLink = () => screen.findByRole("link", { name: /^Hidden/ });
const openMenu = async (title: string) => {
  await userEvent.click(await screen.findByRole("button", { name: `More for ${title}` }));
  return screen.findByRole("menu");
};

beforeEach(() => {
  history.replaceState(null, "", "/");
  server = {
    viewer: { displayName: "Ada Admin", admin: true },
    posts: [
      stored(1, "Export as CSV", "planned", 128),
      stored(2, "Sync with Health", "in_progress", 214),
      stored(3, "Widget for today", "open", 39),
      stored(4, "Buy followers", "open", 3, true),
    ],
    fail: {},
    patches: [],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => respond(url, init)),
  );
});

describe("signed-in non-admins and visitors", () => {
  it("see no admin controls and no Hidden filter", async () => {
    server.viewer = { displayName: "Maya R.", admin: false };
    renderApp();
    expect(await screen.findByText("Sync with Health")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^More for/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Hidden/ })).toBeNull();
    expect(titles()).not.toContain("Buy followers");
  });
});

describe("the admin's More menu", () => {
  it("changes the status at once, with the board's labels and who changed it", async () => {
    renderApp();
    const menu = await openMenu("Export as CSV");
    expect(within(menu).getByRole("menuitemradio", { name: "Planned" }).getAttribute("aria-checked")).toBe("true");
    // The record is a menu item, so arrow keys and screen readers reach it.
    expect(within(menu).getByRole("menuitem", { name: "Planned since it was posted." })).toBeTruthy();
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "Shipped" }));
    await vi.waitFor(() => expect(within(row("Export as CSV")).getByText("Shipped")).toBeTruthy());
    expect(server.patches).toEqual([{ id: 1, body: { status: "done" } }]);

    const again = await openMenu("Export as CSV");
    const record = within(again).getByRole("menuitem", { name: /Set to Shipped by Ada Admin on/ });
    // It opens the post page, where the full record shows.
    await userEvent.click(record);
    expect(await screen.findByRole("heading", { level: 1, name: "Export as CSV" })).toBeTruthy();
    expect(location.pathname).toBe("/posts/1");
    expect(screen.getByText(/Set to Shipped by Ada Admin on/)).toBeTruthy();
    const pageMenu = await openMenu("Export as CSV");
    expect(within(pageMenu).queryByRole("menuitem", { name: /Set to/ })).toBeNull();
  });

  it("takes a post out of a status filter it no longer matches", async () => {
    history.replaceState(null, "", "/?status=open");
    renderApp();
    expect(await screen.findByText("Widget for today")).toBeTruthy();
    const menu = await openMenu("Widget for today");
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "Planned" }));
    await vi.waitFor(() => expect(screen.queryByText("Widget for today")).toBeNull());
  });

  it("hides a post from the list and the counts, with Undo bringing it back", async () => {
    renderApp();
    expect((await hiddenLink()).textContent).toBe("Hidden1");
    const menu = await openMenu("Sync with Health");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Hide from the board" }));
    await vi.waitFor(() => expect(screen.queryByText("Sync with Health")).toBeNull());
    expect((await hiddenLink()).textContent).toBe("Hidden2");
    expect(document.querySelector('[data-ca="toast"]')?.textContent).toBe("Hidden from the board.Undo");

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Sync with Health", "Export as CSV", "Widget for today"]));
    expect((await hiddenLink()).textContent).toBe("Hidden1");
    expect(server.patches.map((p) => p.body)).toEqual([{ hidden: true }, { hidden: false }]);
  });

  it("keeps the Undo toast while it has focus or the pointer, then lets it go", async () => {
    renderApp();
    const menu = await openMenu("Sync with Health");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Hide from the board" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    vi.useFakeTimers();
    try {
      act(() => undo.focus());
      act(() => vi.advanceTimersByTime(10_000));
      expect(screen.getByRole("button", { name: "Undo" })).toBe(undo);
      // Leaving restarts its time.
      act(() => undo.blur());
      act(() => vi.advanceTimersByTime(5_000));
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
      act(() => undo.parentElement?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      act(() => vi.advanceTimersByTime(10_000));
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
      act(() => undo.parentElement?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
      act(() => vi.advanceTimersByTime(6_100));
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists hidden posts under Hidden with a badge and a read-only count, and unhides them", async () => {
    history.replaceState(null, "", "/?status=hidden");
    renderApp();
    expect(await screen.findByText("Buy followers")).toBeTruthy();
    expect(titles()).toEqual(["Buy followers"]);
    const hidden = row("Buy followers");
    expect(hidden.hasAttribute("data-hidden")).toBe(true);
    expect(within(hidden).getByText("Hidden")).toBeTruthy();
    expect(within(hidden).queryByRole("button", { name: /Vote for/ })).toBeNull();

    const menu = await openMenu("Buy followers");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Unhide" }));
    await vi.waitFor(() => expect(screen.getByText("Nothing hidden")).toBeTruthy());
  });

  it("goes away with a notice when the server says the viewer isn't an admin any more", async () => {
    renderApp();
    expect(await screen.findByText("Export as CSV")).toBeTruthy();
    server.fail["PATCH /api/posts/1"] = { status: 403, body: { error: "forbidden" } };
    const menu = await openMenu("Export as CSV");
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "Open" }));
    expect(await screen.findByText("That change wasn’t saved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^More for/ })).toBeNull();
    expect(within(row("Export as CSV")).getByText("Planned")).toBeTruthy();
  });

  it("says a status change couldn't be saved, and keeps the old status", async () => {
    renderApp();
    expect(await screen.findByText("Export as CSV")).toBeTruthy();
    server.fail["PATCH /api/posts/1"] = { status: 503, body: { error: "unavailable" } };
    const menu = await openMenu("Export as CSV");
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "Open" }));
    expect(await screen.findByText(/Couldn’t save that change/)).toBeTruthy();
    expect(within(row("Export as CSV")).getByText("Planned")).toBeTruthy();
  });
});

describe("the Powered by Cher Ami notice", () => {
  it("is on the admin's list, Hidden filter and post page", async () => {
    renderApp();
    await screen.findByRole("button", { name: "More for Export as CSV" });
    expect(notice()).toEqual(NOTICE);
    cleanup();
    history.replaceState(null, "", "/?status=hidden");
    renderApp();
    await screen.findByText("Buy followers");
    expect(notice()).toEqual(NOTICE);
    cleanup();
    history.replaceState(null, "", "/posts/1");
    renderApp();
    await screen.findByRole("button", { name: "More for Export as CSV" });
    expect(notice()).toEqual(NOTICE);
  });
});

describe("the post page", () => {
  it("edits the title and details in the post dialog, keeping edits when a save fails", async () => {
    history.replaceState(null, "", "/posts/1");
    // The New post note is for new posts only: the Edit post sheet leaves it out.
    render(<App config={{ ...config, newPostNote: { text: "Found a bug?" } }} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Export as CSV" })).toBeTruthy();
    const menu = await openMenu("Export as CSV");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Edit post…" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit post" });
    expect(within(dialog).getByText("Edits keep Maya R. as the author.")).toBeTruthy();
    expect(dialog.querySelector('[data-ca="post-note"]')).toBeNull();
    const title = within(dialog).getByLabelText("Title");
    await userEvent.clear(title);
    await userEvent.type(title, "Export your history as CSV");

    server.fail["PATCH /api/posts/1"] = { status: 500, body: {} };
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect((within(dialog).getByLabelText("Title") as HTMLInputElement).value).toBe("Export your history as CSV");

    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Export your history as CSV" })).toBeTruthy();
    expect(server.patches.at(-1)?.body).toEqual({
      title: "Export your history as CSV",
      details: "Export as CSV details.",
    });
    expect(screen.getByText("Saved.")).toBeTruthy();
  });

  it("shows an admin a hidden post with a notice and Unhide; anyone else sees it gone", async () => {
    history.replaceState(null, "", "/posts/4");
    const { unmount } = renderApp();
    expect(await screen.findByText("Hidden from the board")).toBeTruthy();
    expect(screen.getByText(/Its 3 votes are kept/)).toBeTruthy();
    expect(screen.getByText(/Hidden by Ada Admin on/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Unhide" }));
    await vi.waitFor(() => expect(screen.queryByText("Hidden from the board")).toBeNull());
    expect(screen.getAllByRole("button", { name: /Vote for Buy followers/ }).length).toBeGreaterThan(0);
    unmount();

    server.posts[3]!.hidden = true;
    server.viewer = { displayName: "Maya R.", admin: false };
    renderApp();
    expect(await screen.findByText("This post isn’t here")).toBeTruthy();
  });

  it.each([
    [0, "Only admins can see this post. Its 0 votes are kept and count again once it’s back."],
    [1, "Only admins can see this post. Its 1 vote is kept and counts again once it’s back."],
    [3, "Only admins can see this post. Its 3 votes are kept and count again once it’s back."],
  ])("says what happens to a hidden post's %i votes", async (votes, text) => {
    server.posts[3]!.voteCount = votes;
    history.replaceState(null, "", "/posts/4");
    renderApp();
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it("uses a host's one-string hidden notice for every count", async () => {
    const body = "Hidden: {n} {votes} on hold.";
    const custom = publicConfig(
      resolveConfig({ ...example, comments: false, labels: { ...example.labels, hiddenNoticeBody: body } }),
    );
    expect(custom.labels.hiddenNoticeBody).toEqual({ one: body, other: body });
    history.replaceState(null, "", "/posts/4");
    for (const [votes, text] of [
      [1, "Hidden: 1 vote on hold."],
      [3, "Hidden: 3 votes on hold."],
    ] as const) {
      server.posts[3]!.voteCount = votes;
      const { unmount } = render(<App config={custom} />);
      expect(await screen.findByText(text)).toBeTruthy();
      unmount();
    }
  });
});
