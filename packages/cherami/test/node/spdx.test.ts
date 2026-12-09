// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../../", import.meta.url);
const SOURCE = /\.(ts|tsx|js|mjs|css|astro)$/;
/** An SPDX line in a comment: everything after the colon, up to the comment's end, is the expression. */
const SPDX_LINE = /^\s*(?:\/\/|\/\*|#|<!--)\s*SPDX-License-Identifier:(.*?)(?:\*\/|-->)?\s*$/;
/** The files LICENSE lists as MIT; everything else is AGPL. */
const isMit = (path: string) =>
  path.startsWith("packages/cherami/src/host/") || path === "packages/cherami/src/config/location.ts";

const sources = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
  .stdout.split("\n")
  .filter((path) => SOURCE.test(path));

describe("SPDX headers", () => {
  it("finds the repository's source files", () => {
    expect(sources.length).toBeGreaterThan(100);
  });

  it("start every source file with an exact AGPL-3.0-only or MIT identifier, as LICENSE lists", () => {
    const wrong: string[] = [];
    for (const path of sources) {
      const lines = readFileSync(new URL(path, root), "utf8").split("\n");
      // After a shebang or an Astro frontmatter fence.
      const first = lines.findIndex((line) => !line.startsWith("#!") && line !== "---");
      const expression = SPDX_LINE.exec(lines[first] ?? "")?.[1]?.trim();
      const expected = isMit(path) ? "MIT" : "AGPL-3.0-only";
      if (expression !== expected) wrong.push(`${path}: ${JSON.stringify(expression)}, expected ${expected}`);
    }
    expect(wrong).toEqual([]);
  });

  it("has only exact identifiers on every SPDX comment line, including the templates init writes", () => {
    const wrong: string[] = [];
    for (const path of sources) {
      readFileSync(new URL(path, root), "utf8")
        .split("\n")
        .forEach((line, index) => {
          const expression = SPDX_LINE.exec(line)?.[1]?.trim();
          if (expression !== undefined && expression !== "AGPL-3.0-only" && expression !== "MIT") {
            wrong.push(`${path}:${index + 1}: ${line.trim()}`);
          }
        });
    }
    expect(wrong).toEqual([]);
  });
});
