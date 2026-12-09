// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { cheramiConfig } from "cherami/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cheramiConfig({ configPath: "../../examples/demo-host/cherami.config.ts" }), react(), cloudflare()],
  // Relative file URLs, as the package's prebuilt UI has: the board writes its base path into the page.
  base: "./",
  // The example config's origin and the stand-in host expect the board here, so never drift.
  server: { port: 5173, strictPort: true },
});
