// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The package build's record of its outputs. `pnpm build:package` empties dist/ and, after
// building, writes dist/files.json listing every file it produced. The release script refuses to
// commit dist/ when anything there isn't on that list, or something on it is missing.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

export const MANIFEST = "files.json";

/** The package's entry points in dist/lib, one per export in the release package.json. */
export const ENTRIES = ["index", "host", "config", "testing", "node", "vercel", "cli"];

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
      "./theme.css": "./dist/theme/contract.css",
      "./package.json": "./package.json",
    },
    bin: { cherami: "./dist/lib/cli.js" },
    files: ["dist", "LICENSE", "README.md", "CHANGELOG.md"],
    // Workers hosts install none of them: Vitest is for adapter tests, @libsql/client for a libSQL
    // database, pg for a Postgres one, and @vercel/functions for cherami/vercel.
    peerDependencies: { vitest: ">=3", "@libsql/client": ">=0.15", pg: ">=8.11", "@vercel/functions": ">=3" },
    peerDependenciesMeta: {
      vitest: { optional: true },
      "@libsql/client": { optional: true },
      pg: { optional: true },
      "@vercel/functions": { optional: true },
    },
  };
}

const NODE_ONLY = /^(node:|@libsql\/|@hono\/node-server|pg(\/|$)|pg-|@vercel\/)/;

/**
 * What a Workers host bundles is lib/index.js and every file it imports. Node-only code (node:
 * modules, @libsql/client, pg, Hono's Node server, @vercel/functions) belongs in lib/node.js,
 * lib/vercel.js and lib/cli.js, never there.
 */
export function workersProblems(distDir: string): string[] {
  const problems: string[] = [];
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
      else if (NODE_ONLY.test(specifier!)) problems.push(`${file}, which Workers hosts bundle, imports ${specifier}`);
    }
  };
  visit("lib/index.js");
  return problems;
}
