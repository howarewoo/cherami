#!/usr/bin/env node
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { a as resolveConfig, n as brandUrl, t as brandFiles } from "./resolve-DubBurYR.js";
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
// src/cli/index.ts
const packageFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const USAGE = `Usage:
  cherami build [--config cherami.config.ts] [--out dist/client]
      Copies the prebuilt board UI and your brand files into --out, for Wrangler's assets.
  cherami theme <tokens.json…> --map <mapping.json> [--out theme.css]
      Writes theme.css from W3C Design Tokens and a mapping of --ca-* properties to tokens.`;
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
	console.log(USAGE);
	if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}
main(process.argv.slice(2)).catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
