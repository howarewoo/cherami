// The Node host's smoke test, run in CI on the built package (pnpm build:package first):
//   pnpm --filter cherami-node-host smoke
//   DATABASE_URL=postgres://… pnpm --filter cherami-node-host smoke   (an empty Postgres database)
// It builds the board's files, applies the migrations twice (the second run changes nothing) to
// a new libSQL file, or to the Postgres database DATABASE_URL names, starts server.ts, and then,
// through a stand-in Lantern that signs people in: loads the themed board, signs in, posts,
// votes, moderates, and asks /mcp for the posts.
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jwksResponse, mintHandoffToken, publicJwks } from "cherami/host";
import config from "./cherami.config.ts";

const ORIGIN = config.origin!;
const host = config.host!;
const here = new URL(".", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "cherami-node-host-"));
const postgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "");
const env = {
  ...process.env,
  DATABASE_URL: postgres ? process.env.DATABASE_URL : `file:${join(tmp, "board.db")}`,
  PORT: new URL(ORIGIN).port,
};
console.log(`smoke: on ${postgres ? "Postgres" : "a libSQL file"}`);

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

// The stand-in Lantern: publishes its public key; tokens are minted below with cherami/host.
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key = { privateKey, kid: "smoke-1", alg: "ES256" };
const jwks = await publicJwks([{ key: publicKey, kid: key.kid, alg: key.alg }]);
const lantern = createServer(async (req, res) => {
  if (req.url !== "/.well-known/jwks.json") return res.writeHead(404).end();
  const response = jwksResponse(jwks);
  res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
});

let server: ReturnType<typeof spawn> | undefined;
try {
  cli("build");
  check(/applied 0001_initial\.sql/.test(cli("migrate")), "cherami migrate applies the migrations to a new database");
  check(/no migrations to apply/.test(cli("migrate")), "a second cherami migrate changes nothing");

  await new Promise<void>((done) => lantern.listen(Number(new URL(host.issuer!).port), done));
  server = spawn(process.execPath, ["--import", "./use-dist.mjs", "server.ts"], { cwd: here, env, stdio: "inherit" });
  const board = (path: string, init: RequestInit = {}) => fetch(`${ORIGIN}${path}`, init);
  for (let tries = 0; ; tries++) {
    if (
      await board("/api/session").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    if (tries > 100 || server.exitCode !== null) throw new Error("smoke: the server didn't start");
    await new Promise((wait) => setTimeout(wait, 200));
  }

  // The themed board and its files.
  const page = await board("/", { headers: { accept: "text/html" } });
  const html = await page.text();
  check(page.status === 200 && html.includes("<title>Feedback, Lantern</title>"), "serves the board's page");
  check(
    html.includes('<link rel="stylesheet" href="/brand/theme.css">') && html.includes("data-ca-scheme"),
    "with the Lantern theme",
  );
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  const js = await board(script ?? "/missing");
  check(js.headers.get("content-type") === "text/javascript; charset=utf-8", "serves the prebuilt UI");
  const theme = await board("/brand/theme.css");
  check(theme.ok && theme.headers.get("content-type") === "text/css; charset=utf-8", "serves the brand files");

  // Sign-in through a handoff token from Lantern.
  const api = (cookie: string, method: string, path: string, body?: unknown) =>
    board(path, {
      method,
      headers: { origin: ORIGIN, cookie, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  async function signIn(id: string, name: string) {
    const state = randomUUID();
    const token = await mintHandoffToken({ boardOrigin: ORIGIN, user: { id, name }, state, key, issuer: host.issuer! });
    const response = await api("", "POST", "/api/session", { token, state });
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    check(response.ok && cookie.startsWith("__Host-"), `${name} signs in through a handoff token`);
    return cookie;
  }
  const maya = await signIn("lantern-maya", "Maya R.");
  const jonas = await signIn("lantern-jonas", "Jonas P.");
  const admin = await signIn("lantern-admin", "Ada Admin");

  // Posting, voting and moderating.
  const created = await api(maya, "POST", "/api/posts", { title: "Dark mode for reports", details: "Please." });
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
  await api(admin, "PATCH", `/api/posts/${post.id}`, { hidden: true });
  const hidden = (await (await board("/api/posts")).json()) as { posts: unknown[] };
  check(hidden.posts.length === 0, "the admin hides it from everyone");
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
  check(init.ok && (await init.text()).includes("Lantern"), "/mcp answers initialize");
  const listed = await mcp(2, "tools/call", { name: "list_posts", arguments: {} });
  const text = await listed.text();
  check(
    listed.ok && text.includes("Dark mode for reports") && text.includes(`${ORIGIN}/posts/${post.id}`),
    "/mcp lists the post",
  );
  console.log(`smoke: the Node host works on ${postgres ? "Postgres" : "libSQL"}`);
} finally {
  server?.kill("SIGTERM");
  lantern.close();
  rmSync(tmp, { recursive: true, force: true });
}
