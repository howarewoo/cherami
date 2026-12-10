// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The Workers smoke test: the demo board (apps/app, this folder's config) built and run in workerd
// by `wrangler dev`, with a local D1 database and R2 bucket. No Cloudflare account or login:
//   pnpm --filter cherami-demo-host smoke
// It runs the same board twice, changing only its `url` (BOARD_URL, read by cherami.config.ts) and
// the route that would send it requests: at its own host, https://feedback.example.test (a Custom
// Domain), and at a path, https://example.test/feedback (zone routes for /feedback and
// /feedback/*). `wrangler dev` answers every path on one port, so requests arrive at the board's
// full path, as a route sends them. Each time it builds the board, applies the migrations, signs
// people in through a stand-in Lantern's signInHandler with the shared secret, posts, votes,
// moderates, asks /mcp for the post, and loads the board in headless Chrome, checking that nothing
// asks for a URL outside the board. Then, in Chrome at the board's real https address beside a
// stand-in Lantern (location-checks.ts), automatic sign-in: signed in and signed out of Lantern,
// Lantern down, a forged "not signed in", no JavaScript; and a launch link from Lantern's server
// (createLaunchUrl), used once and refused the second time. Each location runs with automatic sign-in
// on and again with it off (AUTO_SIGN_IN=off), when the board must never ask Lantern anything. Each
// time it also runs `cherami check` (check-cases.ts), which must pass and name each broken setup, and
// once per location first on a database nothing migrated.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLaunchUrl, mintHandoffToken, signInHandler } from "cherami/host";
import { checkCommand, checkUnmigrated } from "./check-cases.ts";
import { checkAutoSignIn, checkInBrowser, checkLaunch, LOCATIONS, parseUrl, strayUrls } from "./location-checks.ts";

const PORT = 8795;
const SERVER = `http://127.0.0.1:${PORT}`;
// The secret the board and Lantern share: new for each run, as `cherami init` makes one.
const SECRET = randomBytes(32).toString("base64url");
const app = new URL("../../apps/app/", import.meta.url).pathname;
const USERS: Record<string, string> = { maya: "Maya R.", jonas: "Jonas P.", admin: "Ada Admin" };
// The stand-in Lantern's address, in the board's host.signInUrl (cherami.config.ts reads LANTERN_URL).
const LANTERN = "https://lantern.example.test";
// `cherami check` from the workspace's source, with check-routes.mjs sending the board's address here.
const CHECK = {
  cli: [
    process.execPath,
    "--import",
    new URL("./check-routes.mjs", import.meta.url).href,
    new URL("../../packages/cherami/src/cli/index.ts", import.meta.url).pathname,
  ],
  cwd: tmpdir(),
  upstream: SERVER,
  lanternOrigin: LANTERN,
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`smoke: ${message}`);
  console.log(`ok - ${message}`);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { cwd: app, env, encoding: "utf8" });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) throw new Error(`smoke: ${command} ${args.join(" ")} failed`);
  return result.stdout + result.stderr;
}

/** Starts `wrangler dev` on the built board, in its own process group so it stops with its workerd. */
async function wranglerDev(env: NodeJS.ProcessEnv, persist: string): Promise<ChildProcess> {
  const wrangler = spawn(
    "pnpm",
    [
      "exec",
      "wrangler",
      "dev",
      "--config",
      "dist/app/wrangler.json",
      "--persist-to",
      persist,
      "--ip",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--var",
      `CHERAMI_SECRET:${SECRET}`,
    ],
    { cwd: app, env, stdio: ["ignore", "inherit", "inherit"], detached: true },
  );
  for (let tries = 0; ; tries++) {
    const up = await fetch(`${SERVER}/cdn-cgi/`).then(
      () => true,
      () => false,
    );
    if (up) return wrangler;
    if (tries > 300 || wrangler.exitCode !== null) throw new Error("smoke: wrangler dev didn't start");
    await new Promise((wait) => setTimeout(wait, 200));
  }
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return;
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  process.kill(-child.pid, "SIGTERM");
  await exited;
}

async function runAt(boardUrl: string, autoSignIn: boolean) {
  const { origin, basePath } = parseUrl(boardUrl);
  const where = basePath ? `at ${basePath}` : "at the root of its host";
  console.log(`smoke: the board at ${boardUrl}, automatic sign-in ${autoSignIn ? "on" : "off"}`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BOARD_URL: boardUrl,
    LANTERN_URL: LANTERN,
    AUTO_SIGN_IN: autoSignIn ? "on" : "off",
    WRANGLER_SEND_METRICS: "false",
  };
  run("pnpm", ["exec", "vite", "build"], env);
  const persist = mkdtempSync(join(tmpdir(), "cherami-workers-smoke-"));
  let wrangler: ChildProcess | undefined;
  try {
    if (autoSignIn) {
      // First, the board on a database nothing migrated: `cherami check` names it.
      wrangler = await wranglerDev(env, persist);
      await checkUnmigrated(check, { ...CHECK, boardUrl });
      await stop(wrangler);
    }
    const migrated = run(
      "pnpm",
      ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--local"].concat([
        "--config",
        "dist/app/wrangler.json",
        "--persist-to",
        persist,
      ]),
      env,
    );
    check(/0001_initial\.sql/.test(migrated), "the migrations apply to a new local D1 database");
    wrangler = await wranglerDev(env, persist);
    await checkBoard(boardUrl, origin, basePath, where, autoSignIn);
  } finally {
    if (wrangler) await stop(wrangler);
    rmSync(persist, { recursive: true, force: true });
  }
}

async function checkBoard(boardUrl: string, origin: string, basePath: string, where: string, autoSignIn: boolean) {
  const board = (path: string, init: RequestInit = {}) =>
    fetch(`${SERVER}${basePath}${path}`, { redirect: "manual", ...init });

  if (basePath) {
    const bare = await fetch(`${SERVER}${basePath}?sort=new`, { redirect: "manual" });
    check(
      bare.status === 307 && bare.headers.get("location") === `${basePath}/?sort=new`,
      `${basePath} redirects to ${basePath}/`,
    );
    check((await fetch(`${SERVER}/api/posts`)).status === 404, "nothing at the root of the host is the board's");
  }

  // The themed board and its files.
  const page = await board("/", { headers: { accept: "text/html" } });
  const html = await page.text();
  check(page.status === 200 && html.includes("<title>Feedback, Lantern</title>"), `serves the board's page ${where}`);
  check(html.includes(`<link rel="stylesheet" href="${basePath}/brand/theme.css">`), "with the Lantern theme");
  const stray = strayUrls(html, basePath);
  check(stray.length === 0, `no URL in the page is outside the board${stray.length ? `: ${stray.join(", ")}` : ""}`);
  const script = new RegExp(`src="(${basePath}/assets/[^"]+\\.js)"`).exec(html)?.[1];
  const js = await fetch(`${SERVER}${script ?? "/missing"}`);
  check(js.ok && js.headers.get("content-type")?.startsWith("text/javascript"), "serves the prebuilt UI");
  const theme = await board("/brand/theme.css");
  check(theme.ok && theme.headers.get("content-type")?.startsWith("text/css"), "serves the brand files");
  const redirect = await board("/index.html");
  check(
    redirect.status === 307 && redirect.headers.get("location") === `${basePath}/`,
    `${basePath}/index.html redirects to ${basePath}/`,
  );

  // Sign-in end to end through the stand-in Lantern's sign-in route, signInHandler with the secret.
  const feedbackSignIn = signInHandler({
    boardUrl,
    secret: SECRET,
    getUser: (request) => {
      const who = /lantern_user=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1];
      return who && USERS[who] ? { id: `lantern-${who}`, name: USERS[who] } : null;
    },
    signIn: (_request, returnHere) => Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(returnHere)}`, 303),
  });
  const signInUrl = (returnTo: string) => `${LANTERN}/sign-in?return_to=` + encodeURIComponent(returnTo);
  const signedOut = await feedbackSignIn(new Request(signInUrl(`${boardUrl}/?cherami_state=s0`)));
  check(
    signedOut.status === 303 && signedOut.headers.get("location")!.startsWith(`${LANTERN}/login?next=`),
    "someone signed out goes through Lantern's own sign-in first",
  );
  const quiet = await feedbackSignIn(new Request(`${signInUrl(`${boardUrl}/posts/1?cherami_state=s0`)}&prompt=none`));
  check(
    quiet.status === 303 &&
      quiet.headers.get("location") === `${boardUrl}/posts/1?cherami_state=s0#error=login_required`,
    "asked don't prompt, Lantern sends someone signed out straight back with not signed in and no token",
  );
  const elsewhere = basePath ? `${origin}${basePath}x/` : `${LOCATIONS[1]}/`;
  const refused = await feedbackSignIn(
    new Request(signInUrl(`${elsewhere}?cherami_state=s0`), { headers: { cookie: "lantern_user=maya" } }),
  );
  check(refused.status === 400, `Lantern refuses to send a token to ${elsewhere}`);
  const api = (cookie: string, method: string, path: string, body?: unknown) =>
    board(path, {
      method,
      headers: { origin, cookie, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const cookieName = basePath ? "__Secure-cherami_session=" : "__Host-cherami_session=";
  async function signIn(who: string) {
    const state = randomUUID();
    const back = await feedbackSignIn(
      new Request(signInUrl(`${boardUrl}/?cherami_state=${state}`), { headers: { cookie: `lantern_user=${who}` } }),
    );
    const location = new URL(back.headers.get("location") ?? "about:blank");
    const token = location.hash.slice("#token=".length);
    check(
      back.status === 303 && location.origin === origin && location.pathname === `${basePath}/` && token,
      `Lantern sends ${USERS[who]} back to the board with a token`,
    );
    const response = await api("", "POST", "/api/session", { token, state });
    const setCookie = response.headers.get("set-cookie") ?? "";
    check(
      response.ok && setCookie.startsWith(cookieName) && setCookie.includes(`Path=${basePath}/;`),
      `${USERS[who]} signs in with the shared secret, with a session cookie for ${basePath}/`,
    );
    return setCookie.split(";")[0]!;
  }
  const maya = await signIn("maya");
  const jonas = await signIn("jonas");
  const admin = await signIn("admin");
  const other = LOCATIONS.find((location) => location !== boardUrl)!;
  const misdirected = await mintHandoffToken({
    boardUrl: other,
    user: { id: "x", name: "X" },
    state: "s2",
    secret: SECRET,
  });
  check(
    (await api("", "POST", "/api/session", { token: misdirected, state: "s2" })).status === 401,
    `a token for ${other} is refused`,
  );

  // Posting, voting and moderating.
  const title = `Dark mode for reports ${randomUUID().slice(0, 8)}`;
  const created = await api(maya, "POST", "/api/posts", { title, details: "Please." });
  const { post } = (await created.json()) as { post: { id: number; voteCount: number } };
  check(created.status === 201 && post.voteCount === 1, "Maya posts an idea");
  const vote = (await (await api(jonas, "PUT", `/api/posts/${post.id}/vote`)).json()) as { voteCount: number };
  check(vote.voteCount === 2, "Jonas votes for it");
  check(
    (await api(maya, "PATCH", `/api/posts/${post.id}`, { status: "planned" })).status === 403,
    "Maya can't moderate",
  );
  const planned = await api(admin, "PATCH", `/api/posts/${post.id}`, { status: "planned" });
  check(
    planned.ok && ((await planned.json()) as { post: { status: string } }).post.status === "planned",
    "the admin plans it",
  );
  const search = `/api/posts?status=planned&q=${encodeURIComponent(`DARK ${title.split(" ").at(-1)}`)}`;
  const found = (await (await board(search)).json()) as { posts: { id: number }[] };
  check(found.posts.length === 1 && found.posts[0]?.id === post.id, "a search finds it");
  check((await board(`/api/posts?q=${"x".repeat(200)}`)).status === 200, "a 200-character search word works");
  await api(admin, "PATCH", `/api/posts/${post.id}`, { hidden: true });
  check((await board(`/api/posts/${post.id}`)).status === 404, "the admin hides it from everyone");
  await api(admin, "PATCH", `/api/posts/${post.id}`, { hidden: false });

  // An agent reads the board over MCP.
  const mcp = (id: number, method: string, params: unknown) =>
    board("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
  const init = await mcp(1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1" },
  });
  check(init.ok && (await init.text()).includes("Lantern"), `/mcp answers initialize ${where}`);
  const listed = await mcp(2, "tools/call", { name: "list_posts", arguments: { sort: "new" } });
  const text = await listed.text();
  check(listed.ok && text.includes(title) && text.includes(`${boardUrl}/posts/${post.id}`), "/mcp lists the post");

  // `cherami check` on this setup, and on each broken one.
  await checkCommand(check, { ...CHECK, boardUrl, lantern: feedbackSignIn, secret: SECRET, autoSignIn });

  // The board in a browser: it renders, and every request it makes stays on the board.
  await checkInBrowser(check, SERVER, basePath, title);
  // Automatic sign-in at the board's real address, with this Lantern in the browser too.
  await checkAutoSignIn(check, {
    upstream: SERVER,
    boardUrl,
    lanternOrigin: LANTERN,
    lantern: feedbackSignIn,
    deepLink: `${basePath}/posts/${post.id}?ref=smoke`,
    expect: title,
    on: autoSignIn,
  });
  // A launch link from Lantern's server, opened in the browser as an in-app browser would.
  await checkLaunch(check, {
    upstream: SERVER,
    boardUrl,
    secret: SECRET,
    host: { createLaunchUrl, mintHandoffToken },
    lanternOrigin: LANTERN,
    lantern: feedbackSignIn,
    deepLink: `${basePath}/posts/${post.id}?ref=app`,
    expect: title,
    api: !autoSignIn,
  });
}

for (const location of LOCATIONS) for (const autoSignIn of [true, false]) await runAt(location, autoSignIn);
console.log("smoke: the Workers host works, at its own host and at a path");
