// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { defineConfig } from "cherami/config";

// The "Lantern" example host's board, on a Node server. The brand files are the demo host's.
// `url` is the board's public address: behind a proxy, the address people type, not the server's.
// It's read from BOARD_URL: the CI smoke test (smoke.ts) runs the board at its own host and at a
// path, and a stand-in Lantern for sign-in on port 8791. Lantern and the board share a secret,
// CHERAMI_SECRET in the environment of both; it's never in this file.
export default defineConfig({
  url: process.env.BOARD_URL ?? "http://localhost:8790",
  name: "Lantern",
  label: "Feedback",
  logo: { src: "../demo-host/logo.svg", alt: "" },
  favicon: "../demo-host/favicon.svg",
  backLink: { label: "Back to Lantern", href: "http://localhost:8791/" },
  theme: "../demo-host/theme.css",
  customCss: "../demo-host/custom.css",
  host: {
    signInUrl: `${process.env.LANTERN_URL ?? "http://localhost:8791"}/sign-in?return_to={returnTo}`,
    adminUserIds: ["lantern-admin"],
    // Off, as on a board set up before it existed; the smoke test also runs it on (AUTO_SIGN_IN=on),
    // with Lantern at LANTERN_URL.
    autoSignIn: process.env.AUTO_SIGN_IN === "on",
  },
  // Image uploads, in an S3-compatible bucket, when server.ts has one (S3_BUCKET).
  images: Boolean(process.env.S3_BUCKET),
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
