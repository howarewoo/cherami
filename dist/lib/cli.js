#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { n as brandUrl, o as resolveConfig, t as brandFiles } from "./resolve-BxWDwYnh.js";
import { r as parseLocation } from "./location-CrVlNbII.js";
import { c as STATE_PARAM, m as mintHandoffToken, s as PROMPT_PARAM, t as LAUNCH_PARAM, u as createLaunchUrl } from "./host-DuiCuM0o.js";
import { randomBytes } from "node:crypto";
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
// src/cli/check.ts
/** The throwaway user the round trip signs in. It never posts, votes or moderates. */
const TEST_USER = {
	id: "cherami-check",
	name: "cherami check"
};
/** The clock difference the board allows a token, in seconds (as in ../worker/handoff.ts). */
const CLOCK_SKEW = 30;
const TIMEOUT = 1e4;
/** Each failure the check reports. `problem` is quoted in the sign-in guide's troubleshooting. */
const PROBLEMS = {
	unreachable: {
		problem: "The board isn't reachable",
		fix: "Check the address, that the board is deployed, and that its DNS record and route (a Custom Domain or zone routes in wrangler.jsonc, or your proxy) send this address to it."
	},
	notFound: {
		problem: "Nothing answers at the board's address (404)",
		fix: "Check the board's route: a Custom Domain or zone routes for the path in wrangler.jsonc, your proxy, or your Vercel routes. A board on a path needs the path and everything under it."
	},
	notABoard: {
		problem: "The page at this address isn't a Cher Ami board",
		fix: "The address answers, but with something else, or redirects. Check the board's route and its url setting, and that the address is the one people open."
	},
	boardError: {
		problem: "The board answers with an error",
		fix: "Read the board's log (pnpm exec wrangler tail, or your server's log). The board doesn't start explains the messages, such as a missing CHERAMI_SECRET."
	},
	wrongLocation: {
		problem: "The board's url setting isn't this address",
		fix: "Set url in cherami.config.ts to the board's public address, the one people open, then build and deploy it. Sign-in tokens are made for that address."
	},
	notMigrated: {
		problem: "The board's database isn't migrated",
		fix: "Apply the migrations: pnpm exec wrangler d1 migrations apply DB --remote on Cloudflare, or cherami migrate on a Node server or Vercel. Apply them on every upgrade, before you deploy."
	},
	databaseUnavailable: {
		problem: "The board can't use its database",
		fix: "Check the database binding (DB in wrangler.jsonc) or DATABASE_URL and its token, and read the board's log for cherami: health check failed."
	},
	signInOff: {
		problem: "Sign-in isn't configured on the board",
		fix: "Add host with signInUrl to cherami.config.ts (Connect sign-in), then build and deploy the board. Without it the board is read-only."
	},
	routeUnreachable: {
		problem: "Your app's sign-in route isn't reachable",
		fix: "Check the address in host.signInUrl and that your app is deployed there."
	},
	routeMissing: {
		problem: "Your app's sign-in route isn't there (404)",
		fix: "Add the route at the address in host.signInUrl, such as signInHandler from cherami/host, or point host.signInUrl at the route you have, then deploy."
	},
	routeRefusesBoard: {
		problem: "Your app's sign-in route refuses the board's return URL",
		fix: "boardUrl in your app must be the board's url exactly, including the path for a board on one. A wrong boardUrl also gives tokens the wrong audience."
	},
	routeError: {
		problem: "Your app's sign-in route answers with an error",
		fix: "Read your app's log. A missing or short CHERAMI_SECRET in your app makes signInHandler throw when the app starts."
	},
	routeNoSignIn: {
		problem: "Your app's sign-in route doesn't send a signed-out visitor to its sign-in",
		fix: "Send someone signed out through your app's login and back to the route, as signInHandler's signIn does with returnHere."
	},
	routeSignsInAnyone: {
		problem: "Your app's sign-in route signs in a visitor who isn't signed in",
		fix: "getUser must return null when nobody is signed in to your app. Otherwise anyone who opens the route gets a token."
	},
	foreignReturnTo: {
		problem: "Your app's sign-in route accepts a return_to that isn't the board",
		fix: "Check return_to with signInHandler, handoffRedirect or checkReturnTo, and answer 400 for anything that isn't a page on the board: never redirect there, with a token or with login_required. Otherwise anyone could collect a token for a signed-in person."
	},
	noPrompt: {
		problem: "Your app's sign-in route doesn't answer prompt=none with login_required",
		fix: "host.autoSignIn is on, so the route must send someone signed out straight back with #error=login_required and never show its login screen. Use signInHandler from this release, or check isNoPrompt(request) first. Until then, turn host.autoSignIn off."
	},
	keySet: {
		problem: "The key set at host.jwksUrl isn't usable",
		fix: "Serve your public keys there with publicJwks and jwksResponse: status 200 and a JSON key set with a kid and an algorithm in host.algorithms."
	},
	shortSecret: {
		problem: "The secret is shorter than 32 bytes",
		fix: "Use the board's CHERAMI_SECRET, such as the one cherami init made in .dev.vars."
	},
	clock: {
		problem: "The clocks differ by more than 30 seconds",
		fix: "Set the clock right (NTP) on the machine that's off: this one, your app's server or the board's. Tokens allow 30 seconds of difference."
	},
	wrongSecret: {
		problem: "Wrong secret: the board refused a token signed with this CHERAMI_SECRET",
		fix: "Give the board and your app the same CHERAMI_SECRET and deploy both; check for a stray space or newline. A board with only a key pair has no secret to check it with. If the board sets host.issuer, pass it with --issuer."
	},
	wrongAudience: {
		problem: "Wrong audience: the board expects tokens for another address",
		fix: "Set the board's url to the address people open it at, and pass the same address as boardUrl in your app."
	},
	rateLimited: {
		problem: "Too many sign-ins from this address",
		fix: "The board takes 20 token exchanges a minute from one address. Wait a minute and run the check again."
	},
	signInUnavailable: {
		problem: "The board couldn't check the token: sign-in isn't available",
		fix: "The board couldn't fetch your key set. See Sign-in isn't available right now."
	},
	signInFailed: {
		problem: "The board answered the sign-in with an unexpected error",
		fix: "Read the board's log for the request. A custom auth adapter must accept tokens from cherami/host for the check's round trip."
	},
	launchRefused: {
		problem: "The board refused a launch token",
		fix: "Read the board's log for cherami: rejected launch token. A custom auth adapter needs verifyLaunch to accept launch links."
	},
	testUserAdmin: {
		problem: "The test user cherami-check is an admin",
		fix: "Remove cherami-check from host.adminUserIds: the check's test user must never be an admin."
	}
};
const reason = (error) => {
	const cause = error?.cause;
	if (typeof cause?.code === "string") return cause.code;
	if (error instanceof Error && error.name === "TimeoutError") return `no answer within ${TIMEOUT / 1e3} seconds`;
	if (typeof cause?.message === "string") return cause.message;
	return error instanceof Error ? error.message : String(error);
};
/** A URL without its query and fragment, for a detail line. */
const short = (url) => url.split(/[?#]/)[0];
const randomId = () => `cherami-check-${crypto.randomUUID().replace(/-/g, "")}`;
const readConfig = (html) => {
	const json = /<script id="cherami-config" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
	if (!json) return null;
	try {
		return JSON.parse(json);
	} catch {
		return null;
	}
};
/**
* Checks the board at `options.url` and its host app's sign-in, reporting each step. Resolves to
* every step; any `fail` means the setup needs fixing.
*/
async function checkBoard(options, deps = {}) {
	const board = parseLocation(options.url, "the board's address");
	const fetchImpl = deps.fetch ?? fetch;
	const steps = [];
	const add = (step) => {
		steps.push(step);
		deps.report?.(step);
	};
	const pass = (title, detail) => add({
		status: "pass",
		title,
		...detail ? { detail } : {}
	});
	const skip = (title, detail) => add({
		status: "skip",
		title,
		detail
	});
	const fail = (title, problem, detail) => add({
		status: "fail",
		title,
		...PROBLEMS[problem],
		...detail ? { detail } : {}
	});
	const request = (url, init = {}) => fetchImpl(url, {
		redirect: "manual",
		signal: AbortSignal.timeout(TIMEOUT),
		...init
	});
	const json = async (response) => await response.json().catch(() => null) ?? {};
	const answers = `The board answers at ${board.url}`;
	let page;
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
	const boardDate = Date.parse(page.headers.get("date") ?? "");
	const skew = Number.isNaN(boardDate) ? null : Math.round((boardDate - (sentAt + Date.now()) / 2) / 1e3);
	const { signIn } = config;
	const configured = signIn ? `${signIn.origin}${config.basePath}` : null;
	const where = "Its url setting is this address";
	if (configured !== null && configured !== board.url) fail(where, "wrongLocation", `the board's url is ${configured}`);
	else if (config.basePath !== board.basePath) fail(where, "wrongLocation", `the board's path is ${config.basePath || "/ (the root of its host)"}`);
	else pass(where, configured === null ? "its path; the origin is public only with sign-in" : void 0);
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
	const configuredSignIn = "Sign-in is configured";
	if (!signIn) {
		if (options.secret) fail(configuredSignIn, "signInOff", "a secret was given, but the board has no host");
		else skip(configuredSignIn, "the board has no host, so it's read-only");
		return steps;
	}
	pass(configuredSignIn, `through ${signIn.appName}`);
	const home = `${configured}/`;
	const state = randomId();
	const returnTo = `${home}?${STATE_PARAM}=${state}`;
	const routeUrl = (back, noPrompt = false) => {
		const url = new URL(signIn.url.replace("{returnTo}", encodeURIComponent(back)));
		if (noPrompt) url.searchParams.set(PROMPT_PARAM, "none");
		return url.href;
	};
	const route = "Your app's sign-in route sends someone signed out to sign in, keeping the return URL";
	let routeAnswers = false;
	let routeStatus = null;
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
	const foreign = "Your app's sign-in route refuses a return_to that isn't the board";
	const off = [`https://cherami-check.invalid/?${STATE_PARAM}=${state}`];
	if (config.basePath) off.push(`${signIn.origin}${config.basePath}x/?${STATE_PARAM}=${state}`);
	const is4xx = (status) => status !== null && status >= 400 && status < 500;
	if (!routeAnswers) skip(foreign, "the sign-in route didn't answer");
	else {
		const baseline = /* @__PURE__ */ new Map([[false, routeStatus]]);
		const baselineFor = async (noPrompt) => {
			if (!baseline.has(noPrompt)) baseline.set(noPrompt, await request(routeUrl(returnTo, noPrompt)).then((r) => r.status, () => null));
			return baseline.get(noPrompt);
		};
		const honoured = [];
		const unclear = [];
		let refusesAll = false;
		for (const back of off) {
			let verdict = "unclear";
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
				} catch {}
				if (verdict !== "unclear") break;
			}
			if (verdict === "honoured") honoured.push(short(back));
			if (verdict === "unclear") unclear.push(short(back));
		}
		if (honoured.length) fail(foreign, "foreignReturnTo", `it sent a signed-out visitor to ${honoured.join(" and ")}`);
		else if (unclear.length) skip(foreign, refusesAll ? `it refuses prompt=none for the board's own address too, and sends someone signed out to its login otherwise, so this can't tell; it must refuse a return_to off the board, as signInHandler and handoffRedirect do` : `signed out, it sends ${unclear.join(" and ")} to its login, so this can't tell; it must refuse a return_to off the board, as signInHandler and handoffRedirect do, and answering prompt=none (host.autoSignIn) lets the check see it`);
		else pass(foreign);
	}
	const quiet = "Your app's sign-in route answers prompt=none with login_required";
	if (!signIn.auto) skip(quiet, "host.autoSignIn is off");
	else if (!routeAnswers) skip(quiet, "the sign-in route didn't answer");
	else try {
		const response = await request(routeUrl(returnTo, true));
		const location = response.headers.get("location") ?? "";
		if (response.status >= 300 && response.status < 400 && location === `${returnTo}#error=login_required`) pass(quiet);
		else fail(quiet, "noPrompt", location ? `it redirects to ${short(location)}` : `HTTP ${response.status}`);
	} catch (error) {
		fail(quiet, "routeUnreachable", reason(error));
	}
	const keys = "The key set at host.jwksUrl has a usable key";
	if (!options.jwksUrl) skip(keys, "no host.jwksUrl in the board's cherami.config.ts here");
	else {
		const algorithms = options.algorithms ?? ["RS256", "ES256"];
		try {
			const response = await request(options.jwksUrl);
			const set = response.ok ? await json(response) : {};
			const usable = Array.isArray(set.keys) ? set.keys.filter((key) => typeof key.kid === "string" && [
				"RSA",
				"EC",
				"OKP"
			].includes(String(key.kty)) && (key.alg === void 0 || algorithms.includes(String(key.alg)))) : [];
			if (usable.length) pass(keys, usable.length === 1 ? "1 key" : `${usable.length} keys`);
			else fail(keys, "keySet", response.ok ? `no key with a kid and one of ${algorithms.join(", ")}` : `HTTP ${response.status}`);
		} catch (error) {
			fail(keys, "keySet", reason(error));
		}
	}
	const roundTrip = "A test user signs in with the shared secret";
	const { secret, issuer } = options;
	if (!secret) {
		skip(roundTrip, "pass --secret, or set CHERAMI_SECRET in the environment or .dev.vars, to test it");
		return steps;
	}
	if (new TextEncoder().encode(secret).length < 32) {
		fail(roundTrip, "shortSecret");
		return steps;
	}
	const clock = "The board's clock and this machine's agree";
	const clockOff = skew !== null && Math.abs(skew) > CLOCK_SKEW;
	if (skew === null) skip(clock, "the board sent no Date header");
	else if (clockOff) fail(clock, "clock", `the board's clock is ${Math.abs(skew)} seconds ${skew > 0 ? "ahead" : "behind"}`);
	else pass(clock, Math.abs(skew) <= 1 ? "within a second" : `within ${Math.abs(skew)} seconds`);
	const signInWith = async (title, path, body, refused) => {
		let response;
		try {
			response = await request(`${board.url}${path}`, {
				method: "POST",
				headers: {
					origin: signIn.origin,
					"content-type": "application/json"
				},
				body: JSON.stringify(body)
			});
		} catch (error) {
			fail(title, "unreachable", reason(error));
			return false;
		}
		const answer = await json(response);
		if (response.ok) {
			const cookie = response.headers.get("set-cookie")?.split(";")[0];
			if (cookie) await request(`${board.url}/api/session`, {
				method: "DELETE",
				headers: {
					origin: signIn.origin,
					cookie
				}
			}).catch(() => {});
			if (answer.viewer?.admin === true) {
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
		} else if (response.status === 429) fail(title, "rateLimited", `try again in ${response.headers.get("retry-after") ?? "60"} seconds`);
		else if (response.status === 503) fail(title, "signInUnavailable");
		else if (response.status >= 500) fail(title, "boardError", status);
		else fail(title, "signInFailed", status);
		return false;
	};
	const tokenState = randomId();
	const signedIn = await signInWith(roundTrip, "/api/session", {
		token: await mintHandoffToken({
			boardUrl: board.url,
			user: TEST_USER,
			state: tokenState,
			secret,
			...issuer ? { issuer } : {}
		}),
		state: tokenState
	}, "wrongSecret");
	const launch = "The board accepts a launch token";
	if (!signedIn) {
		skip(launch, "the sign-in didn't work");
		return steps;
	}
	const link = await createLaunchUrl({
		boardUrl: board.url,
		user: TEST_USER,
		secret,
		...issuer ? { issuer } : {}
	});
	await signInWith(launch, "/api/session/launch", { token: new URL(link).hash.slice(`#${LAUNCH_PARAM}=`.length) }, "launchRefused");
	return steps;
}
// src/cli/init.ts
/** The scripts init adds to package.json: migrations always run before the board does. */
const INIT_SCRIPTS = {
	dev: "wrangler d1 migrations apply DB --local && wrangler dev",
	deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy"
};
const DEFAULT_URL = "http://localhost:8787";
const SIGN_IN_GUIDE = "https://github.com/woostack-labs/cherami/blob/main/apps/landing/content/docs/guides/sign-in.mdx";
/** The Worker and database name: lantern-feedback for Lantern. */
const workerName = (name) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "")}-feedback`.replace(/^-/, "");
const str = (value) => JSON.stringify(value);
const trimSlash = (url) => url.replace(/\/+$/, "");
/** The default sign-in route, from the host app's address. */
const defaultSignInUrl = (appUrl) => `${trimSlash(appUrl)}/feedback/sign-in?return_to={returnTo}`;
/** The local dev vars file Wrangler reads, where init keeps the shared secret. Never committed. */
const DEV_VARS = ".dev.vars";
const SECRET_LINE = /^CHERAMI_SECRET=/m;
/** Copies the secret from .dev.vars to the deployed board without printing it. */
const SECRET_COPY = `grep '^CHERAMI_SECRET=' ${DEV_VARS} | cut -d= -f2- | pnpm exec wrangler secret put CHERAMI_SECRET`;
/** A new shared secret: 32 random bytes, base64url (43 characters), used as it is. */
const newSecret = () => randomBytes(32).toString("base64url");
const isLocal = (location) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(location.origin).hostname);
/**
* The Cloudflare zone a route on `hostname` belongs to: its last two labels, such as lantern.example
* for app.lantern.example. A domain under a two-part suffix (example.co.uk) needs its zone set by hand.
*/
const zoneName = (hostname) => hostname.split(".").slice(-2).join(".");
/**
* The `routes` that send the board's requests to its Worker: a Custom Domain for a board at the root
* of its own host, or, for a board under a path of an existing site, zone routes for the path and
* everything under it (the board redirects the bare path to the path with a trailing slash).
*/
function workerRoutes(location) {
	const { hostname } = new URL(location.origin);
	if (!location.basePath) return [{
		pattern: hostname,
		custom_domain: true
	}];
	const zone = zoneName(hostname);
	return [{
		pattern: `${hostname}${location.basePath}`,
		zone_name: zone
	}, {
		pattern: `${hostname}${location.basePath}/*`,
		zone_name: zone
	}];
}
const routeLines = (location, indent) => workerRoutes(location).map((route) => `${indent}{ ${Object.entries(route).map(([key, value]) => `${str(key)}: ${JSON.stringify(value)}`).join(", ")} },`);
/** The files init writes. */
const INIT_PATHS = [
	"src/worker.ts",
	"wrangler.jsonc",
	".gitignore",
	"cherami.config.ts",
	"theme.css",
	"logo.svg"
];
/**
* Every file init writes, by path (INIT_PATHS), with its contents. The host owns them, so each
* starts with an MIT SPDX header: they're under the MIT License, not the AGPL (see LICENSE).
*/
function initFiles(answers) {
	const worker = workerName(answers.name);
	const { signIn } = answers;
	const location = parseLocation(answers.url, "--url");
	const routes = isLocal(location) ? "" : [
		location.basePath ? `  // The board under ${location.basePath} on ${new URL(location.origin).hostname}: zone routes for the path and everything under it.` : "  // The board on its own hostname, as a Custom Domain.",
		`  "routes": [`,
		...routeLines(location, "    "),
		"  ],",
		""
	].join("\n");
	const host = signIn ? [
		"  host: {",
		signIn.jwksUrl ? `    jwksUrl: ${str(signIn.jwksUrl)},` : "    // Your app signs people in with the secret it shares with the board, CHERAMI_SECRET (in .dev.vars).",
		...signIn.issuer ? [`    issuer: ${str(signIn.issuer)},`] : [],
		`    signInUrl: ${str(signIn.signInUrl)},`,
		...signIn.adminUserIds.length > 0 ? [`    adminUserIds: [${signIn.adminUserIds.map(str).join(", ")}],`] : [],
		"    // People signed in to your app arrive signed in: the board asks signInUrl once per browser session,",
		"    // marked \"don't prompt\" (prompt=none), and your route answers without showing its login screen.",
		"    autoSignIn: true,",
		"  },",
		""
	].join("\n") : `  // No host: a read-only board. Add one to let people sign in and post (see "Connect sign-in").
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
		key: "url",
		flag: "--url",
		prompt: "The board's address: its own host (https://feedback.example.com) or a path on your site (https://example.com/feedback)",
		fallback: () => DEFAULT_URL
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
	{
		key: "signInUrl",
		flag: "--sign-in-url",
		prompt: "Your app's sign-in route, with {returnTo} (host.signInUrl)",
		fallback: (answers) => defaultSignInUrl(answers.appUrl),
		when: (answers) => isYes(answers.signIn)
	},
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
	const { origin, ...given } = options.given;
	if (origin !== void 0) {
		if (given.url !== void 0) throw new Error("cherami init: pass --url or --origin, not both");
		given.url = origin;
	}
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
		jwksUrl: answers.jwksUrl ?? null,
		issuer: answers.issuer ?? null,
		signInUrl: answers.signInUrl,
		adminUserIds: (answers.admins ?? "").split(",").map((id) => id.trim()).filter(Boolean)
	} : null;
	return validate({
		url: answers.url,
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
	url("--url", answers.url);
	try {
		parseLocation(answers.url, "--url");
	} catch (error) {
		throw new Error(`cherami init: ${error.message.replace(/^cherami: /, "")}`, { cause: error });
	}
	url("--app-url", answers.appUrl);
	if (answers.signIn) {
		if (answers.signIn.jwksUrl !== null) url("--jwks-url", answers.signIn.jwksUrl);
		if (answers.signIn.issuer !== null && !answers.signIn.issuer.trim()) throw new Error("cherami init: --issuer can't be empty");
		url("--sign-in-url", answers.signIn.signInUrl.replace("{returnTo}", "x"));
		if (!answers.signIn.signInUrl.includes("{returnTo}")) throw new Error("cherami init: --sign-in-url must contain {returnTo}, where the board puts its return URL");
	}
	return answers;
}
/** Runs init in options.cwd: checks nothing would be overwritten, writes the files and prints what's next. */
async function init(options) {
	const { cwd, log } = options;
	const packagePath = join(cwd, "package.json");
	if (!existsSync(packagePath)) throw new Error("cherami init: no package.json here. Run it in the board's folder, after pnpm add github:woostack-labs/cherami#vX.Y.Z");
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
	if (answers.signIn && !answers.signIn.jwksUrl) log(writeSecret(cwd));
	log(nextSteps(answers, options.version));
	return {
		answers,
		files: Object.keys(files)
	};
}
/**
* Puts a new shared secret in .dev.vars for local runs (wrangler dev reads it), keeping any other
* lines, or keeps the one already there. It's never printed or written anywhere else.
*/
function writeSecret(cwd) {
	const path = join(cwd, DEV_VARS);
	const current = existsSync(path) ? readFileSync(path, "utf8") : "";
	if (SECRET_LINE.test(current)) return `cherami: kept the CHERAMI_SECRET already in ${DEV_VARS}`;
	const separator = current && !current.endsWith("\n") ? "\n" : "";
	writeFileSync(path, `${current}${separator}CHERAMI_SECRET=${newSecret()}\n`, { mode: 384 });
	return `cherami: wrote a new CHERAMI_SECRET to ${DEV_VARS}, which .gitignore keeps out of git`;
}
function nextSteps(answers, version) {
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
		...local ? [
			"     - Choose the board's address and set url in cherami.config.ts to it. Then add its route to wrangler.jsonc:",
			"       on its own hostname, a Custom Domain:",
			...routeLines(parseLocation("https://feedback.example.com"), "         "),
			"       or under a path of your site, zone routes for the path and everything under it:",
			...routeLines(parseLocation("https://example.com/feedback"), "         ")
		] : location.basePath ? [`     - wrangler.jsonc routes ${new URL(location.origin).hostname}${location.basePath} and everything under it to the board.`, `       The zone, ${zoneName(new URL(location.origin).hostname)}, must be on this Cloudflare account and its hostname proxied.`] : [`     - wrangler.jsonc gives the board ${new URL(location.origin).hostname} as a Custom Domain.`],
		...answers.signIn && !answers.signIn.jwksUrl ? [
			`     - Give the board its sign-in secret. This reads it from ${DEV_VARS} without printing it:`,
			`         ${SECRET_COPY}`,
			`       Without it, the deployed board answers 500 to every request and logs that CHERAMI_SECRET isn't set.`
		] : [],
		"     - Then deploy. This applies the migrations to the real database first:",
		"         pnpm run deploy"
	];
	if (answers.signIn?.jwksUrl) lines.push(...keyPairSteps(answers, version));
	else if (answers.signIn) lines.push(...secretSteps(answers, version));
	return lines.join("\n");
}
/** The app's side of sign-in with the shared secret: the secret in both places, and one route. */
function secretSteps(answers, version) {
	const { signInUrl, issuer } = answers.signIn;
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
		...issuer ? [`    issuer: ${str(issuer)},`] : [],
		`    // The person signed in to ${answers.name}, as { id, name }, or null.`,
		`    getUser: async (request) => currentUser(request),`,
		`    // Someone signed out: through ${answers.name}'s sign-in, then back to returnHere. Never called for the`,
		`    // board's "don't prompt" check (autoSignIn): that answers "not signed in" by itself.`,
		`    signIn: (request, returnHere) =>`,
		`      Response.redirect(new URL(\`/login?next=\${encodeURIComponent(returnHere)}\`, request.url).href, 303),`,
		`  });`,
		"",
		`Connect sign-in explains each step: ${SIGN_IN_GUIDE}`
	];
}
/** The app's side of sign-in with a key pair: publish the public key, and mint in the route. */
function keyPairSteps(answers, version) {
	const { jwksUrl, issuer, signInUrl } = answers.signIn;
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
		`  // GET ${new URL(jwksUrl).pathname}`,
		`  return jwksResponse(await publicJwks([{ key: key.privateKey, kid: key.kid, alg: key.alg }]));`,
		"",
		`  // GET ${new URL(signInUrl.replace("{returnTo}", "")).pathname}`,
		`  const user = await currentUser(request);`,
		`  // Someone signed out goes through ${answers.name}'s sign-in first, unless the board asked "don't prompt".`,
		`  if (!user && !isNoPrompt(request)) return Response.redirect(loginUrl(request.url), 303);`,
		`  const location = await handoffRedirect({`,
		`    returnTo: url.searchParams.get("return_to"),`,
		`    boardUrl: ${str(board)},`,
		...issuer ? [`    issuer: ${str(issuer)},`] : [],
		`    // null answers "not signed in", with no token.`,
		`    user: user ? { id: user.id, name: user.displayName } : null,`,
		`    key,`,
		`  });`,
		`  if (!location) return new Response("Not a sign-in from the feedback board", { status: 400 });`,
		`  return Response.redirect(location, 303);`,
		"",
		`Use a key pair, in Connect sign-in, explains each step, including the signing key: ${SIGN_IN_GUIDE}#use-a-key-pair`
	];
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
	return `${`/* SPDX-License-Identifier: MIT */\n/*\n  Generated by \`cherami theme\` from ${options.sources.join(", ")}.\n  Don't edit it: change the tokens or the mapping, then run it again.\n*/`}\n${blocks.join("\n\n")}\n`;
}
// src/cli/upgrade.ts
const REPOSITORY = "https://github.com/woostack-labs/cherami";
const installSpec = (tag) => `github:woostack-labs/cherami#${tag}`;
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
      cherami.config.ts, theme.css and logo.svg, and dev and deploy scripts in package.json. For a
      board on the web, wrangler.jsonc gets its route: a Custom Domain for its own hostname, or zone
      routes for a path on your site.
      With sign-in, it puts a new shared secret, CHERAMI_SECRET, in .dev.vars (kept out of git).
      Asks for each answer not given as a flag:
        --name <name>            your app's name, shown in the board's header
        --url <url>              the board's address: its own host, https://feedback.example.com,
                                 or a path on your site, https://example.com/feedback
                                 (default http://localhost:8787; --origin is the earlier name)
        --app-url <url>          your app's address, for the back link and sign-in
        --sign-in, --no-sign-in  whether people sign in through your app (default yes)
        --sign-in-url <url>      host.signInUrl (default <app-url>/feedback/sign-in?return_to={returnTo})
        --jwks-url <url>         host.jwksUrl: sign in with a key pair instead of a secret (never asked)
        --issuer <issuer>        host.issuer, any string (optional; never asked)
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
      hosts use wrangler d1 migrations apply instead.
  cherami check <board url> [--secret <secret>] [--issuer <issuer>] [--config cherami.config.ts]
      Tests a live board and its app's sign-in route, and names the problem: the board answers at
      its address and its url setting matches it, its database is migrated, and the sign-in route
      sends someone signed out to sign in, refuses a return_to off the board and, with
      host.autoSignIn on, answers prompt=none with login_required. With the shared secret (--secret,
      or CHERAMI_SECRET from the environment or .dev.vars) it also signs a test user, cherami-check,
      in and out with a sign-in token and a launch token. It never posts or votes, and never prints
      the secret. Run in the board's folder, it reads host.jwksUrl and host.issuer from its config.
      Exit code 0 when everything passes, 1 on any failure.`;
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
				url: { type: "string" },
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
					url: values.url,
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
	if (command === "check") {
		const { values, positionals } = parseArgs({
			args: rest,
			allowPositionals: true,
			options: {
				secret: { type: "string" },
				issuer: { type: "string" },
				config: { type: "string" }
			}
		});
		const [url] = positionals;
		if (!url || positionals.length > 1) throw new Error(`cherami check needs the board's address\n\n${USAGE}`);
		const configPath = resolve(values.config ?? "cherami.config.ts");
		const local = values.config !== void 0 ? await loadConfig(configPath) : existsSync(configPath) ? await loadConfig(configPath).catch((error) => {
			console.log(`cherami check: couldn't read cherami.config.ts, so checking without it: ${error.message}`);
			return null;
		}) : null;
		const secret = values.secret ?? (process.env.CHERAMI_SECRET || devVarsSecret());
		console.log(`cherami check ${url}`);
		const steps = await checkBoard({
			url,
			secret,
			issuer: values.issuer ?? local?.host?.issuer,
			jwksUrl: local?.host?.jwksUrl,
			algorithms: local?.host?.algorithms
		}, { report: (step) => console.log(formatStep(step)) });
		const count = (status) => steps.filter((step) => step.status === status).length;
		console.log(`\ncherami check: ${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped`);
		if (count("fail") > 0) process.exitCode = 1;
		return;
	}
	console.log(USAGE);
	if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}
/** CHERAMI_SECRET from .dev.vars in this folder, as `cherami init` writes it and `wrangler dev` reads it. */
function devVarsSecret() {
	if (!existsSync(".dev.vars")) return void 0;
	return (/^\s*CHERAMI_SECRET\s*=\s*(.*?)\s*$/m.exec(readFileSync(".dev.vars", "utf8"))?.[1])?.replace(/^(["'])(.*)\1$/, "$2") || void 0;
}
const MARK = {
	pass: "pass",
	fail: "FAIL",
	skip: "skip"
};
/** One step as a line, and for a failure the problem and the fix under it. */
function formatStep(step) {
	const head = `  ${MARK[step.status]}  ${step.title}`;
	if (step.status !== "fail") return step.detail ? `${head} (${step.detail})` : head;
	return `${head}\n        ${step.problem}${step.detail ? ` (${step.detail})` : ""}\n        Fix: ${step.fix}`;
}
main(process.argv.slice(2)).catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
