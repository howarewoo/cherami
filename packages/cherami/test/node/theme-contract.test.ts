// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkg = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => readFileSync(join(pkg, path), "utf8");
const contract = read("src/theme/contract.css");
const declared = new Set([...contract.matchAll(/(--ca-[\w-]+)\s*:/g)].map((m) => m[1]));
const used = (css: string) => new Set([...css.matchAll(/var\((--ca-[\w-]+)/g)].map((m) => m[1]));
const componentCss = readdirSync(join(pkg, "src/web/styles"))
  .filter((f) => f.endsWith(".css"))
  .map((f) => read(`src/web/styles/${f}`))
  .join("\n");

describe("theme contract", () => {
  it("defines every custom property the components use", () => {
    const missing = [...used(componentCss)].filter((name) => !declared.has(name));
    expect(missing).toEqual([]);
  });

  it("keeps its defaults in a cascade layer so any host theme.css wins", () => {
    expect(contract).toMatch(/@layer cherami\.theme\s*\{/);
    expect(componentCss).toMatch(/@layer cherami\.components\s*\{/);
  });

  it("is documented in full", () => {
    const docs = readFileSync(join(pkg, "../../docs/theming.md"), "utf8");
    const undocumented = [...declared].filter((name) => !docs.includes(`\`${name}\``));
    expect(undocumented).toEqual([]);
  });

  it("lets the example host theme set only contract properties", () => {
    const theme = readFileSync(join(pkg, "../../examples/demo-host/theme.css"), "utf8");
    const set = [...theme.matchAll(/(--ca-[\w-]+)\s*:/g)].map((m) => m[1]);
    expect(set.length).toBeGreaterThan(10);
    expect(set.filter((name) => !declared.has(name))).toEqual([]);
    // Colours, fonts, radius and spacing all change.
    for (const name of ["--ca-color-accent", "--ca-font-heading", "--ca-radius-md", "--ca-space-unit"]) {
      expect(set).toContain(name);
    }
  });
});
