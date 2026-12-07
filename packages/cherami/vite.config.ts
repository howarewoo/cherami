import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { cheramiConfig } from "./build/cherami-config.ts";

export default defineConfig({
  plugins: [cheramiConfig({ configPath: "../../examples/demo-host/cherami.config.ts" }), react(), cloudflare()],
});
