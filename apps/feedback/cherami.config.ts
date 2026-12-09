// SPDX-License-Identifier: MIT
import { defineConfig } from "cherami/config";

export default defineConfig({
  url: "https://feedback.cher-ami.workers.dev",
  name: "Cher Ami",
  label: "Feedback",
  logo: { src: "./logo.svg", alt: "" },
  backLink: { label: "Back to Cher Ami", href: "https://landing.cher-ami.workers.dev" },
  theme: "./theme.css",
  host: {
    // Your app signs people in with the secret it shares with the board, CHERAMI_SECRET (in .dev.vars).
    signInUrl: "https://feedback.cher-ami.workers.dev/auth/github?return_to={returnTo}",
    adminUserIds: ["25625745"],
    // People signed in to your app arrive signed in: the board asks signInUrl once per browser session,
    // marked "don't prompt" (prompt=none), and your route answers without showing its login screen.
    autoSignIn: true,
  },
});
