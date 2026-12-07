import react from "@astrojs/react";
import fumadocs from "@fumadocs/astro";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { boardThemes } from "./build/board-themes.ts";
import { indexing } from "./build/indexing.ts";
import { INDEXABLE } from "./src/lib/site.ts";

// The site's public origin, for canonical and social image URLs. Workers Builds sets SITE_ORIGIN;
// locally it defaults to `wrangler dev`'s address.
const site = process.env.SITE_ORIGIN || "http://localhost:8787";

export default defineConfig({
  site,
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [react(), fumadocs({ components: "./src/components/mdx.tsx" }), indexing(INDEXABLE)],
  vite: {
    plugins: [tailwindcss(), boardThemes()],
  },
});
