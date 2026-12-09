// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig, PublicConfig } from "../../src/config/types";
import { App } from "../../src/web/App";
import { takeReturn } from "../../src/web/auth";
import { startAuth } from "../../src/web/auto-sign-in";
import example from "../../../../examples/demo-host/cherami.config";

// Automatic sign-in (host.autoSignIn), at the board's own host and at a path: the page asks the
// host "don't prompt" once per browser session, before its first render.
const LANTERN = "https://lantern.example";
const configAt = (url: string, autoSignIn = true): PublicConfig => {
  const { origin: _origin, ...rest } = example;
  const config: CheramiConfig = {
    ...rest,
    url,
    host: { ...example.host!, signInUrl: `${LANTERN}/sign-in?return_to={returnTo}`, autoSignIn },
  };
  return publicConfig(resolveConfig(config));
};

interface Server {
  viewer: { displayName: string; admin: boolean } | null;
  /** Whether the host's sign-in route can be reached. */
  hostUp: boolean;
  /** What POST /api/session answers with, when not 200. */
  exchangeStatus: number;
  calls: string[];
}
let server: Server;
let replaced: string[];

function respond(url: string, init: RequestInit = {}): Response {
  const method = init.method ?? "GET";
  const parsed = new URL(url, location.origin);
  const key = `${method} ${parsed.origin === location.origin ? parsed.pathname : parsed.href}`;
  server.calls.push(key);
  if (parsed.origin === LANTERN) {
    if (!server.hostUp) throw new TypeError("Failed to fetch");
    return new Response(null, { status: 400 });
  }
  if (parsed.pathname.endsWith("/api/session") && method === "GET") return Response.json({ viewer: server.viewer });
  if (parsed.pathname.endsWith("/api/session") && method === "POST") {
    if (server.exchangeStatus !== 200)
      return Response.json({ error: "invalid_token" }, { status: server.exchangeStatus });
    server.viewer = { displayName: "Maya R.", admin: false };
    return Response.json({ viewer: server.viewer });
  }
  if (parsed.pathname.endsWith("/api/session") && method === "DELETE") {
    server.viewer = null;
    return Response.json({ viewer: null });
  }
  if (parsed.pathname.endsWith("/api/posts")) {
    const counts = { all: 0, open: 0, planned: 0, in_progress: 0, done: 0, declined: 0 };
    return Response.json({ posts: [], nextCursor: null, counts });
  }
  return Response.json({ error: "not found" }, { status: 404 });
}

function clearCookies() {
  for (const [name, path] of [
    ["__Host-cherami_auto_sign_in", "/"],
    ["__Secure-cherami_auto_sign_in", "/feedback/"],
  ]) {
    document.cookie = `${name}=; Path=${path}; Secure; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
  server = { viewer: null, hostUp: true, exchangeStatus: 200, calls: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => respond(url, init)),
  );
  replaced = [];
  vi.spyOn(window.location, "replace").mockImplementation((url) => {
    replaced.push(String(url));
  });
  vi.spyOn(window.location, "assign").mockImplementation(() => undefined);
  sessionStorage.clear();
  clearCookies();
});

/** The host's answer to the last automatic sign-in, sent back to its return address. */
function hostAnswers(answer: string) {
  const signIn = new URL(replaced.at(-1)!);
  const back = new URL(signIn.searchParams.get("return_to")!);
  history.replaceState(null, "", `${back.pathname}${back.search}#${answer}`);
  return back;
}

/** Opens the page as main.tsx does with automatic sign-in on, rendering once it knows how to start. */
async function open(config: PublicConfig) {
  const start = await startAuth(config, takeReturn());
  if (start) render(<App config={config} handoff={start.handoff} viewer={start.viewer} />);
  return start;
}

describe.each([
  ["at its own host", "https://feedback.lantern.example", ""],
  ["at a path", "https://lantern.example/feedback", "/feedback"],
])("automatic sign-in for a board %s", (_, boardUrl, basePath) => {
  const config = configAt(boardUrl);
  const deepLink = `${basePath}/posts/7?sort=new`;
  beforeEach(() => history.replaceState(null, "", deepLink));

  it("goes to the host once, marked don't prompt, with this page and the tab's state as the return address", async () => {
    expect(await open(config)).toBeNull();
    expect(replaced).toHaveLength(1);
    const url = new URL(replaced[0]!);
    expect(`${url.origin}${url.pathname}`).toBe(`${LANTERN}/sign-in`);
    expect(url.searchParams.get("prompt")).toBe("none");
    const returnTo = new URL(url.searchParams.get("return_to")!);
    expect(`${returnTo.origin}${returnTo.pathname}`).toBe(`${boardUrl}/posts/7`);
    expect(returnTo.searchParams.get("sort")).toBe("new");
    const state = returnTo.searchParams.get("cherami_state");
    expect(JSON.parse(sessionStorage.getItem("cherami:sign-in")!)).toMatchObject({ state, auto: true, intent: null });
    // Nothing rendered: no signed-out board before the round trip.
    expect(document.body.textContent).toBe("");
    expect(document.cookie).toContain(basePath ? "__Secure-cherami_auto_sign_in=1" : "__Host-cherami_auto_sign_in=1");
  });

  it("lands someone signed in to the host signed in, on the page they opened, with no signed-out flash", async () => {
    await open(config);
    const back = hostAnswers("token=token-from-lantern");
    const start = await open(config);
    expect(start).toMatchObject({ handoff: null, viewer: { displayName: "Maya R." } });
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(deepLink);
    expect(server.calls).toContain("POST /api/session".replace("/api", `${basePath}/api`));
    // The first render is already signed in.
    expect(screen.getByRole("button", { name: "Account: Maya R." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(replaced).toHaveLength(1);
    expect(back.searchParams.get("cherami_state")).toBeTruthy();
  });

  it("shows someone signed out of the host the board signed out, and doesn't go again on reload", async () => {
    await open(config);
    hostAnswers("error=login_required");
    expect(takeReturn()).toEqual({ kind: "not-signed-in" });
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(deepLink);
    render(<App config={config} viewer={null} />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    // Reload: no answer in the address bar, and this browser session already tried.
    expect(await startAuth(config, takeReturn())).toEqual({ handoff: null, viewer: null });
    expect(replaced).toHaveLength(1);
  });

  it("can't be pushed around by a forged not signed in: it only stops the attempt on that load", async () => {
    history.replaceState(null, "", `${deepLink}&cherami_state=forged#error=login_required`);
    expect(await open(config)).toEqual({ handoff: null, viewer: null });
    expect(replaced).toEqual([]);
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(deepLink);
    // A forged answer to a real attempt doesn't match the tab's state either.
    clearCookies();
    await open(config);
    history.replaceState(null, "", `${deepLink}&cherami_state=forged#error=login_required`);
    expect(takeReturn()).toEqual({ kind: "ignored" });
  });

  it("never loops: nothing just back from the host and no second try in the session start another", async () => {
    history.replaceState(null, "", `${deepLink}&cherami_state=anything#token=whatever`);
    await open(config);
    expect(replaced).toEqual([]);
    await open(config); // the first real try
    history.replaceState(null, "", deepLink);
    await open(config); // and a reload after it, with no answer at all
    expect(replaced).toHaveLength(1);
  });

  it("loads the board for reading when the host can't be reached, and Sign in still works", async () => {
    server.hostUp = false;
    expect(await open(config)).toEqual({ handoff: null, viewer: null });
    expect(replaced).toEqual([]);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(window.location.assign).toHaveBeenCalledWith(expect.not.stringContaining("prompt=none"));
  });

  it("stays quietly signed out when the host's answer is bad", async () => {
    await open(config);
    hostAnswers("token=expired");
    server.exchangeStatus = 401;
    expect(await open(config)).toEqual({ handoff: null, viewer: null });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("doesn't go to the host with a board session, and starts already signed in", async () => {
    server.viewer = { displayName: "Jonas P.", admin: false };
    expect(await open(config)).toMatchObject({ viewer: { displayName: "Jonas P." } });
    expect(replaced).toEqual([]);
    expect(server.calls.some((call) => call.includes(LANTERN))).toBe(false);
    expect(screen.getByRole("button", { name: "Account: Jonas P." })).toBeTruthy();
  });

  it("doesn't sign someone back in after they sign out", async () => {
    server.viewer = { displayName: "Jonas P.", admin: false };
    await open(config);
    await userEvent.click(screen.getByRole("button", { name: "Account: Jonas P." }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await screen.findByRole("button", { name: "Sign in" });
    expect(await startAuth(config, takeReturn())).toEqual({ handoff: null, viewer: null });
    expect(replaced).toEqual([]);
  });

  it("leaves crawlers that run JavaScript on the public board", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (compatible; Googlebot/2.1)");
    expect(await open(config)).toEqual({ handoff: null, viewer: null });
    expect(replaced).toEqual([]);
  });

  it("finishes a sign-in the visitor started as before", async () => {
    render(<App config={config} viewer={null} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    const signIn = new URL(vi.mocked(window.location.assign).mock.calls.at(-1)![0] as string);
    expect(signIn.searchParams.get("prompt")).toBeNull();
    const back = new URL(signIn.searchParams.get("return_to")!);
    history.replaceState(null, "", `${back.pathname}${back.search}#token=t1`);
    const start = await startAuth(config, takeReturn());
    expect(start?.handoff).toMatchObject({ token: "t1" });
    expect(start).not.toHaveProperty("viewer");
  });
});

describe("with host.autoSignIn off", () => {
  it("renders at once from main.tsx and asks nothing before or beyond today", async () => {
    const config = configAt("https://feedback.lantern.example", false);
    expect(config.signIn).not.toHaveProperty("auto");
    document.body.innerHTML = `<script id="cherami-config" type="application/json">${JSON.stringify(config)}</script><div id="root"></div>`;
    history.replaceState(null, "", "/?cherami_state=x#error=login_required");
    vi.resetModules();
    await import("../../src/web/main");
    // As before: a state with no token is removed, and the rest of the address stays.
    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/#error=login_required");
    await vi.waitFor(() => expect(server.calls).toContain("GET /api/session"));
    await vi.waitFor(() => expect(document.querySelector('[data-ca="sign-in-link"]')).not.toBeNull());
    expect(replaced).toEqual([]);
    expect(server.calls.some((call) => call.includes(LANTERN))).toBe(false);
    expect(document.cookie).not.toContain("cherami_auto_sign_in");
    document.body.innerHTML = "";
  });

  it("doesn't mark the session on sign-out", async () => {
    server.viewer = { displayName: "Jonas P.", admin: false };
    render(<App config={configAt("https://feedback.lantern.example", false)} />);
    await userEvent.click(await screen.findByRole("button", { name: "Account: Jonas P." }));
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Sign out" }));
    await screen.findByRole("button", { name: "Sign in" });
    expect(document.cookie).not.toContain("cherami_auto_sign_in");
  });
});
