import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { cheramiConfig } from "cherami/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cheramiConfig({ configPath: "../../examples/demo-host/cherami.config.ts" }), react(), cloudflare()],
  // The example config's origin and the stand-in host expect the board here, so never drift.
  server: { port: 5173, strictPort: true },
});
