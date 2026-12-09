// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../src/web/styles/images.css", import.meta.url), "utf8");
/** The mask on the preview row for a selector's `[data-more-…]` state, in left-to-right or right-to-left. */
function mask(state: string, rtl: boolean) {
  const selector = `[data-ca="image-previews"]${rtl ? ":dir(rtl)" : ""}${state} .ca-previews-track {`;
  const at = css.indexOf(selector);
  if (at === -1) throw new Error(`no rule for ${selector}`);
  return /mask-image:\s*linear-gradient\(\s*(to \w+)/.exec(css.slice(at))?.[1];
}

describe("the preview row's edge fade", () => {
  it("fades the edge with more previews, on the right in left-to-right and on the left in right-to-left", () => {
    for (const state of ["[data-more-end]", "[data-more-start]", "[data-more-start][data-more-end]"]) {
      expect(mask(state, false)).toBe("to right");
      expect(mask(state, true)).toBe("to left");
    }
  });
});
