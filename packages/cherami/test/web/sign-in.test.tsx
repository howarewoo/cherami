// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { PostSummary } from "../../src/worker/posts";
import { App } from "../../src/web/App";
import { takeHandoff, type Handoff } from "../../src/web/auth";
import example from "../../../../examples/demo-host/cherami.config";
import { NOTICE, notice } from "./notice";

// The example host config ("Lantern"), with sign-in through the host.
const config = publicConfig(resolveConfig(example));

interface Server {
  viewer: { displayName: string; admin: boolean } | null;
  posts: PostSummary[];
  /** Overrides for the next answer to a method and path, e.g. "POST /api/session". */
  fail: Record<string, { status: number; body: unknown }>;
  calls: string[];
  /** Request bodies of POST /api/session. */
  bodies: unknown[];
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
    server.bodies.push(body);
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

const renderApp = (handoff: Handoff | null = null) => render(<App config={config} handoff={handoff} />);

/** Where "Sign in" sent the browser: the host's sign-in page and the board URL to come back to. */
function lastSignIn() {
  const url = new URL(assigned.at(-1) ?? "");
  return { url, returnTo: new URL(url.searchParams.get("return_to") ?? "") };
}

/** The host sends the browser back to `returnTo` with a token, as a real host would. */
function comeBack(returnTo: URL | string, token: string) {
  const back = new URL(returnTo, config.signIn?.origin);
  history.replaceState(null, "", `${back.pathname}${back.search}#token=${token}`);
  return takeHandoff();
}

/** A full round trip: start a sign-in in this tab, then come back from the host with a token. */
async function signInRoundTrip(token: string, start?: () => Promise<void>) {
  renderApp();
  if (start) await start();
  else await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  const { returnTo } = lastSignIn();
  cleanup();
  const handoff = comeBack(returnTo, token);
  renderApp(handoff);
  return handoff;
}
const voteButton = (title: string) => screen.findByRole("button", { name: new RegExp(`^Vote for ${title},`) });

let assigned: string[];
beforeEach(() => {
  server = {
    viewer: null,
    posts: [post(1, "Export as CSV", 128), post(2, "Dark mode", 40)],
    fail: {},
    calls: [],
    bodies: [],
  };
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
  it("sees a quiet Sign in that goes to the host with a return URL on the board's origin and a one-time state", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    const { url, returnTo } = lastSignIn();
    expect(`${url.origin}${url.pathname}`).toBe("http://localhost:5174/sign-in");
    expect(returnTo.origin).toBe("http://localhost:5173"); // the configured origin, whatever the page's
    expect(returnTo.pathname).toBe("/");
    const state = returnTo.searchParams.get("cherami_state");
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.parse(sessionStorage.getItem("cherami:sign-in") ?? "null")).toMatchObject({ state, intent: null });
  });

  it("gets the sign-in sheet on vote, which keeps the page in the return URL and remembers the vote", async () => {
    history.replaceState(null, "", "/?sort=new");
    renderApp();
    await userEvent.click(await voteButton("Export as CSV"));
    const sheet = await screen.findByRole("dialog", { name: "Sign in to vote" });
    expect(server.calls).not.toContain("PUT /api/posts/1/vote");
    await userEvent.click(within(sheet).getByRole("button", { name: "Sign in with Lantern" }));
    const { returnTo } = lastSignIn();
    expect(`${returnTo.pathname}?sort=${returnTo.searchParams.get("sort")}`).toBe("/?sort=new");
    expect(JSON.parse(sessionStorage.getItem("cherami:sign-in") ?? "null")).toMatchObject({ intent: { vote: 1 } });
  });

  it("gets the sign-in sheet on New post, and Not now closes it", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "New post" }));
    const sheet = await screen.findByRole("dialog", { name: "Sign in to post" });
    // The page behind the sheet keeps the Powered by Cher Ami notice.
    expect(notice()).toEqual(NOTICE);
    await userEvent.click(within(sheet).getByRole("button", { name: "Not now" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("tokens this tab didn't ask for (login CSRF)", () => {
  it("drops a token when no sign-in was started, and cleans the address bar", () => {
    expect(comeBack("/posts/1?cherami_state=abc", "attacker-token")).toBeNull();
    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/posts/1");
  });

  it("drops a token whose state doesn't match this tab's sign-in", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(comeBack("/?cherami_state=someone-elses", "attacker-token")).toBeNull();
  });

  it("drops a token for a sign-in started more than 10 minutes ago, and uses each sign-in once", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    const { returnTo } = lastSignIn();
    const pending = JSON.parse(sessionStorage.getItem("cherami:sign-in") ?? "{}") as { startedAt: number };
    sessionStorage.setItem(
      "cherami:sign-in",
      JSON.stringify({ ...pending, startedAt: pending.startedAt - 11 * 60_000 }),
    );
    expect(comeBack(returnTo, "late-token")).toBeNull();
    expect(comeBack(returnTo, "second-token")).toBeNull();
  });

  it("never exchanges a dropped token, so an existing session stays", async () => {
    server.viewer = { displayName: "Maya R.", admin: false };
    renderApp(comeBack("/", "attacker-token"));
    expect(await screen.findByRole("button", { name: "Account: Maya R." })).toBeTruthy();
    expect(server.calls).not.toContain("POST /api/session");
  });
});

describe("coming back with a handoff token", () => {
  it("exchanges it with this tab's state, applies the vote the visitor tried, and shows who is signed in", async () => {
    const handoff = await signInRoundTrip("token-from-host", async () => {
      await userEvent.click(await voteButton("Export as CSV"));
      const sheet = await screen.findByRole("dialog", { name: "Sign in to vote" });
      await userEvent.click(within(sheet).getByRole("button", { name: "Sign in with Lantern" }));
    });
    expect(handoff).toMatchObject({ token: "token-from-host", intent: { vote: 1 } });
    expect(location.hash).toBe("");
    expect(location.search).toBe("");
    expect(await screen.findByText("Signed in as Maya R.")).toBeTruthy();
    expect(server.calls).toContain("POST /api/session");
    expect(server.bodies.at(-1)).toEqual({ token: "token-from-host", state: handoff?.state });
    expect(server.calls).toContain("PUT /api/posts/1/vote");
    expect(screen.getByRole("button", { name: "Account: Maya R." })).toBeTruthy();
    const button = await voteButton("Export as CSV");
    await vi.waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    expect(button.textContent).toContain("129");
    expect(sessionStorage.getItem("cherami:sign-in")).toBeNull();
  });

  it("asks to sign in again when the token is rejected, and drops the pending vote", async () => {
    server.fail["POST /api/session"] = { status: 401, body: { error: "sign_in_again" } };
    await signInRoundTrip("used-token", async () => {
      await userEvent.click(await voteButton("Export as CSV"));
      await userEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign in with Lantern" }),
      );
    });
    expect(await screen.findByRole("heading", { name: "Please sign in again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(server.calls).not.toContain("PUT /api/posts/1/vote");
  });

  it("says sign-in is unavailable when the host can't be reached, keeps the board readable, and retries", async () => {
    server.fail["POST /api/session"] = { status: 503, body: { error: "sign_in_unavailable" } };
    await signInRoundTrip("fresh-token");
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

  it("shows the host's note with its link at the top of the New post sheet, and nothing without one", async () => {
    const note = {
      text: "Found a bug?",
      link: { label: "Report it on GitHub", href: "https://lantern.example/issues" },
    };
    render(<App config={{ ...config, newPostNote: note }} />);
    await userEvent.click(await screen.findByRole("button", { name: "New post" }));
    const sheet = await screen.findByRole("dialog", { name: "Suggest an idea" });
    const shown = sheet.querySelector('[data-ca="post-note"]');
    expect(shown?.textContent).toBe("Found a bug? Report it on GitHub");
    const link = within(sheet).getByRole("link", { name: "Report it on GitHub" });
    expect(link.getAttribute("href")).toBe("https://lantern.example/issues");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    // Above the Title field, so it's read before anything is typed.
    expect(shown?.nextElementSibling?.contains(within(sheet).getByLabelText("Title"))).toBe(true);
    cleanup();

    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "New post" }));
    const plain = await screen.findByRole("dialog", { name: "Suggest an idea" });
    expect(plain.querySelector('[data-ca="post-note"]')).toBeNull();
    expect(within(plain).queryByRole("link")).toBeNull();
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

describe("the account menu's summary", () => {
  /** Opens the account menu and returns the group its summary labels, around Sign out. */
  async function openSummary() {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: /^Account: / }));
    const menu = await screen.findByRole("menu");
    return { menu, group: within(menu).getByRole("group") };
  }

  it("reads an admin's name, full role and sign-in line in order, then a separator and Sign out", async () => {
    server.viewer = { displayName: "Ada Admin", admin: true };
    const { menu, group } = await openSummary();
    expect(group.getAttribute("aria-labelledby")).toBeTruthy();
    // Separate words, the role in full: the visible "Admin" and the initials are hidden from it.
    expect(within(menu).getByRole("group", { name: "Ada Admin Admin on this board Signed in with Lantern" })).toBe(
      group,
    );
    const summary = menu.querySelector('[data-ca="account-summary"]');
    expect(summary?.getAttribute("aria-hidden")).toBeNull();
    expect(summary?.querySelector(".ca-avatar")?.textContent).toBe("AA");
    expect(summary?.querySelector(".ca-avatar")?.getAttribute("aria-hidden")).toBe("true");
    const badge = summary?.querySelector(".ca-admin-badge");
    expect(badge?.closest(".ca-account-summary-name")?.querySelector("b")?.textContent).toBe("Ada Admin");
    // The badge shows "Admin" and is named "Admin on this board".
    const short = within(badge as HTMLElement).getByText("Admin");
    expect(short.getAttribute("aria-hidden")).toBe("true");
    expect(within(badge as HTMLElement).getByText("Admin on this board").className).toBe("ca-visually-hidden");
    const parts = [...group.children].map((child) => child.getAttribute("role") ?? child.getAttribute("data-ca"));
    expect(parts).toEqual(["account-summary", "separator", "menuitem"]);
    expect(within(group).getByRole("menuitem", { name: "Sign out" })).toBeTruthy();
  });

  it("shows a non-admin the same row without the badge", async () => {
    server.viewer = { displayName: "Maya R.", admin: false };
    const { menu, group } = await openSummary();
    expect(within(menu).getByRole("group", { name: "Maya R. Signed in with Lantern" })).toBe(group);
    expect(menu.querySelector(".ca-admin-badge")).toBeNull();
    expect(within(menu).queryByText("Admin on this board")).toBeNull();
    expect(menu.querySelector('[data-ca="account-summary"] .ca-avatar')?.textContent).toBe("MR");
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
