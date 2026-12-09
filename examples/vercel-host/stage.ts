// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// In this repository only: stages what a host's project would have installed and generated, so
// `vercel build` can run here (pnpm build:package first):
//   - .cherami/: the built package from ../../dist with its release package.json, which the
//     `cherami` dependency links to, and the `cherami` command;
//   - the secret a stand-in Lantern shares with the board, in .keys/secret (kept, never committed),
//     which the smoke test gives the function as CHERAMI_SECRET and signs in with.
// In your own project, leave this out: install cherami and set CHERAMI_SECRET in the project's
// environment variables, as `cherami init` prints.
import { randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { releaseManifest } from "../../packages/cherami/scripts/dist-manifest.ts";

const here = new URL(".", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(here, "../../packages/cherami/package.json"), "utf8")) as {
  version: string;
  description: string;
};

const staged = join(here, ".cherami");
rmSync(staged, { recursive: true, force: true });
cpSync(join(here, "../../dist"), join(staged, "dist"), { recursive: true });
writeFileSync(
  join(staged, "package.json"),
  `${JSON.stringify(releaseManifest(pkg.version, pkg.description), null, 2)}\n`,
);
chmodSync(join(staged, "dist/lib/cli.js"), 0o755);
const bin = join(here, "node_modules/.bin/cherami");
rmSync(bin, { force: true });
mkdirSync(join(here, "node_modules/.bin"), { recursive: true });
symlinkSync("../cherami/dist/lib/cli.js", bin);

const secretFile = join(here, ".keys/secret");
if (!existsSync(secretFile)) {
  mkdirSync(join(here, ".keys"), { recursive: true });
  writeFileSync(secretFile, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600 });
}
console.log("stage: .cherami/ from ../../dist, and the shared secret in .keys/secret");
