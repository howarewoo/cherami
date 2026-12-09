// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * The board's token-only rule, applied to site CSS: every colour, font, size, radius, space, shadow
 * and duration comes from a --ca-* property. The invented demo brands' themes are host theme.css
 * inputs, so they set raw values like any host theme does.
 */
import board from "../../packages/cherami/stylelint.config.mjs";

export default {
  ...board,
  overrides: [
    {
      files: ["src/demo/themes/**/*.css"],
      rules: Object.fromEntries(Object.keys(board.rules).map((rule) => [rule, null])),
    },
  ],
};
