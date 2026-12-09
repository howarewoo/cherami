// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// In this repository only: what the example hosts' smoke tests share to run one board at two
// locations, changing only its `url` and its route: its own host, and a path of an existing site.
// At a path, nothing may reach the root of the host. `strayUrls` reads a page for root URLs, and
// `crawl` loads the board in headless Chrome through a proxy that records every request it makes.
// `checkAutoSignIn` loads it at its real https address, beside a stand-in Lantern, for the
// automatic sign-in round trip.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as forward, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The two locations every smoke test runs the board at. */
export const LOCATIONS = ["https://feedback.example.test", "https://example.test/feedback"] as const;

/** The location's origin and base path ("" at the root of a host), as the board reads its `url`. */
export function parseUrl(url: string) {
  const { origin, pathname } = new URL(url);
  return { url, origin, basePath: pathname.replace(/\/+$/, "") };
}

/** The URLs in a page's src and href attributes that start at the root of the host but aren't under the board. */
export function strayUrls(html: string, basePath: string): string[] {
  const urls = [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((match) => match[1]!);
  return urls.filter((url) => !/^[a-z]+:|^#/i.test(url) && !url.startsWith(`${basePath}/`));
}

function chrome(): string {
  const found = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((path) => path && existsSync(path));
  if (!found) throw new Error("smoke: no Chrome to load the board in; set CHROME_PATH");
  return found;
}

/**
 * Loads `path` from `upstream` (http://localhost:<port>) in headless Chrome, through a proxy that
 * records the path of every request the page makes: the page, its files, its API calls and its
 * images. Resolves to those paths and the rendered page.
 */
export async function crawl(upstream: string, path: string): Promise<{ paths: string[]; dom: string }> {
  const target = new URL(upstream);
  const paths: string[] = [];
  const proxy = createServer((req, res) => {
    paths.push(new URL(req.url ?? "/", "http://proxy").pathname);
    const out = forward(
      { host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    out.on("error", () => res.writeHead(502).end());
    req.pipe(out);
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  const profile = mkdtempSync(join(tmpdir(), "cherami-smoke-chrome-"));
  try {
    const { port } = proxy.address() as AddressInfo;
    // Asynchronously: the proxy answering Chrome runs in this process.
    const dom = await run(chrome(), [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profile}`,
      "--virtual-time-budget=15000",
      "--dump-dom",
      `http://127.0.0.1:${port}${path}`,
    ]);
    return { paths, dom };
  } finally {
    proxy.close();
    proxy.closeAllConnections();
    rmSync(profile, { recursive: true, force: true });
  }
}

/** Headless Chrome dumping the page it ends on, with a new profile, so a new browser session. */
async function dumpDom(url: string, flags: string[] = []): Promise<string> {
  const profile = mkdtempSync(join(tmpdir(), "cherami-smoke-chrome-"));
  try {
    return await run(chrome(), [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profile}`,
      "--virtual-time-budget=15000",
      ...flags,
      "--dump-dom",
      url,
    ]);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

/** Forwards a request to `upstream` (http://host:port), keeping its path, and pipes the answer back. */
function forwardTo(upstream: string, req: IncomingMessage, res: ServerResponse) {
  const target = new URL(upstream);
  const out = forward(
    {
      host: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      // The host as the server knows it, as a reverse proxy sends it (wrangler dev reads it).
      headers: { ...req.headers, host: target.host },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  out.on("error", () => res.writeHead(502).end());
  req.pipe(out);
}

/** A request one of the checkAutoSignIn page loads made: its host, method, path with query, and cookies. */
export interface Seen {
  host: string;
  method: string;
  path: string;
  cookie: string;
}

/** The stand-in Lantern for the browser: its sign-in route, as signInHandler, given who's signed in. */
export type LanternSignIn = (request: Request) => Promise<Response>;

/**
 * Loads `url` in headless Chrome at its real https address: the board's host and Lantern's resolve to
 * a local TLS server with a throwaway certificate. Board requests go to `upstream`; Lantern's go to
 * `lantern`, with Lantern's session cookie for `signedInAs`, or are cut off when `lantern` is
 * "down". Resolves to the requests made and the page Chrome ended on.
 */
async function crawlAt(
  upstream: string,
  url: string,
  options: { lanternOrigin: string; lantern: LanternSignIn | "down"; signedInAs: string | null },
): Promise<{ seen: Seen[]; dom: string }> {
  const dir = mkdtempSync(join(tmpdir(), "cherami-smoke-tls-"));
  const made = spawnSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=example.test"].concat([
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
    ]),
    { stdio: "ignore" },
  );
  if (made.status !== 0) throw new Error("smoke: openssl couldn't make a certificate");
  const lanternHost = new URL(options.lanternOrigin).host;
  const seen: Seen[] = [];
  const server = createHttpsServer(
    { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) },
    (req, res) => {
      const host = req.headers.host ?? "";
      seen.push({ host, method: req.method ?? "GET", path: req.url ?? "/", cookie: req.headers.cookie ?? "" });
      if (host !== lanternHost) return forwardTo(upstream, req, res);
      if (options.lantern === "down") return req.socket.destroy();
      const cookie = options.signedInAs ? `lantern_user=${options.signedInAs}` : "";
      const request = new Request(new URL(req.url ?? "/", options.lanternOrigin), {
        method: req.method ?? "GET",
        headers: cookie ? { cookie } : {},
      });
      void options.lantern(request).then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      });
    },
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as AddressInfo;
    const hosts = [...new Set([new URL(url).hostname, new URL(options.lanternOrigin).hostname])];
    const rules = hosts.map((host) => `MAP ${host}:443 127.0.0.1:${port}`).join(", ");
    const dom = await dumpDom(url, [`--host-resolver-rules=${rules}`, "--ignore-certificate-errors"]);
    return { seen, dom };
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Automatic sign-in in a browser, for a board at `boardUrl` served by `upstream`, whose
 * `host.signInUrl` is `${lanternOrigin}/sign-in?return_to={returnTo}`. `deepLink` is a page under
 * the board (path and query) that renders `expect`. With `on`, each case is a new browser session:
 * signed in to Lantern, the page lands signed in on the same page after one redirect; signed out,
 * it shows the board signed out, never Lantern's login, and marks the session so a reload doesn't
 * go again; with Lantern down, or with a forged "not signed in", or with no JavaScript, it goes
 * nowhere. With `on` false, the board never asks Lantern anything.
 */
export async function checkAutoSignIn(
  check: (condition: unknown, message: string) => void,
  options: {
    upstream: string;
    boardUrl: string;
    lanternOrigin: string;
    lantern: LanternSignIn;
    deepLink: string;
    expect: string;
    on: boolean;
  },
) {
  const { upstream, boardUrl, lanternOrigin, lantern, deepLink, expect } = options;
  const { origin, basePath } = parseUrl(boardUrl);
  const page = `${origin}${deepLink}`;
  const load = (signedInAs: string | null, extra: { url?: string; down?: boolean } = {}) =>
    crawlAt(upstream, extra.url ?? page, { lanternOrigin, lantern: extra.down ? "down" : lantern, signedInAs });
  const lanternHost = new URL(lanternOrigin).host;
  const signIns = (seen: Seen[]) => seen.filter((r) => r.host === lanternHost && r.method === "GET");
  const signedInDom = (dom: string) => dom.includes("Account: Maya R.");
  const signInLink = (dom: string) => dom.includes('data-ca="sign-in-link"');
  const tried = basePath ? "__Secure-cherami_auto_sign_in=1" : "__Host-cherami_auto_sign_in=1";

  if (!options.on) {
    const { seen, dom } = await load("maya");
    check(
      dom.includes(expect) && signInLink(dom) && !seen.some((r) => r.host === lanternHost),
      `with host.autoSignIn off, the board at ${boardUrl} shows signed out and asks Lantern nothing`,
    );
    return;
  }

  const signedIn = await load("maya");
  const asked = signIns(signedIn.seen);
  const back = signedIn.seen.filter(
    (r) => r.host !== lanternHost && r.method === "GET" && r.path.includes("cherami_state="),
  );
  check(
    asked.length === 1 && new URL(asked[0]!.path, lanternOrigin).searchParams.get("prompt") === "none",
    `signed in to Lantern, opening ${deepLink} asks Lantern once, marked don't prompt`,
  );
  const returned = back.length === 1 ? new URL(back[0]!.path, origin) : null;
  returned?.searchParams.delete("cherami_state");
  check(
    returned !== null && `${returned.pathname}${returned.search}` === deepLink,
    `Lantern sends them back to ${deepLink}, path and query kept`,
  );
  check(
    signedInDom(signedIn.dom) &&
      signedIn.dom.includes(expect) &&
      !signedIn.seen.some((r) => r.path.startsWith("/login")),
    `they land signed in as Maya R. on that page, with no login screen`,
  );

  const signedOut = await load(null);
  const afterReturn = signedOut.seen.filter((r) => r.host !== lanternHost && r.path.includes("/api/"));
  check(
    signIns(signedOut.seen).length === 1 && signInLink(signedOut.dom) && !signedInDom(signedOut.dom),
    "signed out of Lantern, the board asks once and shows itself signed out",
  );
  check(
    !signedOut.seen.some((r) => r.path.startsWith("/login")) && !signedOut.dom.includes("Lantern (dev stand-in)"),
    "and never shows Lantern's login screen",
  );
  check(
    afterReturn.length > 0 && afterReturn.at(-1)!.cookie.includes(tried),
    `the browser session is marked (${tried.split("=")[0]}), so a reload doesn't go again`,
  );

  const down = await load("maya", { down: true });
  check(
    signIns(down.seen).length === 0 && down.dom.includes(expect) && signInLink(down.dom),
    "with Lantern unreachable, the board still loads for reading, signed out with Sign in",
  );

  const forgedUrl = `${page}${deepLink.includes("?") ? "&" : "?"}cherami_state=forged#error=login_required`;
  const forged = await load("maya", { url: forgedUrl });
  check(
    signIns(forged.seen).length === 0 && forged.dom.includes(expect) && signInLink(forged.dom),
    "a forged not signed in only stops the attempt: no redirect, the board signed out",
  );

  // A visitor or crawler without JavaScript: the server never redirects; only the page's script does.
  const plain = await fetch(`${upstream}${deepLink}`, { redirect: "manual", headers: { accept: "text/html" } });
  check(
    plain.status === 200 && plain.headers.get("location") === null && (await plain.text()).includes('id="root"'),
    "without JavaScript, the board's page is served as it is, with no redirect",
  );
}

/** What `checkLaunch` needs from the smoke test's own `cherami/host`. */
export interface HostHelpers {
  createLaunchUrl(options: {
    boardUrl: string;
    user: { id: string; name: string };
    secret: string;
    path?: string;
  }): Promise<string>;
  mintHandoffToken(options: {
    boardUrl: string;
    user: { id: string; name: string };
    secret: string;
    state: string;
  }): Promise<string>;
}

/**
 * A launch link (`createLaunchUrl`) in a browser, for the board at `boardUrl` served by `upstream`:
 * it opens `deepLink` (a page under the board that renders `expect`) signed in as Maya R. with the
 * banner, without asking Lantern anything even with automatic sign-in on; opened again, it shows
 * "Please sign in again". A path off the board opens the board's home. With `api`, over the API: a
 * launch token isn't a handoff token and the reverse, and a token for another board (another host,
 * or a sibling path) is refused. (Once per board is enough, and token exchanges are rate limited.)
 */
export async function checkLaunch(
  check: (condition: unknown, message: string) => void,
  options: {
    upstream: string;
    boardUrl: string;
    secret: string;
    host: HostHelpers;
    lanternOrigin: string;
    lantern: LanternSignIn;
    deepLink: string;
    expect: string;
    api: boolean;
  },
) {
  const { upstream, boardUrl, secret, host, lanternOrigin, lantern, deepLink, expect } = options;
  const { origin, basePath } = parseUrl(boardUrl);
  const maya = { id: "lantern-maya", name: "Maya R." };
  const launchUrl = (path: string, board = boardUrl) =>
    host.createLaunchUrl({ boardUrl: board, user: maya, secret, path });
  const pageOf = (url: string) => url.slice(0, url.indexOf("#"));
  const tokenOf = (url: string) => url.slice(url.indexOf("#launch=") + "#launch=".length);
  const lanternHost = new URL(lanternOrigin).host;

  const page = deepLink.slice(basePath.length);
  const url = await launchUrl(page);
  check(pageOf(url) === `${origin}${deepLink}`, `createLaunchUrl links to ${deepLink} with the token in the fragment`);
  const opened = await crawlAt(upstream, url, { lanternOrigin, lantern, signedInAs: "maya" });
  const banner = (dom: string) => dom.includes('data-ca="launch-banner"');
  check(
    banner(opened.dom) &&
      opened.dom.includes('<b class="ca-launch-name">Maya R.</b> Not you?') &&
      opened.dom.includes("Account: Maya R.") &&
      opened.dom.includes(expect),
    `the launch link opens ${deepLink} signed in as Maya R., with "Signed in as Maya R. Not you? Sign out"`,
  );
  const exchanged = opened.seen.filter((r) => r.method === "POST" && r.path === `${basePath}/api/session/launch`);
  check(exchanged.length === 1, `the page posts the token to ${basePath}/api/session/launch once`);
  check(
    !opened.seen.some((r) => r.host === lanternHost) && !opened.seen.some((r) => r.path.includes(tokenOf(url))),
    "no request carries the token in its URL, and the board asks Lantern nothing on that load",
  );
  const again = await crawlAt(upstream, url, { lanternOrigin, lantern, signedInAs: null });
  check(
    again.dom.includes("Please sign in again") && !banner(again.dom) && again.dom.includes(expect),
    'the same link opened again shows "Please sign in again", and the page still reads',
  );
  for (const path of [
    "//evil.example/x",
    "/\\evil.example",
    "/%2F%2Fevil.example",
    "/../other",
    "https://evil.example/",
  ]) {
    check(pageOf(await launchUrl(path)) === `${boardUrl}/`, `a launch path of ${path} opens the board's home`);
  }

  if (!options.api) return;
  const api = (path: string, body: unknown) =>
    fetch(`${upstream}${basePath}${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const asHandoff = await api("/api/session", { token: tokenOf(await launchUrl("/")), state: "s1" });
  check(asHandoff.status === 401, "a launch token sent as a handoff token is refused");
  const handoff = await host.mintHandoffToken({ boardUrl, user: maya, secret, state: "s1" });
  check(
    (await api("/api/session/launch", { token: handoff })).status === 401,
    "a handoff token sent as a launch token is refused",
  );
  const elsewhere = basePath ? `${origin}${basePath}x` : LOCATIONS.find((location) => location !== boardUrl)!;
  const misdirected = await api("/api/session/launch", { token: tokenOf(await launchUrl("/", elsewhere)) });
  check(misdirected.status === 401, `a launch token for ${elsewhere} is refused`);
}

/** Runs a command to its end, resolving to what it printed. */
function run(command: string, args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("error", fail);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) done(out);
      else fail(new Error(`smoke: Chrome exited with ${code}: ${err.slice(-2000)}`));
    });
  });
}

/** Whether a page path is the board's: its base path or under it. */
export const onBoard = (path: string, basePath: string) =>
  basePath === "" || path === basePath || path.startsWith(`${basePath}/`);

/** Checks a board's first page in a browser: it renders `expect`, and asks nothing outside the board. */
export async function checkInBrowser(
  check: (condition: unknown, message: string) => void,
  upstream: string,
  basePath: string,
  expect: string,
) {
  const { paths, dom } = await crawl(upstream, `${basePath}/`);
  check(dom.includes(expect), `the board renders in Chrome at ${basePath}/ and lists "${expect}"`);
  check(
    paths.some((path) => path.startsWith(`${basePath}/assets/`)) && paths.some((path) => path.includes("/api/posts")),
    `Chrome loaded its files and its API under ${basePath}/ (${paths.length} requests)`,
  );
  const stray = paths.filter((path) => !onBoard(path, basePath));
  check(stray.length === 0, `no request left the board's path${stray.length ? `: ${stray.join(", ")}` : ""}`);
}
