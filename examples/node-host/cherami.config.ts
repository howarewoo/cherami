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
    signInUrl: "http://localhost:8791/sign-in?return_to={returnTo}",
    adminUserIds: ["lantern-admin"],
  },
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
