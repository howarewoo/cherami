// In this repository only: stages what a host's project would have installed and generated, so
// `vercel build` can run here (pnpm build:package first):
//   - .cherami/: the built package from ../../dist with its release package.json, which the
//     `cherami` dependency links to, and the `cherami` command;
//   - a stand-in Lantern's signing key in .keys/handoff.json (kept, never committed) and its public
//     key set in jwks.json, which the board serves under /brand/ for the tests to sign in.
// In your own project, leave this out: install cherami and publish your app's JWKS from your app.
import { generateKeyPairSync } from "node:crypto";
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

const keyFile = join(here, ".keys/handoff.json");
if (!existsSync(keyFile)) {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  mkdirSync(join(here, ".keys"), { recursive: true });
  writeFileSync(keyFile, `${JSON.stringify(privateKey.export({ format: "jwk" }))}\n`, { mode: 0o600 });
}
// Imported once staged: cherami is the package just staged.
const { publicJwks } = await import("cherami/host");
const privateJwk = JSON.parse(readFileSync(keyFile, "utf8"));
const jwks = await publicJwks([{ key: privateJwk, kid: "lantern-smoke-1", alg: "ES256" }]);
writeFileSync(join(here, "jwks.json"), `${JSON.stringify(jwks)}\n`);
console.log("stage: .cherami/ from ../../dist, and jwks.json for .keys/handoff.json");
