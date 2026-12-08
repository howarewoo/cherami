import "../theme/contract.css";
import "./styles/board.css";
import "./styles/sign-in.css";
import "./styles/moderation.css";
import "./styles/images.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { PublicConfig } from "../config/types";
import { App } from "./App";
import { takeHandoff, takeReturn } from "./auth";
import { startAuth, type Start } from "./auto-sign-in";

// The Worker writes the board's public config into the page (src/worker/html.ts).
const config = JSON.parse(document.getElementById("cherami-config")?.textContent ?? "null") as PublicConfig | null;
const root = document.getElementById("root");
if (!config || !root) throw new Error("Cher Ami: the page is missing its board config.");

const show = (start: Start) =>
  createRoot(root).render(
    <StrictMode>
      <App config={config} handoff={start.handoff} viewer={start.viewer} />
    </StrictMode>,
  );

// With automatic sign-in (host.autoSignIn) the page finds out who's here before it renders, and may
// first go to the host and back (src/web/auto-sign-in.ts). Without it, it renders at once.
if (config.signIn?.auto) {
  void startAuth(config, takeReturn()).then((start) => {
    if (start) show(start);
  });
} else {
  show({ handoff: takeHandoff() });
}
