// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { defineConfig } from "cherami/config";

// An example host: a fictional product, "Lantern", with its own theme, logo and wording.
// The board app (apps/app) and the library tests build the board with this config. Point CHERAMI_CONFIG at your own.
// The board's address: `pnpm dev` serves it on localhost:5173. The Workers smoke test (smoke.ts) builds
// it at other addresses, its own host and a path, through BOARD_URL. `origin` is the setting before
// `url`, still accepted for a board at the root of its host; the tests keep using it.
const boardUrl = typeof process === "undefined" ? undefined : process.env.BOARD_URL;
// The smoke test also moves Lantern (LANTERN_URL) and turns automatic sign-in off (AUTO_SIGN_IN=off) to check both.
const lantern = (typeof process === "undefined" ? undefined : process.env.LANTERN_URL) ?? "http://localhost:5174";
const autoSignIn = typeof process === "undefined" || process.env.AUTO_SIGN_IN !== "off";

export default defineConfig({
  ...(boardUrl ? { url: boardUrl } : { origin: "http://localhost:5173" }),
  name: "Lantern",
  label: "Feedback",
  logo: { src: "./logo.svg", alt: "" },
  favicon: "./favicon.svg",
  backLink: { label: "Back to Lantern", href: "http://localhost:5173/" },
  theme: "./theme.css",
  customCss: "./custom.css",
  // Sign-in through the host app. `pnpm dev` also runs a stand-in Lantern (dev-host.mjs) that signs anyone in,
  // with the secret it shares with the board: CHERAMI_SECRET in apps/app/.dev.vars, made on the first `pnpm dev`.
  host: {
    signInUrl: `${lantern}/sign-in?return_to={returnTo}`,
    adminUserIds: ["lantern-admin"],
    // Someone signed in to Lantern opens the board signed in: once per browser session, the board asks
    // Lantern's sign-in route "don't prompt", and signInHandler answers without showing Lantern's login.
    autoSignIn,
  },
  // Image uploads, kept in the R2 bucket bound as IMAGES (apps/app's wrangler.jsonc; a local bucket in dev).
  images: true,
  // Comments under each post, from anyone signed in.
  comments: "signed-in",
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    emptyBody: "Ideas from people who use Lantern will show up here.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
