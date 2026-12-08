import { defineConfig } from "cherami/config";

// The "Lantern" example host's board, as a Vercel Function. The brand files are the demo host's.
// `origin` is the board's public URL: its custom domain (https://feedback.<your-domain>) once it has
// one. The build reads it from BOARD_ORIGIN; the smoke test serves the build on localhost:8792.
const origin = process.env.BOARD_ORIGIN ?? "http://localhost:8792";

export default defineConfig({
  origin,
  name: "Lantern",
  label: "Feedback",
  logo: { src: "../demo-host/logo.svg", alt: "" },
  favicon: "../demo-host/favicon.svg",
  backLink: { label: "Back to Lantern", href: "https://lantern.example/" },
  theme: "../demo-host/theme.css",
  customCss: "../demo-host/custom.css",
  // Only for this example's tests: a stand-in Lantern's public keys (from `pnpm stage`), served by
  // the board itself so a test can sign people in on any deployment. A real host publishes its
  // JWKS from its own app, as in the sign-in guide.
  files: ["jwks.json"],
  host: {
    jwksUrl: `${origin}/brand/jwks.json`,
    issuer: "lantern-smoke",
    signInUrl: "https://lantern.example/sign-in?return_to={returnTo}",
    adminUserIds: ["lantern-admin"],
  },
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
