// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildFresh, distProblems, ENTRIES, releaseManifest } from "../../scripts/dist-manifest";

let dist: string;
const write = (path: string, text = "") => {
  mkdirSync(dirname(join(dist, path)), { recursive: true });
  writeFileSync(join(dist, path), text);
};
// Stands in for the real build: what vite and tsdown write.
const build = () => {
  for (const entry of ENTRIES) write(`lib/${entry}.js`, entry === "index" ? 'export * from "./chunk.js";' : "");
  write("lib/chunk.js");
  write("migrations/0001_initial.sql");
  write("theme/contract.css");
};

beforeEach(() => {
  dist = join(mkdtempSync(join(tmpdir(), "cherami-dist-")), "dist");
});
afterEach(() => rmSync(dirname(dist), { recursive: true, force: true }));

describe("build:package outputs", () => {
  it("builds from an empty dist/, so stale files from an earlier build are gone", () => {
    write("migrations/9999_stale.sql", "DROP TABLE posts;");
    write("theme/old.css");
    const files = buildFresh(dist, build);
    expect(files).toEqual([
      ...["chunk", ...ENTRIES].map((entry) => `lib/${entry}.js`).sort(),
      "migrations/0001_initial.sql",
      "theme/contract.css",
    ]);
    expect(existsSync(join(dist, "migrations/9999_stale.sql"))).toBe(false);
    expect(JSON.parse(readFileSync(join(dist, "files.json"), "utf8"))).toEqual(files);
    expect(distProblems(dist)).toEqual([]);
  });

  it("finds files the build didn't produce, and missing ones, for the release script to refuse", () => {
    buildFresh(dist, build);
    write("migrations/9999_stale.sql");
    rmSync(join(dist, "theme/contract.css"));
    expect(distProblems(dist)).toEqual([
      "not produced by the build: migrations/9999_stale.sql",
      "missing: theme/contract.css",
    ]);
  });

  it("refuses a build missing an entry point, or one whose Workers entry imports Node-only code", () => {
    buildFresh(dist, () => {
      build();
      rmSync(join(dist, "lib/node.js"));
      write(
        "lib/chunk.js",
        'import { readFile } from "node:fs/promises";\nconst client = import("@libsql/client");\nimport pg from "pg";\nimport { waitUntil } from "@vercel/functions";',
      );
    });
    expect(distProblems(dist)).toEqual([
      "no entry point: lib/node.js",
      "lib/chunk.js, which Workers hosts bundle, imports node:fs/promises",
      "lib/chunk.js, which Workers hosts bundle, imports @libsql/client",
      "lib/chunk.js, which Workers hosts bundle, imports pg",
      "lib/chunk.js, which Workers hosts bundle, imports @vercel/functions",
    ]);
  });

  it("refuses a build where any entry but its own imports a storage SDK", () => {
    buildFresh(dist, () => {
      build();
      write("lib/s3.js", 'import { AwsClient } from "aws4fetch";');
      write("lib/vercel-blob.js", 'import { put } from "@vercel/blob";');
      write("lib/node.js", 'export * from "./s3.js";');
    });
    expect(distProblems(dist)).toEqual(["lib/node.js imports aws4fetch (through lib/s3.js)"]);
  });

  it("refuses a dist/ with no manifest", () => {
    build();
    expect(distProblems(dist)).toEqual(["files.json is missing or unreadable; run pnpm build:package"]);
  });
});

describe("the license", () => {
  it("is AGPL-3.0-only in the release package.json and every workspace package", () => {
    expect(releaseManifest("9.9.9", "").license).toBe("AGPL-3.0-only");
    const root = new URL("../../../../", import.meta.url);
    for (const path of [
      "package.json",
      "packages/cherami/package.json",
      "apps/app/package.json",
      "apps/landing/package.json",
      "examples/demo-host/package.json",
      "examples/node-host/package.json",
      "examples/vercel-host/package.json",
    ]) {
      const { license } = JSON.parse(readFileSync(new URL(path, root), "utf8")) as { license: string };
      expect(`${path}: ${license}`).toBe(`${path}: AGPL-3.0-only`);
    }
  });
});
