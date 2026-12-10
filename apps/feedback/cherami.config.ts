// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { defineConfig } from "cherami/config";

export default defineConfig({
  url: "https://feedback.cher-ami.workers.dev",
  name: "Cher Ami",
  label: "Feedback",
  // An <img> SVG can't follow the text colour, so dark mode has its own logo.
  logo: { src: "./logo.svg", srcDark: "./logo-dark.svg", alt: "" },
  favicon: "./favicon.svg",
  backLink: { label: "Back to Cher Ami", href: "https://landing.cher-ami.workers.dev" },
  // At the top of the New post sheet, so a bug report goes to GitHub issues before anyone types it.
  newPostNote: {
    text: "Found a bug?",
    link: { label: "Report it on GitHub", href: "https://github.com/woostack-labs/cherami/issues" },
  },
  theme: "./theme.css",
  // The GitHub mark on "Sign in with GitHub" instead of the logo.
  customCss: "./custom.css",
  files: ["./github-mark.svg"],
  host: {
    // People sign in with GitHub, through this Worker's own route (src/github.ts). It shares
    // CHERAMI_SECRET with the board. "GitHub" fills {app} in "Sign in with {app}" and the other sign-in labels.
    name: "GitHub",
    signInUrl: "https://feedback.cher-ami.workers.dev/auth/github?return_to={returnTo}",
    // The maintainer's GitHub account, by numeric ID (logins can change).
    adminUserIds: ["25625745"],
    // Sign-in goes through GitHub's pages, so the board only signs people in when they ask.
    autoSignIn: false,
  },
  labels: {
    // Plain text: labels can't hold links.
    boardIntro: "Ideas and requests for Cher Ami, and where each one stands. Found a bug? Report it in GitHub issues.",
    emptyBody: "Have an idea for Cher Ami? Post it, and others can vote for it.",
  },
});
