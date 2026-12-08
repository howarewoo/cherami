#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { a as resolveConfig, n as brandUrl, t as brandFiles } from "./resolve-DGv9A2_e.js";
// src/cli/brand-assets.ts
/**
* The local brand files a config serves, as public URL -> absolute file path. Paths are relative
* to the config's folder. Two different files can't share a name, because both would be served
* from the same /brand/ URL.
*/
function brandAssets(config, configDir) {
	const assets = /* @__PURE__ */ new Map();
	for (const path of brandFiles(config)) {
		const file = isAbsolute(path) ? path : resolve(configDir, path);
		const url = brandUrl(path);
		const existing = assets.get(url);
		if (existing && existing !== file) throw new Error(`cherami: two brand files share the name ${url.slice(7)}`);
		assets.set(url, file);
	}
	return assets;
}
// src/cli/build.ts
/** Loads a host's cherami.config.ts (or .js/.mjs). TypeScript needs Node 22.18 or later. */
async function loadConfig(configPath) {
	let module;
	try {
		module = await import(pathToFileURL(configPath).href);
	} catch (error) {
		if (configPath.endsWith(".ts") && error instanceof Error && /Unknown file extension|strip/i.test(error.message)) throw new Error(`cherami: can't load ${configPath}: TypeScript configs need Node 22.18 or later`, { cause: error });
		throw error;
	}
	if (!module.default) throw new Error(`cherami: ${configPath} has no default export (export default defineConfig({…}))`);
	return module.default;
}
/**
* Assembles the board's static files for Wrangler: the package's prebuilt UI, plus the host's
* brand files (logo, favicon, theme, custom CSS and `files`) under brand/. Checks the config too,
* so a mistake fails the build rather than the deploy.
*/
async function buildBoard(options) {
	const { configPath, outDir, clientDir } = options;
	const config = await loadConfig(configPath);
	resolveConfig(config, brandUrl);
	const assets = brandAssets(config, dirname(configPath));
	for (const file of assets.values()) if (!(await stat(file).catch(() => null))?.isFile()) throw new Error(`cherami: brand file not found: ${relative(dirname(configPath), file)}`);
	await rm(outDir, {
		recursive: true,
		force: true
	});
	await cp(clientDir, outDir, { recursive: true });
	await mkdir(join(outDir, "brand"), { recursive: true });
	for (const [url, file] of assets) await cp(file, join(outDir, url));
	return {
		files: [...assets.keys()],
		outDir: resolve(outDir)
	};
}
// src/cli/init.ts
/** The scripts init adds to package.json: migrations always run before the board does. */
const INIT_SCRIPTS = {
	dev: "wrangler d1 migrations apply DB --local && wrangler dev",
	deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy"
};
const DEFAULT_ORIGIN = "http://localhost:8787";
const SIGN_IN_GUIDE = "https://github.com/howarewoo/cherami/blob/main/apps/landing/content/docs/guides/sign-in.mdx";
/** The Worker and database name: lantern-feedback for Lantern. */
const workerName = (name) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "")}-feedback`.replace(/^-/, "");
const str = (value) => JSON.stringify(value);
const trimSlash = (url) => url.replace(/\/+$/, "");
/** The defaults for the sign-in addresses, from the host app's address. */
function signInDefaults(appUrl) {
	const app = trimSlash(appUrl);
	return {
		jwksUrl: `${app}/.well-known/jwks.json`,
		issuer: app,
		signInUrl: `${app}/feedback/sign-in?return_to={returnTo}`
	};
}
/** The files init writes. */
const INIT_PATHS = [
	"src/worker.ts",
	"wrangler.jsonc",
	".gitignore",
	"cherami.config.ts",
	"theme.css",
	"logo.svg"
];
/** Every file init writes, by path (INIT_PATHS), with its contents. */
function initFiles(answers) {
	const worker = workerName(answers.name);
	const host = answers.signIn ? `  host: {
    jwksUrl: ${str(answers.signIn.jwksUrl)},
    issuer: ${str(answers.signIn.issuer)},
    signInUrl: ${str(answers.signIn.signInUrl)},${answers.signIn.adminUserIds.length > 0 ? `\n    adminUserIds: [${answers.signIn.adminUserIds.map(str).join(", ")}],` : ""}
  },
` : `  // No host: a read-only board. Add one to let people sign in and post (see "Connect sign-in").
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
`
	};
}
const QUESTIONS = [
	{
		key: "name",
		flag: "--name",
		prompt: "Your app's name, shown in the board's header"
	},
	{
		key: "origin",
		flag: "--origin",
		prompt: "The board's address",
		fallback: () => DEFAULT_ORIGIN
	},
	{
		key: "appUrl",
		flag: "--app-url",
		prompt: "Your app's address, for the back link and sign-in"
	},
	{
		key: "signIn",
		flag: "--sign-in or --no-sign-in",
		prompt: "Do people sign in through your app to post and vote? (yes/no)",
		fallback: () => "yes"
	},
	...[
		[
			"jwksUrl",
			"--jwks-url",
			"Where your app publishes its signing keys (host.jwksUrl)"
		],
		[
			"issuer",
			"--issuer",
			"Your app's token issuer (host.issuer)"
		],
		[
			"signInUrl",
			"--sign-in-url",
			"Your app's sign-in route, with {returnTo} (host.signInUrl)"
		]
	].map(([key, flag, prompt]) => ({
		key,
		flag,
		prompt,
		fallback: (answers) => signInDefaults(answers.appUrl)[key],
		when: (answers) => isYes(answers.signIn)
	})),
	{
		key: "admins",
		flag: "--admin",
		prompt: "Host user IDs that may moderate, comma-separated (blank for none)",
		fallback: () => "",
		when: (answers) => isYes(answers.signIn)
	}
];
const isYes = (answer) => /^(y|yes|true)$/i.test(answer.trim());
/** Collects the answers from flags, then defaults (--yes) or questions. */
async function collectAnswers(options) {
	const answers = {};
	const { given } = options;
	for (const [key, value] of Object.entries(given)) {
		if (value === void 0) continue;
		answers[key] = typeof value === "boolean" ? value ? "yes" : "no" : Array.isArray(value) ? value.join(",") : value;
	}
	const missing = [];
	for (const question of QUESTIONS) {
		if (answers[question.key] !== void 0) continue;
		if (question.when && (answers.appUrl === void 0 || !question.when(answers))) continue;
		const fallback = question.fallback?.(answers);
		if (options.yes && fallback !== void 0) answers[question.key] = fallback;
		else if (options.ask && !options.yes) for (;;) {
			const reply = (await options.ask(question.prompt, fallback)).trim();
			if (!reply && fallback === void 0) continue;
			answers[question.key] = reply || fallback;
			break;
		}
		else {
			missing.push(question);
			if (question.key === "signIn") answers.signIn = "no";
		}
	}
	if (missing.length > 0) {
		const flags = missing.map((q) => q.flag);
		throw new Error(options.yes ? `cherami init: ${flags.join(", ")} ${flags.length === 1 ? "has" : "have"} no default; pass ${flags.length === 1 ? "it" : "them"} as flags` : `cherami init: no terminal to ask in, so pass the answers as flags: ${flags.join(", ")} (or --yes to take the defaults where there are some)`);
	}
	const signIn = isYes(answers.signIn) ? {
		jwksUrl: answers.jwksUrl,
		issuer: answers.issuer,
		signInUrl: answers.signInUrl,
		adminUserIds: (answers.admins ?? "").split(",").map((id) => id.trim()).filter(Boolean)
	} : null;
	return validate({
		origin: answers.origin,
		name: answers.name,
		appUrl: answers.appUrl,
		signIn
	});
}
function validate(answers) {
	const url = (label, value) => {
		if (!/^https?:\/\//.test(value) || !URL.canParse(value)) throw new Error(`cherami init: ${label} must be an http(s) URL, not "${value}"`);
	};
	if (!answers.name.trim()) throw new Error("cherami init: --name can't be empty");
	url("--origin", answers.origin);
	if (new URL(answers.origin).pathname !== "/") throw new Error(`cherami init: --origin must be an origin with no path, such as https://feedback.example.com`);
	url("--app-url", answers.appUrl);
	if (answers.signIn) {
		url("--jwks-url", answers.signIn.jwksUrl);
		if (!answers.signIn.issuer.trim()) throw new Error("cherami init: --issuer can't be empty");
		url("--sign-in-url", answers.signIn.signInUrl.replace("{returnTo}", "x"));
		if (!answers.signIn.signInUrl.includes("{returnTo}")) throw new Error("cherami init: --sign-in-url must contain {returnTo}, where the board puts its return URL");
	}
	return answers;
}
/** Runs init in options.cwd: checks nothing would be overwritten, writes the files and prints what's next. */
async function init(options) {
	const { cwd, log } = options;
	const packagePath = join(cwd, "package.json");
	if (!existsSync(packagePath)) throw new Error("cherami init: no package.json here. Run it in the board's folder, after pnpm add github:howarewoo/cherami#vX.Y.Z");
	const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
	const clashes = INIT_PATHS.filter((path) => existsSync(join(cwd, path)));
	for (const [name, command] of Object.entries(INIT_SCRIPTS)) {
		const current = pkg.scripts?.[name];
		if (current !== void 0 && current !== command) clashes.push(`package.json "scripts.${name}"`);
	}
	if (pkg.type !== void 0 && pkg.type !== "module") clashes.push(`package.json "type": "${pkg.type}"`);
	if (clashes.length > 0 && !options.force) throw new Error(`cherami init: these already exist, so nothing was written:\n  ${clashes.join("\n  ")}\nMove them aside, or run again with --force to replace them.`);
	const answers = await collectAnswers(options);
	const files = initFiles(answers);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(cwd, path)), { recursive: true });
		writeFileSync(join(cwd, path), text);
	}
	pkg.type = "module";
	pkg.scripts = {
		...pkg.scripts,
		...INIT_SCRIPTS
	};
	writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
	log(`cherami: wrote ${Object.keys(files).join(", ")}, and the dev and deploy scripts in package.json`);
	log(nextSteps(answers, options.version));
	return {
		answers,
		files: Object.keys(files)
	};
}
function nextSteps(answers, version) {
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
		...local ? ["     - Set origin in cherami.config.ts to that hostname's https:// address."] : [],
		"     - Then deploy. This applies the migrations to the real database first:",
		"         pnpm run deploy"
	];
	if (answers.signIn) {
		const { jwksUrl, issuer, signInUrl } = answers.signIn;
		lines.push("", `Sign-in needs two routes on ${answers.name}'s server. cherami init doesn't change your app; add them with cherami/host,`, `installed there at the same tag (pnpm add github:howarewoo/cherami#v${version}):`, "", `  import { handoffRedirect, jwksResponse, publicJwks } from "cherami/host";`, "", `  const key = { privateKey: JSON.parse(env.FEEDBACK_SIGNING_KEY), kid: "feedback-1", alg: "ES256" };`, "", `  // GET ${new URL(jwksUrl).pathname}`, `  return jwksResponse(await publicJwks([{ key: key.privateKey, kid: key.kid, alg: key.alg }]));`, "", `  // GET ${new URL(signInUrl.replace("{returnTo}", "")).pathname}, once the person is signed in to ${answers.name}`, `  const location = await handoffRedirect({`, `    returnTo: url.searchParams.get("return_to"),`, `    boardOrigin: ${str(trimSlash(answers.origin))},`, `    issuer: ${str(issuer)},`, `    user: { id: user.id, name: user.displayName },`, `    key,`, `  });`, `  if (!location) return new Response("Not a sign-in from the feedback board", { status: 400 });`, `  return Response.redirect(location, 303);`, "", `Connect sign-in explains each step, including the signing key: ${SIGN_IN_GUIDE}`);
	}
	return lines.join("\n");
}
// src/cli/migrate.ts
/**
* Each dialect's migrations folder, relative to dist/ in the package. Every dialect has the same
* numbered migrations (test/node/migrate.test.ts checks), so a schema change lands in all of them.
*/
const MIGRATIONS_DIR = {
	sqlite: "migrations",
	postgres: "migrations-postgres"
};
const LIBSQL_URL = /^(file:|libsql:|https?:|wss?:)/;
const POSTGRES_URL = /^postgres(ql)?:\/\//;
/**
* Opens the database a URL names: a libSQL URL (`file:`, `libsql://`, `https://`, `wss://`) is
* SQLite through `@libsql/client`, and a `postgres://` or `postgresql://` URL is Postgres through
* `pg`. The host installs the one it uses.
*/
async function openDatabase(url, authToken) {
	if (POSTGRES_URL.test(url)) {
		let Client;
		try {
			({Client} = (await import("pg")).default);
		} catch (error) {
			throw new Error("cherami migrate: a Postgres database needs pg; install it beside cherami", { cause: error });
		}
		const client = new Client(postgresConfig(url));
		await client.connect();
		return postgresTarget(client);
	}
	if (LIBSQL_URL.test(url) || url === ":memory:") {
		let libsql;
		try {
			libsql = await import("@libsql/client");
		} catch (error) {
			throw new Error("cherami migrate: a libSQL database needs @libsql/client; install it beside cherami", { cause: error });
		}
		return libsqlTarget(libsql.createClient(authToken ? {
			url,
			authToken
		} : { url }));
	}
	const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(url)?.[0] ?? url;
	throw new Error(`cherami migrate: can't migrate a ${scheme} database; use a libSQL URL (file:, libsql://, https://) or a Postgres URL (postgres://)`);
}
/**
* `pg`'s settings for a Postgres URL. DATABASE_CA_CERT, when set, holds the PEM certificate of the
* CA the server's certificate must chain to (Supabase's, say), for hosts where a file path in the
* URL's `sslrootcert` doesn't reach the running code, such as a Vercel Function. pg then checks
* the certificate and the server's name, as `sslmode=verify-full` does. TLS settings in the URL
* (`sslmode`, `sslrootcert`) take precedence in pg, so leave them out when you use it.
*/
function postgresConfig(url, ca = process.env.DATABASE_CA_CERT) {
	return ca ? {
		connectionString: url,
		ssl: { ca }
	} : { connectionString: url };
}
/** Migrating a libSQL database. Applied migrations are recorded in cherami_migrations. */
function libsqlTarget(client) {
	let ready;
	return {
		dialect: "sqlite",
		async apply(name, sql) {
			ready ??= client.execute("CREATE TABLE IF NOT EXISTS cherami_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
			await ready;
			const tx = await client.transaction("write");
			try {
				if ((await tx.execute({
					sql: "SELECT 1 FROM cherami_migrations WHERE name = ?",
					args: [name]
				})).rows.length > 0) return false;
				await tx.executeMultiple(sql);
				await tx.execute({
					sql: "INSERT INTO cherami_migrations (name, applied_at) VALUES (?, ?)",
					args: [name, Date.now()]
				});
				await tx.commit();
				return true;
			} finally {
				tx.close();
			}
		},
		close: () => client.close()
	};
}
/**
* Migrating a Postgres database over one connection. Applied migrations are recorded in
* cherami_migrations, as on libSQL. Each migration runs in one transaction holding an advisory
* lock, so two deploys migrating at once take turns. It names no prepared statement and holds no
* lock past its transaction, so it works through a transaction-mode pooler too.
*/
function postgresTarget(client) {
	return {
		dialect: "postgres",
		async apply(name, sql) {
			await client.query("BEGIN");
			try {
				await client.query("SELECT pg_advisory_xact_lock(hashtext('cherami_migrations'))");
				await client.query("CREATE TABLE IF NOT EXISTS cherami_migrations (name TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)");
				if ((await client.query("SELECT 1 FROM cherami_migrations WHERE name = $1", [name])).rows.length > 0) {
					await client.query("ROLLBACK");
					return false;
				}
				await client.query(sql);
				await client.query("INSERT INTO cherami_migrations (name, applied_at) VALUES ($1, $2)", [name, Date.now()]);
				await client.query("COMMIT");
				return true;
			} catch (error) {
				await client.query("ROLLBACK").catch(() => {});
				throw error;
			}
		},
		close: () => client.end()
	};
}
/**
* Applies a dialect's pending migrations from `dir` in file-name order. A migration that's
* already recorded is skipped, so a second run changes nothing. Returns the ones it applied.
*/
async function migrate(target, dir, log = () => {}) {
	const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
	const applied = [];
	for (const file of files) if (await target.apply(file, await readFile(join(dir, file), "utf8"))) {
		applied.push(file);
		log(`cherami: applied ${file}`);
	}
	log(applied.length ? `cherami: ${applied.length} migration(s) applied` : "cherami: no migrations to apply");
	return applied;
}
// src/cli/theme.ts
const REFERENCE = /\{([^{}]+)\}/g;
const WHOLE_REFERENCE = /^\{([^{}]+)\}$/;
const GENERIC_FAMILIES = /* @__PURE__ */ new Set([
	"serif",
	"sans-serif",
	"monospace",
	"cursive",
	"fantasy",
	"system-ui",
	"ui-serif",
	"ui-sans-serif",
	"ui-monospace",
	"ui-rounded",
	"math",
	"emoji",
	"fangsong"
]);
const FONT_WEIGHTS = {
	thin: 100,
	hairline: 100,
	"extra-light": 200,
	"ultra-light": 200,
	light: 300,
	normal: 400,
	regular: 400,
	book: 400,
	medium: 500,
	"semi-bold": 600,
	"demi-bold": 600,
	bold: 700,
	"extra-bold": 800,
	"ultra-bold": 800,
	black: 900,
	heavy: 900,
	"extra-black": 950,
	"ultra-black": 950
};
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/** Merges token files; a later file's tokens and groups win over an earlier one's. */
function mergeTokens(trees) {
	const merge = (into, from) => {
		for (const [key, value] of Object.entries(from)) {
			const existing = into[key];
			if (isObject(existing) && isObject(value) && !("$value" in value)) merge(existing, value);
			else into[key] = structuredClone(value);
		}
		return into;
	};
	return trees.reduce((all, tree) => merge(all, tree), {});
}
/** Every token by its dot path, with its $type (inherited from the nearest group that sets one). */
function flatten(tree) {
	const tokens = /* @__PURE__ */ new Map();
	const walk = (node, path, inherited) => {
		const type = typeof node.$type === "string" ? node.$type : inherited;
		if ("$value" in node) {
			tokens.set(path.join("."), {
				value: node.$value,
				type
			});
			return;
		}
		for (const [key, child] of Object.entries(node)) if (!key.startsWith("$") && isObject(child)) walk(child, [...path, key], type);
	};
	walk(tree, [], void 0);
	return tokens;
}
const number = (value, what) => {
	if (typeof value !== "number") throw new Error(`${what} must be a number`);
	return String(Number(value.toFixed(6)));
};
function measure(value, what) {
	if (typeof value === "string" || typeof value === "number") return String(value);
	if (isObject(value) && "value" in value && typeof value.unit === "string") return `${number(value.value, what)}${value.unit}`;
	throw new Error(`${what} is not a dimension or duration`);
}
function color(value, what) {
	if (typeof value === "string") return value;
	if (!isObject(value) || typeof value.colorSpace !== "string" || !Array.isArray(value.components)) throw new Error(`${what} is not a colour`);
	const alpha = value.alpha === void 0 ? 1 : value.alpha;
	if (typeof value.hex === "string" && alpha === 1) return value.hex;
	const parts = value.components.map((c) => c === "none" ? "none" : number(c, what)).join(" ");
	const withAlpha = alpha === 1 ? parts : `${parts} / ${number(alpha, what)}`;
	const space = value.colorSpace;
	return [
		"hsl",
		"hwb",
		"lab",
		"lch",
		"oklab",
		"oklch"
	].includes(space) ? `${space}(${withAlpha})` : `color(${space} ${withAlpha})`;
}
function fontFamily(value, what) {
	if (typeof value === "string") return value;
	if (!Array.isArray(value) || !value.every((f) => typeof f === "string")) throw new Error(`${what} is not a font family`);
	return value.map((f) => GENERIC_FAMILIES.has(f) || /^["']/.test(f) ? f : `"${f}"`).join(", ");
}
function shadow(value, what, resolve) {
	if (Array.isArray(value)) return value.map((layer) => shadow(layer, what, resolve)).join(", ");
	if (!isObject(value)) throw new Error(`${what} is not a shadow`);
	const length = (key) => value[key] === void 0 ? "0" : resolve(value[key], "dimension");
	const parts = [
		length("offsetX"),
		length("offsetY"),
		length("blur"),
		length("spread")
	];
	if (value.color !== void 0) parts.push(resolve(value.color, "color"));
	return `${value.inset === true ? "inset " : ""}${parts.join(" ")}`;
}
/** Converts a token value to CSS by its type. */
function toCss(value, type, what, resolve) {
	switch (type) {
		case "color": return color(value, what);
		case "dimension":
		case "duration": return measure(value, what);
		case "fontFamily": return fontFamily(value, what);
		case "fontWeight":
			if (typeof value === "string" && value in FONT_WEIGHTS) return String(FONT_WEIGHTS[value]);
			if (typeof value === "number") return String(value);
			throw new Error(`${what} is not a font weight`);
		case "cubicBezier":
			if (!Array.isArray(value) || value.length !== 4) throw new Error(`${what} is not a cubic Bézier`);
			return `cubic-bezier(${value.map((n) => number(n, what)).join(", ")})`;
		case "number": return number(value, what);
		case "shadow": return shadow(value, what, resolve);
		default:
			if (typeof value === "string" || typeof value === "number") return String(value);
			throw new Error(`${what} has type ${type ?? "(none)"}, which can't be written as one CSS value`);
	}
}
function resolver(tokens) {
	const resolveToken = (path, seen) => {
		if (seen.includes(path)) throw new Error(`token {${path}} refers to itself: ${[...seen, path].join(" -> ")}`);
		const token = tokens.get(path);
		if (!token) throw new Error(`no token {${path}}`);
		return { css: resolveValue(token.value, token.type, `{${path}}`, [...seen, path]) };
	};
	const resolveValue = (value, type, what, seen) => {
		const alias = typeof value === "string" ? WHOLE_REFERENCE.exec(value) : null;
		if (alias) return resolveToken(alias[1].trim(), seen).css;
		return toCss(value, type, what, (inner, innerType) => resolveValue(inner, innerType, what, seen));
	};
	return (path) => resolveToken(path, []).css;
}
function mappedValue(value, resolve, property) {
	if (typeof value === "number") return String(value);
	if (typeof value === "string") return value.replace(REFERENCE, (_, path) => resolve(path.trim()));
	if (isObject(value) && "light" in value && "dark" in value) return `light-dark(${mappedValue(value.light, resolve, property)}, ${mappedValue(value.dark, resolve, property)})`;
	throw new Error(`${property}: use a token reference, a CSS value, or { "light": …, "dark": … }`);
}
function declarations(entries, resolve, contract) {
	return Object.entries(entries).map(([property, value]) => {
		if (!contract.has(property)) throw new Error(`${property} isn't a theme contract property`);
		let css;
		try {
			css = mappedValue(value, resolve, property);
		} catch (error) {
			throw new Error(`${property}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
		}
		if (/[;{}]|<\//.test(css)) throw new Error(`${property}: the value ${JSON.stringify(css)} isn't one CSS value`);
		return `${property}: ${css};`;
	});
}
/** Reads the contract's property names from contract.css. */
function contractProperties(contractCss) {
	return new Set([...contractCss.matchAll(/(--ca-[\w-]+)\s*:/g)].map((m) => m[1]));
}
/** Builds theme.css from merged tokens and a mapping. `sources` names the inputs in the header. */
function buildTheme(options) {
	const { mapping, contract } = options;
	if (!isObject(mapping) || !isObject(mapping.properties)) throw new Error("the mapping needs a \"properties\" object of --ca-* properties");
	const unknown = Object.keys(mapping).filter((key) => ![
		"properties",
		"contrast",
		"$schema",
		"$description"
	].includes(key));
	if (unknown.length > 0) throw new Error(`unknown mapping keys: ${unknown.join(", ")}`);
	if (mapping.contrast !== void 0 && !isObject(mapping.contrast)) throw new Error("\"contrast\" must be an object");
	const resolve = resolver(flatten(mergeTokens(options.tokens)));
	const indent = (lines, depth) => lines.map((line) => `${"  ".repeat(depth)}${line}`).join("\n");
	const blocks = [`:root {\n${indent(declarations(mapping.properties, resolve, contract), 1)}\n}`];
	if (mapping.contrast && Object.keys(mapping.contrast).length > 0) {
		const lines = declarations(mapping.contrast, resolve, contract);
		blocks.push(`@media (prefers-contrast: more) {\n  :root {\n${indent(lines, 2)}\n  }\n}`);
	}
	return `${`/*\n  Generated by \`cherami theme\` from ${options.sources.join(", ")}.\n  Don't edit it: change the tokens or the mapping, then run it again.\n*/`}\n${blocks.join("\n\n")}\n`;
}
// src/cli/upgrade.ts
const REPOSITORY = "https://github.com/howarewoo/cherami";
const installSpec = (tag) => `github:howarewoo/cherami#${tag}`;
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
function parseVersion(text) {
	const match = SEMVER.exec(text.trim());
	if (!match) return null;
	return {
		major: +match[1],
		minor: +match[2],
		patch: +match[3],
		pre: match[4]?.split(".") ?? []
	};
}
/** Semver precedence: negative when a is older than b, 0 when equal, positive when newer. */
function compareVersions(a, b) {
	const x = parseVersion(a);
	const y = parseVersion(b);
	if (!x || !y) throw new Error(`cherami upgrade: not a version: ${x ? b : a}`);
	const core = x.major - y.major || x.minor - y.minor || x.patch - y.patch;
	if (core !== 0) return Math.sign(core);
	if (x.pre.length === 0 || y.pre.length === 0) return Math.sign(y.pre.length - x.pre.length);
	for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
		const p = x.pre[i];
		const q = y.pre[i];
		if (p === void 0) return -1;
		if (q === void 0) return 1;
		if (p === q) continue;
		const pn = /^\d+$/.test(p);
		const qn = /^\d+$/.test(q);
		if (pn && qn) return Math.sign(Number(p) - Number(q));
		if (pn !== qn) return pn ? -1 : 1;
		return p < q ? -1 : 1;
	}
	return 0;
}
/** The release tags (`vX.Y.Z`, with any pre-release) in `git ls-remote --tags` output. */
function releaseTags(lsRemote) {
	const tags = /* @__PURE__ */ new Set();
	for (const line of lsRemote.split("\n")) {
		const tag = /\trefs\/tags\/(v[^\s^]+)(\^\{\})?$/.exec(line.trim())?.[1];
		if (tag && parseVersion(tag)) tags.add(tag);
	}
	return [...tags].sort(compareVersions);
}
/** The tag to move to: `to` when given (it must exist), otherwise the newest release that isn't a pre-release. */
function pickTarget(tags, to) {
	if (to) {
		const tag = to.startsWith("v") ? to : `v${to}`;
		if (!parseVersion(tag)) throw new Error(`cherami upgrade: --to needs a version such as v1.2.3, not "${to}"`);
		if (!tags.includes(tag)) throw new Error(`cherami upgrade: there's no release tag ${tag} in ${REPOSITORY}`);
		return tag;
	}
	const releases = tags.filter((tag) => parseVersion(tag).pre.length === 0);
	if (releases.length === 0) throw new Error(`cherami upgrade: found no release tags in ${REPOSITORY}`);
	return releases.at(-1);
}
/** CHANGELOG.md's released sections newer than `from`, up to and including `to`, newest first. */
function changelogSections(changelog, from, to) {
	const headings = [...changelog.matchAll(/^## \[([^\]]+)\][^\n]*$/gm)];
	const sections = [];
	headings.forEach((match, i) => {
		const version = match[1];
		if (!parseVersion(version)) return;
		if (compareVersions(version, from) <= 0 || compareVersions(version, to) > 0) return;
		const end = headings[i + 1]?.index ?? changelog.length;
		const body = changelog.slice(match.index + match[0].length, end).replace(/^\[[^\]]+\]: .*$/gm, "").trim();
		sections.push({
			version,
			heading: match[0].replace(/^## /, ""),
			body
		});
	});
	return sections;
}
/** The lines of a section that mention a breaking change. */
const breakingLines = (section) => section.body.split("\n").filter((line) => /\bbreaking\b/i.test(line) && !/^#+\s/.test(line)).map((line) => line.replace(/^\s*[-*]\s+/, "").trim());
const LOCKFILES = [
	["pnpm-lock.yaml", "pnpm"],
	["package-lock.json", "npm"],
	["yarn.lock", "yarn"],
	["bun.lock", "bun"],
	["bun.lockb", "bun"]
];
/** The package manager whose lockfile is in `cwd` or the nearest folder above it (a workspace's root). */
function detectPackageManager(cwd) {
	for (let dir = cwd;; dir = dirname(dir)) {
		const found = LOCKFILES.find(([file]) => existsSync(join(dir, file)));
		if (found) return found[1];
		if (dirname(dir) === dir) return null;
	}
}
/** The command that installs `spec` with a package manager. */
function installCommand(manager, spec, dev) {
	const add = manager === "npm" ? ["npm", "install"] : [manager, "add"];
	const devFlag = dev ? [manager === "npm" || manager === "pnpm" ? "--save-dev" : "--dev"] : [];
	return [
		...add,
		...devFlag,
		spec
	];
}
/** The installed cherami package's folder, from `cwd` up. */
function installedPackage(cwd) {
	for (let dir = cwd;; dir = dirname(dir)) {
		const path = join(dir, "node_modules", "cherami");
		if (existsSync(join(path, "package.json"))) return path;
		if (dirname(dir) === dir) return null;
	}
}
const migrations = (pkg) => {
	const dir = join(pkg, "dist", "migrations");
	return existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".sql")) : [];
};
/** Runs upgrade in `cwd` and returns the exit code. */
async function upgrade(options, io) {
	const { cwd } = options;
	const { log } = io;
	const packagePath = join(cwd, "package.json");
	const pkg = existsSync(packagePath) ? JSON.parse(readFileSync(packagePath, "utf8")) : null;
	const dev = pkg?.devDependencies?.cherami !== void 0 && pkg.dependencies?.cherami === void 0;
	if (!pkg || (pkg.dependencies?.cherami ?? pkg.devDependencies?.cherami) === void 0) throw new Error("cherami upgrade: run it in the board's folder, where package.json depends on cherami");
	const installed = installedPackage(cwd);
	if (!installed) throw new Error("cherami upgrade: cherami isn't installed here; install your dependencies first");
	const readVersion = () => JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).version;
	const current = `v${readVersion()}`;
	const target = pickTarget(releaseTags(await io.listTags()), options.to);
	const order = compareVersions(target, current);
	if (order === 0 || order < 0 && !options.to) {
		log(`cherami: ${current} is installed, the ${options.to ? "version you asked for" : "latest release"}.`);
		return 0;
	}
	if (options.check) {
		log(order > 0 ? `cherami: ${target} is available; ${current} is installed. Run cherami upgrade${options.to ? ` --to ${target}` : ""} to move to it.` : `cherami: ${current} is installed; ${target} is older.`);
		return 2;
	}
	const manager = detectPackageManager(cwd);
	if (!manager) throw new Error(`cherami upgrade: found no lockfile here or above, so no package manager to use. Install ${installSpec(target)} with yours.`);
	const before = migrations(installed);
	const command = installCommand(manager, installSpec(target), dev);
	log(`cherami: moving from ${current} to ${target}: ${command.join(" ")}`);
	await io.install(command, cwd);
	const now = `v${readVersion()}`;
	if (now !== target) throw new Error(`cherami upgrade: ${command.join(" ")} ran, but ${now} is installed, not ${target}`);
	const run = (script) => manager === "npm" ? `npm run ${script}` : `${manager} run ${script}`;
	const deploy = pkg.scripts?.deploy ? `     ${run("deploy")}   (applies the migrations to the real database, then deploys)` : `     ${manager} exec wrangler d1 migrations apply DB --remote\n     ${manager} exec wrangler deploy`;
	if (order < 0) {
		log([`cherami: ${target} is installed, an older version than ${current}.`, "Migrations only move forward: if the newer version applied any to your database, restore it with D1 Time Travel before you deploy this one."].join("\n"));
		return 0;
	}
	const sections = changelogSections(readFileSync(join(installed, "CHANGELOG.md"), "utf8"), current, target);
	const added = migrations(installed).filter((file) => !before.includes(file));
	const breaking = sections.flatMap((section) => breakingLines(section).map((line) => `  ${section.version}: ${line}`));
	const lines = [`cherami: ${target} is installed. What changed since ${current}:`, ""];
	for (const section of sections) lines.push(`## ${section.heading}`, "", section.body, "");
	lines.push(breaking.length > 0 ? `Breaking changes:\n${breaking.join("\n")}` : "Breaking changes: none listed in the changelog.", added.length > 0 ? `New migrations: ${added.join(", ")}. Apply them before you deploy.` : "New migrations: none.", "", "cherami upgrade doesn't apply migrations or deploy. Next:", `  1. Try it locally: ${pkg.scripts?.dev ? run("dev") : `${manager} exec wrangler d1 migrations apply DB --local && ${manager} exec wrangler dev`}`, `  2. Apply the migrations to the real database, then deploy:`, deploy, `  3. Move cherami/host in your app's server to ${target} too, if it uses it.`);
	log(lines.join("\n"));
	return 0;
}
// src/cli/index.ts
const packageFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const USAGE = `Usage:
  cherami build [--config cherami.config.ts] [--out dist/client]
      Copies the prebuilt board UI and your brand files into --out, for Wrangler's assets.
  cherami theme <tokens.json…> --map <mapping.json> [--out theme.css]
      Writes theme.css from W3C Design Tokens and a mapping of --ca-* properties to tokens.
  cherami init [options]
      Writes a board's files into this folder: src/worker.ts, wrangler.jsonc, .gitignore,
      cherami.config.ts, theme.css and logo.svg, and dev and deploy scripts in package.json.
      Asks for each answer not given as a flag:
        --name <name>            your app's name, shown in the board's header
        --origin <url>           the board's address (default http://localhost:8787)
        --app-url <url>          your app's address, for the back link and sign-in
        --sign-in, --no-sign-in  whether people sign in through your app (default yes)
        --jwks-url <url>         host.jwksUrl (default <app-url>/.well-known/jwks.json)
        --issuer <issuer>        host.issuer, any string (default <app-url>)
        --sign-in-url <url>      host.signInUrl (default <app-url>/feedback/sign-in?return_to={returnTo})
        --admin <id>             a host user ID that may moderate; repeat it or separate with commas
        --yes, -y                take the defaults and ask nothing
        --force                  replace files that already exist
  cherami upgrade [--to vX.Y.Z] [--check]
      Installs the latest release (or --to's) with this folder's package manager and prints the
      changelog in between. Never applies migrations or deploys. --check only reports: exit
      code 0 when current, 2 when another release is available.
  cherami migrate [--database <url>]
      Applies the board's pending migrations to a Node host's database, and records them so a
      second run changes nothing. The URL defaults to DATABASE_URL: a libSQL URL (file:board.db,
      libsql://…) or a Postgres URL (postgres://…). A Turso token comes from
      DATABASE_AUTH_TOKEN, and a Postgres server's CA certificate (PEM) from DATABASE_CA_CERT. Workers
      hosts use wrangler d1 migrations apply instead.`;
const version = () => JSON.parse(readFileSync(packageFile("../package.json"), "utf8")).version;
async function main(argv) {
	const [command, ...rest] = argv;
	if (command === "build") {
		const { values } = parseArgs({
			args: rest,
			options: {
				config: {
					type: "string",
					default: "cherami.config.ts"
				},
				out: {
					type: "string",
					default: "dist/client"
				}
			}
		});
		const result = await buildBoard({
			configPath: resolve(values.config),
			outDir: resolve(values.out),
			clientDir: packageFile("client")
		});
		console.log(`cherami: board UI and ${result.files.length} brand file(s) written to ${values.out}`);
		return;
	}
	if (command === "theme") {
		const { values, positionals } = parseArgs({
			args: rest,
			allowPositionals: true,
			options: {
				map: { type: "string" },
				out: { type: "string" }
			}
		});
		if (!values.map || positionals.length === 0) throw new Error(`cherami theme needs token files and --map\n\n${USAGE}`);
		const readJson = async (path) => JSON.parse(await readFile(resolve(path), "utf8"));
		const css = buildTheme({
			tokens: await Promise.all(positionals.map(readJson)),
			mapping: await readJson(values.map),
			contract: contractProperties(await readFile(packageFile("theme/contract.css"), "utf8")),
			sources: [...positionals, values.map].map((path) => basename(path))
		});
		if (values.out) {
			await writeFile(resolve(values.out), css);
			console.log(`cherami: wrote ${values.out}`);
		} else process.stdout.write(css);
		return;
	}
	if (command === "init") {
		const { values } = parseArgs({
			args: rest,
			allowNegative: true,
			options: {
				name: { type: "string" },
				origin: { type: "string" },
				"app-url": { type: "string" },
				"sign-in": { type: "boolean" },
				"jwks-url": { type: "string" },
				issuer: { type: "string" },
				"sign-in-url": { type: "string" },
				admin: {
					type: "string",
					multiple: true
				},
				yes: {
					type: "boolean",
					short: "y",
					default: false
				},
				force: {
					type: "boolean",
					default: false
				}
			}
		});
		const prompt = process.stdin.isTTY && process.stdout.isTTY ? createInterface({
			input: process.stdin,
			output: process.stdout
		}) : null;
		try {
			await init({
				cwd: process.cwd(),
				given: {
					name: values.name,
					origin: values.origin,
					appUrl: values["app-url"],
					signIn: values["sign-in"],
					jwksUrl: values["jwks-url"],
					issuer: values.issuer,
					signInUrl: values["sign-in-url"],
					admins: values.admin
				},
				yes: values.yes,
				force: values.force,
				ask: prompt && ((question, fallback) => prompt.question(`${question}${fallback ? ` [${fallback}]` : ""}: `)),
				log: (message) => console.log(message),
				version: version()
			});
		} finally {
			prompt?.close();
		}
		return;
	}
	if (command === "upgrade") {
		const { values } = parseArgs({
			args: rest,
			options: {
				to: { type: "string" },
				check: {
					type: "boolean",
					default: false
				}
			}
		});
		process.exitCode = await upgrade({
			cwd: process.cwd(),
			to: values.to,
			check: values.check
		}, {
			listTags: () => new Promise((done, fail) => execFile("git", [
				"ls-remote",
				"--tags",
				REPOSITORY
			], {
				env: {
					...process.env,
					GIT_TERMINAL_PROMPT: "0"
				},
				timeout: 6e4
			}, (error, stdout) => error ? fail(/* @__PURE__ */ new Error(`cherami upgrade: couldn't list ${REPOSITORY}'s tags: ${error.message}`)) : done(stdout))),
			install: ([bin, ...args], cwd) => new Promise((done, fail) => spawn(bin, args, {
				cwd,
				stdio: "inherit",
				shell: process.platform === "win32"
			}).on("error", fail).on("exit", (code) => code === 0 ? done() : fail(/* @__PURE__ */ new Error(`cherami upgrade: ${bin} exited with ${code}`)))),
			log: (message) => console.log(message)
		});
		return;
	}
	if (command === "migrate") {
		const { values } = parseArgs({
			args: rest,
			options: { database: { type: "string" } }
		});
		const url = values.database ?? process.env.DATABASE_URL;
		if (!url) throw new Error(`cherami migrate needs --database or DATABASE_URL\n\n${USAGE}`);
		const target = await openDatabase(url, process.env.DATABASE_AUTH_TOKEN);
		try {
			await migrate(target, packageFile(MIGRATIONS_DIR[target.dialect]), (message) => console.log(message));
		} finally {
			await target.close();
		}
		return;
	}
	console.log(USAGE);
	if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}
main(process.argv.slice(2)).catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
