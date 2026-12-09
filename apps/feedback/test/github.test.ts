// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The GitHub sign-in route end to end, with GitHub stubbed: fetch is injected, so nothing leaves the test.
import { beforeEach, describe, expect, it, vi } from "vitest";
import config from "../cherami.config";
import { CALLBACK_PATH, githubSignIn, OAUTH_COOKIE, SIGN_IN_PATH, USER_COOKIE, type GitHubEnv } from "../src/github";

const BOARD = "https://feedback.cher-ami.workers.dev";
const SECRET = "a-test-secret-that-is-at-least-32-bytes-long";
const STATE = "tab-state-123";
const RETURN_TO = `${BOARD}/posts/7?cherami_state=${STATE}`;
const SIGN_IN = `${BOARD}${SIGN_IN_PATH}?return_to=${encodeURIComponent(RETURN_TO)}`;
const BOARD_HTML = `<html><head><link rel="stylesheet" crossorigin href="./assets/index-abc123.css"></head></html>`;

const env: GitHubEnv = {
  ASSETS: { fetch: async () => new Response(BOARD_HTML) },
  CHERAMI_SECRET: SECRET,
  GITHUB_CLIENT_ID: "client-id",
  GITHUB_CLIENT_SECRET: "client-secret",
};

type Stub = (request: Request) => Response | Promise<Response>;
let github: { token: Stub; user: Stub };
let calls: Array<ReturnType<Request["clone"]>>;
let clock: number;

const stubFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  calls.push(request.clone());
  const url = new URL(request.url);
  if (url.href === "https://github.com/login/oauth/access_token") return github.token(request);
  if (url.href === "https://api.github.com/user") return github.user(request);
  throw new Error(`unexpected fetch: ${url.href}`);
};

const route = () => githubSignIn({ config, fetch: stubFetch as typeof fetch, now: () => clock });

beforeEach(() => {
  calls = [];
  clock = 1_800_000_000;
  github = {
    token: () => Response.json({ access_token: "gho_test", token_type: "bearer", scope: "" }),
    user: () => Response.json({ id: 25625745, login: "howarewoo", name: "Someone" }),
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function get(url: string, cookies: Record<string, string> = {}, method = "GET") {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  const response = await route()(new Request(url, { method, headers: cookie ? { cookie } : {} }), env);
  if (!response) throw new Error(`no route for ${url}`);
  return response;
}

/** The cookies a response sets, by name, with their attributes. */
function setCookies(response: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const line of response.headers.getSetCookie()) cookies[line.slice(0, line.indexOf("="))] = line;
  return cookies;
}
const cookieValue = (line: string | undefined) => line?.slice(line.indexOf("=") + 1).split(";")[0] ?? "";

/** Starts a sign-in: the redirect to GitHub and the state cookie. */
async function start() {
  const response = await get(SIGN_IN);
  expect(response.status).toBe(302);
  const authorize = new URL(response.headers.get("location")!);
  return { response, authorize, oauth: cookieValue(setCookies(response)[OAUTH_COOKIE]) };
}

/** GitHub sends the person back to the callback. */
const callback = (query: Record<string, string>, oauth: string | null) =>
  get(`${BOARD}${CALLBACK_PATH}?${new URLSearchParams(query)}`, oauth === null ? {} : { [OAUTH_COOKIE]: oauth });

async function hmacValid(token: string) {
  const [header, payload, signature] = token.split(".");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(atob(signature!.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(`${header}.${payload}`));
}
const claims = (token: string) =>
  JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;

describe("sign-in with GitHub", () => {
  it("goes to GitHub with PKCE and no scopes, then back to the board with a token for the GitHub user", async () => {
    const { authorize, oauth } = await start();
    expect(`${authorize.origin}${authorize.pathname}`).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(authorize.searchParams)).toEqual({
      client_id: "client-id",
      redirect_uri: `${BOARD}/auth/github/callback`,
      state: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
    });

    const back = await callback({ code: "the-code", state: authorize.searchParams.get("state")! }, oauth);
    expect(back.status).toBe(303);
    expect(back.headers.get("location")).toBe(SIGN_IN);
    expect(back.headers.get("referrer-policy")).toBe("no-referrer");
    expect(back.headers.get("cache-control")).toBe("no-store");

    // The token request carries the code, the secret and the PKCE verifier that matches the challenge.
    const [tokenCall, userCall] = calls;
    const form = new URLSearchParams(await tokenCall!.text());
    expect(tokenCall!.method).toBe("POST");
    expect(tokenCall!.headers.get("accept")).toBe("application/json");
    expect(Object.fromEntries(form)).toEqual({
      client_id: "client-id",
      client_secret: "client-secret",
      code: "the-code",
      redirect_uri: `${BOARD}/auth/github/callback`,
      code_verifier: expect.any(String),
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier")!));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(challenge).toBe(authorize.searchParams.get("code_challenge"));
    expect(userCall!.headers.get("authorization")).toBe("Bearer gho_test");
    expect(userCall!.headers.get("user-agent")).toBe("cherami-feedback");
    expect(userCall!.headers.get("x-github-api-version")).toBe("2022-11-28");

    // Back on the sign-in route with the GitHub user's cookie: a token, and the cookie is cleared.
    const user = cookieValue(setCookies(back)[USER_COOKIE]);
    const done = await get(SIGN_IN, { [USER_COOKIE]: user });
    expect(done.status).toBe(303);
    const location = new URL(done.headers.get("location")!);
    expect(`${location.origin}${location.pathname}${location.search}`).toBe(RETURN_TO);
    const token = new URLSearchParams(location.hash.slice(1)).get("token")!;
    expect(await hmacValid(token)).toBe(true);
    expect(claims(token)).toMatchObject({ sub: "25625745", name: "howarewoo", aud: BOARD, nonce: STATE });
    expect(setCookies(done)[USER_COOKIE]).toBe(`${USER_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });

  it("sets both cookies HttpOnly, Secure, SameSite=Lax and host-only, and clears the state cookie on the callback", async () => {
    const { response, authorize, oauth } = await start();
    expect(setCookies(response)[OAUTH_COOKIE]).toMatch(
      new RegExp(`^${OAUTH_COOKIE}=[\\w-]+\\.[\\w-]+; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax$`),
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    const back = await callback({ code: "c", state: authorize.searchParams.get("state")! }, oauth);
    const cookies = setCookies(back);
    expect(cookies[OAUTH_COOKIE]).toBe(`${OAUTH_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`);
    expect(cookies[USER_COOKIE]).toMatch(
      new RegExp(`^${USER_COOKIE}=[\\w-]+\\.[\\w-]+; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax$`),
    );
  });

  it("refuses a return_to that isn't on the board", async () => {
    for (const returnTo of [`https://evil.example/?cherami_state=${STATE}`, `${BOARD}/`]) {
      const response = await get(`${BOARD}${SIGN_IN_PATH}?return_to=${encodeURIComponent(returnTo)}`);
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("answers prompt=none from someone signed out with login_required, without going to GitHub", async () => {
    const response = await get(`${SIGN_IN}&prompt=none`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${RETURN_TO}#error=login_required`);
    expect(setCookies(response)[OAUTH_COOKIE]).toBeUndefined();
  });

  it("sends someone who cancels at GitHub back to the board, with no token", async () => {
    const { authorize, oauth } = await start();
    const response = await callback({ error: "access_denied", state: authorize.searchParams.get("state")! }, oauth);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(RETURN_TO);
    expect(calls).toHaveLength(0);
  });

  const forge = (oauth: string) => {
    const [body, signature] = oauth.split(".");
    const payload = JSON.parse(atob(body!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    const forged = btoa(JSON.stringify({ ...payload, returnHere: "https://evil.example/" }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return `${forged}.${signature}`;
  };

  // Each case gets the started sign-in's state and cookie, and answers GitHub's callback.
  it.each<[string, (state: string, oauth: string) => Promise<Response>]>([
    ["a state that doesn't match the cookie", (_, oauth) => callback({ code: "c", state: "someone-else" }, oauth)],
    ["a missing cookie", (state) => callback({ code: "c", state }, null)],
    [
      "an expired cookie",
      (state, oauth) => {
        clock += 601;
        return callback({ code: "c", state }, oauth);
      },
    ],
    ["a tampered cookie", (state, oauth) => callback({ code: "c", state }, forge(oauth))],
    [
      "a GitHub user cookie offered as the state cookie",
      async (state, oauth) => {
        const back = await callback({ code: "c", state }, oauth);
        calls = [];
        return callback({ code: "c", state }, cookieValue(setCookies(back)[USER_COOKIE]));
      },
    ],
    ["a callback with no code", (state, oauth) => callback({ state }, oauth)],
  ])("answers 400, That sign-in expired, for %s", async (_, answer) => {
    const { authorize, oauth } = await start();
    const response = await answer(authorize.searchParams.get("state")!, oauth);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(setCookies(response)[USER_COOKIE]).toBeUndefined();
    const html = await response.text();
    expect(html).toContain("<h1>That sign-in expired</h1>");
    expect(html).toContain(`<a href="${BOARD}/">Back to the board</a>`);
    expect(html).toContain(`<link rel="stylesheet" href="/assets/index-abc123.css" />`);
    expect(html).toContain(`<meta name="robots" content="noindex" />`);
    expect(calls).toHaveLength(0);
  });

  it.each<[string, () => void]>([
    [
      "the token endpoint answers with an error",
      () => (github.token = () => Response.json({ error: "bad_verification_code" })),
    ],
    ["the token endpoint is down", () => (github.token = () => new Response("Bad gateway", { status: 502 }))],
    ["/user fails", () => (github.user = () => Response.json({ message: "Bad credentials" }, { status: 401 }))],
    ["/user has no numeric id", () => (github.user = () => Response.json({ id: "25625745", login: "howarewoo" }))],
    [
      "the network fails",
      () =>
        (github.user = () => {
          throw new TypeError("fetch failed");
        }),
    ],
    ["GitHub answers the sign-in with an error", () => {}],
  ])("answers 502, Couldn't sign you in with GitHub right now, when %s", async (name, breakGitHub) => {
    breakGitHub();
    const { authorize, oauth } = await start();
    const state = authorize.searchParams.get("state")!;
    const query = name.startsWith("GitHub answers") ? { error: "application_suspended", state } : { code: "c", state };
    const response = await callback(query, oauth);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(setCookies(response)[USER_COOKIE]).toBeUndefined();
    expect(await response.text()).toContain("<h1>Couldn’t sign you in with GitHub right now</h1>");
  });

  it("ignores a tampered or expired GitHub user cookie and goes to GitHub again", async () => {
    const { authorize, oauth } = await start();
    const back = await callback({ code: "c", state: authorize.searchParams.get("state")! }, oauth);
    const user = cookieValue(setCookies(back)[USER_COOKIE]);
    clock += 61;
    const late = await get(SIGN_IN, { [USER_COOKIE]: user });
    expect(new URL(late.headers.get("location")!).origin).toBe("https://github.com");
    clock -= 61;
    const forged = await get(SIGN_IN, { [USER_COOKIE]: `${user.split(".")[0]}.AAAA` });
    expect(new URL(forged.headers.get("location")!).origin).toBe("https://github.com");
  });

  it("allows only GET and HEAD", async () => {
    for (const path of [SIGN_IN, `${BOARD}${CALLBACK_PATH}`]) {
      const response = await get(path, {}, "POST");
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it("answers 500 and names the missing secret when the Worker isn't set up", async () => {
    const response = await route()(new Request(SIGN_IN), { ...env, GITHUB_CLIENT_SECRET: "" });
    expect(response!.status).toBe(500);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("GITHUB_CLIENT_SECRET isn't set"));
  });

  it("leaves every other path to the board", async () => {
    for (const path of ["/", "/auth", "/auth/github/other", "/api/posts"]) {
      expect(await route()(new Request(`${BOARD}${path}`), env)).toBeNull();
    }
  });
});
