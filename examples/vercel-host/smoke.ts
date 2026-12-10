// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The Vercel host's smoke test (pnpm build:package first; needs Docker for the Turso stand-in):
//   pnpm --filter cherami-vercel-host smoke
//   DATABASE_URL=postgres://… pnpm --filter cherami-vercel-host smoke   (an empty Postgres database)
// It stages the package, runs `vercel build` with no Vercel account (the build command builds the
// board's files and migrates the database), checks the built function applies no migrations when
// it starts, serves the build output locally (serve-output.ts) and then: compares the static files
// with Workers static assets (Miniflare), loads the themed board, signs people in through a
// stand-in Lantern's signInHandler with the shared secret, posts, votes, moderates, asks /mcp for
// the post, loads the board in headless Chrome, and checks pruning went through waitUntil, and that
// the API and /mcp keep their own cache headers. In Chrome it checks automatic sign-in too: off, the
// board never asks Lantern anything; served again with it on (AUTO_SIGN_IN=on), the round trip. It does all that for the same board twice,
// changing only its `url` (BOARD_URL) and its routes: at its own host, https://feedback.example.test,
// with vercel.json, and at a path, https://example.test/feedback, with vercel-path.json. Turso is stood in for by
// libSQL's own server (sqld) in Docker, over HTTP; with a Postgres DATABASE_URL, the board runs on
// that database and the start-up check on a new database beside it. The staged `cherami check` must
// pass on each board and name each broken setup (check-cases.ts), and name the unmigrated database.
//
// Against a real deployment of this example, built here after `pnpm stage` (so public/ matches
// what was deployed, and its CHERAMI_SECRET is .keys/secret):
//   pnpm --filter cherami-vercel-host smoke --url https://<the deployment's BOARD_URL>
// runs the same checks against it, except the build, the start-up check, the browser and the
// waitUntil count.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { createClient } from "@libsql/client";
import pg from "pg";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { checkCommand, checkUnmigrated } from "../demo-host/check-cases.ts";
import {
  checkAutoSignIn,
  checkInBrowser,
  checkLaunch,
  LOCATIONS,
  parseUrl,
  strayUrls,
} from "../demo-host/location-checks.ts";

// libSQL's server, sqld 0.24.33, pinned by digest.
const SQLD =
  "ghcr.io/tursodatabase/libsql-server@sha256:6dd3eb276d9d3604e4a48ac4a999a2e267814732d57d7e94c04ba71482333a67";
const LOCAL = "http://localhost:8792";

const { values } = parseArgs({ options: { url: { type: "string" } } });
const remote = values.url?.replace(/\/+$/, "");
const postgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "") ? process.env.DATABASE_URL! : null;
const here = new URL(".", import.meta.url).pathname;
const containers: string[] = [];
const servers: ChildProcess[] = [];
const miniflares: Miniflare[] = [];

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`smoke: ${message}`);
  console.log(`ok - ${message}`);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const result = spawnSync(command, args, { cwd: here, env, encoding: "utf8" });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) throw new Error(`smoke: ${command} ${args.join(" ")} failed`);
  return { stdout: result.stdout, output: result.stdout + result.stderr };
}

/** A new, empty libSQL server standing in for a Turso database, and its URL. */
function sqld() {
  const id = run("docker", ["run", "--detach", "--rm", "--publish", "127.0.0.1::8080", SQLD]).stdout.trim();
  containers.push(id);
  const port = run("docker", ["port", id, "8080/tcp"]).stdout.trim().split(":").at(-1);
  return `http://127.0.0.1:${port}`;
}

async function until(ready: () => Promise<boolean>, what: string) {
  for (let tries = 0; tries < 150; tries++) {
    if (await ready().catch(() => false)) return;
    await new Promise((wait) => setTimeout(wait, 200));
  }
  throw new Error(`smoke: ${what} didn't start`);
}

/** The secret the board and the stand-in Lantern share (stage.ts makes it). */
const secret = () => readFileSync(join(here, ".keys/secret"), "utf8").trim();

/**
 * serve-output.ts over the build, with the function's database and secret, and BOARD_URL, which the
 * function's config reads when it starts; its output is kept.
 */
async function serveOutput(databaseUrl: string, extraEnv: NodeJS.ProcessEnv = {}, ready = "/brand/theme.css") {
  let log = "";
  const server = spawn(process.execPath, ["serve-output.ts", "8792"], {
    cwd: here,
    env: { ...process.env, DATABASE_URL: databaseUrl, CHERAMI_SECRET: secret(), ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  servers.push(server);
  server.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
    process.stdout.write(chunk);
    log += chunk;
  });
  server.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
    process.stderr.write(chunk);
    log += chunk;
  });
  await until(async () => (await fetch(`${LOCAL}${ready}`)).ok, "serve-output");
  return {
    log: () => log,
    stop: () =>
      new Promise<void>((done) => {
        server.once("exit", () => done());
        server.kill("SIGTERM");
      }),
  };
}

/** The secret-sharing stand-in Lantern's sign-in route for a board, and who it knows. */
const NAMES: Record<string, string> = { maya: "Maya R.", jonas: "Jonas P.", admin: "Ada Admin" };
const LANTERN = "https://lantern.example";
// `cherami check` from the staged package, with check-routes.mjs sending the board's address here.
const CHECK = {
  cli: [process.execPath, "--import", "../demo-host/check-routes.mjs", ".cherami/dist/lib/cli.js"],
  cwd: here,
  upstream: LOCAL,
  lanternOrigin: LANTERN,
};
async function lanternSignIn(boardUrl: string) {
  const { signInHandler } = await import("cherami/host");
  return signInHandler({
    boardUrl,
    secret: secret(),
    getUser: (request) => {
      const who = /lantern_user=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1];
      return who && NAMES[who] ? { id: `lantern-${who}`, name: NAMES[who] } : null;
    },
    signIn: (_request, returnHere) => Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(returnHere)}`, 303),
  });
}

/**
 * Clears the per-address rate limits. Every sign-in in this test comes from one address, more than
 * 20 token exchanges a minute across the locations and runs, which a real visitor never makes.
 */
async function clearRateLimits(databaseUrl: string) {
  if (postgres) {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    await client.query("DELETE FROM rate_limits");
    await client.end();
  } else {
    const client = createClient({ url: databaseUrl });
    await client.execute("DELETE FROM rate_limits");
    client.close();
  }
}

/** Automatic sign-in in Chrome for the board built for `boardUrl`, served locally, on or off. */
async function checkAutoSignInAt(boardUrl: string, post: { id: number; title: string }, on: boolean) {
  await checkAutoSignIn(check, {
    upstream: LOCAL,
    boardUrl,
    lanternOrigin: LANTERN,
    lantern: await lanternSignIn(boardUrl),
    deepLink: `${parseUrl(boardUrl).basePath}/posts/${post.id}?ref=smoke`,
    expect: post.title,
    on,
  });
  // A launch link from Lantern's server (createLaunchUrl), as a native app's in-app browser opens it.
  const { createLaunchUrl, mintHandoffToken } = await import("cherami/host");
  await checkLaunch(check, {
    upstream: LOCAL,
    boardUrl,
    secret: secret(),
    host: { createLaunchUrl, mintHandoffToken },
    lanternOrigin: LANTERN,
    lantern: await lanternSignIn(boardUrl),
    deepLink: `${parseUrl(boardUrl).basePath}/posts/${post.id}?ref=app`,
    expect: post.title,
    api: !on,
  });
}

/** What the board answers when built for `boardUrl` and served from `server` (its address as fetched). */
async function checkBoard(
  boardUrl: string,
  server: string,
  output: Awaited<ReturnType<typeof serveOutput>> | undefined,
) {
  const { origin, basePath } = parseUrl(boardUrl);
  const where = basePath ? `at ${basePath}` : "at the root of its host";
  const board = (path: string, init: RequestInit = {}) =>
    fetch(`${server}${basePath}${path}`, { redirect: "manual", ...init });

  // The static files, as Workers static assets serve the same build (Miniflare, with the asset
  // settings a board's wrangler.jsonc uses): content types and cache headers, file by file. At a
  // path, the board on Workers asks its assets without the path, and puts it back on redirects.
  const publicDir = join(here, "public");
  const assetsDir = join(publicDir, basePath);
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch: (request, env) => env.ASSETS.fetch(request) };",
      compatibilityDate: "2026-12-01",
      assets: {
        directory: assetsDir,
        binding: "ASSETS",
        assetConfig: { not_found_handling: "single-page-application" },
      },
    }),
  );
  miniflares.push(miniflare);
  await miniflare.ready;
  const workers = async (path: string, init: RequestInit = {}) => {
    const response = (await miniflare.dispatchFetch(`http://localhost${path}`, {
      redirect: "manual",
      ...init,
    } as never)) as unknown as Response;
    const location = response.headers.get("location");
    if (!location?.startsWith("/")) return response;
    const moved = new Response(response.body, response);
    moved.headers.set("location", `${basePath}${location}`);
    return moved;
  };
  const seen = async (response: { status: number; headers: Headers; text(): Promise<string> }, body: boolean) => ({
    status: response.status,
    type: response.headers.get("content-type"),
    location: response.headers.get("location"),
    ...(body ? { cache: response.headers.get("cache-control"), body: await response.text() } : {}),
  });
  const files = readdirSync(assetsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `/${relative(assetsDir, join(entry.parentPath, entry.name)).split(sep).join("/")}`)
    .filter((path) => path.startsWith("/assets/") || path.startsWith("/brand/"));
  check(
    files.some((path) => /^\/assets\/index-[\w-]+\.js$/.test(path)),
    `the build has hashed UI files under ${basePath}/`,
  );
  check(
    readdirSync(publicDir).every((name) => !basePath || `/${name}` === basePath),
    "and nothing outside the board's path",
  );
  for (const path of files) {
    const [vercel, cloudflare] = [await seen(await board(path), true), await seen(await workers(path), true)];
    check(
      JSON.stringify(vercel) === JSON.stringify(cloudflare),
      `${basePath}${path}: ${vercel.type}, ${vercel.cache}, as on Workers`,
    );
  }
  const head = await board("/brand/theme.css", { method: "HEAD" });
  check(
    head.status === 200 && head.headers.get("content-type") === "text/css; charset=utf-8" && (await head.text()) === "",
    `HEAD ${basePath}/brand/theme.css as on Workers`,
  );
  // What the function answers: the board's pages (the SPA fallback, branded) and redirects. On
  // Workers the same board answers them from the same files, so status, type and location match.
  for (const path of [
    "/",
    "/posts/12",
    "/index.html",
    "/index",
    "/brand",
    "/assets/missing.js",
    "/brand/missing.png",
  ]) {
    const [vercel, cloudflare] = [await seen(await board(path), false), await seen(await workers(path), false)];
    check(
      JSON.stringify(vercel) === JSON.stringify(cloudflare),
      `${basePath}${path}: ${vercel.status} ${vercel.location ?? vercel.type}, as on Workers`,
    );
  }
  if (basePath) {
    const bare = await fetch(`${server}${basePath}?sort=new`, { redirect: "manual" });
    check(
      bare.status === 307 && bare.headers.get("location") === `${basePath}/?sort=new`,
      `${basePath} redirects to ${basePath}/`,
    );
  }

  // The themed board.
  const page = await board("/", { headers: { accept: "text/html" } });
  const html = await page.text();
  check(page.status === 200 && html.includes("<title>Feedback, Lantern</title>"), `serves the board's page ${where}`);
  check(
    page.headers.get("cache-control") === "no-cache" &&
      html.includes(`<link rel="stylesheet" href="${basePath}/brand/theme.css">`),
    "with the Lantern theme, never cached stale",
  );
  const stray = strayUrls(html, basePath);
  check(stray.length === 0, `no URL in the page is outside the board${stray.length ? `: ${stray.join(", ")}` : ""}`);
  // The function's own cache headers survive the routes: the static files' cache rule is only for
  // the CDN's files, also where a missing one falls back to the function.
  const fallback = await board("/assets/missing.js");
  check(fallback.headers.get("cache-control") === "no-cache", "a missing UI file's fallback page isn't cached either");

  // Sign-in end to end through the stand-in Lantern's sign-in route, signInHandler with the secret.
  const feedbackSignIn = await lanternSignIn(boardUrl);
  const signInUrl = (returnTo: string) => "https://lantern.example/sign-in?return_to=" + encodeURIComponent(returnTo);
  const signedOut = await feedbackSignIn(new Request(signInUrl(`${boardUrl}/?cherami_state=s0`)));
  check(
    signedOut.status === 303 && signedOut.headers.get("location")!.startsWith("https://lantern.example/login?next="),
    "someone signed out goes through Lantern's own sign-in first",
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
    const redirect = await feedbackSignIn(
      new Request(signInUrl(`${boardUrl}/?cherami_state=${state}`), { headers: { cookie: `lantern_user=${who}` } }),
    );
    const back = new URL(redirect.headers.get("location") ?? "about:blank");
    const token = back.hash.slice("#token=".length);
    check(
      redirect.status === 303 && back.origin === origin && back.pathname === `${basePath}/` && token,
      `Lantern sends ${NAMES[who]} back to the board with a token`,
    );
    const response = await api("", "POST", "/api/session", { token, state });
    const setCookie = response.headers.get("set-cookie") ?? "";
    check(
      response.ok && setCookie.startsWith(cookieName) && setCookie.includes(`Path=${basePath}/;`),
      `${NAMES[who]} signs in with the shared secret, with a session cookie for ${basePath}/`,
    );
    return setCookie.split(";")[0]!;
  }
  const maya = await signIn("maya");
  const session = await api(maya, "GET", "/api/session");
  check(
    session.ok && session.headers.get("cache-control") === "no-store",
    "the API keeps its no-store on a signed-in response",
  );
  const jonas = await signIn("jonas");
  const admin = await signIn("admin");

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
  check(
    init.ok && init.headers.get("cache-control") === "no-store" && (await init.text()).includes("Lantern"),
    `/mcp answers initialize ${where}, with no-store`,
  );
  const listed = await mcp(2, "tools/call", { name: "list_posts", arguments: { sort: "new" } });
  const text = await listed.text();
  check(listed.ok && text.includes(title) && text.includes(`${boardUrl}/posts/${post.id}`), "/mcp lists the post");

  if (output) {
    // `cherami check` on this setup, and on each broken one.
    await checkCommand(check, { ...CHECK, boardUrl, lantern: feedbackSignIn, secret: secret(), autoSignIn: false });
    // The board in a browser: it renders, and every request it makes stays on the board.
    await checkInBrowser(check, server, basePath, title);
    const handed = output.log().match(/^serve-output: waitUntil$/gm)?.length ?? 0;
    check(handed >= 5, `each write handed its pruning to Vercel's waitUntil (${handed} times)`);
    await checkAutoSignInAt(boardUrl, { id: post.id, title }, false);
  }
  return { id: post.id, title };
}

try {
  if (remote) {
    await checkBoard(remote, new URL(remote).origin, undefined);
  } else {
    console.log(`smoke: on ${postgres ? "Postgres" : "a Turso stand-in"}`);
    let database: string;
    let empty: string;
    let tablesIn: (url: string) => Promise<number>;
    if (postgres) {
      // The board on the given database, and the start-up check on a new one beside it.
      database = postgres;
      const admin = new pg.Client({ connectionString: postgres });
      await admin.connect();
      await admin.query("DROP DATABASE IF EXISTS cherami_smoke_empty");
      await admin.query("CREATE DATABASE cherami_smoke_empty");
      await admin.end();
      const emptyUrl = new URL(postgres);
      emptyUrl.pathname = "/cherami_smoke_empty";
      empty = emptyUrl.href;
      tablesIn = async (url) => {
        const client = new pg.Client({ connectionString: url });
        await client.connect();
        const { rows } = await client.query(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
        );
        await client.end();
        return rows.length;
      };
    } else {
      database = sqld();
      empty = sqld();
      await until(async () => (await fetch(`${database}/health`)).ok && (await fetch(`${empty}/health`)).ok, "sqld");
      tablesIn = async (url) =>
        (await createClient({ url }).execute("SELECT name FROM sqlite_master WHERE type = 'table'")).rows.length;
    }

    run(process.execPath, ["stage.ts"]);
    // No Vercel account: a local project stub, an empty CLI config, and no token.
    if (!existsSync(join(here, ".vercel/project.json"))) {
      mkdirSync(join(here, ".vercel"), { recursive: true });
      writeFileSync(
        join(here, ".vercel/project.json"),
        `${JSON.stringify({ projectId: "smoke", orgId: "smoke", settings: { framework: null } })}\n`,
      );
    }

    for (const [index, boardUrl] of LOCATIONS.entries()) {
      const { basePath } = parseUrl(boardUrl);
      // Only the address and the routes change: vercel.json at its own host, vercel-path.json at a path.
      const routes = basePath ? "vercel-path.json" : "vercel.json";
      console.log(`smoke: the board at ${boardUrl}, built with ${routes}`);
      rmSync(join(here, "public"), { recursive: true, force: true });
      const cliConfig = mkdtempSync(join(tmpdir(), "cherami-vercel-cli-"));
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        DATABASE_URL: database,
        BOARD_URL: boardUrl,
        VERCEL_TELEMETRY_DISABLED: "1",
      };
      for (const name of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) delete env[name];
      try {
        const built = run(
          "pnpm",
          [
            "exec",
            "vercel",
            "build",
            "--standalone",
            "--global-config",
            cliConfig,
            "--local-config",
            join(here, routes),
          ],
          env,
        );
        check(
          index === 0 ? /applied 0001_initial\.sql/.test(built.output) : /no migrations to apply/.test(built.output),
          "vercel build builds the board and migrates the database",
        );
      } finally {
        rmSync(cliConfig, { recursive: true, force: true });
      }

      if (index === 0) {
        check(
          /no migrations to apply/.test(run("pnpm", ["exec", "cherami", "migrate"], env).output),
          "a second cherami migrate changes nothing",
        );
        // The built function on a database nothing migrated: it starts and answers, and leaves it empty.
        const unmigrated = await serveOutput(empty, { BOARD_URL: boardUrl });
        const page = await fetch(`${LOCAL}/`, { headers: { accept: "text/html" } });
        check(page.status === 200, "the built function starts on an unmigrated database");
        await fetch(`${LOCAL}/api/session`);
        check((await tablesIn(empty)) === 0, "and applies no migrations when it starts");
        await checkUnmigrated(check, { ...CHECK, boardUrl });
        await unmigrated.stop();

        if (postgres) {
          // DATABASE_CA_CERT reaches the function's pg pool: with a CA set it asks this (TLS-less)
          // server for TLS, and the server refuses.
          const withCa = await serveOutput(empty, {
            BOARD_URL: boardUrl,
            DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n",
          });
          const refused = await fetch(`${LOCAL}/api/posts`);
          check(
            refused.status === 500 && /does not support SSL/.test(withCa.log()),
            "the function's Postgres pool takes its CA certificate from DATABASE_CA_CERT",
          );
          await withCa.stop();
        }
      }

      // Brand files of every type the routes name, in the build output and in public/ for Miniflare.
      for (const type of [
        "png",
        "jpg",
        "jpeg",
        "gif",
        "webp",
        "avif",
        "ico",
        "woff",
        "woff2",
        "ttf",
        "otf",
        "txt",
        "xml",
        "webmanifest",
        "map",
        "mjs",
      ]) {
        for (const dir of ["public", ".vercel/output/static"])
          writeFileSync(join(here, dir, basePath, `brand/fixture.${type}`), type);
      }
      await clearRateLimits(database);
      const output = await serveOutput(database, { BOARD_URL: boardUrl }, `${basePath}/brand/theme.css`);
      const post = await checkBoard(boardUrl, LOCAL, output);
      await output.stop();
      // The same build with automatic sign-in on: the function reads its config when it starts.
      await clearRateLimits(database);
      const auto = await serveOutput(
        database,
        { BOARD_URL: boardUrl, AUTO_SIGN_IN: "on" },
        `${basePath}/brand/theme.css`,
      );
      await checkAutoSignInAt(boardUrl, post, true);
      await auto.stop();
    }
  }
  console.log(
    `smoke: the Vercel host works${remote ? ` at ${remote}` : postgres ? " on Postgres" : " on a Turso stand-in"}${remote ? "" : ", at its own host and at a path"}`,
  );
} finally {
  for (const miniflare of miniflares) await miniflare.dispose();
  for (const server of servers) server.kill("SIGTERM");
  for (const id of containers) spawnSync("docker", ["rm", "--force", id], { stdio: "ignore" });
}
