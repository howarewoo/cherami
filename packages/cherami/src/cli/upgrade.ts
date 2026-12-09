// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami upgrade`: moves the board in the current folder to another release tag. It finds the
// tags with `git ls-remote` (no token), installs with the folder's package manager, and prints the
// changelog in between from the newly installed package. It never applies migrations or deploys.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

export const REPOSITORY = "https://github.com/woostack-labs/cherami";
export const installSpec = (tag: string) => `github:woostack-labs/cherami#${tag}`;

/** `--check`'s exit code when a newer release exists. 0 means current, 1 an error. */
export const EXIT_NEWER = 2;

interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(text: string): Version | null {
  const match = SEMVER.exec(text.trim());
  if (!match) return null;
  return { major: +match[1]!, minor: +match[2]!, patch: +match[3]!, pre: match[4]?.split(".") ?? [] };
}

/** Semver precedence: negative when a is older than b, 0 when equal, positive when newer. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`cherami upgrade: not a version: ${x ? b : a}`);
  const core = x.major - y.major || x.minor - y.minor || x.patch - y.patch;
  if (core !== 0) return Math.sign(core);
  // A pre-release comes before its release; identifiers compare numerically, then as text.
  if (x.pre.length === 0 || y.pre.length === 0) return Math.sign(y.pre.length - x.pre.length);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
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
export function releaseTags(lsRemote: string): string[] {
  const tags = new Set<string>();
  for (const line of lsRemote.split("\n")) {
    const tag = /\trefs\/tags\/(v[^\s^]+)(\^\{\})?$/.exec(line.trim())?.[1];
    if (tag && parseVersion(tag)) tags.add(tag);
  }
  return [...tags].sort(compareVersions);
}

/** The tag to move to: `to` when given (it must exist), otherwise the newest release that isn't a pre-release. */
export function pickTarget(tags: string[], to?: string): string {
  if (to) {
    const tag = to.startsWith("v") ? to : `v${to}`;
    if (!parseVersion(tag)) throw new Error(`cherami upgrade: --to needs a version such as v1.2.3, not "${to}"`);
    if (!tags.includes(tag)) throw new Error(`cherami upgrade: there's no release tag ${tag} in ${REPOSITORY}`);
    return tag;
  }
  const releases = tags.filter((tag) => parseVersion(tag)!.pre.length === 0);
  if (releases.length === 0) throw new Error(`cherami upgrade: found no release tags in ${REPOSITORY}`);
  return releases.at(-1)!;
}

export interface ChangelogSection {
  version: string;
  heading: string;
  body: string;
}

/** CHANGELOG.md's released sections newer than `from`, up to and including `to`, newest first. */
export function changelogSections(changelog: string, from: string, to: string): ChangelogSection[] {
  const headings = [...changelog.matchAll(/^## \[([^\]]+)\][^\n]*$/gm)];
  const sections: ChangelogSection[] = [];
  headings.forEach((match, i) => {
    const version = match[1]!;
    if (!parseVersion(version)) return; // Unreleased
    if (compareVersions(version, from) <= 0 || compareVersions(version, to) > 0) return;
    const end = headings[i + 1]?.index ?? changelog.length;
    const body = changelog
      .slice(match.index + match[0].length, end)
      .replace(/^\[[^\]]+\]: .*$/gm, "")
      .trim();
    sections.push({ version, heading: match[0].replace(/^## /, ""), body });
  });
  return sections;
}

/** The lines of a section that mention a breaking change. */
export const breakingLines = (section: ChangelogSection) =>
  section.body
    .split("\n")
    .filter((line) => /\bbreaking\b/i.test(line) && !/^#+\s/.test(line))
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim());

type PackageManager = "pnpm" | "npm" | "yarn" | "bun";

const LOCKFILES: [string, PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["package-lock.json", "npm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
];

/** The package manager whose lockfile is in `cwd` or the nearest folder above it (a workspace's root). */
export function detectPackageManager(cwd: string): PackageManager | null {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const found = LOCKFILES.find(([file]) => existsSync(join(dir, file)));
    if (found) return found[1];
    if (dirname(dir) === dir) return null;
  }
}

/** The command that installs `spec` with a package manager. */
export function installCommand(manager: PackageManager, spec: string, dev: boolean): string[] {
  const add = manager === "npm" ? ["npm", "install"] : [manager, "add"];
  const devFlag = dev ? [manager === "npm" || manager === "pnpm" ? "--save-dev" : "--dev"] : [];
  return [...add, ...devFlag, spec];
}

/** The installed cherami package's folder, from `cwd` up. */
function installedPackage(cwd: string): string | null {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const path = join(dir, "node_modules", "cherami");
    if (existsSync(join(path, "package.json"))) return path;
    if (dirname(dir) === dir) return null;
  }
}

const migrations = (pkg: string) => {
  const dir = join(pkg, "dist", "migrations");
  return existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".sql")) : [];
};

export interface UpgradeIO {
  /** The output of `git ls-remote --tags` for the repository. */
  listTags: () => Promise<string>;
  /** Runs an install command in `cwd`; throws when it fails. */
  install: (command: string[], cwd: string) => Promise<void>;
  log: (message: string) => void;
}

/** Runs upgrade in `cwd` and returns the exit code. */
export async function upgrade(
  options: { cwd: string; to?: string | undefined; check: boolean },
  io: UpgradeIO,
): Promise<number> {
  const { cwd } = options;
  const { log } = io;
  const packagePath = join(cwd, "package.json");
  const pkg = existsSync(packagePath)
    ? (JSON.parse(readFileSync(packagePath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      })
    : null;
  const dev = pkg?.devDependencies?.cherami !== undefined && pkg.dependencies?.cherami === undefined;
  if (!pkg || (pkg.dependencies?.cherami ?? pkg.devDependencies?.cherami) === undefined) {
    throw new Error("cherami upgrade: run it in the board's folder, where package.json depends on cherami");
  }
  const installed = installedPackage(cwd);
  if (!installed) throw new Error("cherami upgrade: cherami isn't installed here; install your dependencies first");
  const readVersion = () =>
    (JSON.parse(readFileSync(join(installed, "package.json"), "utf8")) as { version: string }).version;
  const current = `v${readVersion()}`;

  const target = pickTarget(releaseTags(await io.listTags()), options.to);
  const order = compareVersions(target, current);
  if (order === 0 || (order < 0 && !options.to)) {
    log(`cherami: ${current} is installed, the ${options.to ? "version you asked for" : "latest release"}.`);
    return 0;
  }
  if (options.check) {
    log(
      order > 0
        ? `cherami: ${target} is available; ${current} is installed. Run cherami upgrade${options.to ? ` --to ${target}` : ""} to move to it.`
        : `cherami: ${current} is installed; ${target} is older.`,
    );
    return EXIT_NEWER;
  }

  const manager = detectPackageManager(cwd);
  if (!manager) {
    throw new Error(
      `cherami upgrade: found no lockfile here or above, so no package manager to use. Install ${installSpec(target)} with yours.`,
    );
  }
  const before = migrations(installed);
  const command = installCommand(manager, installSpec(target), dev);
  log(`cherami: moving from ${current} to ${target}: ${command.join(" ")}`);
  await io.install(command, cwd);
  const now = `v${readVersion()}`;
  if (now !== target)
    throw new Error(`cherami upgrade: ${command.join(" ")} ran, but ${now} is installed, not ${target}`);

  const run = (script: string) => (manager === "npm" ? `npm run ${script}` : `${manager} run ${script}`);
  const deploy = pkg.scripts?.deploy
    ? `     ${run("deploy")}   (applies the migrations to the real database, then deploys)`
    : `     ${manager} exec wrangler d1 migrations apply DB --remote\n     ${manager} exec wrangler deploy`;
  if (order < 0) {
    log(
      [
        `cherami: ${target} is installed, an older version than ${current}.`,
        "Migrations only move forward: if the newer version applied any to your database, restore it with D1 Time Travel before you deploy this one.",
      ].join("\n"),
    );
    return 0;
  }

  const sections = changelogSections(readFileSync(join(installed, "CHANGELOG.md"), "utf8"), current, target);
  const added = migrations(installed).filter((file) => !before.includes(file));
  const breaking = sections.flatMap((section) => breakingLines(section).map((line) => `  ${section.version}: ${line}`));
  const lines = [`cherami: ${target} is installed. What changed since ${current}:`, ""];
  for (const section of sections) lines.push(`## ${section.heading}`, "", section.body, "");
  lines.push(
    breaking.length > 0
      ? `Breaking changes:\n${breaking.join("\n")}`
      : "Breaking changes: none listed in the changelog.",
    added.length > 0 ? `New migrations: ${added.join(", ")}. Apply them before you deploy.` : "New migrations: none.",
    "",
    "cherami upgrade doesn't apply migrations or deploy. Next:",
    `  1. Try it locally: ${pkg.scripts?.dev ? run("dev") : `${manager} exec wrangler d1 migrations apply DB --local && ${manager} exec wrangler dev`}`,
    `  2. Apply the migrations to the real database, then deploy:`,
    deploy,
    `  3. Move cherami/host in your app's server to ${target} too, if it uses it.`,
  );
  log(lines.join("\n"));
  return 0;
}
