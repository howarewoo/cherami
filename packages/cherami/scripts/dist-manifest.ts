// The package build's record of its outputs. `pnpm build:package` empties dist/ and, after
// building, writes dist/files.json listing every file it produced. The release script refuses to
// commit dist/ when anything there isn't on that list, or something on it is missing.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const MANIFEST = "files.json";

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
  ];
}
