// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The Node host's smoke test, run in CI on the built package (pnpm build:package first):
//   pnpm --filter cherami-node-host smoke
//   DATABASE_URL=postgres://… pnpm --filter cherami-node-host smoke   (an empty Postgres database)
// It builds the board's files and applies the migrations twice (the second run changes nothing) to
// a new libSQL file, or to the Postgres database DATABASE_URL names. Then it runs the same board
// twice, changing only its `url` (BOARD_URL) and the path the proxy in front of it forwards: at
// its own host, https://feedback.example.test, and at a path, https://example.test/feedback. Each
// time it starts server.ts and, through a stand-in Lantern whose sign-in route is cherami/host's
// signInHandler with the secret it shares with the board: loads the themed board, signs in end to
// end, posts, votes, moderates, asks /mcp for the posts, and loads the board in headless Chrome,
// checking that nothing asks for a URL outside the board, nor Lantern with automatic sign-in off.
// Then it restarts the server with automatic sign-in on and runs the round trip in Chrome. Each run
// also opens a launch link (createLaunchUrl) in Chrome, and again to see it refused. With automatic
// sign-in on, the built `cherami check` must pass and name each broken setup (check-cases.ts); before
// the migrations, it must name the unmigrated database. Images go to a local stand-in for an
// S3-compatible bucket (no cloud account): an upload is stored there and served only by the board.
import { createClient } from "@libsql/client";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { createLaunchUrl, mintHandoffToken, signInHandler } from "cherami/host";
import { PNG } from "../../packages/cherami/test/fixtures/images.ts";
import { S3_BUCKET, S3_KEYS, S3_REGION, startS3StandIn } from "../../packages/cherami/test/node/s3-stand-in.ts";
import { checkCommand, checkUnmigrated } from "../demo-host/check-cases.ts";
import {
  checkAutoSignIn,
  checkInBrowser,
  checkLaunch,
  LOCATIONS,
  parseUrl,
  strayUrls,
} from "../demo-host/location-checks.ts";
import config from "./cherami.config.ts";

const PORT = 8790;
// Where the server listens. The proxy in front of a real board forwards to it, keeping the path.
const SERVER = `http://localhost:${PORT}`;
const LANTERN = "http://localhost:8791";
// Lantern at an https address in the browser, for automatic sign-in (location-checks.ts serves it).
const LANTERN_IN_BROWSER = "https://lantern.example.test";
// The secret the board and Lantern share: new for each run, as `cherami init` makes one.
const SECRET = randomBytes(32).toString("base64url");
const here = new URL(".", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "cherami-node-host-"));
const postgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "");
const s3 = await startS3StandIn();
const env = {
  ...process.env,
  DATABASE_URL: postgres ? process.env.DATABASE_URL : `file:${join(tmp, "board.db")}`,
  PORT: String(PORT),
  CHERAMI_SECRET: SECRET,
  S3_ENDPOINT: s3.endpoint,
  S3_REGION,
  S3_BUCKET,
  S3_ACCESS_KEY_ID: S3_KEYS.accessKeyId,
  S3_SECRET_ACCESS_KEY: S3_KEYS.secretAccessKey,
};
console.log(`smoke: on ${postgres ? "Postgres" : "a libSQL file"}`);
// `cherami check` from the built package, with check-routes.mjs sending the board's address here.
const CHECK = {
  cli: [
    process.execPath,
    "--import",
    "./use-dist.mjs",
    "--import",
    "../demo-host/check-routes.mjs",
    "../../dist/lib/cli.js",
  ],
  cwd: here,
  upstream: SERVER,
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`smoke: ${message}`);
  console.log(`ok - ${message}`);
}

function cli(...args: string[]) {
  const result = spawnSync(process.execPath, ["--import", "./use-dist.mjs", "../../dist/lib/cli.js", ...args], {
    cwd: here,
    env,
    encoding: "utf8",
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) throw new Error(`smoke: cherami ${args.join(" ")} failed`);
  return result.stdout;
}

// The stand-in Lantern: its sign-in route (host.signInUrl) is signInHandler for the board's current
// location. Who's signed in to Lantern comes from a cookie its own sign-in would set.
const USERS: Record<string, string> = { maya: "Maya R.", jonas: "Jonas P.", admin: "Ada Admin" };
const sharedSignIn = (boardUrl: string) =>
  signInHandler({
    boardUrl,
    secret: SECRET,
    getUser: (request) => {
      const who = /lantern_user=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1];
      return who && USERS[who] ? { id: `lantern-${who}`, name: USERS[who] } : null;
    },
    signIn: (_request, returnHere) => Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(returnHere)}`, 303),
  });
let feedbackSignIn = sharedSignIn(LOCATIONS[0]);
const lantern = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", LANTERN);
  if (url.pathname !== "/sign-in") return res.writeHead(404).end();
  const response = await feedbackSignIn(
    new Request(url, { headers: req.headers.cookie ? { cookie: req.headers.cookie } : {} }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
});

/**
 * Clears the per-address rate limits. Every sign-in in this test comes from one address, more than
 * 20 token exchanges a minute across both locations and both runs, which a real visitor never makes.
 */
async function clearRateLimits() {
  if (postgres) {
    const client = new pg.Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    await client.query("DELETE FROM rate_limits");
    await client.end();
  } else {
    const client = createClient({ url: env.DATABASE_URL! });
    await client.execute("DELETE FROM rate_limits");
    client.close();
  }
}

/** The board at `boardUrl`, from its first page to /mcp. */
async function runAt(boardUrl: string) {
  const { origin, basePath } = parseUrl(boardUrl);
  const where = basePath ? `at ${basePath}` : "at the root of its host";
  console.log(`smoke: the board at ${boardUrl}`);
  feedbackSignIn = sharedSignIn(boardUrl);
  const start = (more: NodeJS.ProcessEnv = {}) =>
    spawn(process.execPath, ["--import", "./use-dist.mjs", "server.ts"], {
      cwd: here,
      env: { ...env, BOARD_URL: boardUrl, ...more },
      stdio: "inherit",
    });
  const stop = (server: ReturnType<typeof spawn>) =>
    new Promise<void>((done) => {
      if (server.exitCode !== null) return done();
      server.once("exit", () => done());
      server.kill("SIGTERM");
    });
  const browserCheck = async (on: boolean, post: { id: number; title: string }) => {
    await checkAutoSignIn(check, {
      upstream: SERVER,
      boardUrl,
      lanternOrigin: LANTERN_IN_BROWSER,
      lantern: feedbackSignIn,
      deepLink: `${basePath}/posts/${post.id}?ref=smoke`,
      expect: post.title,
      on,
    });
    // A launch link from Lantern's server (createLaunchUrl), as a native app's in-app browser opens it.
    await checkLaunch(check, {
      upstream: SERVER,
      boardUrl,
      secret: SECRET,
      host: { createLaunchUrl, mintHandoffToken },
      lanternOrigin: LANTERN_IN_BROWSER,
      lantern: feedbackSignIn,
      deepLink: `${basePath}/posts/${post.id}?ref=app`,
      expect: post.title,
      api: !on,
    });
  };
  await clearRateLimits();
  let server = start();
  let post: { id: number; title: string };
  try {
    post = await checkBoard(boardUrl, origin, basePath, where, server);
    await browserCheck(false, post);
  } finally {
    await stop(server);
  }
  // The same board with automatic sign-in on.
  await clearRateLimits();
  server = start({ AUTO_SIGN_IN: "on", LANTERN_URL: LANTERN_IN_BROWSER });
  try {
    await waitFor(basePath, server);
    // `cherami check` on this setup, prompt=none included, and on each broken one.
    await checkCommand(check, {
      ...CHECK,
      boardUrl,
      lanternOrigin: LANTERN_IN_BROWSER,
      lantern: feedbackSignIn,
      secret: SECRET,
      autoSignIn: true,
    });
    await clearRateLimits();
    await browserCheck(true, post);
  } finally {
    await stop(server);
  }
}

/** Waits for the server to answer. */
async function waitFor(basePath: string, server: ReturnType<typeof spawn>) {
  for (let tries = 0; ; tries++) {
    const up = await fetch(`${SERVER}${basePath}/api/session`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return;
    if (tries > 100 || server.exitCode !== null) throw new Error("smoke: the server didn't start");
    await new Promise((wait) => setTimeout(wait, 200));
  }
}

async function checkBoard(
  boardUrl: string,
  origin: string,
  basePath: string,
  where: string,
  server: ReturnType<typeof spawn>,
) {
  // Requests reach the server at the board's full path, as the proxy forwards them.
  const board = (path: string, init: RequestInit = {}) => fetch(`${SERVER}${basePath}${path}`, init);
  await waitFor(basePath, server);

  if (basePath) {
    const bare = await fetch(`${SERVER}${basePath}?sort=new`, { redirect: "manual" });
    check(
      bare.status === 307 && bare.headers.get("location") === `${basePath}/?sort=new`,
      `${basePath} redirects to ${basePath}/`,
    );
    const root = await fetch(`${SERVER}/api/posts`);
    check(root.status === 404, "nothing at the root of the host is the board's");
  }

  // The themed board and its files.
  const page = await board("/", { headers: { accept: "text/html" } });
  const html = await page.text();
  check(page.status === 200 && html.includes("<title>Feedback, Lantern</title>"), `serves the board's page ${where}`);
  check(
    html.includes(`<link rel="stylesheet" href="${basePath}/brand/theme.css">`) && html.includes("data-ca-scheme"),
    "with the Lantern theme",
  );
  const stray = strayUrls(html, basePath);
  check(stray.length === 0, `no URL in the page is outside the board${stray.length ? `: ${stray.join(", ")}` : ""}`);
  const script = new RegExp(`src="(${basePath}/assets/[^"]+\\.js)"`).exec(html)?.[1];
  const js = await fetch(`${SERVER}${script ?? "/missing"}`);
  check(js.headers.get("content-type") === "text/javascript; charset=utf-8", "serves the prebuilt UI");
  const theme = await board("/brand/theme.css");
  check(theme.ok && theme.headers.get("content-type") === "text/css; charset=utf-8", "serves the brand files");

  // Sign-in end to end: the board's sign-in URL, Lantern's signInHandler, and back to the board.
  const api = (cookie: string, method: string, path: string, body?: unknown) =>
    board(path, {
      method,
      headers: { origin, cookie, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const signInUrl = (state: string) =>
    config.host!.signInUrl.replace("{returnTo}", encodeURIComponent(`${boardUrl}/?cherami_state=${state}`));
  const signedOut = await fetch(signInUrl("s0"), { redirect: "manual" });
  check(
    signedOut.status === 303 && signedOut.headers.get("location")!.startsWith(`${LANTERN}/login?next=`),
    "someone signed out goes through Lantern's own sign-in first",
  );
  // Nowhere else: another host for the board at the root of its own, and for the board at a path,
  // a path that only starts like it, and one that climbs out of it.
  const elsewhere = basePath ? [`${origin}${basePath}x/`, `${origin}${basePath}/../other`] : [`${LOCATIONS[1]}/`];
  for (const returnTo of elsewhere) {
    const url = config.host!.signInUrl.replace("{returnTo}", encodeURIComponent(`${returnTo}?cherami_state=s0`));
    const refused = await fetch(url, { redirect: "manual", headers: { cookie: "lantern_user=maya" } });
    check(refused.status === 400, `Lantern refuses to send a token to ${returnTo}`);
  }
  const cookieName = basePath ? "__Secure-cherami_session=" : "__Host-cherami_session=";
  const cookiePath = `Path=${basePath}/;`;
  async function signIn(who: string) {
    const state = randomUUID();
    const redirect = await fetch(signInUrl(state), { redirect: "manual", headers: { cookie: `lantern_user=${who}` } });
    const back = new URL(redirect.headers.get("location") ?? "about:blank");
    const token = back.hash.slice("#token=".length);
    check(
      redirect.status === 303 && back.origin === origin && back.pathname === `${basePath}/` && token,
      `Lantern sends ${USERS[who]} back to the board with a token`,
    );
    const response = await api("", "POST", "/api/session", { token, state });
    const setCookie = response.headers.get("set-cookie") ?? "";
    check(
      response.ok && setCookie.startsWith(cookieName) && setCookie.includes(cookiePath),
      `${USERS[who]} signs in with the shared secret, with a session cookie for ${basePath || ""}/`,
    );
    const again = await api("", "POST", "/api/session", { token, state });
    check(again.status === 401, "the same token is refused a second time");
    return setCookie.split(";")[0]!;
  }
  const maya = await signIn("maya");
  const jonas = await signIn("jonas");
  const admin = await signIn("admin");
  const forged = await mintHandoffToken({
    boardUrl,
    user: { id: "lantern-admin", name: "Ada Admin" },
    state: "s1",
    secret: randomBytes(32).toString("base64url"),
  });
  check(
    (await api("", "POST", "/api/session", { token: forged, state: "s1" })).status === 401,
    "a token signed with another secret is refused",
  );
  const other = LOCATIONS.find((location) => location !== boardUrl)!;
  const misdirected = await mintHandoffToken({
    boardUrl: other,
    user: { id: "lantern-admin", name: "Ada Admin" },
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
  // An image, kept in the S3-compatible bucket and served only by the board.
  const uploaded = await board("/api/images", { method: "POST", headers: { origin, cookie: maya }, body: PNG });
  const { image } = (await uploaded.json()) as { image: { id: string } };
  check(uploaded.status === 201 && s3.objects.has(image.id), "Maya uploads an image, stored in the S3 bucket");
  const withImage = await api(maya, "POST", "/api/posts", { title: `${title} (screenshot)`, images: [image.id] });
  const shown = (await withImage.json()) as { post: { id: number; images: { url: string }[] } };
  check(shown.post.images[0]?.url === `/api/images/${image.id}`, "her post shows it from the board");
  const served = await board(`/api/images/${image.id}`);
  check(
    served.headers.get("content-type") === "image/png" && Buffer.from(await served.arrayBuffer()).equals(PNG),
    "the board serves the image",
  );
  await api(admin, "PATCH", `/api/posts/${shown.post.id}`, { hidden: true });
  check((await board(`/api/images/${image.id}`)).status === 404, "a hidden post's image answers 404");

  await api(admin, "PATCH", `/api/posts/${post.id}`, { hidden: true });
  const hidden = (await (await board("/api/posts")).json()) as { posts: { id: number }[] };
  check(!hidden.posts.some((listed) => listed.id === post.id), "the admin hides it from everyone");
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

  // The board in a browser: it renders, and every request it makes stays on the board.
  await checkInBrowser(check, SERVER, basePath, title);
  return { id: post.id, title };
}

try {
  cli("build");
  // The server on the database before any migration: `cherami check` names it.
  const unmigrated = spawn(process.execPath, ["--import", "./use-dist.mjs", "server.ts"], {
    cwd: here,
    env: { ...env, BOARD_URL: LOCATIONS[1] },
    stdio: "inherit",
  });
  try {
    await waitFor(parseUrl(LOCATIONS[1]).basePath, unmigrated);
    await checkUnmigrated(check, { ...CHECK, boardUrl: LOCATIONS[1], lanternOrigin: LANTERN });
  } finally {
    unmigrated.kill("SIGTERM");
    if (unmigrated.exitCode === null) await once(unmigrated, "exit");
  }
  check(/applied 0001_initial\.sql/.test(cli("migrate")), "cherami migrate applies the migrations to a new database");
  check(/no migrations to apply/.test(cli("migrate")), "a second cherami migrate changes nothing");
  await new Promise<void>((done) => lantern.listen(Number(new URL(LANTERN).port), done));
  for (const location of LOCATIONS) await runAt(location);
  console.log(`smoke: the Node host works on ${postgres ? "Postgres" : "libSQL"}, at its own host and at a path`);
} finally {
  lantern.close();
  await s3.close();
  rmSync(tmp, { recursive: true, force: true });
}
