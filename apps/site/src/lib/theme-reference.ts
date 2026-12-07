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
