// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { defineConfig } from "tsdown";

// The package's JavaScript and types, for hosts: built into the repository's dist/ beside the
// prebuilt UI (vite.client.config.ts). Release tags commit dist/ (see scripts/release.ts).
export default defineConfig({
  entry: {
    index: "src/index.ts",
    host: "src/host/index.ts",
    config: "src/config/index.ts",
    testing: "src/testing.ts",
    cli: "src/cli/index.ts",
    node: "src/node/index.ts",
    vercel: "src/vercel/index.ts",
    s3: "src/worker/s3.ts",
    "vercel-blob": "src/worker/vercel-blob.ts",
  },
  outDir: "../../dist/lib",
  format: "esm",
  platform: "neutral",
  target: "es2023",
  fixedExtension: false,
  dts: true,
  clean: true,
  // Workers hosts install no dependencies: Hono, jose and the MCP SDK (with zod) are bundled, and
  // so is Hono's Node server for cherami/node (node.js only). Vitest stays the host's own, and so
  // does @libsql/client, which a libSQL host installs (it has native parts, so can't be bundled), and
  // pg, which a Postgres host installs (only `cherami migrate` imports it; the adapter takes a Pool),
  // and the storage SDKs, aws4fetch for cherami/s3 and @vercel/blob for cherami/vercel-blob.
  deps: {
    alwaysBundle: [
      /^hono(\/|$)/,
      /^@hono\/node-server(\/|$)/,
      /^jose(\/|$)/,
      /^@modelcontextprotocol\/sdk(\/|$)/,
      /^zod(\/|$)/,
    ],
    neverBundle: [/^node:/, "vitest", /^@libsql\//, /^pg(\/|$)/, /^@vercel\//, "aws4fetch"],
    onlyBundle: false,
    dts: { alwaysBundle: [/^jose(\/|$)/] },
  },
  // The MCP SDK's JSON Schema validator (ajv) is CommonJS with only a "main" field, which the
  // neutral platform ignores unless asked.
  inputOptions: { resolve: { mainFields: ["module", "main"] } },
  copy: [
    { from: "src/theme/contract.css", to: "../../dist/theme" },
    { from: "src/worker/d1/migrations/*.sql", to: "../../dist/migrations", flatten: true },
    { from: "src/worker/postgres/migrations/*.sql", to: "../../dist/migrations-postgres", flatten: true },
  ],
  plugins: [
    {
      // The dev build bundles a board config; the package has none, since hosts pass theirs to createWorker.
      name: "cherami:no-bundled-config",
      resolveId: (id: string) => (id === "virtual:cherami/board-config" ? "\0cherami-no-config" : null),
      load: (id: string) => (id === "\0cherami-no-config" ? "export default undefined;" : null),
    },
  ],
});
