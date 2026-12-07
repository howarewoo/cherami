import { defineConfig } from "cherami/config";

// An example host: a fictional product, "Lantern", with its own theme, logo and wording.
// `pnpm dev` and the tests build the board with this config. Point CHERAMI_CONFIG at your own.
export default defineConfig({
  origin: "http://localhost:5173",
  name: "Lantern",
  label: "Feedback",
  logo: { src: "./logo.svg", alt: "" },
  favicon: "./favicon.svg",
  backLink: { label: "Back to Lantern", href: "http://localhost:5173/" },
  theme: "./theme.css",
  customCss: "./custom.css",
  labels: {
    boardIntro: "Ideas and requests from people who use Lantern, and where each one stands.",
    emptyBody: "Ideas from people who use Lantern will show up here.",
    statuses: { done: "Shipped", declined: "Not planned" },
  },
});
