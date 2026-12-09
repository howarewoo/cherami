// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami init`: writes a board's files into the current folder from a few answers. The files are
// the ones the docs' Quick start shows (its "what init writes" reference); a test keeps them equal.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseLocation, type BoardLocation } from "../config/location.ts";

export interface InitAnswers {
  /**
   * The board's own address: http://localhost:8787 while you try it, its own host such as
   * https://feedback.lantern.example, or a path on your site such as https://lantern.example/feedback.
   */
  url: string;
  /** The host app's name, shown in the board's header. */
  name: string;
  /** The host app's address: the back link, and the default for the sign-in addresses. */
  appUrl: string;
  /**
   * Sign-in, or null for a read-only board. Without `jwksUrl`, the board and the app share a secret
   * (CHERAMI_SECRET); with it, the app signs with a key pair and publishes its public keys there.
   */
  signIn: { signInUrl: string; adminUserIds: string[]; jwksUrl: string | null; issuer: string | null } | null;
}

/** The scripts init adds to package.json: migrations always run before the board does. */
export const INIT_SCRIPTS = {
  dev: "wrangler d1 migrations apply DB --local && wrangler dev",
  deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy",
};

const DEFAULT_URL = "http://localhost:8787";
const SIGN_IN_GUIDE = "https://github.com/woostack-labs/cherami/blob/main/apps/landing/content/docs/guides/sign-in.mdx";

/** The Worker and database name: lantern-feedback for Lantern. */
export const workerName = (name: string) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")}-feedback`.replace(/^-/, "");

const str = (value: string) => JSON.stringify(value);
const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** The default sign-in route, from the host app's address. */
export const defaultSignInUrl = (appUrl: string) => `${trimSlash(appUrl)}/feedback/sign-in?return_to={returnTo}`;

/** The local dev vars file Wrangler reads, where init keeps the shared secret. Never committed. */
export const DEV_VARS = ".dev.vars";
const SECRET_LINE = /^CHERAMI_SECRET=/m;

/** Copies the secret from .dev.vars to the deployed board without printing it. */
const SECRET_COPY = `grep '^CHERAMI_SECRET=' ${DEV_VARS} | cut -d= -f2- | pnpm exec wrangler secret put CHERAMI_SECRET`;

/** A new shared secret: 32 random bytes, base64url (43 characters), used as it is. */
export const newSecret = () => randomBytes(32).toString("base64url");

const isLocal = (location: BoardLocation) =>
  /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(location.origin).hostname);

/**
 * The Cloudflare zone a route on `hostname` belongs to: its last two labels, such as lantern.example
 * for app.lantern.example. A domain under a two-part suffix (example.co.uk) needs its zone set by hand.
 */
const zoneName = (hostname: string) => hostname.split(".").slice(-2).join(".");

/**
 * The `routes` that send the board's requests to its Worker: a Custom Domain for a board at the root
 * of its own host, or, for a board under a path of an existing site, zone routes for the path and
 * everything under it (the board redirects the bare path to the path with a trailing slash).
 */
function workerRoutes(location: BoardLocation) {
  // Route patterns have no port: Cloudflare serves them on the standard ones.
  const { hostname } = new URL(location.origin);
  if (!location.basePath) return [{ pattern: hostname, custom_domain: true }];
  const zone = zoneName(hostname);
  return [
    { pattern: `${hostname}${location.basePath}`, zone_name: zone },
    { pattern: `${hostname}${location.basePath}/*`, zone_name: zone },
  ];
}

const routeLines = (location: BoardLocation, indent: string) =>
  workerRoutes(location).map(
    (route) =>
      `${indent}{ ${Object.entries(route)
        .map(([key, value]) => `${str(key)}: ${JSON.stringify(value)}`)
        .join(", ")} },`,
  );

/** The files init writes. */
export const INIT_PATHS = [
  "src/worker.ts",
  "wrangler.jsonc",
  ".gitignore",
  "cherami.config.ts",
  "theme.css",
  "logo.svg",
];

/**
 * Every file init writes, by path (INIT_PATHS), with its contents. The host owns them, so each
 * starts with an MIT SPDX header: they're under the MIT License, not the AGPL (see LICENSE).
 */
export function initFiles(answers: InitAnswers): Record<string, string> {
  const worker = workerName(answers.name);
  const { signIn } = answers;
  const location = parseLocation(answers.url, "--url");
  // A local address has no route: add one before you deploy (init's next steps say how).
  const routes = isLocal(location)
    ? ""
    : [
        location.basePath
          ? `  // The board under ${location.basePath} on ${new URL(location.origin).hostname}: zone routes for the path and everything under it.`
          : "  // The board on its own hostname, as a Custom Domain.",
        `  "routes": [`,
        ...routeLines(location, "    "),
        "  ],",
        "",
      ].join("\n");
  const host = signIn
    ? [
        "  host: {",
        signIn.jwksUrl
          ? `    jwksUrl: ${str(signIn.jwksUrl)},`
          : "    // Your app signs people in with the secret it shares with the board, CHERAMI_SECRET (in .dev.vars).",
        ...(signIn.issuer ? [`    issuer: ${str(signIn.issuer)},`] : []),
        `    signInUrl: ${str(signIn.signInUrl)},`,
        ...(signIn.adminUserIds.length > 0 ? [`    adminUserIds: [${signIn.adminUserIds.map(str).join(", ")}],`] : []),
        "    // People signed in to your app arrive signed in: the board asks signInUrl once per browser session,",
        '    // marked "don\'t prompt" (prompt=none), and your route answers without showing its login screen.',
        "    autoSignIn: true,",
        "  },",
        "",
      ].join("\n")
    : `  // No host: a read-only board. Add one to let people sign in and post (see "Connect sign-in").
`;
  return {
    "src/worker.ts": `// SPDX-License-Identifier: MIT
import { createWorker } from "cherami";
import config from "../cherami.config";

export default createWorker(config);
`,
    "wrangler.jsonc": `// SPDX-License-Identifier: MIT
{
  "name": ${str(worker)},
  "main": "src/worker.ts",
  "compatibility_date": "2026-12-01",
  // Copies the prebuilt UI and your brand files into dist/client before every dev and deploy.
  "build": { "command": "cherami build" },
  "assets": {
    "directory": "dist/client",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/*", "!/assets/*", "!/brand/*"],
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": ${str(worker)},
      // Local runs don't need a real ID. Before you deploy, use the one wrangler d1 create prints.
      "database_id": "replace-on-deploy",
      "migrations_dir": "node_modules/cherami/dist/migrations",
    },
  ],
${routes}}
`,
    ".gitignore": `# SPDX-License-Identifier: MIT
node_modules/
dist/
.wrangler/
.dev.vars*
`,
    "cherami.config.ts": `// SPDX-License-Identifier: MIT
import { defineConfig } from "cherami/config";

export default defineConfig({
  url: ${str(location.url)},
  name: ${str(answers.name)},
  label: "Feedback",
  logo: { src: "./logo.svg", alt: "" },
  backLink: { label: ${str(`Back to ${answers.name}`)}, href: ${str(answers.appUrl)} },
  theme: "./theme.css",
${host}});
`,
    "theme.css": `/* SPDX-License-Identifier: MIT */
:root {
  --ca-color-accent: light-dark(#a8660d, #f2c46b);
  --ca-color-accent-soft: light-dark(#fbefdc, #3a2c14);
  --ca-font-heading: Georgia, "Times New Roman", serif;
  --ca-radius-md: 4px;
}
`,
    "logo.svg": `<!-- SPDX-License-Identifier: MIT -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#a8660d"/></svg>
`,
  };
}

/** The questions, in the order they're asked. `flag` is the option that answers each one. */
interface Question {
  key: string;
  flag: string;
  prompt: string;
  fallback?: (answers: Record<string, string>) => string;
  when?: (answers: Record<string, string>) => boolean;
}

const QUESTIONS: Question[] = [
  { key: "name", flag: "--name", prompt: "Your app's name, shown in the board's header" },
  {
    key: "url",
    flag: "--url",
    prompt:
      "The board's address: its own host (https://feedback.example.com) or a path on your site (https://example.com/feedback)",
    fallback: () => DEFAULT_URL,
  },
  { key: "appUrl", flag: "--app-url", prompt: "Your app's address, for the back link and sign-in" },
  {
    key: "signIn",
    flag: "--sign-in or --no-sign-in",
    prompt: "Do people sign in through your app to post and vote? (yes/no)",
    fallback: () => "yes",
  },
  {
    key: "signInUrl",
    flag: "--sign-in-url",
    prompt: "Your app's sign-in route, with {returnTo} (host.signInUrl)",
    fallback: (answers) => defaultSignInUrl(answers.appUrl!),
    when: (answers) => isYes(answers.signIn!),
  },
  {
    key: "admins",
    flag: "--admin",
    prompt: "Host user IDs that may moderate, comma-separated (blank for none)",
    fallback: () => "",
    when: (answers) => isYes(answers.signIn!),
  },
];

const isYes = (answer: string) => /^(y|yes|true)$/i.test(answer.trim());

export interface InitOptions {
  cwd: string;
  /** Answers given as flags. `origin` is --origin, the earlier name for --url. */
  given: { [key in "name" | "url" | "origin" | "appUrl" | "jwksUrl" | "issuer" | "signInUrl"]?: string | undefined } & {
    signIn?: boolean | undefined;
    admins?: string[] | undefined;
  };
  /** --yes: take the default for every answer that has one, and ask nothing. */
  yes: boolean;
  force: boolean;
  /** Asks one question; null when there's no terminal to ask in. */
  ask: ((question: string, fallback: string | undefined) => Promise<string>) | null;
  log: (message: string) => void;
  /** The cherami version installed, for the host-side install line. */
  version: string;
}

/** Collects the answers from flags, then defaults (--yes) or questions. */
export async function collectAnswers(options: InitOptions): Promise<InitAnswers> {
  const answers: Record<string, string> = {};
  const { origin, ...given } = options.given;
  if (origin !== undefined) {
    if (given.url !== undefined) throw new Error("cherami init: pass --url or --origin, not both");
    given.url = origin;
  }
  for (const [key, value] of Object.entries(given)) {
    if (value === undefined) continue;
    answers[key] = typeof value === "boolean" ? (value ? "yes" : "no") : Array.isArray(value) ? value.join(",") : value;
  }
  const missing: Question[] = [];
  for (const question of QUESTIONS) {
    if (answers[question.key] !== undefined) continue;
    // The sign-in questions' defaults come from the app's address: without it, only it is missing.
    if (question.when && (answers.appUrl === undefined || !question.when(answers))) continue;
    const fallback = question.fallback?.(answers);
    if (options.yes && fallback !== undefined) {
      answers[question.key] = fallback;
    } else if (options.ask && !options.yes) {
      for (;;) {
        const reply = (await options.ask(question.prompt, fallback)).trim();
        if (!reply && fallback === undefined) continue; // no default: ask again
        answers[question.key] = reply || fallback!;
        break;
      }
    } else {
      // Nothing to ask with: name every missing answer rather than wait on stdin.
      missing.push(question);
      if (question.key === "signIn") answers.signIn = "no";
    }
  }
  if (missing.length > 0) {
    const flags = missing.map((q) => q.flag);
    throw new Error(
      options.yes
        ? `cherami init: ${flags.join(", ")} ${flags.length === 1 ? "has" : "have"} no default; pass ${flags.length === 1 ? "it" : "them"} as flags`
        : `cherami init: no terminal to ask in, so pass the answers as flags: ${flags.join(", ")} (or --yes to take the defaults where there are some)`,
    );
  }
  // --jwks-url and --issuer are never asked: a key pair is the advanced option ("Use a key pair").
  const signIn = isYes(answers.signIn!)
    ? {
        jwksUrl: answers.jwksUrl ?? null,
        issuer: answers.issuer ?? null,
        signInUrl: answers.signInUrl!,
        adminUserIds: (answers.admins ?? "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      }
    : null;
  return validate({ url: answers.url!, name: answers.name!, appUrl: answers.appUrl!, signIn });
}

function validate(answers: InitAnswers): InitAnswers {
  const url = (label: string, value: string) => {
    if (!/^https?:\/\//.test(value) || !URL.canParse(value)) {
      throw new Error(`cherami init: ${label} must be an http(s) URL, not "${value}"`);
    }
  };
  if (!answers.name.trim()) throw new Error("cherami init: --name can't be empty");
  url("--url", answers.url);
  try {
    parseLocation(answers.url, "--url");
  } catch (error) {
    throw new Error(`cherami init: ${(error as Error).message.replace(/^cherami: /, "")}`, { cause: error });
  }
  url("--app-url", answers.appUrl);
  if (answers.signIn) {
    if (answers.signIn.jwksUrl !== null) url("--jwks-url", answers.signIn.jwksUrl);
    // Any string can be the issuer (JWT's StringOrURI), as in host.issuer.
    if (answers.signIn.issuer !== null && !answers.signIn.issuer.trim()) {
      throw new Error("cherami init: --issuer can't be empty");
    }
    url("--sign-in-url", answers.signIn.signInUrl.replace("{returnTo}", "x"));
    if (!answers.signIn.signInUrl.includes("{returnTo}")) {
      throw new Error("cherami init: --sign-in-url must contain {returnTo}, where the board puts its return URL");
    }
  }
  return answers;
}

/** Runs init in options.cwd: checks nothing would be overwritten, writes the files and prints what's next. */
export async function init(options: InitOptions) {
  const { cwd, log } = options;
  const packagePath = join(cwd, "package.json");
  if (!existsSync(packagePath)) {
    throw new Error(
      "cherami init: no package.json here. Run it in the board's folder, after pnpm add github:woostack-labs/cherami#vX.Y.Z",
    );
  }
  const pkg = JSON.parse(readFileSync(packagePath, "utf8")) as { type?: string; scripts?: Record<string, string> };
  // The paths are fixed, so check them before asking anything.
  const clashes = INIT_PATHS.filter((path) => existsSync(join(cwd, path)));
  for (const [name, command] of Object.entries(INIT_SCRIPTS)) {
    const current = pkg.scripts?.[name];
    if (current !== undefined && current !== command) clashes.push(`package.json "scripts.${name}"`);
  }
  if (pkg.type !== undefined && pkg.type !== "module") clashes.push(`package.json "type": "${pkg.type}"`);
  if (clashes.length > 0 && !options.force) {
    throw new Error(
      `cherami init: these already exist, so nothing was written:\n  ${clashes.join("\n  ")}\nMove them aside, or run again with --force to replace them.`,
    );
  }
  const answers = await collectAnswers(options);
  const files = initFiles(answers);

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  pkg.type = "module"; // Node loads the TypeScript config as a module.
  pkg.scripts = { ...pkg.scripts, ...INIT_SCRIPTS };
  writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
  log(`cherami: wrote ${Object.keys(files).join(", ")}, and the dev and deploy scripts in package.json`);
  if (answers.signIn && !answers.signIn.jwksUrl) log(writeSecret(cwd));
  log(nextSteps(answers, options.version));
  return { answers, files: Object.keys(files) };
}

/**
 * Puts a new shared secret in .dev.vars for local runs (wrangler dev reads it), keeping any other
 * lines, or keeps the one already there. It's never printed or written anywhere else.
 */
function writeSecret(cwd: string) {
  const path = join(cwd, DEV_VARS);
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (SECRET_LINE.test(current)) return `cherami: kept the CHERAMI_SECRET already in ${DEV_VARS}`;
  const separator = current && !current.endsWith("\n") ? "\n" : "";
  writeFileSync(path, `${current}${separator}CHERAMI_SECRET=${newSecret()}\n`, { mode: 0o600 });
  return `cherami: wrote a new CHERAMI_SECRET to ${DEV_VARS}, which .gitignore keeps out of git`;
}

function nextSteps(answers: InitAnswers, version: string) {
  const worker = workerName(answers.name);
  const location = parseLocation(answers.url, "--url");
  const local = isLocal(location);
  const lines = [
    "",
    "Next steps:",
    "  1. Run the board locally. This applies the migrations to a local database, then starts wrangler dev:",
    "       pnpm dev",
    "  2. Before you deploy:",
    `     - Create the database and put the database_id it prints in wrangler.jsonc:`,
    `         pnpm exec wrangler d1 create ${worker}`,
    ...(local
      ? [
          "     - Choose the board's address and set url in cherami.config.ts to it. Then add its route to wrangler.jsonc:",
          "       on its own hostname, a Custom Domain:",
          ...routeLines(parseLocation("https://feedback.example.com"), "         "),
          "       or under a path of your site, zone routes for the path and everything under it:",
          ...routeLines(parseLocation("https://example.com/feedback"), "         "),
        ]
      : location.basePath
        ? [
            `     - wrangler.jsonc routes ${new URL(location.origin).hostname}${location.basePath} and everything under it to the board.`,
            `       The zone, ${zoneName(new URL(location.origin).hostname)}, must be on this Cloudflare account and its hostname proxied.`,
          ]
        : [`     - wrangler.jsonc gives the board ${new URL(location.origin).hostname} as a Custom Domain.`]),
    // A secret-only board can't start without its secret, so it's set before the first deploy.
    ...(answers.signIn && !answers.signIn.jwksUrl
      ? [
          `     - Give the board its sign-in secret. This reads it from ${DEV_VARS} without printing it:`,
          `         ${SECRET_COPY}`,
          `       Without it, the deployed board answers 500 to every request and logs that CHERAMI_SECRET isn't set.`,
        ]
      : []),
    "     - Then deploy. This applies the migrations to the real database first:",
    "         pnpm run deploy",
  ];
  if (answers.signIn?.jwksUrl) lines.push(...keyPairSteps(answers, version));
  else if (answers.signIn) lines.push(...secretSteps(answers, version));
  return lines.join("\n");
}

/** The app's side of sign-in with the shared secret: the secret in both places, and one route. */
function secretSteps(answers: InitAnswers, version: string) {
  const { signInUrl, issuer } = answers.signIn!;
  const board = parseLocation(answers.url, "--url").url;
  return [
    "",
    `Sign-in: the board and ${answers.name}'s server share the secret in ${DEV_VARS}. Never commit it. The board gets it`,
    `in step 2 above; give ${answers.name}'s server the same value as its CHERAMI_SECRET environment variable or secret,`,
    `before it deploys the route below. For a Worker, run the step 2 command in its folder with this folder's ${DEV_VARS};`,
    `locally, copy the line into its own ${DEV_VARS} or .env.`,
    "",
    `Then add one route to ${answers.name}'s server with cherami/host, installed there at the same tag`,
    `(pnpm add github:woostack-labs/cherami#v${version}). cherami init doesn't change your app:`,
    "",
    `  import { signInHandler } from "cherami/host";`,
    "",
    `  // GET ${new URL(signInUrl.replace("{returnTo}", "")).pathname}`,
    `  const feedbackSignIn = signInHandler({`,
    `    boardUrl: ${str(board)},`,
    `    secret: env.CHERAMI_SECRET,`,
    ...(issuer ? [`    issuer: ${str(issuer)},`] : []),
    `    // The person signed in to ${answers.name}, as { id, name }, or null.`,
    `    getUser: async (request) => currentUser(request),`,
    `    // Someone signed out: through ${answers.name}'s sign-in, then back to returnHere. Never called for the`,
    `    // board's "don't prompt" check (autoSignIn): that answers "not signed in" by itself.`,
    `    signIn: (request, returnHere) =>`,
    `      Response.redirect(new URL(\`/login?next=\${encodeURIComponent(returnHere)}\`, request.url).href, 303),`,
    `  });`,
    "",
    `Connect sign-in explains each step: ${SIGN_IN_GUIDE}`,
  ];
}

/** The app's side of sign-in with a key pair: publish the public key, and mint in the route. */
function keyPairSteps(answers: InitAnswers, version: string) {
  const { jwksUrl, issuer, signInUrl } = answers.signIn!;
  const board = parseLocation(answers.url, "--url").url;
  return [
    "",
    `Sign-in needs two routes on ${answers.name}'s server. cherami init doesn't change your app; add them with cherami/host,`,
    `installed there at the same tag (pnpm add github:woostack-labs/cherami#v${version}):`,
    "",
    `  import { handoffRedirect, isNoPrompt, jwksResponse, publicJwks } from "cherami/host";`,
    "",
    `  const key = { privateKey: JSON.parse(env.FEEDBACK_SIGNING_KEY), kid: "feedback-1", alg: "ES256" };`,
    "",
    `  // GET ${new URL(jwksUrl!).pathname}`,
    `  return jwksResponse(await publicJwks([{ key: key.privateKey, kid: key.kid, alg: key.alg }]));`,
    "",
    `  // GET ${new URL(signInUrl.replace("{returnTo}", "")).pathname}`,
    `  const user = await currentUser(request);`,
    `  // Someone signed out goes through ${answers.name}'s sign-in first, unless the board asked "don't prompt".`,
    `  if (!user && !isNoPrompt(request)) return Response.redirect(loginUrl(request.url), 303);`,
    `  const location = await handoffRedirect({`,
    `    returnTo: url.searchParams.get("return_to"),`,
    `    boardUrl: ${str(board)},`,
    ...(issuer ? [`    issuer: ${str(issuer)},`] : []),
    `    // null answers "not signed in", with no token.`,
    `    user: user ? { id: user.id, name: user.displayName } : null,`,
    `    key,`,
    `  });`,
    `  if (!location) return new Response("Not a sign-in from the feedback board", { status: 400 });`,
    `  return Response.redirect(location, 303);`,
    "",
    `Use a key pair, in Connect sign-in, explains each step, including the signing key: ${SIGN_IN_GUIDE}#use-a-key-pair`,
  ];
}
