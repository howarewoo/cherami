// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseThemeVars, splitLightDark } from "../src/lib/theme-vars.ts";

const contract = readFileSync(new URL("../../../packages/cherami/src/theme/contract.css", import.meta.url), "utf8");

describe("theme variables reference", () => {
  it("lists every contract property, grouped, with a description", () => {
    const groups = parseThemeVars(contract);
    const listed = groups.flatMap((g) => g.vars.map((v) => v.name));
    const declared = [...contract.matchAll(/^\s*(--ca-[\w-]+)\s*:/gm)].map((m) => m[1]);
    assert.deepEqual(listed, declared);
    assert.equal(groups[0]?.name, "Colours");
    assert.ok(groups.every((g) => g.vars.every((v) => v.description.length > 0)));
  });

  it("fails when a property has no description", () => {
    const css = ":root {\n  /* Colours */\n\n  /* Page background. */\n  --ca-a: red;\n  --ca-new: blue;\n}";
    assert.throws(() => parseThemeVars(css), /--ca-new/);
  });

  it("fails when the first property of a group has no description", () => {
    assert.throws(() => parseThemeVars(":root {\n  /* Shape */\n\n  --ca-radius: 4px;\n}"), /--ca-radius/);
  });

  it("splits light-dark() values, including nested functions", () => {
    assert.deepEqual(splitLightDark("light-dark(#fff, #000)"), { light: "#fff", dark: "#000" });
    assert.deepEqual(splitLightDark("0 1px 2px light-dark(rgb(0 0 0 / 6%), rgb(0 0 0 / 30%))"), {
      light: "0 1px 2px rgb(0 0 0 / 6%)",
      dark: "0 1px 2px rgb(0 0 0 / 30%)",
    });
    assert.deepEqual(splitLightDark("4px"), { light: "4px", dark: "4px" });
  });
});
