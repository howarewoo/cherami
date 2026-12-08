import { t as BoardConfig } from "./types-CaOTM2ye.js";
import { t as AuthAdapter } from "./auth-CkPb-A6t.js";
import { t as Database } from "./database-BW_Q5gCn.js";
/** Bindings the Worker runtime provides. Only the Cloudflare entry (`createWorker`) reads them. */
interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}
/** Serves the files `cherami build` wrote: the prebuilt UI and the brand files under /brand/. */
interface Assets {
  fetch(request: Request): Promise<Response>;
}
/**
 * What a platform gives the board: its database, sign-in and static files. Every platform entry
 * (`createWorker`, `cherami/node`) builds these and passes them to the board handler; a new kind
 * of input (file storage, say) becomes one more field here.
 */
interface BoardInputs {
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: none (read-only). */
  auth?: AuthAdapter | null;
  assets: Assets;
}
/** A Workers host's own adapters, in place of the built-in D1 database and JWT handoff. */
interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
}
export { Env as i, Assets as n, BoardInputs as r, Adapters as t };