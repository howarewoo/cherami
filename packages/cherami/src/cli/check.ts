// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami check <board url>`: tests a live board's setup from the outside, as a visitor and the
// host app would reach it, and names the problem. With no secret it only reads: the board's page,
// its public health route and the host app's sign-in route, asked as someone signed out. With the
// shared secret it also signs a throwaway test user in and out, with a sign-in token and a launch
// token. That user never posts, votes or moderates, and the check writes only what any sign-in
// writes. Each problem's wording is a row in the sign-in guide's troubleshooting table.
import { parseLocation, type BoardLocation } from "../config/location.ts";
import type { PublicConfig } from "../config/types.ts";
import {
  createLaunchUrl,
  LAUNCH_PARAM,
  MIN_SECRET_BYTES,
  mintHandoffToken,
  NOT_SIGNED_IN,
  PROMPT_PARAM,
  STATE_PARAM,
} from "../host/index.ts";

export type StepStatus = "pass" | "fail" | "skip";

/** One step's result. A failure names its problem and the fix, as the troubleshooting table does. */
export interface Step {
  status: StepStatus;
  title: string;
  /** What was seen: a status, an address, a reason. Never the secret. */
  detail?: string;
  problem?: string;
  fix?: string;
}

/** The throwaway user the round trip signs in. It never posts, votes or moderates. */
export const TEST_USER = { id: "cherami-check", name: "cherami check" } as const;

/** The clock difference the board allows a token, in seconds (as in ../worker/handoff.ts). */
const CLOCK_SKEW = 30;
const TIMEOUT = 10_000;

/** Each failure the check reports. `problem` is quoted in the sign-in guide's troubleshooting. */
export const PROBLEMS = {
  unreachable: {
    problem: "The board isn't reachable",
    fix: "Check the address, that the board is deployed, and that its DNS record and route (a Custom Domain or zone routes in wrangler.jsonc, or your proxy) send this address to it.",
  },
  notFound: {
    problem: "Nothing answers at the board's address (404)",
    fix: "Check the board's route: a Custom Domain or zone routes for the path in wrangler.jsonc, your proxy, or your Vercel routes. A board on a path needs the path and everything under it.",
  },
  notABoard: {
    problem: "The page at this address isn't a Cher Ami board",
    fix: "The address answers, but with something else, or redirects. Check the board's route and its url setting, and that the address is the one people open.",
  },
  boardError: {
    problem: "The board answers with an error",
    fix: "Read the board's log (pnpm exec wrangler tail, or your server's log). The board doesn't start explains the messages, such as a missing CHERAMI_SECRET.",
  },
  wrongLocation: {
    problem: "The board's url setting isn't this address",
    fix: "Set url in cherami.config.ts to the board's public address, the one people open, then build and deploy it. Sign-in tokens are made for that address.",
  },
  notMigrated: {
    problem: "The board's database isn't migrated",
    fix: "Apply the migrations: pnpm exec wrangler d1 migrations apply DB --remote on Cloudflare, or cherami migrate on a Node server or Vercel. Apply them on every upgrade, before you deploy.",
  },
  databaseUnavailable: {
    problem: "The board can't use its database",
    fix: "Check the database binding (DB in wrangler.jsonc) or DATABASE_URL and its token, and read the board's log for cherami: health check failed.",
  },
  signInOff: {
    problem: "Sign-in isn't configured on the board",
    fix: "Add host with signInUrl to cherami.config.ts (Connect sign-in), then build and deploy the board. Without it the board is read-only.",
  },
  routeUnreachable: {
    problem: "Your app's sign-in route isn't reachable",
    fix: "Check the address in host.signInUrl and that your app is deployed there.",
  },
  routeMissing: {
    problem: "Your app's sign-in route isn't there (404)",
    fix: "Add the route at the address in host.signInUrl, such as signInHandler from cherami/host, or point host.signInUrl at the route you have, then deploy.",
  },
  routeRefusesBoard: {
    problem: "Your app's sign-in route refuses the board's return URL",
    fix: "boardUrl in your app must be the board's url exactly, including the path for a board on one. A wrong boardUrl also gives tokens the wrong audience.",
  },
  routeError: {
    problem: "Your app's sign-in route answers with an error",
    fix: "Read your app's log. A missing or short CHERAMI_SECRET in your app makes signInHandler throw when the app starts.",
  },
  routeNoSignIn: {
    problem: "Your app's sign-in route doesn't send a signed-out visitor to its sign-in",
    fix: "Send someone signed out through your app's login and back to the route, as signInHandler's signIn does with returnHere.",
  },
  routeSignsInAnyone: {
    problem: "Your app's sign-in route signs in a visitor who isn't signed in",
    fix: "getUser must return null when nobody is signed in to your app. Otherwise anyone who opens the route gets a token.",
  },
  foreignReturnTo: {
    problem: "Your app's sign-in route accepts a return_to that isn't the board",
    fix: "Check return_to with signInHandler, handoffRedirect or checkReturnTo, and answer 400 for anything that isn't a page on the board: never redirect there, with a token or with login_required. Otherwise anyone could collect a token for a signed-in person.",
  },
  noPrompt: {
    problem: "Your app's sign-in route doesn't answer prompt=none with login_required",
    fix: "host.autoSignIn is on, so the route must send someone signed out straight back with #error=login_required and never show its login screen. Use signInHandler from this release, or check isNoPrompt(request) first. Until then, turn host.autoSignIn off.",
  },
  keySet: {
    problem: "The key set at host.jwksUrl isn't usable",
    fix: "Serve your public keys there with publicJwks and jwksResponse: status 200 and a JSON key set with a kid and an algorithm in host.algorithms.",
  },
  shortSecret: {
    problem: "The secret is shorter than 32 bytes",
    fix: "Use the board's CHERAMI_SECRET, such as the one cherami init made in .dev.vars.",
  },
  clock: {
    problem: "The clocks differ by more than 30 seconds",
    fix: "Set the clock right (NTP) on the machine that's off: this one, your app's server or the board's. Tokens allow 30 seconds of difference.",
  },
  wrongSecret: {
    problem: "Wrong secret: the board refused a token signed with this CHERAMI_SECRET",
    fix: "Give the board and your app the same CHERAMI_SECRET and deploy both; check for a stray space or newline. A board with only a key pair has no secret to check it with. If the board sets host.issuer, pass it with --issuer.",
  },
  wrongAudience: {
    problem: "Wrong audience: the board expects tokens for another address",
    fix: "Set the board's url to the address people open it at, and pass the same address as boardUrl in your app.",
  },
  rateLimited: {
    problem: "Too many sign-ins from this address",
    fix: "The board takes 20 token exchanges a minute from one address. Wait a minute and run the check again.",
  },
  signInUnavailable: {
    problem: "The board couldn't check the token: sign-in isn't available",
    fix: "The board couldn't fetch your key set. See Sign-in isn't available right now.",
  },
  signInFailed: {
    problem: "The board answered the sign-in with an unexpected error",
    fix: "Read the board's log for the request. A custom auth adapter must accept tokens from cherami/host for the check's round trip.",
  },
  launchRefused: {
    problem: "The board refused a launch token",
    fix: "Read the board's log for cherami: rejected launch token. A custom auth adapter needs verifyLaunch to accept launch links.",
  },
  testUserAdmin: {
    problem: "The test user cherami-check is an admin",
    fix: "Remove cherami-check from host.adminUserIds: the check's test user must never be an admin.",
  },
} as const satisfies Record<string, { problem: string; fix: string }>;

type Problem = keyof typeof PROBLEMS;

export interface CheckOptions {
  /** The board's address, as people open it: its own host or a path. */
  url: string;
  /** The shared secret, for the round trip. Never printed. */
  secret?: string | undefined;
  /** The board's `host.issuer`, which the board then requires in tokens. */
  issuer?: string | undefined;
  /** From the board's own cherami.config.ts, when the check runs in its folder: the key set to check. */
  jwksUrl?: string | undefined;
  /** The algorithms the board accepts with a key pair (`host.algorithms`). */
  algorithms?: readonly string[] | undefined;
}

export interface CheckDeps {
  fetch?: typeof fetch;
  /** Called with each step as it finishes. */
  report?: (step: Step) => void;
}

// What a network failure says, without the request (or anything in it).
const reason = (error: unknown): string => {
  const cause = (error as { cause?: { code?: unknown; message?: unknown } } | null)?.cause;
  if (typeof cause?.code === "string") return cause.code;
  if (error instanceof Error && error.name === "TimeoutError") return `no answer within ${TIMEOUT / 1000} seconds`;
  if (typeof cause?.message === "string") return cause.message;
  return error instanceof Error ? error.message : String(error);
};

/** A URL without its query and fragment, for a detail line. */
const short = (url: string) => url.split(/[?#]/)[0]!;

const randomId = () => `cherami-check-${crypto.randomUUID().replace(/-/g, "")}`;

const readConfig = (html: string): PublicConfig | null => {
  const json = /<script id="cherami-config" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!json) return null;
  try {
    return JSON.parse(json) as PublicConfig;
  } catch {
    return null;
  }
};

/**
 * Checks the board at `options.url` and its host app's sign-in, reporting each step. Resolves to
 * every step; any `fail` means the setup needs fixing.
 */
export async function checkBoard(options: CheckOptions, deps: CheckDeps = {}): Promise<Step[]> {
  const board: BoardLocation = parseLocation(options.url, "the board's address");
  const fetchImpl = deps.fetch ?? fetch;
  const steps: Step[] = [];
  const add = (step: Step) => {
    steps.push(step);
    deps.report?.(step);
  };
  const pass = (title: string, detail?: string) => add({ status: "pass", title, ...(detail ? { detail } : {}) });
  const skip = (title: string, detail: string) => add({ status: "skip", title, detail });
  const fail = (title: string, problem: Problem, detail?: string) =>
    add({ status: "fail", title, ...PROBLEMS[problem], ...(detail ? { detail } : {}) });
  const request = (url: string, init: RequestInit = {}) =>
    fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), ...init });
  const json = async (response: Response): Promise<Record<string, unknown>> =>
    ((await response.json().catch(() => null)) as Record<string, unknown> | null) ?? {};

  // 1. The board's page, and the public config in it.
  const answers = `The board answers at ${board.url}`;
  let page: Response;
  const sentAt = Date.now();
  try {
    page = await request(`${board.url}/`, { headers: { accept: "text/html" } });
  } catch (error) {
    fail(answers, "unreachable", reason(error));
    return steps;
  }
  const html = page.status === 200 ? await page.text() : "";
  const config = readConfig(html);
  if (!config) {
    const location = page.headers.get("location");
    if (page.status === 404) fail(answers, "notFound");
    else if (page.status >= 500) fail(answers, "boardError", `HTTP ${page.status}`);
    else fail(answers, "notABoard", location ? `it redirects to ${location}` : `HTTP ${page.status}`);
    return steps;
  }
  pass(answers);
  // The board's clock, against this machine's at the middle of the request.
  const boardDate = Date.parse(page.headers.get("date") ?? "");
  const skew = Number.isNaN(boardDate) ? null : Math.round((boardDate - (sentAt + Date.now()) / 2) / 1000);

  // 2. Its location setting. The origin is public only with sign-in (as `signIn.origin`).
  const { signIn } = config;
  const configured = signIn ? `${signIn.origin}${config.basePath}` : null;
  const where = "Its url setting is this address";
  if (configured !== null && configured !== board.url) fail(where, "wrongLocation", `the board's url is ${configured}`);
  else if (config.basePath !== board.basePath) {
    fail(where, "wrongLocation", `the board's path is ${config.basePath || "/ (the root of its host)"}`);
  } else pass(where, configured === null ? "its path; the origin is public only with sign-in" : undefined);

  // 3. Its database, through the public health route.
  const migrated = "Its database is migrated";
  try {
    const health = await request(`${board.url}/api/health`);
    const body = await json(health);
    if (health.ok && body.status === "ok") pass(migrated);
    else if (body.error === "database_not_migrated") fail(migrated, "notMigrated");
    else if (body.error === "database_unavailable") fail(migrated, "databaseUnavailable");
    else if (health.status === 404) skip(migrated, "the board is older than cherami check; upgrade it to check");
    else fail(migrated, "boardError", `/api/health answered HTTP ${health.status}`);
  } catch (error) {
    fail(migrated, "unreachable", `/api/health: ${reason(error)}`);
  }

  // 4. Sign-in: the rest needs `host`.
  const configuredSignIn = "Sign-in is configured";
  if (!signIn) {
    if (options.secret) fail(configuredSignIn, "signInOff", "a secret was given, but the board has no host");
    else skip(configuredSignIn, "the board has no host, so it's read-only");
    return steps;
  }
  pass(configuredSignIn, `through ${signIn.appName}`);

  // The board's home on its configured address, as its page builds the return URL.
  const home = `${configured}/`;
  const state = randomId();
  const returnTo = `${home}?${STATE_PARAM}=${state}`;
  const routeUrl = (back: string, noPrompt = false) => {
    const url = new URL(signIn.url.replace("{returnTo}", encodeURIComponent(back)));
    if (noPrompt) url.searchParams.set(PROMPT_PARAM, "none");
    return url.href;
  };

  // 5. The sign-in route, asked by someone signed out. A login page that doesn't carry the return
  // URL may keep it in the app's session, as the guide allows, so that's not a failure.
  const route = "Your app's sign-in route sends someone signed out to sign in, keeping the return URL";
  let routeAnswers = false;
  let routeStatus: number | null = null;
  try {
    const response = await request(routeUrl(returnTo));
    const location = response.headers.get("location");
    routeAnswers = response.status !== 404;
    routeStatus = response.status;
    const inSession = "if your app keeps it in its session, that's fine; sign in from the board to be sure";
    if (response.status === 404) fail(route, "routeMissing", short(signIn.url));
    else if (response.status === 400) fail(route, "routeRefusesBoard", `it answered 400 for ${home}`);
    else if (response.status >= 500) fail(route, "routeError", `HTTP ${response.status}`);
    else if (location && response.status >= 300 && response.status < 400) {
      const target = URL.canParse(location, signIn.url) ? new URL(location, signIn.url) : null;
      const back = target !== null && target.href.startsWith(home);
      if (back && target.hash.startsWith("#token=")) fail(route, "routeSignsInAnyone");
      else if (back) fail(route, "routeNoSignIn", `it sent them back to the board (${target.hash || "no token"})`);
      else if (location.includes(state)) pass(route, `to ${target ? `${target.origin}${target.pathname}` : location}`);
      else skip(route, `it redirects to ${short(location)} without the return URL in the address; ${inSession}`);
    } else if (response.status === 200) {
      if ((await response.text()).includes(state)) pass(route, "it shows its sign-in page");
      else skip(route, `its page has no return URL in it; ${inSession}`);
    } else fail(route, "routeNoSignIn", `HTTP ${response.status}`);
  } catch (error) {
    fail(route, "routeUnreachable", reason(error));
  }

  // 6. Anything off the board: another host, and for a board on a path, a path only starting like it.
  // Signed out, a route may send someone to its login before it checks return_to, as the guide's
  // handoffRedirect example does: that proves nothing either way. Asked "don't prompt", a route
  // answers at once, so it shows whether it honours the return URL. A 4xx counts as a refusal only
  // when the same request with the board's own return URL isn't refused too (a route may refuse
  // every prompt=none request). Only an answer that goes to the foreign address, or carries a
  // token, fails.
  const foreign = "Your app's sign-in route refuses a return_to that isn't the board";
  const off = [`https://cherami-check.invalid/?${STATE_PARAM}=${state}`];
  if (config.basePath) off.push(`${signIn.origin}${config.basePath}x/?${STATE_PARAM}=${state}`);
  const is4xx = (status: number | null) => status !== null && status >= 400 && status < 500;
  if (!routeAnswers) skip(foreign, "the sign-in route didn't answer");
  else {
    // What the route answers the board's own return URL, signed out, plain and "don't prompt".
    const baseline = new Map<boolean, number | null>([[false, routeStatus]]);
    const baselineFor = async (noPrompt: boolean) => {
      if (!baseline.has(noPrompt)) {
        baseline.set(
          noPrompt,
          await request(routeUrl(returnTo, noPrompt)).then(
            (r) => r.status,
            () => null,
          ),
        );
      }
      return baseline.get(noPrompt)!;
    };
    const honoured: string[] = [];
    const unclear: string[] = [];
    let refusesAll = false;
    for (const back of off) {
      let verdict: "refused" | "honoured" | "unclear" = "unclear";
      for (const noPrompt of [false, true]) {
        try {
          const response = await request(routeUrl(back, noPrompt));
          const location = response.headers.get("location");
          const target = location && URL.canParse(location, signIn.url) ? new URL(location, signIn.url) : null;
          if (target?.href.startsWith(short(back)) || target?.hash.startsWith("#token=")) verdict = "honoured";
          else if (is4xx(response.status)) {
            if (!is4xx(await baselineFor(noPrompt))) verdict = "refused";
            else refusesAll = true;
          }
        } catch {
          // Unreachable for this one request: it tells nothing.
        }
        if (verdict !== "unclear") break;
      }
      if (verdict === "honoured") honoured.push(short(back));
      if (verdict === "unclear") unclear.push(short(back));
    }
    if (honoured.length) fail(foreign, "foreignReturnTo", `it sent a signed-out visitor to ${honoured.join(" and ")}`);
    else if (unclear.length) {
      skip(
        foreign,
        refusesAll
          ? `it refuses prompt=none for the board's own address too, and sends someone signed out to its login otherwise, so this can't tell; it must refuse a return_to off the board, as signInHandler and handoffRedirect do`
          : `signed out, it sends ${unclear.join(" and ")} to its login, so this can't tell; it must refuse a return_to off the board, as signInHandler and handoffRedirect do, and answering prompt=none (host.autoSignIn) lets the check see it`,
      );
    } else pass(foreign);
  }

  // 7. Automatic sign-in: "don't prompt" answered with "not signed in", never the login screen.
  const quiet = "Your app's sign-in route answers prompt=none with login_required";
  if (!signIn.auto) skip(quiet, "host.autoSignIn is off");
  else if (!routeAnswers) skip(quiet, "the sign-in route didn't answer");
  else {
    try {
      const response = await request(routeUrl(returnTo, true));
      const location = response.headers.get("location") ?? "";
      if (response.status >= 300 && response.status < 400 && location === `${returnTo}#error=${NOT_SIGNED_IN}`) {
        pass(quiet);
      } else {
        fail(quiet, "noPrompt", location ? `it redirects to ${short(location)}` : `HTTP ${response.status}`);
      }
    } catch (error) {
      fail(quiet, "routeUnreachable", reason(error));
    }
  }

  // 8. A key pair's key set, when the board's own config names one.
  const keys = "The key set at host.jwksUrl has a usable key";
  if (!options.jwksUrl) skip(keys, "no host.jwksUrl in the board's cherami.config.ts here");
  else {
    const algorithms = options.algorithms ?? ["RS256", "ES256"];
    try {
      const response = await request(options.jwksUrl);
      const set = response.ok ? await json(response) : {};
      const usable = Array.isArray(set.keys)
        ? (set.keys as Record<string, unknown>[]).filter(
            (key) =>
              typeof key.kid === "string" &&
              ["RSA", "EC", "OKP"].includes(String(key.kty)) &&
              (key.alg === undefined || algorithms.includes(String(key.alg))),
          )
        : [];
      if (usable.length) pass(keys, usable.length === 1 ? "1 key" : `${usable.length} keys`);
      else
        fail(
          keys,
          "keySet",
          response.ok ? `no key with a kid and one of ${algorithms.join(", ")}` : `HTTP ${response.status}`,
        );
    } catch (error) {
      fail(keys, "keySet", reason(error));
    }
  }

  // 9 to 11. The round trip with the shared secret.
  const roundTrip = "A test user signs in with the shared secret";
  const { secret, issuer } = options;
  if (!secret) {
    skip(roundTrip, "pass --secret, or set CHERAMI_SECRET in the environment or .dev.vars, to test it");
    return steps;
  }
  if (new TextEncoder().encode(secret).length < MIN_SECRET_BYTES) {
    fail(roundTrip, "shortSecret");
    return steps;
  }
  const clock = "The board's clock and this machine's agree";
  const clockOff = skew !== null && Math.abs(skew) > CLOCK_SKEW;
  if (skew === null) skip(clock, "the board sent no Date header");
  else if (clockOff)
    fail(clock, "clock", `the board's clock is ${Math.abs(skew)} seconds ${skew > 0 ? "ahead" : "behind"}`);
  else pass(clock, Math.abs(skew) <= 1 ? "within a second" : `within ${Math.abs(skew)} seconds`);

  // The token exchange, then sign-out. Posted from the board's own origin, as its page does.
  const signInWith = async (title: string, path: string, body: object, refused: Problem): Promise<boolean> => {
    let response: Response;
    try {
      response = await request(`${board.url}${path}`, {
        method: "POST",
        headers: { origin: signIn.origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (error) {
      fail(title, "unreachable", reason(error));
      return false;
    }
    const answer = await json(response);
    if (response.ok) {
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      if (cookie) {
        await request(`${board.url}/api/session`, {
          method: "DELETE",
          headers: { origin: signIn.origin, cookie },
        }).catch(() => {});
      }
      if ((answer.viewer as { admin?: unknown } | undefined)?.admin === true) {
        fail(title, "testUserAdmin");
        return false;
      }
      pass(title, `as ${TEST_USER.name}, then signed out`);
      return true;
    }
    const status = `HTTP ${response.status}${typeof answer.error === "string" ? ` ${answer.error}` : ""}`;
    if (response.status === 401) {
      if (refused !== "wrongSecret") fail(title, refused, status);
      else if (clockOff) fail(title, "clock", "the board refused the token");
      else if (configured !== board.url) fail(title, "wrongAudience", `the board's url is ${configured}`);
      else fail(title, "wrongSecret");
    } else if (response.status === 429) {
      fail(title, "rateLimited", `try again in ${response.headers.get("retry-after") ?? "60"} seconds`);
    } else if (response.status === 503) fail(title, "signInUnavailable");
    else if (response.status >= 500) fail(title, "boardError", status);
    else fail(title, "signInFailed", status);
    return false;
  };

  const tokenState = randomId();
  const token = await mintHandoffToken({
    boardUrl: board.url,
    user: TEST_USER,
    state: tokenState,
    secret,
    ...(issuer ? { issuer } : {}),
  });
  const signedIn = await signInWith(roundTrip, "/api/session", { token, state: tokenState }, "wrongSecret");

  const launch = "The board accepts a launch token";
  if (!signedIn) {
    skip(launch, "the sign-in didn't work");
    return steps;
  }
  const link = await createLaunchUrl({ boardUrl: board.url, user: TEST_USER, secret, ...(issuer ? { issuer } : {}) });
  const launchToken = new URL(link).hash.slice(`#${LAUNCH_PARAM}=`.length);
  await signInWith(launch, "/api/session/launch", { token: launchToken }, "launchRefused");
  return steps;
}
