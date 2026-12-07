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
    ["px", "rem", "em", "ex", "ch", "pt", "pc", "cm", "mm", "in", "q", "vw", "vmin", "vmax", "ms", "s"],
    {
      ignoreMediaFeatureNames: { em: ["min-width", "max-width", "width"] },
      ignoreProperties: { ch: ["max-width"], vh: ["min-height"] },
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
