// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = (file: string) => readFileSync(new URL(`../../src/web/styles/${file}`, import.meta.url), "utf8");
/** The declarations of the first rule with exactly this selector, as property: value pairs. */
function rule(css: string, selector: string) {
  const at = css.indexOf(`\n  ${selector} {`);
  if (at === -1) throw new Error(`no rule for ${selector}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return Object.fromEntries(
    body
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split(";")
      .map((line) => line.split(":").map((part) => part.trim()))
      .filter(([property]) => property),
  );
}

// Layout these rules fix can't be measured in happy-dom, so these check the rules themselves.
describe("the header and account menu layout", () => {
  it("lets a logo in a <picture> (one with a dark version) centre on the name like a bare <img>", () => {
    const board = styles("board.css");
    expect(rule(board, '[data-ca="brand"] > picture')).toEqual({ display: "contents" });
    // Without a box around it, the <source> would be an empty grid item and push the brand along by a gap.
    expect(rule(board, '[data-ca="brand"] > picture > source')).toEqual({ display: "none" });
    expect(rule(board, '[data-ca="logo"]')["align-self"]).toBe("center");
  });

  it("centres Sign out in its row, and the menu's text has no block margins", () => {
    expect(rule(styles("sign-in.css"), '[data-ca="sign-out"]')).toMatchObject({
      display: "flex",
      "align-items": "center",
      "min-height": "var(--ca-size-target)",
    });
    expect(rule(styles("board.css"), "p")).toEqual({ margin: "0" });
  });

  it("caps the account menu at six targets, truncating a long name instead of wrapping the Admin badge", () => {
    const signIn = styles("sign-in.css");
    expect(rule(signIn, '[data-ca="account-menu"]')).toMatchObject({
      width: "max-content",
      "max-width": "calc(var(--ca-size-target) * 6)",
    });
    expect(rule(signIn, ".ca-account-summary-name b,\n  .ca-account-summary-via")).toMatchObject({
      overflow: "hidden",
      "text-overflow": "ellipsis",
      "white-space": "nowrap",
    });
    expect(rule(styles("moderation.css"), ".ca-admin-badge")).toMatchObject({
      flex: "none",
      "white-space": "nowrap",
      "border-radius": "var(--ca-badge-radius)",
    });
  });
});
