// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { PostSummary } from "../../src/worker/posts";
import { App } from "../../src/web/App";
import { takeLaunch } from "../../src/web/auth";
import { setBasePath } from "../../src/web/base";
import example from "../../../../examples/demo-host/cherami.config";

// A launch link (#51): an app opens the board signed in, and the board says who, under the header.
const config = publicConfig(resolveConfig(example));

interface Server {
  viewer: { displayName: string; admin: boolean } | null;
  /** The name the next launch signs in. */
  name: string;
  fail: Record<string, { status: number; body: unknown }>;
  calls: string[];
  launches: unknown[];
}
let server: Server;

const post = (id: number, title: string): PostSummary => ({
  id,
  title,
  excerpt: "",
  status: "open",
  voteCount: 3,
  author: { displayName: "Jonas P." },
  createdAt: "2026-11-01T00:00:00Z",
});
const posts = [post(1, "Export as CSV"), post(2, "Dark mode")];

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
  if (key === "GET /api/session") return Response.json({ viewer: server.viewer });
  if (key === "POST /api/session/launch") {
    server.launches.push(JSON.parse(String(init.body)));
    server.viewer = { displayName: server.name, admin: false };
    return Response.json({ viewer: server.viewer });
  }
  if (key === "DELETE /api/session") {
    server.viewer = null;
    return Response.json({ viewer: null });
  }
  if (/^\/api\/posts\/\d+\/vote$/.test(pathname)) return Response.json({ voted: method === "PUT", voteCount: 4 });
  if (/^\/api\/posts\/\d+$/.test(pathname)) {
    return Response.json({ post: { ...posts[0], details: "Please.", updatedAt: "", voted: false } });
  }
  const counts = { all: 2, open: 2, planned: 0, in_progress: 0, done: 0, declined: 0 };
  return Response.json({ posts: posts.map((p) => ({ ...p, voted: false })), nextCursor: null, counts });
}

/** Opens the board at `path` from a launch link, as main.tsx does: the token leaves the URL first. */
function launchAt(path: string, token = "launch-token") {
  history.replaceState(null, "", `${path}#launch=${token}`);
  const launch = takeLaunch();
  return render(<App config={config} launch={launch} />);
}
const reload = () => {
  cleanup();
  return render(<App config={config} />);
};
const banner = () => document.querySelector<HTMLElement>('[data-ca="launch-banner"]');
const live = () => document.querySelector('output[aria-live="polite"]')?.textContent ?? "";

beforeEach(() => {
  server = { viewer: null, name: "Maya R.", fail: {}, calls: [], launches: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => respond(url, init)),
  );
  vi.spyOn(window.location, "assign").mockImplementation(() => {});
  sessionStorage.clear();
});

describe("reading a launch link", () => {
  it("takes the token and removes it from the address bar, keeping the page and its query", () => {
    history.replaceState(null, "", "/posts/1?ref=app#launch=abc.def.ghi");
    expect(takeLaunch()).toBe("abc.def.ghi");
    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/posts/1?ref=app");
  });

  it("opens the board's home for a page that isn't the board's", () => {
    for (const page of ["/nope", "/%2F%2Fevil.test", "/posts/1/x"]) {
      history.replaceState(null, "", `${page}?q=1#launch=abc`);
      expect(takeLaunch()).toBe("abc");
      expect(`${location.pathname}${location.search}${location.hash}`).toBe("/");
    }
  });

  it("keeps a board at a path to its own pages", () => {
    setBasePath("/feedback");
    try {
      history.replaceState(null, "", "/feedback/posts/2#launch=abc");
      expect(takeLaunch()).toBe("abc");
      expect(`${location.pathname}${location.hash}`).toBe("/feedback/posts/2");
      history.replaceState(null, "", "/feedbackx/posts/2#launch=abc");
      expect(takeLaunch()).toBe("abc");
      expect(`${location.pathname}${location.hash}`).toBe("/feedback/");
    } finally {
      setBasePath("");
    }
  });

  it("leaves a URL without a launch token alone", () => {
    history.replaceState(null, "", "/posts/1#token=x");
    expect(takeLaunch()).toBeNull();
    expect(location.hash).toBe("#token=x");
  });
});

describe("after a launch sign-in", () => {
  it("posts the token to the board's API and shows who it signed in, on the page it opened", async () => {
    launchAt("/posts/1");
    expect(screen.getByText("Signing you in…")).toBeTruthy();
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    expect(server.launches).toEqual([{ token: "launch-token" }]);
    expect(server.calls).not.toContain("POST /api/session");
    // "Maya R." already ends in a full stop: the label's isn't doubled.
    expect(banner()!.textContent).toBe("Signed in as Maya R. Not you? Sign out");
    expect(within(banner()!).getByText("Maya R.").tagName).toBe("B");
    expect(location.pathname).toBe("/posts/1");
    expect(await screen.findByRole("heading", { level: 1, name: "Export as CSV" })).toBeTruthy();
    // It sits first in the page content, after any notice, and the sign-in toast isn't repeated.
    expect(document.querySelector("main")!.firstElementChild).toBe(banner());
    expect(document.querySelector('[data-ca="toast"]')!.textContent).toBe("");
  });

  it("is announced once, politely, without moving focus", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    expect(live()).toBe("Signed in as Maya R. If that’s not you, sign out.");
    expect(document.activeElement).toBe(document.body);
    expect(banner()!.getAttribute("role")).toBeNull();
    expect(banner()!.closest("[aria-live]")).toBeNull();
  });

  it("keeps a name without a full stop whole", async () => {
    server.name = "Sam Kim";
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    expect(banner()!.textContent).toBe("Signed in as Sam Kim. Not you? Sign out");
    expect(live()).toBe("Signed in as Sam Kim. If that’s not you, sign out.");
  });

  it("stays across a reload in the same tab, until × removes it for good", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    reload();
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => expect(banner()).toBeNull());
    reload();
    await screen.findByRole("button", { name: /^Account: / });
    expect(banner()).toBeNull();
  });

  it("goes away on Escape inside it, with focus on the page heading", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    within(banner()!).getByRole("button", { name: "Sign out" }).focus();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(banner()).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("stays after a vote, and goes on the next page view", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(await screen.findByRole("button", { name: /^Vote for Export as CSV,/ }));
    await vi.waitFor(() => expect(server.calls).toContain("PUT /api/posts/1/vote"));
    expect(banner()).not.toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "Export as CSV" }));
    await screen.findByRole("heading", { level: 1, name: "Export as CSV" });
    expect(banner()).toBeNull();
  });

  it("goes on a reload after a vote too, and never comes back in that tab", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(await screen.findByRole("button", { name: /^Vote for Export as CSV,/ }));
    await vi.waitFor(() => expect(server.calls).toContain("PUT /api/posts/1/vote"));
    reload();
    await screen.findByRole("button", { name: /^Account: / });
    expect(banner()).toBeNull();
    expect(sessionStorage.getItem("cherami:launch-banner")).toBeNull();
  });

  it("signs out from the banner: the signed-out board, focus on Sign in, and no Undo", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(within(banner()!).getByRole("button", { name: "Sign out" }));
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    expect(server.calls).toContain("DELETE /api/session");
    expect(banner()).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(signIn));
    const toast = document.querySelector('[data-ca="toast"]')!;
    expect(toast.textContent).toBe("Signed out.");
    expect(within(toast as HTMLElement).queryByRole("button")).toBeNull();
    expect(live()).toBe("");
    expect(sessionStorage.getItem("cherami:launch-banner")).toBeNull();
  });

  it("isn't shown for someone else's session in the same tab", async () => {
    launchAt("/");
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    server.viewer = { displayName: "Jonas P.", admin: false };
    reload();
    await screen.findByRole("button", { name: "Account: Jonas P." });
    expect(banner()).toBeNull();
  });
});

describe("a launch link that doesn't work", () => {
  it('shows "Please sign in again" for a used, expired or misdirected token, and no banner', async () => {
    server.fail["POST /api/session/launch"] = { status: 401, body: { error: "sign_in_again" } };
    launchAt("/posts/1");
    expect(await screen.findByRole("heading", { name: "Please sign in again" })).toBeTruthy();
    expect(screen.getByText("That sign-in link expired or was already used.")).toBeTruthy();
    expect(banner()).toBeNull();
    expect(location.hash).toBe("");
  });

  it("offers Try again while sign-in is unavailable, and tries the same token", async () => {
    server.fail["POST /api/session/launch"] = { status: 503, body: { error: "sign_in_unavailable" } };
    launchAt("/");
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    expect(server.launches).toEqual([{ token: "launch-token" }]);
  });
});
