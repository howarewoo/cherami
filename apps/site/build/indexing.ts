import { writeFile } from "node:fs/promises";
import type { AstroIntegration } from "astro";

/** Writes Workers Static Assets' _headers file: X-Robots-Tag noindex on every path until indexing is on. */
export function indexing(indexable: boolean): AstroIntegration {
  return {
    name: "cherami-site:indexing",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const rules = indexable ? "" : "/*\n  X-Robots-Tag: noindex\n";
        await writeFile(new URL("_headers", dir), rules);
      },
    },
  };
}
