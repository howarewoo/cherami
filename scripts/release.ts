// Cuts a release from main: checks, builds the package, commits the build on a release tag,
// pushes the tag and creates the GitHub release with the changelog's notes.
//
//   pnpm release                 the whole release
//   pnpm release --no-publish    everything up to the local tag; pushes nothing
//   pnpm release notes v1.2.3    prints a version's notes from CHANGELOG.md
//
// Release tags point at a release commit: the released main commit plus the built package in
// dist/ and a package.json for installing (`pnpm add github:howarewoo/cherami#v1.2.3`). Main
// never holds build output. The tag-triggered workflow (.github/workflows/release.yml) runs the
// same checks on a GitHub-hosted runner as an independent check of the tag; this script is how a
// release happens.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { distProblems } from "../packages/cherami/scripts/dist-manifest.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

function git(...args: string[]) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function run(command: string, ...args: string[]) {
  console.log(`\n$ ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed`);
}

function fail(message: string): never {
  console.error(`release: ${message}`);
  process.exit(1);
}

/** The notes under `## [X.Y.Z] - YYYY-MM-DD` in CHANGELOG.md, or null when there's no dated section. */
export function changelogNotes(changelog: string, version: string): string | null {
  const escaped = version.replace(/[.+]/g, "\\$&");
  const heading = new RegExp(`^## \\[${escaped}\\] - \\d{4}-\\d{2}-\\d{2}[ \\t]*$`, "m");
  const match = heading.exec(changelog);
  if (!match) return null;
  const rest = changelog.slice(match.index + match[0].length);
  const next = rest.search(/^## /m);
  const notes = (next === -1 ? rest : rest.slice(0, next)).replace(/^\[[^\]]+\]: .*$/gm, "").trim();
  return notes || null;
}

/** The package.json on a release tag: what a host installs. */
function releaseManifest(version: string) {
  const pkg = JSON.parse(read("packages/cherami/package.json")) as { description: string };
  const entry = (name: string) => ({ types: `./dist/lib/${name}.d.ts`, default: `./dist/lib/${name}.js` });
  return {
    name: "cherami",
    version,
    description: pkg.description,
    license: "MIT",
    repository: "github:howarewoo/cherami",
    type: "module",
    engines: { node: ">=22.18" },
    exports: {
      ".": entry("index"),
      "./host": entry("host"),
      "./config": entry("config"),
      "./testing": entry("testing"),
      "./node": entry("node"),
      "./theme.css": "./dist/theme/contract.css",
      "./package.json": "./package.json",
    },
    bin: { cherami: "./dist/lib/cli.js" },
    files: ["dist", "LICENSE", "README.md", "CHANGELOG.md"],
    // Workers hosts install none: Vitest is for adapter tests, @libsql/client for a libSQL database
    // and pg for a Postgres one.
    peerDependencies: { vitest: ">=3", "@libsql/client": ">=0.15", pg: ">=8.11" },
    peerDependenciesMeta: {
      vitest: { optional: true },
      "@libsql/client": { optional: true },
      pg: { optional: true },
    },
  };
}

function remoteTagExists(tag: string) {
  return git("ls-remote", "--tags", "origin", `refs/tags/${tag}`) !== "";
}

function release(publish: boolean) {
  const { version } = JSON.parse(read("packages/cherami/package.json")) as { version: string };
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) fail(`${version} isn't a semver version`);
  const tag = `v${version}`;

  // Refuse anything but a clean, current main and a new version.
  const branch = git("branch", "--show-current");
  if (branch !== "main") fail(`releases are cut from main, not ${branch || "a detached HEAD"}`);
  if (git("status", "--porcelain") !== "") fail("the working tree has changes; commit or stash them first");
  git("fetch", "--quiet", "origin", "main", "--tags");
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) fail("main isn't the same as origin/main");
  if (spawnSync("git", ["rev-parse", "--quiet", "--verify", `refs/tags/${tag}`], { cwd: root }).status === 0) {
    fail(`the tag ${tag} already exists`);
  }
  if (remoteTagExists(tag)) fail(`the tag ${tag} already exists on origin`);
  const notes = changelogNotes(read("CHANGELOG.md"), version);
  if (!notes) fail(`CHANGELOG.md needs a "## [${version}] - YYYY-MM-DD" section with notes`);
  if (publish && spawnSync("gh", ["auth", "status"], { stdio: "ignore" }).status !== 0) {
    fail("gh isn't signed in (gh auth login)");
  }

  // The same checks as the release workflow, then the build.
  run("pnpm", "install", "--frozen-lockfile");
  run("pnpm", "check");
  run("pnpm", "--filter", "cherami-landing", "build");
  run("pnpm", "build:package");
  // Commit only what this build produced: nothing left over from an earlier build.
  const problems = distProblems(join(root, "dist"));
  if (problems.length > 0) fail(`dist/ doesn't match the build's files.json:\n  ${problems.join("\n  ")}`);

  // The release commit, on a detached HEAD so main never gets build output.
  const source = git("rev-parse", "HEAD");
  git("switch", "--quiet", "--detach");
  try {
    writeFileSync(join(root, "package.json"), `${JSON.stringify(releaseManifest(version), null, 2)}\n`);
    git("rm", "--quiet", "pnpm-workspace.yaml"); // a release snapshot is a package, not a workspace
    git("add", "--force", "dist", "package.json");
    git("commit", "--quiet", "--no-verify", "-m", `chore(release): ${tag}`, "-m", `Built from ${source}.`);
    git("tag", "--annotate", "--cleanup=verbatim", tag, "--message", `${tag}\n\n${notes}`);
  } finally {
    git("switch", "--quiet", "--force", "main");
  }
  console.log(
    `\nrelease: tagged ${tag} (${git("rev-parse", "--short", `${tag}^{commit}`)}), built from ${source.slice(0, 7)}`,
  );

  if (!publish) {
    console.log(`release: --no-publish, so nothing was pushed. To publish:
  git push origin refs/tags/${tag}
  pnpm release notes ${tag} > notes.md && gh release create ${tag} --verify-tag --title ${tag} --notes-file notes.md
To discard it: git tag -d ${tag}`);
    return;
  }
  run("git", "push", "origin", `refs/tags/${tag}`);
  const dir = mkdtempSync(join(tmpdir(), "cherami-release-"));
  try {
    const notesFile = join(dir, "notes.md");
    writeFileSync(notesFile, `${notes}\n`);
    run("gh", "release", "create", tag, "--verify-tag", "--title", tag, "--notes-file", notesFile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === "notes") {
  const version = (args[0] ?? "").replace(/^v/, "");
  const notes = changelogNotes(read("CHANGELOG.md"), version);
  if (!notes) fail(`CHANGELOG.md has no dated section for ${version || "(no version given)"}`);
  console.log(notes);
} else if (command === undefined || command === "--no-publish") {
  release(command !== "--no-publish");
} else {
  fail(`unknown argument ${command}; use --no-publish or notes <tag>`);
}
