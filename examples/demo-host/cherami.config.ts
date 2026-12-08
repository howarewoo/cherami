import { defineConfig } from "cherami/config";

// An example host: a fictional product, "Lantern", with its own theme, logo and wording.
// The board app (apps/app) and the library tests build the board with this config. Point CHERAMI_CONFIG at your own.
export default defineConfig({
  origin: "http://localhost:5173",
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
    signInUrl: "http://localhost:5174/sign-in?return_to={returnTo}",
    adminUserIds: ["lantern-admin"],
  },
  // Image uploads, kept in the R2 bucket bound as IMAGES (apps/app's wrangler.jsonc; a local bucket in dev).
  images: true,
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    emptyBody: "Ideas from people who use Lantern will show up here.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
