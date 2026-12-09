// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { cheramiConfig } from "./build/cherami-config.ts";

const exampleConfig = "../../examples/demo-host/cherami.config.ts";
// The Worker tests' board signs in with a key pair, as a v0.3.0 board does; the secret has its own tests.
const keyPairConfig = "./test/fixtures/key-pair-config.ts";

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cheramiConfig({ configPath: keyPairConfig }),
          // The library has no wrangler config of its own: the board app (apps/app) has the dev one.
          cloudflareTest(async () => ({
            main: "./src/worker/index.ts",
            miniflare: {
              compatibilityDate: "2026-12-01",
              d1Databases: ["DB"],
              r2Buckets: ["IMAGES"],
              bindings: { TEST_MIGRATIONS: await readD1Migrations("./src/worker/d1/migrations") },
            },
          })),
        ],
        test: { name: "worker", include: ["test/worker/**/*.test.ts"], setupFiles: ["test/worker/setup.ts"] },
      },
      {
        plugins: [react()],
        test: {
          name: "web",
          include: ["test/web/**/*.test.tsx"],
          environment: "happy-dom",
          setupFiles: ["test/web/setup.ts"],
        },
      },
      {
        // The Node entry's tests load the board's routes, which read the bundled config in dev.
        plugins: [cheramiConfig({ configPath: exampleConfig })],
        test: { name: "node", include: ["test/node/**/*.test.ts"], environment: "node" },
      },
    ],
  },
});
