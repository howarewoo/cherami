// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { defineConfig } from "../../src/config/resolve";
import example from "../../../../examples/demo-host/cherami.config";

// The example host, Lantern, signing in with a key pair: its public keys at a JWKS URL and an
// issuer, as a board on v0.3.0 does. The Worker tests' bundled board (vitest.config.ts) uses it.
// Brand paths are relative to this file, so they point back at the example's files.
const demo = "../../../../examples/demo-host";
export default defineConfig({
  ...example,
  logo: { src: `${demo}/logo.svg`, alt: "" },
  favicon: `${demo}/favicon.svg`,
  theme: `${demo}/theme.css`,
  customCss: `${demo}/custom.css`,
  host: {
    ...example.host!,
    jwksUrl: "http://localhost:5174/.well-known/jwks.json",
    issuer: "http://localhost:5174",
  },
});
