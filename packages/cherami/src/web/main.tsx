// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import "../theme/contract.css";
import "./styles/board.css";
import "./styles/sign-in.css";
import "./styles/moderation.css";
import "./styles/images.css";
import "./styles/comments.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { PublicConfig } from "../config/types";
import { App } from "./App";
import { takeHandoff, takeLaunch, takeReturn } from "./auth";
import { setBasePath } from "./base";
import { startAuth, type Start } from "./auto-sign-in";

// The Worker writes the board's public config into the page (src/worker/html.ts).
const config = JSON.parse(document.getElementById("cherami-config")?.textContent ?? "null") as PublicConfig | null;
const root = document.getElementById("root");
if (!config || !root) throw new Error("Cher Ami: the page is missing its board config.");

const show = (start: Start & { launch?: string | null }) =>
  createRoot(root).render(
    <StrictMode>
      <App config={config} handoff={start.handoff} launch={start.launch ?? null} viewer={start.viewer} />
    </StrictMode>,
  );

// A launch link's token (`#launch=`, from an app's createLaunchUrl) leaves the address bar first,
// before anything else reads the URL. Its sign-in replaces automatic sign-in on this load.
setBasePath(config.basePath);
const launch = takeLaunch();
// With automatic sign-in (host.autoSignIn) the page finds out who's here before it renders, and may
// first go to the host and back (src/web/auto-sign-in.ts). Without it, it renders at once.
// A board without sign-in drops the token unused.
if (launch && config.signIn) {
  show({ handoff: null, launch });
} else if (config.signIn?.auto) {
  void startAuth(config, takeReturn()).then((start) => {
    if (start) show(start);
  });
} else {
  show({ handoff: takeHandoff() });
}
