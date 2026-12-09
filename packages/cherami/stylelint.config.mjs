// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * Token-only rule for component CSS: every colour, font, size, radius, space, shadow and duration
 * must come from a --ca-* custom property defined in src/theme/contract.css. Raw values belong in
 * the contract (defaults) or a host's theme.css, never in components.
 */
const tokenOnly = {
  "color-no-hex": true,
  "color-named": "never",
  "function-disallowed-list": [
    "rgb",
    "rgba",
    "hsl",
    "hsla",
    "hwb",
    "lab",
    "lch",
    "oklab",
    "oklch",
    "color",
    "color-mix",
    "light-dark",
  ],
  // Lengths and durations come from tokens; em is allowed only in media queries.
  "unit-disallowed-list": [
    [
      ...["px", "rem", "em", "ex", "ch", "pt", "pc", "cm", "mm", "in", "q", "ms", "s"],
      // Viewport and container units.
      ...["vw", "vh", "vi", "vb", "vmin", "vmax"],
      ...["svw", "svh", "svi", "svb", "svmin", "svmax", "lvw", "lvh", "lvi", "lvb", "lvmin", "lvmax"],
      ...["dvw", "dvh", "dvi", "dvb", "dvmin", "dvmax", "cqw", "cqh", "cqi", "cqb", "cqmin", "cqmax"],
    ],
    {
      ignoreMediaFeatureNames: { em: ["min-width", "max-width", "width"] },
      // The page fills the viewport (min-height: 100vh); prose keeps a readable measure in ch.
      ignoreProperties: { ch: ["max-width"], vh: ["min-height"], svh: ["min-height"], dvh: ["min-height"] },
    },
  ],
  "scale-unlimited/declaration-strict-value": [
    [
      "color",
      "background-color",
      "border-color",
      "outline-color",
      "fill",
      "stroke",
      "caret-color",
      "font",
      "font-family",
      "font-size",
      "font-weight",
      "line-height",
      "letter-spacing",
      "border-radius",
      "box-shadow",
      "z-index",
      "transition-duration",
      "animation-duration",
    ],
    {
      ignoreValues: [
        "0",
        "inherit",
        "initial",
        "unset",
        "currentColor",
        "transparent",
        "none",
        "auto",
        "normal",
        "1",
        "2",
        "3",
      ],
      disableFix: true,
    },
  ],
};

export default {
  plugins: ["stylelint-declaration-strict-value"],
  rules: tokenOnly,
  overrides: [
    {
      // The contract itself declares the default values.
      files: ["src/theme/**/*.css"],
      rules: Object.fromEntries(Object.keys(tokenOnly).map((rule) => [rule, null])),
    },
  ],
};
