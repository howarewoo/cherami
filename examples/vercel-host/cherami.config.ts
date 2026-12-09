// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { defineConfig } from "cherami/config";

// The "Lantern" example host's board, as a Vercel Function. The brand files are the demo host's.
// `url` is the board's public address: on its custom domain (https://feedback.<your-domain>) once it
// has one, or a path of your site (https://<your-domain>/feedback, built with vercel-path.json). The
// build reads it from BOARD_URL; the smoke test serves the build on localhost:8792.
export default defineConfig({
  url: process.env.BOARD_URL ?? "http://localhost:8792",
  name: "Lantern",
  label: "Feedback",
  logo: { src: "../demo-host/logo.svg", alt: "" },
  favicon: "../demo-host/favicon.svg",
  backLink: { label: "Back to Lantern", href: "https://lantern.example/" },
  theme: "../demo-host/theme.css",
  customCss: "../demo-host/custom.css",
  // Sign-in with the secret Lantern shares with the board: CHERAMI_SECRET in the project's
  // environment variables (and in Lantern's), never in this file.
  host: {
    signInUrl: "https://lantern.example/sign-in?return_to={returnTo}",
    adminUserIds: ["lantern-admin"],
    // Off, as on a board set up before it existed; the smoke test also runs it on (AUTO_SIGN_IN=on).
    autoSignIn: process.env.AUTO_SIGN_IN === "on",
  },
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
