// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../../", import.meta.url);
const OLD_REPO = /howarewoo\/cherami/i;

const files = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).stdout.split("\n").filter(Boolean);

/** The text to check: all of it, except the CHANGELOG's released sections, which stay as they shipped. */
function checked(path: string): string {
  const text = readFileSync(new URL(path, root), "utf8");
  if (path !== "CHANGELOG.md") return text;
  const firstRelease = text.search(/^## \[\d/m);
  return firstRelease === -1 ? text : text.slice(0, firstRelease);
}

describe("repository links", () => {
  it("point at woostack-labs/cherami, not the repository's old home", () => {
    expect(files.length).toBeGreaterThan(100);
    const stale: string[] = [];
    for (const path of files) {
      checked(path)
        .split("\n")
        .forEach((line, index) => {
          if (OLD_REPO.test(line)) stale.push(`${path}:${index + 1}`);
        });
    }
    expect(stale).toEqual([]);
  });
});
