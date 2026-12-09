// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EXIT_NEWER,
  changelogSections,
  compareVersions,
  detectPackageManager,
  installCommand,
  pickTarget,
  releaseTags,
  upgrade,
} from "../../src/cli/upgrade";

const LS_REMOTE = [
  "aaa\trefs/tags/v0.1.0",
  "bbb\trefs/tags/v0.1.0^{}",
  "ccc\trefs/tags/v0.10.0",
  "ddd\trefs/tags/v0.2.0",
  "eee\trefs/tags/v0.11.0-rc.1",
  "fff\trefs/tags/not-a-release",
  "ggg\trefs/tags/v1",
].join("\n");

const CHANGELOG = `# Changelog

## [Unreleased]

### Added

- Something not released yet.

## [0.3.0] - 2027-01-10

**Breaking:** \`host.signInUrl\` must now use https.

### Added

- A new migration, 0004_tags.sql.

## [0.2.0] - 2026-12-07

Boards now serve MCP.

## [0.1.0] - 2026-12-07

The first release.

[0.1.0]: https://github.com/woostack-labs/cherami/releases/tag/v0.1.0
`;

describe("versions", () => {
  it("compares by semver precedence, not as text", () => {
    expect(compareVersions("v0.10.0", "v0.2.0")).toBe(1);
    expect(compareVersions("0.2.0", "v0.2.0")).toBe(0);
    expect(compareVersions("v1.0.0-rc.1", "v1.0.0")).toBe(-1);
    expect(compareVersions("v1.0.0-rc.2", "v1.0.0-rc.10")).toBe(-1);
    expect(compareVersions("v1.0.0-alpha", "v1.0.0-alpha.1")).toBe(-1);
    expect(compareVersions("v1.0.0-1", "v1.0.0-alpha")).toBe(-1);
    expect(compareVersions("v2.0.0", "v1.9.9")).toBe(1);
  });

  it("reads release tags from git ls-remote and picks the newest release", () => {
    const tags = releaseTags(LS_REMOTE);
    expect(tags).toEqual(["v0.1.0", "v0.2.0", "v0.10.0", "v0.11.0-rc.1"]);
    expect(pickTarget(tags)).toBe("v0.10.0"); // skips the pre-release
    expect(pickTarget(tags, "v0.11.0-rc.1")).toBe("v0.11.0-rc.1");
    expect(pickTarget(tags, "0.1.0")).toBe("v0.1.0");
    expect(() => pickTarget(tags, "v9.9.9")).toThrow("there's no release tag v9.9.9");
    expect(() => pickTarget(tags, "latest")).toThrow("--to needs a version");
  });
});

describe("changelog", () => {
  it("slices the released sections after the installed version, up to the new one", () => {
    expect(changelogSections(CHANGELOG, "v0.1.0", "v0.3.0").map((s) => s.heading)).toEqual([
      "[0.3.0] - 2027-01-10",
      "[0.2.0] - 2026-12-07",
    ]);
    expect(changelogSections(CHANGELOG, "v0.1.0", "v0.2.0")).toEqual([
      { version: "0.2.0", heading: "[0.2.0] - 2026-12-07", body: "Boards now serve MCP." },
    ]);
    expect(changelogSections(CHANGELOG, "v0.0.1", "v0.1.0")[0]!.body).toBe("The first release.");
    expect(changelogSections(CHANGELOG, "v0.3.0", "v0.3.0")).toEqual([]);
  });
});

describe("package managers", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "cherami-pm-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("finds the lockfile here or in a workspace root above", () => {
    mkdirSync(join(dir, "apps/feedback"), { recursive: true });
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    expect(detectPackageManager(join(dir, "apps/feedback"))).toBe("pnpm");
    writeFileSync(join(dir, "apps/feedback/package-lock.json"), "");
    expect(detectPackageManager(join(dir, "apps/feedback"))).toBe("npm");
    expect(installCommand("pnpm", "github:woostack-labs/cherami#v1.0.0", false)).toEqual([
      "pnpm",
      "add",
      "github:woostack-labs/cherami#v1.0.0",
    ]);
    expect(installCommand("yarn", "x", true)).toEqual(["yarn", "add", "--dev", "x"]);
  });
});

describe("cherami upgrade", () => {
  let dir: string;
  let logs: string[];
  let installs: string[][];
  let installed: { version: string; changelog: string; migrations: string[] };

  const writeInstalled = () => {
    const pkg = join(dir, "node_modules/cherami");
    rmSync(pkg, { recursive: true, force: true });
    mkdirSync(join(pkg, "dist/migrations"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "cherami", version: installed.version }));
    writeFileSync(join(pkg, "CHANGELOG.md"), installed.changelog);
    for (const file of installed.migrations) writeFileSync(join(pkg, "dist/migrations", file), "");
  };
  // The fake package manager "installs" the tag it's given.
  const io = (
    tags = "aaa\trefs/tags/v0.1.0\nbbb\trefs/tags/v0.2.0\nccc\trefs/tags/v0.3.0\nddd\trefs/tags/v0.4.0-rc.1",
  ) => ({
    listTags: async () => tags,
    install: async (command: string[]) => {
      installs.push(command);
      installed = {
        version: command.at(-1)!.split("#v")[1]!,
        changelog: CHANGELOG,
        migrations: ["0001_initial.sql", "0002_sign_in.sql", "0003_moderation.sql", "0004_tags.sql"],
      };
      writeInstalled();
    },
    log: (message: string) => logs.push(message),
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cherami-upgrade-"));
    logs = [];
    installs = [];
    installed = {
      version: "0.1.0",
      changelog: "",
      migrations: ["0001_initial.sql", "0002_sign_in.sql", "0003_moderation.sql"],
    };
    writeInstalled();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { cherami: "github:woostack-labs/cherami#v0.1.0" }, scripts: { deploy: "x" } }),
    );
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("--check exits 2 when a newer release exists and 0 when current, installing nothing", async () => {
    expect(await upgrade({ cwd: dir, check: true }, io())).toBe(EXIT_NEWER);
    expect(logs.at(-1)).toBe("cherami: v0.3.0 is available; v0.1.0 is installed. Run cherami upgrade to move to it.");
    installed.version = "0.3.0";
    writeInstalled();
    expect(await upgrade({ cwd: dir, check: true }, io())).toBe(0);
    expect(logs.at(-1)).toBe("cherami: v0.3.0 is installed, the latest release.");
    // A version ahead of every release (a local build) is current too.
    installed.version = "0.5.0";
    writeInstalled();
    expect(await upgrade({ cwd: dir, check: true }, io())).toBe(0);
    expect(await upgrade({ cwd: dir, check: true, to: "v0.4.0-rc.1" }, io())).toBe(EXIT_NEWER);
    expect(installs).toEqual([]);
  });

  it("installs the newest release and prints the changelog, breaking changes and new migrations", async () => {
    expect(await upgrade({ cwd: dir, check: false }, io())).toBe(0);
    expect(installs).toEqual([["pnpm", "add", "github:woostack-labs/cherami#v0.3.0"]]);
    const output = logs.join("\n");
    expect(output).toContain("## [0.3.0] - 2027-01-10");
    expect(output).toContain("## [0.2.0] - 2026-12-07");
    expect(output).not.toContain("The first release.");
    expect(output).not.toContain("not released yet");
    expect(output).toContain("Breaking changes:\n  0.3.0: **Breaking:** `host.signInUrl` must now use https.");
    expect(output).toContain("New migrations: 0004_tags.sql. Apply them before you deploy.");
    expect(output).toContain("doesn't apply migrations or deploy");
    expect(output).toContain("pnpm run deploy");
  });

  it("--to moves to that release, even an older one", async () => {
    expect(await upgrade({ cwd: dir, check: false, to: "v0.2.0" }, io())).toBe(0);
    expect(installs.at(-1)).toEqual(["pnpm", "add", "github:woostack-labs/cherami#v0.2.0"]);
    expect(logs.join("\n")).toContain("## [0.2.0]");
    expect(logs.join("\n")).not.toContain("## [0.3.0]");
    expect(await upgrade({ cwd: dir, check: false, to: "v0.1.0" }, io())).toBe(0);
    expect(installs.at(-1)).toEqual(["pnpm", "add", "github:woostack-labs/cherami#v0.1.0"]);
    expect(logs.at(-1)).toContain("an older version than v0.2.0");
  });

  it("stops without a lockfile or an installed package", async () => {
    rmSync(join(dir, "pnpm-lock.yaml"));
    await expect(upgrade({ cwd: dir, check: false }, io())).rejects.toThrow("found no lockfile");
    rmSync(join(dir, "node_modules"), { recursive: true });
    await expect(upgrade({ cwd: dir, check: true }, io())).rejects.toThrow("cherami isn't installed here");
  });
});
