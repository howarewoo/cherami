// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// In this repository only: what the example hosts' smoke tests share to run `cherami check` against
// their board. The real command runs in its own process, with check-routes.mjs sending the board's
// public address to the local server and the board's host.signInUrl to a stand-in Lantern served
// here. It must pass on the correct setup and name the cause of each broken one: the board not
// reachable, Lantern's sign-in route missing (404), a route that honours a foreign return_to, the
// wrong secret and the wrong audience (the board answering at an address its url doesn't name). The
// sign-in guide's handoffRedirect route, which sends someone signed out to its login before checking
// return_to, must pass too.
// `checkUnmigrated` runs it against a board whose database nothing migrated. None of it may post
// or vote: the board's posts read the same before and after.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { handoffRedirect, isNoPrompt } from "cherami/host";

type Check = (condition: unknown, message: string) => void;
type Route = (request: Request) => Response | Promise<Response>;

export interface CheckCommand {
  /** Runs the CLI: the executable and its arguments before `check`. */
  cli: string[];
  cwd: string;
  /** The board's `url`. */
  boardUrl: string;
  /** Where the board answers, such as http://127.0.0.1:8795, at the board's full path. */
  upstream: string;
  /** The origin of the board's host.signInUrl. */
  lanternOrigin: string;
}

const PROBLEMS = {
  unreachable: "The board isn't reachable",
  notMigrated: "The board's database isn't migrated",
  routeMissing: "Your app's sign-in route isn't there (404)",
  foreign: "Your app's sign-in route accepts a return_to that isn't the board",
  wrongSecret: "Wrong secret: the board refused a token signed with this CHERAMI_SECRET",
  wrongAudience: "Wrong audience: the board expects tokens for another address",
};

/** Runs `cherami check <url>` with these routes and environment, asynchronously (Lantern answers here). */
function run(command: CheckCommand, url: string, routes: Record<string, string>, env: NodeJS.ProcessEnv = {}) {
  const [bin, ...args] = command.cli;
  return new Promise<{ status: number | null; output: string }>((done) => {
    const child = execFile(
      bin!,
      [...args, "check", url],
      {
        cwd: command.cwd,
        env: { ...process.env, CHERAMI_SECRET: "", ...env, CHERAMI_CHECK_ROUTES: JSON.stringify(routes) },
      },
      (_error, stdout, stderr) => {
        process.stdout.write(`${stdout.replace(/\n$/, "").replace(/^/gm, "  check| ")}\n`);
        done({ status: child.exitCode, output: stdout + stderr });
      },
    );
  });
}

/** A stand-in Lantern on a local port, answering with whichever route is current. */
async function lanternServer(origin: string) {
  let route: Route = () => new Response("not found", { status: 404 });
  const server = createServer(async (req, res) => {
    const request = new Request(new URL(req.url ?? "/", origin), {
      headers: req.headers.cookie ? { cookie: req.headers.cookie } : {},
    });
    const response = await route(request);
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    use: (next: Route) => (route = next),
    close: () => server.close(),
  };
}

/** The board's public posts, to see that the check changed none of them. */
async function posts(command: CheckCommand) {
  const { pathname } = new URL(command.boardUrl);
  const response = await fetch(`${command.upstream}${pathname.replace(/\/+$/, "")}/api/posts?sort=new`);
  return response.text();
}

/**
 * `cherami check` on the board as it's set up, with `lantern` its correct sign-in route and `secret`
 * the one the board has, then on each broken setup.
 */
export async function checkCommand(
  check: Check,
  command: CheckCommand & { lantern: Route; secret: string; autoSignIn: boolean },
) {
  const { boardUrl, upstream, lanternOrigin, secret } = command;
  const board = new URL(boardUrl);
  const lantern = await lanternServer(lanternOrigin);
  const routes = { [board.origin]: upstream, [lanternOrigin]: lantern.url };
  const before = await posts(command);
  try {
    lantern.use(command.lantern);
    const passing = await run(command, boardUrl, routes, { CHERAMI_SECRET: secret });
    check(
      passing.status === 0 &&
        /pass {2}A test user signs in with the shared secret/.test(passing.output) &&
        /pass {2}The board accepts a launch token/.test(passing.output) &&
        (!command.autoSignIn || /pass {2}Your app's sign-in route answers prompt=none/.test(passing.output)) &&
        !passing.output.includes(secret),
      `cherami check passes on the board at ${boardUrl}, round trip included, and never prints the secret`,
    );

    const failing = async (
      what: string,
      problem: string,
      checked: Promise<{ status: number | null; output: string }>,
    ) => {
      const result = await checked;
      check(result.status === 1 && result.output.includes(problem), `cherami check names ${what}: "${problem}"`);
      return result;
    };
    await failing("a board that isn't reachable", PROBLEMS.unreachable, run(command, boardUrl, {}));
    lantern.use(() => new Response("not found", { status: 404 }));
    await failing("a sign-in route that's missing", PROBLEMS.routeMissing, run(command, boardUrl, routes));
    // A hand-rolled route without the return_to check: asked not to prompt, it sends someone signed
    // out straight back to wherever return_to says.
    lantern.use((request) => {
      const url = new URL(request.url);
      if (!isNoPrompt(request)) {
        return Response.redirect(`${lanternOrigin}/login?next=${encodeURIComponent(url.href)}`, 303);
      }
      return Response.redirect(`${url.searchParams.get("return_to")}#error=login_required`, 303);
    });
    await failing("a route that honours a foreign return_to", PROBLEMS.foreign, run(command, boardUrl, routes));
    // The sign-in guide's "Build the route yourself": login first unless asked not to prompt, then
    // handoffRedirect, which refuses anything off the board.
    lantern.use(async (request) => {
      const url = new URL(request.url);
      if (!isNoPrompt(request)) {
        return Response.redirect(`${lanternOrigin}/login?next=${encodeURIComponent(url.href)}`, 303);
      }
      const location = await handoffRedirect({
        returnTo: url.searchParams.get("return_to"),
        boardUrl,
        user: null,
        secret,
      });
      return location
        ? Response.redirect(location, 303)
        : new Response("Not a sign-in from the feedback board", { status: 400 });
    });
    const documented = await run(command, boardUrl, routes);
    check(documented.status === 0, "cherami check passes the sign-in guide's handoffRedirect route, login first");
    lantern.use(command.lantern);
    const other = `${secret.slice(1)}x`;
    const wrong = await failing(
      "the wrong secret",
      PROBLEMS.wrongSecret,
      run(command, boardUrl, routes, { CHERAMI_SECRET: other }),
    );
    check(!wrong.output.includes(other), "and never prints it");
    // The board answering at another address than its url: www. in front of the same host.
    const elsewhere = new URL(boardUrl);
    elsewhere.hostname = `www.${elsewhere.hostname}`;
    const misplaced = elsewhere.href.replace(/\/$/, "");
    await failing(
      `the wrong audience, checked at ${misplaced}`,
      PROBLEMS.wrongAudience,
      run(command, misplaced, { ...routes, [elsewhere.origin]: upstream }, { CHERAMI_SECRET: secret }),
    );
  } finally {
    lantern.close();
  }
  check((await posts(command)) === before, "cherami check posted nothing and voted for nothing");
}

/** `cherami check` on a board whose database nothing migrated: the read-only checks name it. */
export async function checkUnmigrated(check: Check, command: CheckCommand) {
  const board = new URL(command.boardUrl);
  const result = await run(command, command.boardUrl, { [board.origin]: command.upstream });
  check(
    result.status === 1 && result.output.includes(PROBLEMS.notMigrated),
    `cherami check names an unmigrated database: "${PROBLEMS.notMigrated}"`,
  );
}
