// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig, CommentsSetting, Status } from "../../src/config/types";
import { App } from "../../src/web/App";
import type {
  ModerationEvent,
  PostComment,
  PostDetail,
  PostSummary,
  TimelineEntry,
  TimelineEvent,
} from "../../src/worker/posts";

// Comments on the post page and in list rows, against a stand-in server. The example host
// ("Lantern") renames Done to Shipped.
const config = (more: Partial<CheramiConfig> = {}) => publicConfig(resolveConfig({ ...example, ...more }));
const AT = "2026-12-06T12:00:00Z";
const later = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString();

type Viewer = { displayName: string; admin: boolean } | null;
const ADMIN = { displayName: "Rae T.", admin: true };
const MEMBER = { displayName: "Sam O.", admin: false };

interface Server {
  viewer: Viewer;
  mode: CommentsSetting;
  post: PostDetail & { hidden?: boolean };
  comments: (PostComment & { authorName: string })[];
  events: (TimelineEvent & { adminOnly?: true })[];
  requests: { method: string; path: string; body?: unknown }[];
  fail: Record<string, { status: number; body: unknown }>;
  /** Comments per timeline page. */
  pageSize: number;
  nextId: number;
}
let server: Server;

const rows: PostSummary[] = [];
const isAdmin = () => server.viewer?.admin === true;

function canComment() {
  const { viewer, mode, post } = server;
  if (!viewer || post.commentsLocked || post.hidden) return false;
  if (mode === "signed-in") return true;
  if (mode === "authors") return viewer.admin || viewer.displayName === post.author.displayName;
  return viewer.admin;
}

function postView(): PostDetail {
  const { hidden: _hidden, ...post } = server.post;
  return {
    ...post,
    canComment: canComment(),
    ...(isAdmin() ? { history: [...server.events].reverse().map(asRecord) } : {}),
  };
}
const asRecord = (event: TimelineEvent): ModerationEvent => ({
  kind: event.kind,
  status: event.status ?? null,
  by: event.by,
  at: event.at,
});

function visibleComments() {
  return server.comments
    .filter((c) => isAdmin() || !c.hidden)
    .map(({ authorName, ...c }) => ({
      ...c,
      ...(server.viewer?.displayName === authorName ? { mine: true as const } : {}),
    }));
}

/** The timeline as the real server pages it: up to pageSize comments, ending before the next one. */
function timeline(cursor: string | null) {
  const events = server.events.filter((e) => isAdmin() || !e.adminOnly);
  const merged: { at: string; entry: TimelineEntry }[] = [
    ...events.map((event) => ({ at: event.at, entry: { type: "event" as const, event } })),
    ...visibleComments().map((comment) => ({ at: comment.createdAt, entry: { type: "comment" as const, comment } })),
  ].sort((a, b) => a.at.localeCompare(b.at) || Number(a.entry.type === "comment") - Number(b.entry.type === "comment"));
  const start = Number(cursor ?? 0);
  let end = start;
  let taken = 0;
  while (end < merged.length) {
    if (merged[end]!.entry.type === "comment") {
      if (taken === server.pageSize) break;
      taken += 1;
    }
    end += 1;
  }
  return {
    entries: merged.slice(start, end).map((m) => m.entry),
    nextCursor: end < merged.length ? String(end) : null,
    count: server.comments.filter((c) => !c.hidden).length,
  };
}

function respond(url: string, init: RequestInit = {}): Response {
  const method = init.method ?? "GET";
  const { pathname, searchParams } = new URL(url, location.origin);
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
  server.requests.push({ method, path: pathname, ...(body ? { body } : {}) });
  const failure = server.fail[`${method} ${pathname}`];
  if (failure) {
    delete server.fail[`${method} ${pathname}`];
    return Response.json(failure.body, { status: failure.status });
  }
  if (pathname === "/api/session") return Response.json({ viewer: server.viewer });
  if (pathname === "/api/posts/1/timeline") return Response.json(timeline(searchParams.get("cursor")));
  if (pathname === "/api/posts/1" && method === "PATCH") {
    const record = (kind: TimelineEvent["kind"], status?: Status) =>
      server.events.push({
        id: String(server.nextId++),
        kind,
        ...(status ? { status } : {}),
        by: { displayName: ADMIN.displayName },
        at: later(server.events.length + 100),
        ...(["status", "comments_locked", "comments_unlocked", "edited"].includes(kind) ? {} : { adminOnly: true }),
      });
    if (typeof body?.status === "string") {
      server.post.status = body.status as Status;
      record("status", body.status as Status);
    }
    if (typeof body?.commentsLocked === "boolean") {
      if (body.commentsLocked) server.post.commentsLocked = true;
      else delete server.post.commentsLocked;
      record(body.commentsLocked ? "comments_locked" : "comments_unlocked");
    }
    return Response.json({ post: postView() });
  }
  if (pathname === "/api/posts/1") return Response.json({ post: postView() });
  if (pathname === "/api/posts/1/comments" && method === "POST") {
    const comment = {
      id: server.nextId++,
      body: String(body?.body),
      author: { displayName: server.viewer!.displayName, ...(isAdmin() ? { admin: true as const } : {}) },
      createdAt: later(500),
      authorName: server.viewer!.displayName,
    };
    server.comments.push(comment);
    const { authorName: _name, ...shown } = comment;
    return Response.json({ comment: { ...shown, mine: true } }, { status: 201 });
  }
  const one = /^\/api\/comments\/(\d+)$/.exec(pathname);
  if (one) {
    const found = server.comments.find((c) => c.id === Number(one[1]))!;
    if (method === "DELETE") {
      server.comments = server.comments.filter((c) => c !== found);
      return Response.json({ deleted: true });
    }
    if (body?.hidden) found.hidden = { by: { displayName: ADMIN.displayName }, at: later(200) };
    else delete found.hidden;
    server.events.push({
      id: String(server.nextId++),
      kind: body?.hidden ? "comment_hidden" : "comment_unhidden",
      by: { displayName: ADMIN.displayName },
      at: later(200 + server.events.length),
      comment: { id: found.id, author: { displayName: found.authorName } },
      adminOnly: true,
    });
    const { authorName: _name, ...shown } = found;
    return Response.json({ comment: shown, post: postView() });
  }
  return Response.json({
    posts: rows,
    nextCursor: null,
    counts: { all: rows.length, open: rows.length, planned: 0, in_progress: 0, done: 0, declined: 0 },
  });
}

const comment = (id: number, authorName: string, body: string, minutes: number, more: Partial<PostComment> = {}) => ({
  id,
  body,
  author: { displayName: authorName, ...(authorName === ADMIN.displayName ? { admin: true as const } : {}) },
  createdAt: later(minutes),
  authorName,
  ...more,
});
const statusEvent = (id: string, status: Status, minutes: number): TimelineEvent => ({
  id,
  kind: "status",
  status,
  by: { displayName: ADMIN.displayName },
  at: later(minutes),
});

beforeEach(() => {
  history.replaceState(null, "", "/posts/1");
  rows.length = 0;
  server = {
    viewer: MEMBER,
    mode: "signed-in",
    post: {
      id: 1,
      title: "Export history as CSV",
      details: "Please.",
      status: "in_progress",
      voteCount: 4,
      author: { displayName: "Maya R." },
      createdAt: AT,
      updatedAt: AT,
    },
    comments: [
      comment(1, "Priya S.", "Same here.\nA CSV per month.", 1),
      comment(2, "Rae T.", "This is planned.", 3),
      comment(3, "Jonas P.", "Spam", 4, { hidden: { by: { displayName: "Rae T." }, at: later(5) } }),
      comment(4, "Sam O.", "Thank you!", 7),
    ],
    events: [
      statusEvent("10", "planned", 2),
      { id: "11", kind: "edited", by: { displayName: "Rae T." }, at: later(2) },
      {
        id: "12",
        kind: "comment_hidden",
        by: { displayName: "Rae T." },
        at: later(5),
        comment: { id: 3, author: { displayName: "Jonas P." } },
        adminOnly: true,
      },
      statusEvent("13", "in_progress", 6),
    ],
    requests: [],
    fail: {},
    pageSize: 20,
    nextId: 100,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => respond(url, init)),
  );
});

const renderPost = (more: Partial<CheramiConfig> = {}) =>
  render(<App config={config({ comments: server.mode, ...more })} />);
const section = () => screen.findByRole("region", { name: /^Comments/ });
const listed = async () => {
  const list = await within(await section()).findByRole("list");
  return within(list)
    .getAllByRole("listitem")
    .map((item) =>
      item.getAttribute("data-ca") === "comment"
        ? `${item.querySelector('[data-ca="comment-author"]')?.textContent}: ${item.querySelector('[data-ca="comment-body"]')?.textContent}`
        : item.querySelector('[data-ca="timeline-text"]')?.textContent,
    );
};
const user = () => userEvent.setup();

describe("the post page", () => {
  it("lists comments with the post's changes among them, oldest first, naming who made each", async () => {
    renderPost();
    expect(await listed()).toEqual([
      "Priya S.: Same here.\nA CSV per month.",
      "Rae T. marked this Planned",
      "Rae T. edited the post",
      "Rae T.: This is planned.",
      "Rae T. marked this In progress",
      "Sam O.: Thank you!",
    ]);
    const heading = within(await section()).getByRole("heading", { level: 2 });
    expect(heading.textContent).toBe("Comments 3, 3 comments");
    // The status is the board's pill, without its "Status:" prefix; the admin's comment has the badge.
    const status = document.querySelector('[data-ca="timeline-event"][data-kind="status"] [data-ca="status-badge"]')!;
    expect(status.textContent).toBe("Planned");
    expect(status.getAttribute("data-status")).toBe("planned");
    expect(document.querySelectorAll('[data-ca="comment"][data-admin] .ca-admin-badge')).toHaveLength(1);
    // Hidden rows aren't sent to anyone but admins, and nothing is marked admin-only.
    expect(document.querySelector("[data-admin-only]")).toBeNull();
    expect(screen.queryByText("Only admins see this.")).toBeNull();
    // Shipped is the host's name for Done: rows use the board's labels.
    expect(document.querySelectorAll('[data-ca="timeline-event"] [data-ca="timeline-name"]')).toHaveLength(3);
  });

  it("shows admins every change, the admin-only ones marked, and the hidden comment in place", async () => {
    server.viewer = ADMIN;
    renderPost();
    expect(await listed()).toEqual([
      "Priya S.: Same here.\nA CSV per month.",
      "Rae T. marked this Planned",
      "Rae T. edited the post",
      "Rae T.: This is planned.",
      "Jonas P.: Spam",
      "Rae T. hid a comment by Jonas P. Only admins see this.",
      "Rae T. marked this In progress",
      "Sam O.: Thank you!",
    ]);
    const hiddenRow = document.querySelector('[data-ca="timeline-event"][data-admin-only]')!;
    expect(hiddenRow.getAttribute("data-kind")).toBe("comment_hidden");
    expect(hiddenRow.querySelector('[data-ca="timeline-icon"] svg')).not.toBeNull();
    const hidden = document.querySelector('[data-ca="comment"][data-hidden]')!;
    expect(hidden.querySelector('[data-ca="moderation-record"]')?.textContent).toBe(
      "Hidden by Rae T. on Dec 6. Only admins see it.",
    );
    // The timeline replaces the record line under the post.
    expect(document.querySelector('[data-ca="post"] [data-ca="moderation-record"]')).toBeNull();
  });

  it("keeps the post page as it was with comments off: no section, no timeline, the record line for admins", async () => {
    server.viewer = ADMIN;
    render(<App config={config({ comments: false })} />);
    await screen.findByRole("heading", { level: 1, name: "Export history as CSV" });
    await waitFor(() =>
      expect(document.querySelector('[data-ca="post"] [data-ca="moderation-record"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-ca="comments"]')).toBeNull();
    expect(server.requests.some((r) => r.path.endsWith("/timeline"))).toBe(false);
    await user().click(screen.getByRole("button", { name: "More for Export history as CSV" }));
    expect(screen.queryByRole("menuitem", { name: "Lock comments" })).toBeNull();
  });

  it("says when there are no comments yet, after any changes", async () => {
    server.comments = [];
    server.events = [statusEvent("10", "planned", 2)];
    renderPost();
    expect(await within(await section()).findByText("No comments yet.")).toBeTruthy();
    expect(await listed()).toEqual(["Rae T. marked this Planned"]);
  });

  it("sends a comment: Sending…, then at the end of the list with the count up and an announcement", async () => {
    renderPost();
    await listed();
    const box = screen.getByRole("textbox", { name: "Add a comment" });
    await user().click(screen.getByRole("button", { name: "Comment" }));
    expect(screen.getByText("Write something first.")).toBeTruthy();
    expect(document.activeElement).toBe(box);
    await user().type(box, "Me too.");
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      await held;
      return respond(String(url), init);
    });
    await user().click(screen.getByRole("button", { name: "Comment" }));
    expect(screen.getByRole("button", { name: "Sending…" }).getAttribute("aria-disabled")).toBe("true");
    release();
    await waitFor(async () => expect((await listed()).at(-1)).toBe("Sam O.: Me too."));
    expect((box as HTMLTextAreaElement).value).toBe("");
    expect(within(await section()).getByRole("heading", { level: 2 }).textContent).toBe("Comments 4, 4 comments");
    expect(document.querySelector('[data-ca="comment"][data-fresh]')).not.toBeNull();
    expect(server.requests.find((r) => r.method === "POST")?.body).toEqual({ body: "Me too." });
  });

  it("counts from 1,800 characters and refuses a comment over 2,000, keeping the text", async () => {
    renderPost();
    await listed();
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;
    await user().click(box);
    await user().paste("x".repeat(1799));
    expect(document.querySelector(".ca-counter")).toBeNull();
    await user().type(box, "x");
    expect(document.querySelector(".ca-counter")?.textContent).toBe("1,800 / 2,000");
    await user().paste("é".repeat(201));
    expect(document.querySelector(".ca-counter[data-over]")?.textContent).toBe("2,001 / 2,000");
    await user().click(screen.getByRole("button", { name: "Comment" }));
    expect(screen.getByText("Shorten your comment to 2,000 characters. It has 2,001.")).toBeTruthy();
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(server.requests.some((r) => r.method === "POST")).toBe(false);
  });

  it("says how long to wait when rate limited, and keeps the text after a failure", async () => {
    renderPost();
    await listed();
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;
    await user().type(box, "Again");
    server.fail["POST /api/posts/1/comments"] = { status: 429, body: { error: "rate_limited", retryAfter: 240 } };
    await user().click(screen.getByRole("button", { name: "Comment" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "You’ve commented several times in a short time. You can comment again in 4 minutes.",
    );
    expect(document.activeElement).toBe(alert);
    server.fail["POST /api/posts/1/comments"] = { status: 500, body: {} };
    await user().click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Couldn’t send your comment. Check your connection, then try again. Your text is still here.",
      ),
    );
    expect(box.value).toBe("Again");
  });

  it("lets the author delete their own comment after asking, and offers nothing on others'", async () => {
    renderPost();
    await listed();
    expect(screen.queryByRole("button", { name: "More for Priya S.’s comment" })).toBeNull();
    await user().click(screen.getByRole("button", { name: "More for Sam O.’s comment" }));
    expect(screen.queryByRole("menuitem", { name: "Hide comment" })).toBeNull();
    await user().click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete your comment?" });
    expect(within(sheet).getByText("It will be gone for everyone. This can’t be undone.")).toBeTruthy();
    const cancel = within(sheet)
      .getAllByRole("button", { name: "Cancel" })
      .find((button) => button.textContent === "Cancel");
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    await user().click(within(sheet).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/comments/4" });
    expect(await listed()).not.toContain("Sam O.: Thank you!");
    expect(document.querySelector('[data-ca="toast"]')?.textContent).toBe("Comment deleted.");
    expect(within(await section()).getByRole("heading", { level: 2 }).textContent).toBe("Comments 2, 2 comments");
  });

  it("lets an admin hide a comment with Undo, and the change joins the end of the timeline", async () => {
    server.viewer = ADMIN;
    server.comments = server.comments.filter((c) => !c.hidden);
    server.events = server.events.filter((e) => !e.adminOnly);
    renderPost();
    await listed();
    await user().click(screen.getByRole("button", { name: "More for Priya S.’s comment" }));
    await user().click(await screen.findByRole("menuitem", { name: "Hide comment" }));
    await waitFor(() => expect(document.querySelector('[data-ca="comment"][data-hidden]')).not.toBeNull());
    expect(server.requests.find((r) => r.method === "PATCH")).toEqual({
      method: "PATCH",
      path: "/api/comments/1",
      body: { hidden: true },
    });
    expect(document.querySelector('[data-ca="toast"]')?.textContent).toBe("Comment hidden.Undo");
    await waitFor(async () =>
      expect((await listed()).at(-1)).toBe("Rae T. hid a comment by Priya S. Only admins see this."),
    );
    expect(document.querySelector('[data-ca="timeline-event"][data-fresh]')?.getAttribute("data-kind")).toBe(
      "comment_hidden",
    );
    expect(within(await section()).getByRole("heading", { level: 2 }).textContent).toBe("Comments 2, 2 comments");
    await user().click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(document.querySelector('[data-ca="comment"][data-hidden]')).toBeNull());
  });

  it("lets an admin lock comments from the post's menu: a closed line, the row, and Unlock", async () => {
    server.viewer = ADMIN;
    renderPost();
    await listed();
    await user().click(screen.getByRole("button", { name: "More for Export history as CSV" }));
    await user().click(await screen.findByRole("menuitem", { name: "Lock comments" }));
    const closed = await screen.findByText("Comments are closed.");
    expect(closed.closest('[data-ca="comments-closed"]')).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: "Add a comment" })).toBeNull();
    expect(document.querySelector('[data-ca="toast"]')?.textContent).toBe("Comments locked.Undo");
    await waitFor(async () => expect((await listed()).at(-1)).toBe("Rae T. closed comments"));
    await user().click(screen.getByRole("button", { name: "Unlock comments" }));
    await waitFor(async () => expect((await listed()).at(-1)).toBe("Rae T. reopened comments"));
    expect(screen.getByRole("textbox", { name: "Add a comment" })).toBeTruthy();
    expect(server.requests.filter((r) => r.method === "PATCH").map((r) => r.body)).toEqual([
      { commentsLocked: true },
      { commentsLocked: false },
    ]);
  });

  it("adds a status change at the end, live, once every page is loaded", async () => {
    server.viewer = ADMIN;
    renderPost();
    await listed();
    await user().click(screen.getByRole("button", { name: "More for Export history as CSV" }));
    await user().click(await screen.findByRole("menuitemradio", { name: "Shipped" }));
    await waitFor(async () => expect((await listed()).at(-1)).toBe("Rae T. marked this Shipped"));
  });

  it("shows everyone a locked post's comments, with the closed line in place of the box", async () => {
    server.post.commentsLocked = true;
    server.events.push({ id: "20", kind: "comments_locked", by: { displayName: "Rae T." }, at: later(8) });
    renderPost();
    expect((await listed()).at(-1)).toBe("Rae T. closed comments");
    expect(screen.getByText("Comments are closed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlock comments" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("pages 20 comments at a time with Show more comments, focusing the first new row after the last page", async () => {
    server.pageSize = 2;
    renderPost();
    expect(await listed()).toEqual([
      "Priya S.: Same here.\nA CSV per month.",
      "Rae T. marked this Planned",
      "Rae T. edited the post",
      "Rae T.: This is planned.",
      "Rae T. marked this In progress",
    ]);
    await user().click(screen.getByRole("button", { name: "Show more comments" }));
    await waitFor(async () => expect((await listed()).at(-1)).toBe("Sam O.: Thank you!"));
    expect(screen.queryByRole("button", { name: "Show more comments" })).toBeNull();
    expect(document.activeElement?.textContent).toContain("Thank you!");
  });

  describe("who can comment", () => {
    const placeholder = () => screen.queryByRole("textbox", { name: "Add a comment" });

    it("asks a signed-out visitor to sign in on a signed-in board", async () => {
      server.viewer = null;
      renderPost();
      await listed();
      expect(placeholder()).toBeNull();
      expect(screen.getByText("Use your Lantern account to join in.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign in to comment" })).toBeTruthy();
    });

    it("says who can reply on an authors board, with Sign in for a visitor", async () => {
      server.mode = "authors";
      renderPost();
      await listed();
      expect(placeholder()).toBeNull();
      expect(screen.getByText("Only Maya R. and the team can comment here.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Sign in to comment" })).toBeNull();
    });

    it("gives a signed-out visitor the reason and Sign in on an admins board", async () => {
      server.mode = "admins";
      server.viewer = null;
      renderPost();
      await listed();
      expect(screen.getByText("Only the team can comment here.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign in to comment" })).toBeTruthy();
    });

    it("gives the box to an admin on an admins board", async () => {
      server.mode = "admins";
      server.viewer = ADMIN;
      renderPost();
      await listed();
      expect(placeholder()).not.toBeNull();
      expect(screen.getByText("Posting as Rae T.")).toBeTruthy();
    });
  });
});

describe("list rows", () => {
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
  beforeEach(() => history.replaceState(null, "", "/"));

  it("show a comment icon and count after the image count, read as words, only above 0", async () => {
    rows.push(row(1, { imageCount: 2, commentCount: 3 }), row(2, { commentCount: 1 }), row(3));
    render(<App config={config({ comments: "signed-in" })} />);
    const counts = await screen.findAllByTitle(/comments?$/);
    expect(counts.map((count) => count.textContent)).toEqual(["33 comments", "11 comment"]);
    const parts = [...counts[0]!.parentElement!.children].map((child) => child.getAttribute("data-ca"));
    expect(parts.indexOf("comment-count")).toBe(parts.indexOf("image-count") + 1);
    expect(document.querySelectorAll("[data-ca=comment-count]")).toHaveLength(2);
  });

  it("use the board's own words for the count", async () => {
    rows.push(row(1, { commentCount: 2 }));
    render(<App config={config({ comments: "admins", labels: { commentsCount: { other: "{n} replies" } } })} />);
    expect((await screen.findByTitle("2 replies")).textContent).toBe("22 replies");
  });
});
