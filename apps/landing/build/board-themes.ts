// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const require = createRequire(import.meta.url);
const ID = "virtual:board-themes.css";
const RESOLVED = "\0virtual:board-themes.css";
const brands = new URL("../src/demo/themes/", import.meta.url);

/**
 * The "your colours" demo's stylesheet. The package's real theme contract and each invented brand's
 * theme.css are written for :root; this scopes them to [data-board-theme] so several boards can
 * wear different themes on one page without touching the site's own variables. The contract is
 * repeated in full on the scope, so values derived from others (the space scale from
 * --ca-space-unit, for example) recompute from each brand's settings.
 */
export function boardThemes(): Plugin {
  return {
    name: "cherami-landing:board-themes",
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    async load(id) {
      if (id !== RESOLVED) return;
      const contractPath = require.resolve("cherami/theme.css");
      this.addWatchFile(contractPath);
      const contract = await readFile(contractPath, "utf8");
      const scoped = [scopeContract(contract)];
      for (const file of (await readdir(brands)).filter((f) => f.endsWith(".css")).sort()) {
        const path = new URL(file, brands);
        this.addWatchFile(path.pathname);
        scoped.push(scopeTheme(await readFile(path, "utf8"), file.replace(/\.css$/, "")));
      }
      return scoped.join("\n");
    },
  };
}

export function scopeContract(css: string) {
  const out = css
    .replace(/:root\[data-ca-scheme="(light|dark)"\]\s*\{[^}]*\}/g, "")
    .replace(/:root\s*\{/, "[data-board-theme] {")
    .replace(/^\s*color-scheme: light dark;\n/m, "");
  if (hasRootRule(out)) throw new Error("board-themes: the theme contract has a :root rule this plugin can't scope.");
  return out;
}

export function scopeTheme(css: string, name: string) {
  const out = css.replace(/:root\s*\{/g, `[data-board-theme="${name}"] {`);
  if (hasRootRule(out)) throw new Error(`board-themes: ${name}.css has a :root rule this plugin can't scope.`);
  return out;
}

const hasRootRule = (css: string) => /:root[^{;]*\{/.test(css.replace(/\/\*[\s\S]*?\*\//g, ""));
