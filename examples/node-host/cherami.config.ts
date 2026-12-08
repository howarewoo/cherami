import { defineConfig } from "cherami/config";

// The "Lantern" example host's board, on a Node server. The brand files are the demo host's.
// `origin` is the board's public URL: behind a proxy, the address people type, not the server's.
// The CI smoke test (smoke.ts) runs a stand-in Lantern for sign-in on port 8791.
export default defineConfig({
  origin: "http://localhost:8790",
  name: "Lantern",
  label: "Feedback",
  logo: { src: "../demo-host/logo.svg", alt: "" },
  favicon: "../demo-host/favicon.svg",
  backLink: { label: "Back to Lantern", href: "http://localhost:8791/" },
  theme: "../demo-host/theme.css",
  customCss: "../demo-host/custom.css",
  host: {
    jwksUrl: "http://localhost:8791/.well-known/jwks.json",
    issuer: "http://localhost:8791",
    signInUrl: "http://localhost:8791/sign-in?return_to={returnTo}",
    adminUserIds: ["lantern-admin"],
  },
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
