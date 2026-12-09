// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The prebuilt board UI that the package ships: the same web app as apps/app runs, with no host
// brand in it. A host's `cherami build` adds its brand files under brand/. Its URLs are relative
// (./assets/…): the board writes its base path into them when it serves the page (src/worker/html.ts),
// and the files load each other relative to themselves, so the same build serves any location.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "../../dist/client", emptyOutDir: true },
});
