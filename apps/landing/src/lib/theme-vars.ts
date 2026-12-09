// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * Reads the theme contract (packages/cherami/src/theme/contract.css) into the theme variables
 * reference. The comment directly above a property is its description; a comment followed by a
 * blank line starts a group, named by its text before any colon. Throws, failing the docs build,
 * when a property has no description.
 */
export interface ThemeVar {
  name: string;
  light: string;
  dark: string;
  description: string;
}

export interface ThemeVarGroup {
  name: string;
  id: string;
  vars: ThemeVar[];
}

const COMMENT = /^\s*\/\*\s*(.*?)\s*\*\/\s*$/;
const PROPERTY = /^\s*(--ca-[\w-]+)\s*:\s*(.+?)\s*;\s*$/;

export function parseThemeVars(css: string): ThemeVarGroup[] {
  const lines = css.split("\n");
  const groups: ThemeVarGroup[] = [];
  const missing: string[] = [];
  lines.forEach((line, i) => {
    const comment = line.match(COMMENT);
    if (comment && !lines[i + 1]?.trim()) {
      const name = comment[1]!.split(":")[0]!.trim();
      groups.push({ name, id: slug(name), vars: [] });
      return;
    }
    const property = line.match(PROPERTY);
    if (!property) return;
    const [, name, value] = property as unknown as [string, string, string];
    const description = lines[i - 1]?.match(COMMENT)?.[1];
    const group = groups.at(-1);
    if (!description || !group) {
      missing.push(name);
      return;
    }
    group.vars.push({ name, ...splitLightDark(value), description });
  });
  if (missing.length) {
    throw new Error(
      `Theme variables without a description: ${missing.join(", ")}. ` +
        "Add a comment directly above each one in packages/cherami/src/theme/contract.css.",
    );
  }
  return groups.filter((group) => group.vars.length);
}

/** Splits the first light-dark(a, b) in a value into its light and dark forms. */
export function splitLightDark(value: string) {
  const at = value.indexOf("light-dark(");
  if (at < 0) return { light: value, dark: value };
  const open = at + "light-dark".length;
  let depth = 0;
  let comma = -1;
  for (let i = open; i < value.length; i++) {
    const c = value[i];
    if (c === "(") depth++;
    else if (c === "," && depth === 1 && comma < 0) comma = i;
    else if (c === ")" && --depth === 0) {
      const before = value.slice(0, at);
      const after = value.slice(i + 1);
      return {
        light: before + value.slice(open + 1, comma).trim() + after,
        dark: before + value.slice(comma + 1, i).trim() + after,
      };
    }
  }
  throw new Error(`Unbalanced light-dark() in "${value}".`);
}

export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
