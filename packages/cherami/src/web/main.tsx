import "../theme/contract.css";
import "./styles/board.css";
import "./styles/sign-in.css";
import "./styles/moderation.css";
import "./styles/images.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { PublicConfig } from "../config/types";
import { App } from "./App";
import { takeHandoff } from "./auth";

// The Worker writes the board's public config into the page (src/worker/html.ts).
const config = JSON.parse(document.getElementById("cherami-config")?.textContent ?? "null") as PublicConfig | null;
const root = document.getElementById("root");
if (!config || !root) throw new Error("Cher Ami: the page is missing its board config.");

createRoot(root).render(
  <StrictMode>
    <App config={config} handoff={takeHandoff()} />
  </StrictMode>,
);
