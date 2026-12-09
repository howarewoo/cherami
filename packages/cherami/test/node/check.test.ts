// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkBoard, PROBLEMS, TEST_USER, type CheckOptions, type Step } from "../../src/cli/check";
import { libsqlTarget, migrate } from "../../src/cli/migrate";
import type { CheramiConfig } from "../../src/config/types";
import { checkReturnTo, handoffRedirect, isNoPrompt, publicJwks, signInHandler } from "../../src/host";
import { serve, type BoardServer } from "../../src/node";
import { createHandler } from "../../src/worker/handler";
import { libsqlDatabase } from "../../src/worker/libsql";

const SECRET = "lantern-check-secret-0123456789-abcdefghij";
const LANTERN = "https://accounts.lantern.example";
const SHELL = "<!doctype html><html><head><title>Feedback</title></head><body></body></html>";
const assets = { fetch: async () => new Response(SHELL, { headers: { "content-type": "text/html" } }) };

let clients: Client[] = [];
afterEach(() => {
  for (const client of clients) client.close();
  clients = [];
  vi.restoreAllMocks();
});

const boardConfig = (url: string, host: Partial<NonNullable<CheramiConfig["host"]>> = {}): CheramiConfig => ({
  url,
  name: "Lantern",
  host: { signInUrl: `${LANTERN}/sign-in?return_to={returnTo}`, adminUserIds: ["lantern-admin"], ...host },
});

async function database(migrated = true) {
  const client = createClient({ url: ":memory:" });
  clients.push(client);
  if (migrated) await migrate(libsqlTarget(client), "src/worker/d1/migrations");
  return { client, db: libsqlDatabase(client) };
}

/** Lantern's sign-in route: signInHandler for the board, and nobody signed in to Lantern. */
const lanternFor = (boardUrl: string) =>
  signInHandler({
    boardUrl,
    secret: SECRET,
    getUser: () => null,
    signIn: (_request, returnHere) => Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(returnHere)}`, 303),
  });

type Handler = (request: Request) => Promise<Response> | Response;

/** A fetch that answers each origin from a handler in this process; any other is unreachable. */
const routed =
  (routes: Record<string, Handler>): typeof fetch =>
  async (input, init) => {
    const request = new Request(input as string, init);
    const handler = routes[new URL(request.url).origin];
    if (!handler) throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    return handler(request);
  };

interface Setup {
  url?: string;
  checkAt?: string;
  config?: CheramiConfig;
  migrated?: boolean;
  lantern?: Handler;
  board?: (handler: Handler) => Handler;
  options?: Partial<CheckOptions>;
  extra?: Record<string, Handler>;
}

async function run(setup: Setup = {}) {
  const url = setup.url ?? "https://feedback.lantern.example";
  const { client, db } = await database(setup.migrated ?? true);
  const board = createHandler(setup.config ?? boardConfig(url), { database: db, assets, secret: SECRET });
  // With the Date header a server adds.
  const handler: Handler = async (request) => {
    const response = await board(request);
    const dated = new Response(response.body, response);
    if (!dated.headers.has("date")) dated.headers.set("date", new Date().toUTCString());
    return dated;
  };
  const checkAt = setup.checkAt ?? url;
  const steps = await checkBoard(
    { url: checkAt, secret: SECRET, ...setup.options },
    {
      fetch: routed({
        [new URL(checkAt).origin]: setup.board ? setup.board(handler) : handler,
        [LANTERN]: setup.lantern ?? lanternFor(url),
        ...setup.extra,
      }),
    },
  );
  return { steps, client };
}

const failures = (steps: Step[]) => steps.filter((step) => step.status === "fail").map((step) => step.problem);
const count = async (client: Client, sql: string) => Number((await client.execute(sql)).rows[0]![0]);

describe("cherami check", () => {
  for (const url of ["https://feedback.lantern.example", "https://lantern.example/feedback"]) {
    it(`passes on a correct setup at ${url}, and writes only a sign-in's rows`, async () => {
      const { steps, client } = await run({ url, config: boardConfig(url, { autoSignIn: true }) });
      expect(failures(steps)).toEqual([]);
      expect(steps.filter((step) => step.status === "pass").map((step) => step.title)).toEqual([
        `The board answers at ${url}`,
        "Its url setting is this address",
        "Its database is migrated",
        "Sign-in is configured",
        "Your app's sign-in route sends someone signed out to sign in, keeping the return URL",
        "Your app's sign-in route refuses a return_to that isn't the board",
        "Your app's sign-in route answers prompt=none with login_required",
        "The board's clock and this machine's agree",
        "A test user signs in with the shared secret",
        "The board accepts a launch token",
      ]);
      // The test user exists, as any signed-in person does; it posted and voted nothing, and its
      // sessions are gone.
      const users = await client.execute("SELECT host_user_id, display_name FROM users");
      expect(users.rows.map((row) => [row[0], row[1]])).toEqual([[TEST_USER.id, TEST_USER.name]]);
      expect(await count(client, "SELECT COUNT(*) FROM posts")).toBe(0);
      expect(await count(client, "SELECT COUNT(*) FROM votes")).toBe(0);
      expect(await count(client, "SELECT COUNT(*) FROM moderation_events")).toBe(0);
      expect(await count(client, "SELECT COUNT(*) FROM sessions")).toBe(0);
    });
  }

  it("only reads without a secret, and skips the round trip", async () => {
    const { steps, client } = await run({ options: { secret: undefined } });
    expect(failures(steps)).toEqual([]);
    expect(steps.at(-1)).toMatchObject({ status: "skip", title: "A test user signs in with the shared secret" });
    expect(await count(client, "SELECT COUNT(*) FROM users")).toBe(0);
  });

  it("names an unreachable board", async () => {
    const { steps } = await run({
      checkAt: "https://feedback.lantern.example",
      board: () => () => Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } })),
    });
    expect(steps).toEqual([expect.objectContaining({ problem: PROBLEMS.unreachable.problem, detail: "ECONNREFUSED" })]);
  });

  it("names an unmigrated database", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { steps } = await run({ migrated: false, options: { secret: undefined } });
    expect(failures(steps)).toEqual([PROBLEMS.notMigrated.problem]);
  });

  it("names a missing sign-in route", async () => {
    const { steps } = await run({ lantern: () => new Response("not found", { status: 404 }) });
    expect(failures(steps)).toEqual([PROBLEMS.routeMissing.problem]);
  });

  it("names a route that honours a foreign return_to", async () => {
    // A hand-rolled route without the return_to check: signed out and asked not to prompt, it sends
    // the visitor back to wherever return_to says.
    const unchecked: Handler = (request) => {
      const url = new URL(request.url);
      if (!isNoPrompt(request)) return Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(url.href)}`, 303);
      return Response.redirect(`${url.searchParams.get("return_to")}#error=login_required`, 303);
    };
    const { steps } = await run({ url: "https://lantern.example/feedback", lantern: unchecked });
    expect(failures(steps)).toEqual([PROBLEMS.foreignReturnTo.problem]);
    expect(steps.find((step) => step.status === "fail")!.detail).toContain("https://lantern.example/feedbackx/");
  });

  it("can't tell, and skips, when a route sends everyone signed out to its login", async () => {
    const loginFirst: Handler = (request) =>
      Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(request.url)}`, 303);
    const { steps } = await run({ lantern: loginFirst });
    expect(failures(steps)).toEqual([]);
    expect(steps.find((step) => step.title.includes("refuses a return_to"))).toMatchObject({ status: "skip" });
  });

  it("skips, never passes, a route that refuses every prompt=none request", async () => {
    // Auto sign-in off in the app: any "don't prompt" request is a 400, return_to unchecked otherwise.
    const noPromptRefused: Handler = (request) =>
      isNoPrompt(request)
        ? new Response("prompt=none isn't supported", { status: 400 })
        : Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(request.url)}`, 303);
    for (const url of ["https://feedback.lantern.example", "https://lantern.example/feedback"]) {
      const { steps } = await run({ url, lantern: noPromptRefused });
      expect(failures(steps)).toEqual([]);
      const step = steps.find((each) => each.title.includes("refuses a return_to"))!;
      expect(step.status).toBe("skip");
      expect(step.detail).toMatch(/refuses prompt=none for the board's own address too/);
    }
  });

  it("passes the handoffRedirect example's refusal, which the board's own address doesn't get", async () => {
    const { steps } = await run({
      lantern: documented["the handoffRedirect example"]!.route("https://feedback.lantern.example"),
    });
    expect(steps.find((step) => step.title.includes("refuses a return_to"))).toMatchObject({ status: "pass" });
  });

  // Every route shape the sign-in guide documents passes, or skips what it can't see signed out.
  const documented: Record<string, { route: (boardUrl: string) => Handler; auto: boolean[] }> = {
    signInHandler: { route: lanternFor, auto: [false, true] },
    // "Build the route yourself": login first unless the board asked not to prompt, then handoffRedirect.
    "the handoffRedirect example": {
      route: (boardUrl) => async (request) => {
        const url = new URL(request.url);
        const user = null;
        if (!user && !isNoPrompt(request)) {
          return Response.redirect(`${LANTERN}/login?next=${encodeURIComponent(request.url)}`, 303);
        }
        const location = await handoffRedirect({
          returnTo: url.searchParams.get("return_to"),
          boardUrl,
          user,
          secret: SECRET,
        });
        if (!location) return new Response("Not a sign-in from the feedback board", { status: 400 });
        return Response.redirect(location, 303);
      },
      auto: [false, true],
    },
    // checkReturnTo on arrival, the return URL kept in the app's session, and a bare login address.
    "the checkReturnTo route with the return URL in its session": {
      route: (boardUrl) => (request) => {
        const back = checkReturnTo(new URL(request.url).searchParams.get("return_to"), boardUrl);
        if (!back) return new Response("Not a sign-in from the feedback board", { status: 400 });
        return new Response(null, {
          status: 303,
          headers: {
            location: `${LANTERN}/login`,
            "set-cookie": `lantern_return=${encodeURIComponent(back.returnTo)}`,
          },
        });
      },
      auto: [false],
    },
  };
  for (const [name, { route, auto }] of Object.entries(documented)) {
    for (const url of ["https://feedback.lantern.example", "https://lantern.example/feedback"]) {
      for (const autoSignIn of auto) {
        it(`never fails ${name} at ${url}, automatic sign-in ${autoSignIn ? "on" : "off"}`, async () => {
          const { steps } = await run({ url, config: boardConfig(url, { autoSignIn }), lantern: route(url) });
          expect(failures(steps)).toEqual([]);
          expect(steps.find((step) => step.title === "A test user signs in with the shared secret")?.status).toBe(
            "pass",
          );
        });
      }
    }
  }

  it("names a route that refuses the board's own return URL", async () => {
    const { steps } = await run({ lantern: lanternFor("https://other.lantern.example") });
    expect(failures(steps)).toEqual([PROBLEMS.routeRefusesBoard.problem]);
  });

  it("names a route that signs in anyone", async () => {
    const anyone = signInHandler({
      boardUrl: "https://feedback.lantern.example",
      secret: SECRET,
      getUser: () => ({ id: "lantern-maya", name: "Maya R." }),
      signIn: () => new Response(null, { status: 500 }),
    });
    const { steps } = await run({ lantern: anyone });
    expect(failures(steps)).toContain(PROBLEMS.routeSignsInAnyone.problem);
  });

  it("names a route that shows its login screen to prompt=none", async () => {
    const ignoring: Handler = (request) => {
      const url = new URL(request.url);
      if (url.searchParams.get("prompt") === "none") url.searchParams.delete("prompt");
      return lanternFor("https://feedback.lantern.example")(new Request(url));
    };
    const config = boardConfig("https://feedback.lantern.example", { autoSignIn: true });
    const { steps } = await run({ config, lantern: ignoring });
    expect(failures(steps)).toEqual([PROBLEMS.noPrompt.problem]);
  });

  it("names a wrong secret, and never shows it", async () => {
    const other = "another-secret-0123456789-abcdefghijklmn";
    const { steps } = await run({ options: { secret: other } });
    expect(failures(steps)).toEqual([PROBLEMS.wrongSecret.problem]);
    expect(JSON.stringify(steps)).not.toContain(other);
  });

  it("names a short secret", async () => {
    const { steps } = await run({ options: { secret: "short" } });
    expect(failures(steps)).toEqual([PROBLEMS.shortSecret.problem]);
  });

  it("names a wrong audience: the board's url isn't where it's served", async () => {
    // The board says it's at feedback.lantern.example, but answers at board.lantern.example.
    const { steps } = await run({ checkAt: "https://board.lantern.example" });
    expect(failures(steps)).toEqual([PROBLEMS.wrongLocation.problem, PROBLEMS.wrongAudience.problem]);
  });

  it("names clock skew", async () => {
    const ahead = (handler: Handler) => async (request: Request) => {
      const response = await handler(request);
      const shifted = new Response(response.body, response);
      shifted.headers.set("date", new Date(Date.now() + 5 * 60_000).toUTCString());
      return shifted;
    };
    const { steps } = await run({ board: ahead });
    expect(failures(steps)).toEqual([PROBLEMS.clock.problem]);
    expect(steps.find((step) => step.status === "fail")!.detail).toMatch(/ahead/);
  });

  it("refuses to sign the test user in as an admin", async () => {
    const config = boardConfig("https://feedback.lantern.example", { adminUserIds: [TEST_USER.id] });
    const { steps, client } = await run({ config });
    expect(failures(steps)).toEqual([PROBLEMS.testUserAdmin.problem]);
    expect(await count(client, "SELECT COUNT(*) FROM sessions")).toBe(0);
  });

  it("checks a key pair's key set from the board's config", async () => {
    const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    const jwks = await publicJwks([{ key: privateKey, kid: "k1", alg: "ES256" }]);
    const keys = { [LANTERN.replace("lantern", "keys")]: () => Response.json(jwks) };
    const jwksUrl = `${LANTERN.replace("lantern", "keys")}/jwks.json`;
    let { steps } = await run({ options: { jwksUrl }, extra: keys });
    expect(steps.find((step) => step.title.startsWith("The key set"))).toMatchObject({ status: "pass" });
    ({ steps } = await run({ options: { jwksUrl, algorithms: ["RS256"] }, extra: keys }));
    expect(failures(steps)).toEqual([PROBLEMS.keySet.problem]);
  });
});

describe("cherami check, the command", () => {
  let board: BoardServer | undefined;
  let lantern: Server | undefined;
  const folders: string[] = [];
  afterEach(async () => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
    await board?.close();
    lantern?.close();
    board = lantern = undefined;
  });

  /** The board on 127.0.0.1 at its own address, and Lantern beside it; resolves to the board's url. */
  async function start() {
    lantern = createServer(async (req, res) => {
      const response = await route!(new Request(new URL(req.url ?? "/", lanternUrl)));
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
    }).listen(0, "127.0.0.1");
    await once(lantern, "listening");
    const lanternUrl = `http://127.0.0.1:${(lantern.address() as AddressInfo).port}`;
    // A free port for the board, so its url is its own address.
    const free = createServer().listen(0, "127.0.0.1");
    await once(free, "listening");
    const { port } = free.address() as AddressInfo;
    free.close();
    const url = `http://127.0.0.1:${port}`;
    const route = lanternFor(url);
    const config = { url, name: "Lantern", host: { signInUrl: `${lanternUrl}/sign-in?return_to={returnTo}` } };
    const files = mkdtempSync(join(tmpdir(), "cherami-check-board-"));
    folders.push(files);
    writeFileSync(join(files, "index.html"), SHELL);
    board = await serve({
      config,
      database: (await database()).db,
      assets: files,
      port,
      hostname: "127.0.0.1",
      secret: SECRET,
    });
    return url;
  }

  // Asynchronously: the board and Lantern answering it run in this process.
  const cli = (cwd: string, args: string[]) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
      const child = execFile(
        process.execPath,
        [resolve("src/cli/index.ts"), "check", ...args],
        { cwd, env: { ...process.env, CHERAMI_SECRET: "" } },
        (_error, stdout, stderr) => done({ status: child.exitCode, stdout, stderr }),
      );
    });

  it("exits 0 when everything passes, reading the secret from .dev.vars, and never prints it", async () => {
    const url = await start();
    const folder = mkdtempSync(join(tmpdir(), "cherami-check-"));
    try {
      writeFileSync(join(folder, ".dev.vars"), `CHERAMI_SECRET=${SECRET}\n`);
      const result = await cli(folder, [url]);
      expect(result.stdout).toContain("pass  A test user signs in with the shared secret");
      expect(result.stdout).toContain("0 failed");
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(result.status).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
