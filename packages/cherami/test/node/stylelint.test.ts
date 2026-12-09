// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const lint = (file: string) =>
  stylelint.lint({ files: [fileURLToPath(new URL(file, import.meta.url))], configBasedir: root, cwd: root });

describe("Stylelint token-only rule", () => {
  it("rejects a raw colour, a pixel length and a literal font", async () => {
    const result = await lint("./fixtures/raw-values.css");
    const rules = result.results[0]?.warnings.map((w) => w.rule) ?? [];
    expect(result.errored).toBe(true);
    expect(rules).toContain("color-no-hex");
    expect(rules).toContain("unit-disallowed-list");
    expect(rules).toContain("scale-unlimited/declaration-strict-value");
  });

  it("flags every raw value in the fixture, including the font shorthand and viewport units", async () => {
    const result = await lint("./fixtures/raw-values.css");
    const flagged = result.results[0]?.warnings.map((w) => w.line) ?? [];
    const source = readFileSync(fileURLToPath(new URL("./fixtures/raw-values.css", import.meta.url)), "utf8");
    // Each rule in the fixture holds one raw value, and each must be rejected.
    const blocks = [...source.matchAll(/([.\w-]+)\s*\{[^}]*\}/g)].map((match) => {
      const first = source.slice(0, match.index).split("\n").length;
      return { selector: match[1], first, last: first + match[0].split("\n").length - 1 };
    });
    expect(blocks.map((b) => b.selector)).toEqual([
      ".bad-color",
      ".bad-length",
      ".bad-font",
      ".bad-font-shorthand",
      ".bad-font-shorthand-family",
      ".bad-viewport-height",
      ".bad-dynamic-viewport",
    ]);
    const missed = blocks.filter(({ first, last }) => !flagged.some((line) => line >= first && line <= last));
    expect(missed.map((b) => b.selector)).toEqual([]);
  });

  it("accepts component CSS that only uses tokens", async () => {
    const result = await lint("./fixtures/tokens.css");
    expect(result.results[0]?.warnings).toEqual([]);
    expect(result.errored).toBe(false);
  });
});
