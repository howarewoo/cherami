// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The package build's record of its outputs. `pnpm build:package` empties dist/ and, after
// building, writes dist/files.json listing every file it produced. The release script refuses to
// commit dist/ when anything there isn't on that list, or something on it is missing.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

export const MANIFEST = "files.json";

/** The package's entry points in dist/lib, one per export in the release package.json. */
export const ENTRIES = ["index", "host", "config", "testing", "node", "vercel", "s3", "vercel-blob", "cli"];

/** Every file under `dir`, as sorted paths relative to it with forward slashes. */
export function listFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(relative(dir, path).split(sep).join("/"));
    }
  };
  walk(dir);
  return files.sort();
}

/** Builds dist/ from empty: removes it, runs `build`, then records what the build produced. */
export function buildFresh(distDir: string, build: () => void) {
  rmSync(distDir, { recursive: true, force: true });
  build();
  const files = listFiles(distDir).filter((file) => file !== MANIFEST);
  writeFileSync(join(distDir, MANIFEST), `${JSON.stringify(files, null, 2)}\n`);
  return files;
}

/** What's wrong with dist/ compared with the build's manifest; empty when it matches exactly. */
export function distProblems(distDir: string): string[] {
  let expected: unknown;
  try {
    expected = JSON.parse(readFileSync(join(distDir, MANIFEST), "utf8"));
  } catch {
    return [`${MANIFEST} is missing or unreadable; run pnpm build:package`];
  }
  if (!Array.isArray(expected)) return [`${MANIFEST} isn't a list of files`];
  const actual = new Set(listFiles(distDir).filter((file) => file !== MANIFEST));
  const listed = new Set(expected as string[]);
  return [
    ...[...actual].filter((file) => !listed.has(file)).map((file) => `not produced by the build: ${file}`),
    ...[...listed].filter((file) => !actual.has(file)).map((file) => `missing: ${file}`),
    ...ENTRIES.filter((entry) => !listed.has(`lib/${entry}.js`)).map((entry) => `no entry point: lib/${entry}.js`),
    ...workersProblems(distDir),
  ];
}

/**
 * The package.json on a release tag: what a host installs, with dist/ beside it. The example hosts
 * stage the same package from a local build (examples/vercel-host/stage.ts).
 */
export function releaseManifest(version: string, description: string) {
  const entry = (name: string) => ({ types: `./dist/lib/${name}.d.ts`, default: `./dist/lib/${name}.js` });
  return {
    name: "cherami",
    version,
    description,
    // The cherami/host entry and the files init writes are MIT instead: see LICENSE.
    license: "AGPL-3.0-only",
    repository: "github:woostack-labs/cherami",
    type: "module",
    engines: { node: ">=22.18" },
    exports: {
      ".": entry("index"),
      "./host": entry("host"),
      "./config": entry("config"),
      "./testing": entry("testing"),
      "./node": entry("node"),
      "./vercel": entry("vercel"),
      "./s3": entry("s3"),
      "./vercel-blob": entry("vercel-blob"),
      "./theme.css": "./dist/theme/contract.css",
      "./package.json": "./package.json",
    },
    bin: { cherami: "./dist/lib/cli.js" },
    files: ["dist", "LICENSE", "README.md", "CHANGELOG.md"],
    // Workers hosts install none of them: Vitest is for adapter tests, @libsql/client for a libSQL
    // database, pg for a Postgres one, @vercel/functions for cherami/vercel, and aws4fetch and
    // @vercel/blob for image storage through cherami/s3 and cherami/vercel-blob.
    peerDependencies: {
      vitest: ">=3",
      "@libsql/client": ">=0.15",
      pg: ">=8.11",
      "@vercel/functions": ">=3",
      aws4fetch: ">=1.0.20",
      "@vercel/blob": ">=2.3",
    },
    peerDependenciesMeta: {
      vitest: { optional: true },
      "@libsql/client": { optional: true },
      pg: { optional: true },
      "@vercel/functions": { optional: true },
      aws4fetch: { optional: true },
      "@vercel/blob": { optional: true },
    },
  };
}

const NODE_ONLY = /^(node:|@libsql\/|@hono\/node-server|pg(\/|$)|pg-|@vercel\/)/;

/** The storage SDKs a host installs only for the entry that needs them. */
const STORAGE_SDKS: Record<string, string> = { aws4fetch: "s3", "@vercel/blob": "vercel-blob" };

/** Every package `entry` imports, itself or through its chunks, with the file importing it. */
function packagesImported(distDir: string, entry: string): [file: string, specifier: string][] {
  const found: [string, string][] = [];
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    let code: string;
    try {
      code = readFileSync(join(distDir, file), "utf8");
    } catch {
      return; // reported as missing above
    }
    for (const [, specifier] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
      if (specifier!.startsWith(".")) visit(join(dirname(file), specifier!).split(sep).join("/"));
      else found.push([file, specifier!]);
    }
  };
  visit(`lib/${entry}.js`);
  return found;
}

/**
 * What a Workers host bundles is lib/index.js and every file it imports. Node-only code (node:
 * modules, @libsql/client, pg, Hono's Node server, @vercel/functions) belongs in lib/node.js,
 * lib/vercel.js and lib/cli.js, never there. And only cherami/s3 and cherami/vercel-blob import
 * their storage SDKs, so a host that uses neither installs neither.
 */
export function workersProblems(distDir: string): string[] {
  const problems = packagesImported(distDir, "index")
    .filter(([, specifier]) => NODE_ONLY.test(specifier))
    .map(([file, specifier]) => `${file}, which Workers hosts bundle, imports ${specifier}`);
  for (const entry of ENTRIES) {
    for (const [file, specifier] of packagesImported(distDir, entry)) {
      const owner = STORAGE_SDKS[specifier];
      if (owner && owner !== entry) problems.push(`lib/${entry}.js imports ${specifier} (through ${file})`);
    }
  }
  return problems;
}
