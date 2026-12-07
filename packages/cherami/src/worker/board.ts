import bundledConfig from "virtual:cherami/board-config";
import type { BoardConfig } from "../config/types";

/** Bindings the Worker runtime provides. Only `loadBoard` reads them. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

export interface Board {
  config: BoardConfig;
  db: D1Database;
  assets: Fetcher;
}

/**
 * The one place a request's board is resolved: its settings and its bindings. Nothing else reads
 * `env`. Today a deploy serves one board whose config is bundled at build time; a hosted version
 * could resolve the board from the request here without touching the routes.
 */
export function loadBoard(env: Env, _request: Request): Board {
  return { config: bundledConfig, db: env.DB, assets: env.ASSETS };
}
