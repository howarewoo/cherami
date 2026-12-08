import bundledConfig from "virtual:cherami/board-config";
import type { BoardConfig } from "../config/types";
import type { AuthAdapter } from "./auth";
import { d1Database } from "./d1";
import type { Database } from "./database";
import { jwtAuth } from "./handoff";

/** Bindings the Worker runtime provides. Only the Cloudflare entry (`createWorker`) reads them. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

/** Serves the files `cherami build` wrote: the prebuilt UI and the brand files under /brand/. */
export interface Assets {
  fetch(request: Request): Promise<Response>;
}

/**
 * What a platform gives the board: its database, sign-in and static files. Every platform entry
 * (`createWorker`, `cherami/node`) builds these and passes them to the board handler; a new kind
 * of input (file storage, say) becomes one more field here.
 */
export interface BoardInputs {
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: none (read-only). */
  auth?: AuthAdapter | null;
  assets: Assets;
}

/** A board's inputs, made for its config. */
export type InputsFor = (config: BoardConfig) => BoardInputs;

export interface Board {
  config: BoardConfig;
  db: Database;
  /** Null when the board has no host sign-in (read-only). */
  auth: AuthAdapter | null;
  assets: Assets;
}

/** A Workers host's own adapters, in place of the built-in D1 database and JWT handoff. */
export interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
}

function defaultAuth({ host, origin }: BoardConfig): AuthAdapter | null {
  if (!host || !origin) return null;
  const { jwksUrl } = host;
  if (!jwksUrl) {
    throw new Error(
      "cherami: `host.jwksUrl` is missing. Set it, or pass an auth adapter that gives the keys in-process: `jwtAuth({ origin, host, keys })`",
    );
  }
  return jwtAuth({ origin, host: { ...host, jwksUrl } });
}

/** The Cloudflare entry's inputs: the host's adapters with `env`, or D1 and the assets binding. */
export function workerInputs(env: Env, adapters: Adapters): InputsFor {
  return (config) => ({
    database: adapters.database ? adapters.database(env, config) : d1Database(env.DB),
    ...(adapters.auth ? { auth: adapters.auth(env, config) } : {}),
    assets: env.ASSETS,
  });
}

/**
 * The one place a request's board is resolved: its settings and the platform's inputs for it.
 * Today a deploy serves one board: the config a host passes to its platform entry, or in this
 * repo's dev build the one bundled at build time. A hosted version could resolve the board from
 * the request here without touching routes.
 */
export function loadBoard(inputs: InputsFor, _request: Request, hostConfig?: BoardConfig): Board {
  const config = hostConfig ?? bundledConfig;
  if (!config) throw new Error("cherami: no board config; pass your cherami.config to createWorker");
  const { database, auth, assets } = inputs(config);
  return { config, db: database, auth: auth === undefined ? defaultAuth(config) : auth, assets };
}
