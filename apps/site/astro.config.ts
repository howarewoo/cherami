import react from "@astrojs/react";
import fumadocs from "@fumadocs/astro";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { boardThemes } from "./build/board-themes.ts";
import { readOrigins } from "./origins.ts";

// The root host's origin, for canonical and social image URLs (SITE_ORIGIN, see origins.ts).
const { site } = readOrigins(process.env);

export default defineConfig({
  site,
  output: "static",
  // scripts/assemble.ts copies this into the Worker's /site/ asset namespace.
  outDir: "./out/site",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [react(), fumadocs({ components: "./src/components/mdx.tsx" })],
  vite: {
    plugins: [tailwindcss(), boardThemes()],
  },
});
