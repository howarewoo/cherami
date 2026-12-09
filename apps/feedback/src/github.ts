// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// Sign-in with GitHub, the board's sign-in route (host.signInUrl), in the board's own Worker.
//
//   GET /auth/github?return_to=…  signInHandler from cherami/host. Someone signed out goes to GitHub
//                                 (OAuth with PKCE, no scopes); someone just back from GitHub gets a
//                                 handoff token and goes back to the board.
//   GET /auth/github/callback     GitHub sends people back here. It checks the state, swaps the code
//                                 for a token, reads {id, login} from /user, and sends them back to
//                                 /auth/github with a 60-second signed cookie holding just those two.
//
// The GitHub token is used once and never stored. Both cookies are signed with keys derived from
// CHERAMI_SECRET, so the route needs no secret of its own beyond the OAuth app's.
import { signInHandler, type HostUser } from "cherami/host";
import type { CheramiConfig } from "cherami/config";

export const SIGN_IN_PATH = "/auth/github";
export const CALLBACK_PATH = "/auth/github/callback";

/** The OAuth state and PKCE verifier, between the redirect to GitHub and the callback. */
export const OAUTH_COOKIE = "__Host-cherami_oauth";
/** The GitHub user, between the callback and the sign-in route. */
export const USER_COOKIE = "__Host-cherami_github";
const OAUTH_LIFETIME = 600;
const USER_LIFETIME = 60;
const TIMEOUT = 10_000;
const USER_AGENT = "cherami-feedback";

export interface GitHubEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CHERAMI_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

export interface GitHubOptions {
  /** The board's config: its url, name, label and brand files. */
  config: CheramiConfig;
  /** Where GitHub's pages and API are. Only tests and local dev change them. */
  github?: { web: string; api: string };
  fetch?: typeof fetch;
  /** Seconds since the epoch. */
  now?: () => number;
}

const GITHUB = { web: "https://github.com", api: "https://api.github.com" };
const NO_STORE = { "cache-control": "no-store" };
const encoder = new TextEncoder();

/** The sign-in route and its callback, or null for any other path. */
export function githubSignIn(options: GitHubOptions) {
  const { config } = options;
  const boardUrl = config.url!;
  const github = options.github ?? GITHUB;
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const callbackUrl = `${boardUrl}${CALLBACK_PATH}`;

  async function signInRoute(request: Request, env: GitHubEnv, secret: string): Promise<Response> {
    const cookie = readCookie(request, USER_COOKIE);
    const user = cookie ? await open<{ id: string; name: string }>(secret, "user", cookie, now()) : null;
    const handler = signInHandler({
      boardUrl,
      secret,
      getUser: (): HostUser | null => (user && typeof user.id === "string" ? { id: user.id, name: user.name } : null),
      signIn: async () => {
        const state = randomToken();
        const verifier = randomToken();
        const authorize = new URL(`${github.web}/login/oauth/authorize`);
        authorize.search = new URLSearchParams({
          client_id: env.GITHUB_CLIENT_ID!,
          redirect_uri: callbackUrl,
          state,
          code_challenge: base64url(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))),
          code_challenge_method: "S256",
        }).toString();
        const sealed = await seal(secret, "oauth", {
          state,
          verifier,
          returnHere: request.url,
          exp: now() + OAUTH_LIFETIME,
        });
        const headers = new Headers({ location: authorize.href, ...NO_STORE });
        headers.append("set-cookie", setCookie(OAUTH_COOKIE, sealed, OAUTH_LIFETIME));
        return new Response(null, { status: 302, headers });
      },
    });
    const response = await handler(request);
    // The GitHub user is good for one sign-in.
    if (cookie) response.headers.append("set-cookie", clearCookie(USER_COOKIE));
    return response;
  }

  async function callbackRoute(request: Request, env: GitHubEnv, secret: string): Promise<Response> {
    const headers = new Headers({ "referrer-policy": "no-referrer", ...NO_STORE });
    headers.append("set-cookie", clearCookie(OAUTH_COOKIE));
    const page = (kind: "expired" | "failed", status: number) => errorPage(request, env, config, kind, status, headers);
    const url = new URL(request.url);
    const cookie = readCookie(request, OAUTH_COOKIE);
    const oauth = cookie
      ? await open<{ state: string; verifier: string; returnHere: string }>(secret, "oauth", cookie, now())
      : null;
    if (!oauth || !sameText(url.searchParams.get("state") ?? "", oauth.state)) return page("expired", 400);

    const error = url.searchParams.get("error");
    if (error === "access_denied") {
      // Cancelled at GitHub: back to the board, which shows itself signed out.
      headers.set("location", new URL(oauth.returnHere).searchParams.get("return_to")!);
      return new Response(null, { status: 303, headers });
    }
    if (error) {
      console.error(`cherami-feedback: GitHub answered the sign-in with ${error}`);
      return page("failed", 502);
    }
    const code = url.searchParams.get("code");
    if (!code) return page("expired", 400);

    const user = await githubUser(code, oauth.verifier, env).catch((problem: unknown) => {
      console.error(`cherami-feedback: GitHub sign-in failed: ${(problem as Error).message}`);
      return null;
    });
    if (!user) return page("failed", 502);
    headers.append(
      "set-cookie",
      setCookie(USER_COOKIE, await seal(secret, "user", { ...user, exp: now() + USER_LIFETIME }), USER_LIFETIME),
    );
    headers.set("location", oauth.returnHere);
    return new Response(null, { status: 303, headers });
  }

  /** Swaps the code for a token, then reads the person's ID and login with it. */
  async function githubUser(code: string, verifier: string, env: GitHubEnv): Promise<{ id: string; name: string }> {
    const tokenResponse = await fetcher(`${github.web}/login/oauth/access_token`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
        "user-agent": USER_AGENT,
      },
      body: new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID!,
        client_secret: env.GITHUB_CLIENT_SECRET!,
        code,
        redirect_uri: callbackUrl,
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const token = (await tokenResponse.json().catch(() => null)) as { access_token?: unknown; error?: unknown } | null;
    if (!tokenResponse.ok || typeof token?.access_token !== "string") {
      throw new Error(`the token endpoint answered ${tokenResponse.status} ${String(token?.error ?? "")}`.trim());
    }
    const userResponse = await fetcher(`${github.api}/user`, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token.access_token}`,
        "user-agent": USER_AGENT,
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const user = (await userResponse.json().catch(() => null)) as { id?: unknown; login?: unknown } | null;
    if (!userResponse.ok || !Number.isSafeInteger(user?.id) || typeof user?.login !== "string" || !user.login) {
      throw new Error(`/user answered ${userResponse.status}`);
    }
    return { id: String(user.id), name: user.login };
  }

  return async function route(request: Request, env: GitHubEnv): Promise<Response | null> {
    const { pathname } = new URL(request.url);
    if (pathname !== SIGN_IN_PATH && pathname !== CALLBACK_PATH) return null;
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD", ...NO_STORE } });
    }
    const missing = (["CHERAMI_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"] as const).filter(
      (name) => !env[name],
    );
    if (missing.length > 0) {
      console.error(`cherami-feedback: ${missing.join(", ")} isn't set; add it as a Worker secret`);
      return errorPage(request, env, config, "failed", 500, new Headers(NO_STORE));
    }
    const secret = env.CHERAMI_SECRET!;
    return pathname === SIGN_IN_PATH ? signInRoute(request, env, secret) : callbackRoute(request, env, secret);
  };
}

// Cookies: a base64url JSON payload and its HMAC-SHA256, with a key derived from CHERAMI_SECRET for
// each kind of cookie, so one can't stand in for the other.

const keys = new Map<string, Promise<CryptoKey>>();

function cookieKey(secret: string, kind: string): Promise<CryptoKey> {
  const id = `${kind}\n${secret}`;
  let key = keys.get(id);
  if (!key) {
    key = (async () => {
      const base = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const derived = await crypto.subtle.sign("HMAC", base, encoder.encode(`cherami-feedback github ${kind} cookie`));
      return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    })();
    keys.set(id, key);
  }
  return key;
}

async function seal(secret: string, kind: string, payload: { exp: number } & Record<string, unknown>): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", await cookieKey(secret, kind), encoder.encode(body));
  return `${body}.${base64url(signature)}`;
}

/** The payload of a cookie this route signed, or null when it's tampered with, malformed or expired. */
async function open<T>(secret: string, kind: string, value: string, now: number): Promise<T | null> {
  const [body, signature, extra] = value.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const bytes = fromBase64url(signature);
  if (!bytes) return null;
  const valid = await crypto.subtle.verify("HMAC", await cookieKey(secret, kind), bytes, encoder.encode(body));
  if (!valid) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body)!)) as { exp?: unknown };
    return typeof payload.exp === "number" && payload.exp > now ? (payload as T) : null;
  } catch {
    return null;
  }
}

const setCookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
const clearCookie = (name: string) => setCookie(name, "", 0);

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=") || null;
  }
  return null;
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Compares two strings in time that doesn't depend on where they differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

// The two error pages: the board's header and its not-found layout, styled by the board's own CSS.

const PAGES = {
  expired: {
    title: "Sign-in expired",
    heading: "That sign-in expired",
    body: "Go back to the board and sign in again.",
  },
  failed: {
    title: "Couldn’t sign in",
    heading: "Couldn’t sign you in with GitHub right now",
    body: "You can keep reading the board. Try signing in again in a moment.",
  },
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const brand = (path: string) => `/brand/${path.split("/").pop()}`;

/** The board's stylesheet, named in its index.html (the build gives it a hashed name). */
async function boardStylesheet(request: Request, env: GitHubEnv): Promise<string | null> {
  try {
    const response = await env.ASSETS.fetch(new Request(new URL("/", request.url)));
    const href = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\.(\/assets\/[^"]+\.css)"/.exec(
      await response.text(),
    )?.[1];
    return href ?? null;
  } catch {
    return null;
  }
}

async function errorPage(
  request: Request,
  env: GitHubEnv,
  config: CheramiConfig,
  kind: keyof typeof PAGES,
  status: number,
  headers: Headers,
): Promise<Response> {
  const text = PAGES[kind];
  const board = `${config.url}/`;
  const stylesheet = await boardStylesheet(request, env);
  const site = [config.name, config.label].filter(Boolean).join(" ");
  const logo = config.logo
    ? [
        "<picture>",
        config.logo.srcDark
          ? `<source media="(prefers-color-scheme: dark)" srcset="${escapeHtml(brand(config.logo.srcDark))}" />`
          : "",
        `<img data-ca="logo" src="${escapeHtml(brand(config.logo.src))}" alt="" />`,
        "</picture>",
      ].join("")
    : "";
  const html = `<!doctype html>
<html lang="en" data-ca-scheme="system">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(`${text.title}, ${site}`)}</title>
    ${config.favicon ? `<link rel="icon" href="${escapeHtml(brand(config.favicon))}" />` : ""}
    ${stylesheet ? `<link rel="stylesheet" href="${escapeHtml(stylesheet)}" />` : ""}
    ${config.theme ? `<link rel="stylesheet" href="${escapeHtml(brand(config.theme))}" />` : ""}
  </head>
  <body>
    <div id="root">
      <header data-ca="header">
        <div class="ca-bar">
          <a data-ca="brand" href="${escapeHtml(board)}">
            ${logo}
            <span data-ca="brand-name">${escapeHtml(config.name)}</span>
            ${config.label ? `<span data-ca="brand-label">${escapeHtml(config.label)}</span>` : ""}
          </a>
        </div>
      </header>
      <main id="main" data-ca="main" tabindex="-1">
        <div class="ca-page">
          <div data-ca="not-found">
            <h1>${escapeHtml(text.heading)}</h1>
            <p>${escapeHtml(text.body)}</p>
            <p><a href="${escapeHtml(board)}">Back to the board</a></p>
          </div>
        </div>
      </main>
    </div>
  </body>
</html>
`;
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(request.method === "HEAD" ? null : html, { status, headers });
}
