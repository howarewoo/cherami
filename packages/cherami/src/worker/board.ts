import bundledConfig from "virtual:cherami/board-config";
import type { BoardConfig } from "../config/types";
import type { AuthAdapter } from "./auth";
import { d1Database } from "./d1";
import type { Database } from "./database";
import { jwtAuth } from "./handoff";

/** Bindings the Worker runtime provides. Only `loadBoard` reads them. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

export interface Board {
  config: BoardConfig;
  db: Database;
  /** Null when the board has no host sign-in (read-only). */
  auth: AuthAdapter | null;
  assets: Fetcher;
}

/** A host's own adapters, in place of the built-in D1 database and JWT handoff. */
export interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
}

function defaultAuth(config: BoardConfig): AuthAdapter | null {
  return config.host && config.origin ? jwtAuth({ origin: config.origin, host: config.host }) : null;
}

/**
 * The one place a request's board is resolved: its settings, its adapters and its bindings.
 * Nothing else reads `env`. Today a deploy serves one board: the config a host passes to
 * `createWorker`, or in this repo's dev build the one bundled at build time. A hosted version
 * could resolve the board from the request here without touching routes.
 */
export function loadBoard(env: Env, _request: Request, adapters: Adapters = {}, hostConfig?: BoardConfig): Board {
  const config = hostConfig ?? bundledConfig;
  if (!config) throw new Error("cherami: no board config; pass your cherami.config to createWorker");
  return {
    config,
    db: adapters.database ? adapters.database(env, config) : d1Database(env.DB),
    auth: adapters.auth ? adapters.auth(env, config) : defaultAuth(config),
    assets: env.ASSETS,
  };
}
