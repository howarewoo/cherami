// `cherami init`: writes a board's files into the current folder from a few answers. The files are
// the ones the docs' Quick start shows (its "what init writes" reference); a test keeps them equal.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export interface InitAnswers {
  /** The board's own address, such as http://localhost:8787 or https://feedback.lantern.example. */
  origin: string;
  /** The host app's name, shown in the board's header. */
  name: string;
  /** The host app's address: the back link, and the default for the sign-in addresses. */
  appUrl: string;
  /** The sign-in addresses, or null for a read-only board. */
  signIn: { jwksUrl: string; issuer: string; signInUrl: string; adminUserIds: string[] } | null;
}

/** The scripts init adds to package.json: migrations always run before the board does. */
export const INIT_SCRIPTS = {
  dev: "wrangler d1 migrations apply DB --local && wrangler dev",
  deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy",
};

const DEFAULT_ORIGIN = "http://localhost:8787";
const SIGN_IN_GUIDE = "https://github.com/howarewoo/cherami/blob/main/apps/landing/content/docs/guides/sign-in.mdx";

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

/** The defaults for the sign-in addresses, from the host app's address. */
export function signInDefaults(appUrl: string) {
  const app = trimSlash(appUrl);
  return {
    jwksUrl: `${app}/.well-known/jwks.json`,
    issuer: app,
    signInUrl: `${app}/feedback/sign-in?return_to={returnTo}`,
  };
}

/** The files init writes. */
export const INIT_PATHS = [
  "src/worker.ts",
  "wrangler.jsonc",
  ".gitignore",
  "cherami.config.ts",
  "theme.css",
  "logo.svg",
];

/** Every file init writes, by path (INIT_PATHS), with its contents. */
export function initFiles(answers: InitAnswers): Record<string, string> {
  const worker = workerName(answers.name);
  const host = answers.signIn
    ? `  host: {
    jwksUrl: ${str(answers.signIn.jwksUrl)},
    issuer: ${str(answers.signIn.issuer)},
    signInUrl: ${str(answers.signIn.signInUrl)},${
      answers.signIn.adminUserIds.length > 0
        ? `\n    adminUserIds: [${answers.signIn.adminUserIds.map(str).join(", ")}],`
        : ""
    }
  },
`
    : `  // No host: a read-only board. Add one to let people sign in and post (see "Connect sign-in").
`;
  return {
    "src/worker.ts": `import { createWorker } from "cherami";
import config from "../cherami.config";

export default createWorker(config);
`,
    "wrangler.jsonc": `{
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
}
`,
    ".gitignore": `node_modules/
dist/
.wrangler/
.signing-key.json
`,
    "cherami.config.ts": `import { defineConfig } from "cherami/config";

export default defineConfig({
  origin: ${str(trimSlash(answers.origin))},
  name: ${str(answers.name)},
  label: "Feedback",
  logo: { src: "./logo.svg", alt: "" },
  backLink: { label: ${str(`Back to ${answers.name}`)}, href: ${str(answers.appUrl)} },
  theme: "./theme.css",
${host}});
`,
    "theme.css": `:root {
  --ca-color-accent: light-dark(#a8660d, #f2c46b);
  --ca-color-accent-soft: light-dark(#fbefdc, #3a2c14);
  --ca-font-heading: Georgia, "Times New Roman", serif;
  --ca-radius-md: 4px;
}
`,
    "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#a8660d"/></svg>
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
  { key: "origin", flag: "--origin", prompt: "The board's address", fallback: () => DEFAULT_ORIGIN },
  { key: "appUrl", flag: "--app-url", prompt: "Your app's address, for the back link and sign-in" },
  {
    key: "signIn",
    flag: "--sign-in or --no-sign-in",
    prompt: "Do people sign in through your app to post and vote? (yes/no)",
    fallback: () => "yes",
  },
  ...(
    [
      ["jwksUrl", "--jwks-url", "Where your app publishes its signing keys (host.jwksUrl)"],
      ["issuer", "--issuer", "Your app's token issuer (host.issuer)"],
      ["signInUrl", "--sign-in-url", "Your app's sign-in route, with {returnTo} (host.signInUrl)"],
    ] as const
  ).map(([key, flag, prompt]) => ({
    key,
    flag,
    prompt,
    fallback: (answers: Record<string, string>) => signInDefaults(answers.appUrl!)[key],
    when: (answers: Record<string, string>) => isYes(answers.signIn!),
  })),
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
  /** Answers given as flags. */
  given: { [key in "name" | "origin" | "appUrl" | "jwksUrl" | "issuer" | "signInUrl"]?: string | undefined } & {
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
  const { given } = options;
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
  const signIn = isYes(answers.signIn!)
    ? {
        jwksUrl: answers.jwksUrl!,
        issuer: answers.issuer!,
        signInUrl: answers.signInUrl!,
        adminUserIds: (answers.admins ?? "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      }
    : null;
  return validate({ origin: answers.origin!, name: answers.name!, appUrl: answers.appUrl!, signIn });
}

function validate(answers: InitAnswers): InitAnswers {
  const url = (label: string, value: string) => {
    if (!/^https?:\/\//.test(value) || !URL.canParse(value)) {
      throw new Error(`cherami init: ${label} must be an http(s) URL, not "${value}"`);
    }
  };
  if (!answers.name.trim()) throw new Error("cherami init: --name can't be empty");
  url("--origin", answers.origin);
  if (new URL(answers.origin).pathname !== "/") {
    throw new Error(`cherami init: --origin must be an origin with no path, such as https://feedback.example.com`);
  }
  url("--app-url", answers.appUrl);
  if (answers.signIn) {
    url("--jwks-url", answers.signIn.jwksUrl);
    // Any string can be the issuer (JWT's StringOrURI), as in host.issuer.
    if (!answers.signIn.issuer.trim()) throw new Error("cherami init: --issuer can't be empty");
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
      "cherami init: no package.json here. Run it in the board's folder, after pnpm add github:howarewoo/cherami#vX.Y.Z",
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
  log(nextSteps(answers, options.version));
  return { answers, files: Object.keys(files) };
}

function nextSteps(answers: InitAnswers, version: string) {
  const worker = workerName(answers.name);
  const hostname = new URL(answers.origin).hostname;
  const local = hostname === "localhost" || hostname === "127.0.0.1";
  const lines = [
    "",
    "Next steps:",
    "  1. Run the board locally. This applies the migrations to a local database, then starts wrangler dev:",
    "       pnpm dev",
    "  2. Before you deploy:",
    `     - Create the database and put the database_id it prints in wrangler.jsonc:`,
    `         pnpm exec wrangler d1 create ${worker}`,
    `     - Add the board's hostname to wrangler.jsonc as a Custom Domain route:`,
    `         "routes": [{ "pattern": "${local ? "feedback.example.com" : hostname}", "custom_domain": true }],`,
    ...(local ? ["     - Set origin in cherami.config.ts to that hostname's https:// address."] : []),
    "     - Then deploy. This applies the migrations to the real database first:",
    "         pnpm run deploy",
  ];
  if (answers.signIn) {
    const { jwksUrl, issuer, signInUrl } = answers.signIn;
    lines.push(
      "",
      `Sign-in needs two routes on ${answers.name}'s server. cherami init doesn't change your app; add them with cherami/host,`,
      `installed there at the same tag (pnpm add github:howarewoo/cherami#v${version}):`,
      "",
      `  import { handoffRedirect, jwksResponse, publicJwks } from "cherami/host";`,
      "",
      `  const key = { privateKey: JSON.parse(env.FEEDBACK_SIGNING_KEY), kid: "feedback-1", alg: "ES256" };`,
      "",
      `  // GET ${new URL(jwksUrl).pathname}`,
      `  return jwksResponse(await publicJwks([{ key: key.privateKey, kid: key.kid, alg: key.alg }]));`,
      "",
      `  // GET ${new URL(signInUrl.replace("{returnTo}", "")).pathname}, once the person is signed in to ${answers.name}`,
      `  const location = await handoffRedirect({`,
      `    returnTo: url.searchParams.get("return_to"),`,
      `    boardOrigin: ${str(trimSlash(answers.origin))},`,
      `    issuer: ${str(issuer)},`,
      `    user: { id: user.id, name: user.displayName },`,
      `    key,`,
      `  });`,
      `  if (!location) return new Response("Not a sign-in from the feedback board", { status: 400 });`,
      `  return Response.redirect(location, 303);`,
      "",
      `Connect sign-in explains each step, including the signing key: ${SIGN_IN_GUIDE}`,
    );
  }
  return lines.join("\n");
}
