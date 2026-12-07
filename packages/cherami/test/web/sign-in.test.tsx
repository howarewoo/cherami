import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { PostSummary } from "../../src/worker/posts";
import { App } from "../../src/web/App";
import example from "../../../../examples/demo-host/cherami.config";

// The example host config ("Lantern"), with sign-in through the host.
const config = publicConfig(resolveConfig(example));

interface Server {
  viewer: { displayName: string; admin: boolean } | null;
  posts: PostSummary[];
  /** Overrides for the next answer to a method and path, e.g. "POST /api/session". */
  fail: Record<string, { status: number; body: unknown }>;
  calls: string[];
}
let server: Server;

const post = (id: number, title: string, voteCount: number, voted?: boolean): PostSummary => ({
  id,
  title,
  excerpt: "",
  status: "open",
  voteCount,
  author: { displayName: "Jonas P." },
  createdAt: "2026-11-01T00:00:00Z",
  ...(voted === undefined ? {} : { voted }),
});

function respond(url: string, init: RequestInit = {}): Response {
  const method = init.method ?? "GET";
  const { pathname } = new URL(url, location.origin);
  const key = `${method} ${pathname}`;
  server.calls.push(key);
  const failure = server.fail[key];
  if (failure) {
    delete server.fail[key];
    return Response.json(failure.body, { status: failure.status });
  }
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
  if (key === "GET /api/session") return Response.json({ viewer: server.viewer });
  if (key === "POST /api/session") {
    server.viewer = { displayName: "Maya R.", admin: false };
    return Response.json({ viewer: server.viewer });
  }
  if (key === "DELETE /api/session") {
    server.viewer = null;
    return Response.json({ viewer: null });
  }
  const voteMatch = /^\/api\/posts\/(\d+)\/vote$/.exec(pathname);
  if (voteMatch) {
    const target = server.posts.find((p) => p.id === Number(voteMatch[1]));
    if (!target) return Response.json({ error: "not found" }, { status: 404 });
    const voted = method === "PUT";
    if (Boolean(target.voted) !== voted) target.voteCount += voted ? 1 : -1;
    target.voted = voted;
    return Response.json({ voted, voteCount: target.voteCount });
  }
  if (key === "POST /api/posts") {
    const created = { ...post(99, String(body.title), 1, true), details: String(body.details), updatedAt: "" };
    return Response.json({ post: created }, { status: 201 });
  }
  const posts = server.posts.map((p) => {
    if (server.viewer) return { ...p, voted: Boolean(p.voted) };
    const { voted: _voted, ...rest } = p;
    return rest;
  });
  const counts = { all: posts.length, open: posts.length, planned: 0, in_progress: 0, done: 0, declined: 0 };
  return Response.json({ posts, nextCursor: null, counts });
}

const renderApp = (handoffToken: string | null = null) => render(<App config={config} handoffToken={handoffToken} />);
const voteButton = (title: string) => screen.findByRole("button", { name: new RegExp(`^Vote for ${title},`) });

let assigned: string[];
beforeEach(() => {
  server = { viewer: null, posts: [post(1, "Export as CSV", 128), post(2, "Dark mode", 40)], fail: {}, calls: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => respond(url, init)),
  );
  assigned = [];
  vi.spyOn(window.location, "assign").mockImplementation((url) => {
    assigned.push(String(url));
  });
  sessionStorage.clear();
});

describe("a visitor without a session", () => {
  it("sees a quiet Sign in in the header", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(assigned[0]).toBe(`http://localhost:5174/sign-in?return_to=${encodeURIComponent(`${location.origin}/`)}`);
  });

  it("gets the sign-in sheet on vote, which goes to the host with a return path and remembers the vote", async () => {
    history.replaceState(null, "", "/?sort=new");
    renderApp();
    await userEvent.click(await voteButton("Export as CSV"));
    const sheet = await screen.findByRole("dialog", { name: "Sign in to vote" });
    expect(server.calls).not.toContain("PUT /api/posts/1/vote");
    await userEvent.click(within(sheet).getByRole("button", { name: "Sign in with Lantern" }));
    expect(assigned[0]).toBe(
      `http://localhost:5174/sign-in?return_to=${encodeURIComponent(`${location.origin}/?sort=new`)}`,
    );
    expect(JSON.parse(sessionStorage.getItem("cherami:intent") ?? "null")).toEqual({ vote: 1 });
  });

  it("gets the sign-in sheet on New post, and Not now closes it", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "New post" }));
    const sheet = await screen.findByRole("dialog", { name: "Sign in to post" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Not now" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("coming back with a handoff token", () => {
  it("exchanges it, applies the vote the visitor tried, and shows who is signed in", async () => {
    sessionStorage.setItem("cherami:intent", JSON.stringify({ vote: 1 }));
    renderApp("token-from-host");
    expect(await screen.findByText("Signed in as Maya R.")).toBeTruthy();
    expect(server.calls).toContain("POST /api/session");
    expect(server.calls).toContain("PUT /api/posts/1/vote");
    expect(screen.getByRole("button", { name: "Account: Maya R." })).toBeTruthy();
    const button = await voteButton("Export as CSV");
    await vi.waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    expect(button.textContent).toContain("129");
    expect(sessionStorage.getItem("cherami:intent")).toBeNull();
  });

  it("asks to sign in again when the token is rejected, and drops the pending vote", async () => {
    sessionStorage.setItem("cherami:intent", JSON.stringify({ vote: 1 }));
    server.fail["POST /api/session"] = { status: 401, body: { error: "sign_in_again" } };
    renderApp("used-token");
    expect(await screen.findByRole("heading", { name: "Please sign in again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(server.calls).not.toContain("PUT /api/posts/1/vote");
    expect(sessionStorage.getItem("cherami:intent")).toBeNull();
  });

  it("says sign-in is unavailable when the host can't be reached, keeps the board readable, and retries", async () => {
    server.fail["POST /api/session"] = { status: 503, body: { error: "sign_in_unavailable" } };
    renderApp("fresh-token");
    expect(await screen.findByRole("heading", { name: "Sign-in isn’t available right now" })).toBeTruthy();
    expect(await voteButton("Export as CSV")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Signed in as Maya R.")).toBeTruthy();
    expect(server.calls.filter((c) => c === "POST /api/session")).toHaveLength(2);
  });
});

describe("signed in", () => {
  beforeEach(() => {
    server.viewer = { displayName: "Maya R.", admin: false };
  });

  it("toggles a vote and the count follows", async () => {
    renderApp();
    await screen.findByRole("button", { name: "Account: Maya R." });
    const button = await voteButton("Dark mode");
    await userEvent.click(button);
    await vi.waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    expect(button.textContent).toContain("41");
    await userEvent.click(button);
    await vi.waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("false"));
    expect(button.textContent).toContain("40");
  });

  it("rolls a refused vote back with a short message", async () => {
    server.fail["PUT /api/posts/2/vote"] = { status: 429, body: { error: "rate_limited", retryAfter: 5 } };
    renderApp();
    await screen.findByRole("button", { name: "Account: Maya R." });
    const button = await voteButton("Dark mode");
    await userEvent.click(button);
    expect(await screen.findByText("You’re voting quickly. Wait a few seconds, then try again.")).toBeTruthy();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.textContent).toContain("40");
  });

  it("posts from the sheet: checks the title, then the post goes live at the top of the list", async () => {
    renderApp();
    await screen.findByRole("button", { name: "Account: Maya R." });
    await userEvent.click(screen.getByRole("button", { name: "New post" }));
    const sheet = await screen.findByRole("dialog", { name: "Suggest an idea" });
    expect(within(sheet).getByText("Posting as Maya R.")).toBeTruthy();
    await userEvent.click(within(sheet).getByRole("button", { name: "Post" }));
    expect(within(sheet).getByText("Add a title.")).toBeTruthy();
    expect(document.activeElement).toBe(within(sheet).getByLabelText("Title"));
    await userEvent.type(within(sheet).getByLabelText("Title"), "x".repeat(121));
    await userEvent.click(within(sheet).getByRole("button", { name: "Post" }));
    expect(within(sheet).getByText("Shorten the title to 120 characters. It has 121.")).toBeTruthy();
    expect(within(sheet).getByText("121 / 120")).toBeTruthy();
    await userEvent.clear(within(sheet).getByLabelText("Title"));
    await userEvent.type(within(sheet).getByLabelText("Title"), "Weekly summary");
    await userEvent.click(within(sheet).getByRole("button", { name: "Post" }));
    expect(await screen.findByText("Posted. Thanks for the idea.")).toBeTruthy();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const first = within(screen.getByRole("list")).getAllByRole("heading", { level: 2 })[0];
    expect(first?.textContent).toBe("Weekly summary");
  });

  it("keeps the text and says when posting works again after too many posts", async () => {
    server.fail["POST /api/posts"] = { status: 429, body: { error: "rate_limited", retryAfter: 540 } };
    renderApp();
    await screen.findByRole("button", { name: "Account: Maya R." });
    await userEvent.click(screen.getByRole("button", { name: "New post" }));
    const sheet = await screen.findByRole("dialog", { name: "Suggest an idea" });
    await userEvent.type(within(sheet).getByLabelText("Title"), "Another idea");
    await userEvent.click(within(sheet).getByRole("button", { name: "Post" }));
    expect(
      await within(sheet).findByText("You’ve posted several ideas in a short time. You can post again in 9 minutes."),
    ).toBeTruthy();
    expect((within(sheet).getByLabelText("Title") as HTMLInputElement).value).toBe("Another idea");
  });

  it("signs out from the account menu", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Account: Maya R." }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(server.calls).toContain("DELETE /api/session");
    expect(await screen.findByText("Signed out.")).toBeTruthy();
  });

  it("treats a refused session as signed out and asks to sign in again", async () => {
    server.fail["PUT /api/posts/2/vote"] = { status: 401, body: { error: "sign_in_required" } };
    renderApp();
    await screen.findByRole("button", { name: "Account: Maya R." });
    await userEvent.click(await voteButton("Dark mode"));
    expect(await screen.findByRole("heading", { name: "Please sign in again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});

describe("a board without host sign-in", () => {
  it("stays read-only: counts, no vote buttons, no New post", async () => {
    const { host: _host, ...readOnly } = example;
    render(<App config={publicConfig(resolveConfig(readOnly))} />);
    expect(await screen.findByText("Export as CSV")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Vote for/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "New post" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });
});
