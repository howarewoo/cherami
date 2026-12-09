// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import contract from "cherami/theme.css?raw";
import type { TOCItemType } from "fumadocs-core/toc";
import { parseThemeVars } from "./theme-vars";

/** The theme variables reference, read from the package's contract at build time. */
export const themeVarGroups = parseThemeVars(contract);

export const themeVariablesToc: TOCItemType[] = themeVarGroups.map((group) => ({
  title: group.name,
  url: `#${group.id}`,
  depth: 2,
}));
