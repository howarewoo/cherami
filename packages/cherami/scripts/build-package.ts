// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// pnpm build:package: the installable package in the repository's dist/, built from empty so no
// file from an earlier build (another branch's migration, say) can ship in a release.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildFresh } from "./dist-manifest.ts";

const dist = fileURLToPath(new URL("../../../dist", import.meta.url));

function run(command: string, ...args: string[]) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed`);
}

const files = buildFresh(dist, () => {
  run("vite", "build", "--config", "vite.client.config.ts");
  run("tsdown");
});
console.log(`build:package: ${files.length} files in dist/, listed in dist/files.json`);
