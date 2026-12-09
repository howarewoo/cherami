// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * The theme adapter: turns W3C Design Tokens (the Design Tokens Community Group format) plus a
 * small mapping file into the board's theme.css. The mapping names a token, a string with token
 * references, or a literal CSS value for each --ca-* property:
 *
 *   { "properties": { "--ca-color-accent": { "light": "{color.lamp.600}", "dark": "{color.lamp.300}" } },
 *     "contrast": { "--ca-color-border": "{color.ink}" } }
 *
 * `{ light, dark }` becomes light-dark(), and `contrast` is set again under
 * @media (prefers-contrast: more).
 */

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type TokenTree = { [key: string]: Json };

export type MappingValue = string | number | { light: string | number; dark: string | number };

export interface ThemeMapping {
  properties: Record<string, MappingValue>;
  contrast?: Record<string, MappingValue>;
}

interface Token {
  value: Json;
  type: string | undefined;
}

const REFERENCE = /\{([^{}]+)\}/g;
const WHOLE_REFERENCE = /^\{([^{}]+)\}$/;
const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);
const FONT_WEIGHTS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  "extra-light": 200,
  "ultra-light": 200,
  light: 300,
  normal: 400,
  regular: 400,
  book: 400,
  medium: 500,
  "semi-bold": 600,
  "demi-bold": 600,
  bold: 700,
  "extra-bold": 800,
  "ultra-bold": 800,
  black: 900,
  heavy: 900,
  "extra-black": 950,
  "ultra-black": 950,
};

const isObject = (value: unknown): value is { [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Merges token files; a later file's tokens and groups win over an earlier one's. */
export function mergeTokens(trees: TokenTree[]): TokenTree {
  const merge = (into: TokenTree, from: TokenTree) => {
    for (const [key, value] of Object.entries(from)) {
      const existing = into[key];
      if (isObject(existing) && isObject(value) && !("$value" in value)) merge(existing, value);
      else into[key] = structuredClone(value);
    }
    return into;
  };
  return trees.reduce<TokenTree>((all, tree) => merge(all, tree), {});
}

/** Every token by its dot path, with its $type (inherited from the nearest group that sets one). */
function flatten(tree: TokenTree): Map<string, Token> {
  const tokens = new Map<string, Token>();
  const walk = (node: { [key: string]: Json }, path: string[], inherited: string | undefined) => {
    const type = typeof node.$type === "string" ? node.$type : inherited;
    if ("$value" in node) {
      tokens.set(path.join("."), { value: node.$value as Json, type });
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (!key.startsWith("$") && isObject(child)) walk(child, [...path, key], type);
    }
  };
  walk(tree, [], undefined);
  return tokens;
}

const number = (value: Json, what: string) => {
  if (typeof value !== "number") throw new Error(`${what} must be a number`);
  return String(Number(value.toFixed(6)));
};

function measure(value: Json, what: string) {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (isObject(value) && "value" in value && typeof value.unit === "string") {
    return `${number(value.value as Json, what)}${value.unit}`;
  }
  throw new Error(`${what} is not a dimension or duration`);
}

function color(value: Json, what: string) {
  if (typeof value === "string") return value;
  if (!isObject(value) || typeof value.colorSpace !== "string" || !Array.isArray(value.components)) {
    throw new Error(`${what} is not a colour`);
  }
  const alpha = value.alpha === undefined ? 1 : value.alpha;
  if (typeof value.hex === "string" && alpha === 1) return value.hex;
  const parts = value.components.map((c) => (c === "none" ? "none" : number(c, what))).join(" ");
  const withAlpha = alpha === 1 ? parts : `${parts} / ${number(alpha, what)}`;
  const space = value.colorSpace;
  return ["hsl", "hwb", "lab", "lch", "oklab", "oklch"].includes(space)
    ? `${space}(${withAlpha})`
    : `color(${space} ${withAlpha})`;
}

function fontFamily(value: Json, what: string) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value) || !value.every((f) => typeof f === "string")) {
    throw new Error(`${what} is not a font family`);
  }
  return value.map((f) => (GENERIC_FAMILIES.has(f as string) || /^["']/.test(f as string) ? f : `"${f}"`)).join(", ");
}

function shadow(value: Json, what: string, resolve: (value: Json, type: string) => string): string {
  if (Array.isArray(value)) return value.map((layer) => shadow(layer, what, resolve)).join(", ");
  if (!isObject(value)) throw new Error(`${what} is not a shadow`);
  const length = (key: string) => (value[key] === undefined ? "0" : resolve(value[key] as Json, "dimension"));
  const parts = [length("offsetX"), length("offsetY"), length("blur"), length("spread")];
  if (value.color !== undefined) parts.push(resolve(value.color as Json, "color"));
  return `${value.inset === true ? "inset " : ""}${parts.join(" ")}`;
}

/** Converts a token value to CSS by its type. */
function toCss(value: Json, type: string | undefined, what: string, resolve: (value: Json, type: string) => string) {
  switch (type) {
    case "color":
      return color(value, what);
    case "dimension":
    case "duration":
      return measure(value, what);
    case "fontFamily":
      return fontFamily(value, what);
    case "fontWeight":
      if (typeof value === "string" && value in FONT_WEIGHTS) return String(FONT_WEIGHTS[value]);
      if (typeof value === "number") return String(value);
      throw new Error(`${what} is not a font weight`);
    case "cubicBezier":
      if (!Array.isArray(value) || value.length !== 4) throw new Error(`${what} is not a cubic Bézier`);
      return `cubic-bezier(${value.map((n) => number(n, what)).join(", ")})`;
    case "number":
      return number(value, what);
    case "shadow":
      return shadow(value, what, resolve);
    default:
      if (typeof value === "string" || typeof value === "number") return String(value);
      throw new Error(`${what} has type ${type ?? "(none)"}, which can't be written as one CSS value`);
  }
}

function resolver(tokens: Map<string, Token>) {
  const resolveToken = (path: string, seen: string[]): { css: string } => {
    if (seen.includes(path)) throw new Error(`token {${path}} refers to itself: ${[...seen, path].join(" -> ")}`);
    const token = tokens.get(path);
    if (!token) throw new Error(`no token {${path}}`);
    return { css: resolveValue(token.value, token.type, `{${path}}`, [...seen, path]) };
  };
  const resolveValue = (value: Json, type: string | undefined, what: string, seen: string[]): string => {
    const alias = typeof value === "string" ? WHOLE_REFERENCE.exec(value) : null;
    if (alias) return resolveToken(alias[1]!.trim(), seen).css;
    return toCss(value, type, what, (inner, innerType) => resolveValue(inner, innerType, what, seen));
  };
  return (path: string) => resolveToken(path, []).css;
}

function mappedValue(value: MappingValue, resolve: (path: string) => string, property: string): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value.replace(REFERENCE, (_, path: string) => resolve(path.trim()));
  if (isObject(value) && "light" in value && "dark" in value) {
    return `light-dark(${mappedValue(value.light, resolve, property)}, ${mappedValue(value.dark, resolve, property)})`;
  }
  throw new Error(`${property}: use a token reference, a CSS value, or { "light": …, "dark": … }`);
}

function declarations(
  entries: Record<string, MappingValue>,
  resolve: (path: string) => string,
  contract: ReadonlySet<string>,
) {
  return Object.entries(entries).map(([property, value]) => {
    if (!contract.has(property)) throw new Error(`${property} isn't a theme contract property`);
    let css: string;
    try {
      css = mappedValue(value, resolve, property);
    } catch (error) {
      throw new Error(`${property}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    if (/[;{}]|<\//.test(css)) throw new Error(`${property}: the value ${JSON.stringify(css)} isn't one CSS value`);
    return `${property}: ${css};`;
  });
}

/** Reads the contract's property names from contract.css. */
export function contractProperties(contractCss: string): Set<string> {
  return new Set([...contractCss.matchAll(/(--ca-[\w-]+)\s*:/g)].map((m) => m[1]!));
}

/** Builds theme.css from merged tokens and a mapping. `sources` names the inputs in the header. */
export function buildTheme(options: {
  tokens: TokenTree[];
  mapping: unknown;
  contract: ReadonlySet<string>;
  sources: string[];
}): string {
  const { mapping, contract } = options;
  if (!isObject(mapping) || !isObject(mapping.properties)) {
    throw new Error('the mapping needs a "properties" object of --ca-* properties');
  }
  const unknown = Object.keys(mapping).filter(
    (key) => !["properties", "contrast", "$schema", "$description"].includes(key),
  );
  if (unknown.length > 0) throw new Error(`unknown mapping keys: ${unknown.join(", ")}`);
  if (mapping.contrast !== undefined && !isObject(mapping.contrast)) throw new Error('"contrast" must be an object');
  const resolve = resolver(flatten(mergeTokens(options.tokens)));
  const indent = (lines: string[], depth: number) => lines.map((line) => `${"  ".repeat(depth)}${line}`).join("\n");

  const blocks = [
    `:root {\n${indent(declarations(mapping.properties as Record<string, MappingValue>, resolve, contract), 1)}\n}`,
  ];
  if (mapping.contrast && Object.keys(mapping.contrast).length > 0) {
    const lines = declarations(mapping.contrast as Record<string, MappingValue>, resolve, contract);
    blocks.push(`@media (prefers-contrast: more) {\n  :root {\n${indent(lines, 2)}\n  }\n}`);
  }
  // The host owns the generated file, so it's under the MIT License, not the AGPL (see LICENSE).
  const header = `/* SPDX-License-Identifier: MIT */\n/*\n  Generated by \`cherami theme\` from ${options.sources.join(", ")}.\n  Don't edit it: change the tokens or the mapping, then run it again.\n*/`;
  return `${header}\n${blocks.join("\n\n")}\n`;
}
