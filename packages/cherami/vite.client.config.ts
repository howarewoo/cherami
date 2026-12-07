import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The prebuilt board UI that the package ships: the same web app as apps/app runs, with no host
// brand in it. A host's `cherami build` adds its brand files under brand/.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "../../dist/client", emptyOutDir: true },
});
