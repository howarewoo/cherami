import { t as BoardConfig } from "./types-OZCwzCkW.js";
import { t as AuthAdapter } from "./auth-CW8Ro9Uf.js";
import { t as Database } from "./database-CggdUkGz.js";
import { t as FileStorage } from "./storage-D9S1RYST.js";
/** Bindings the Worker runtime provides. Only the Cloudflare entry (`createWorker`) reads them. */
interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Optional: the R2 bucket for image uploads (`images` in the config). */
  IMAGES?: R2Bucket;
  /**
   * Optional: the secret shared with the host app, which signs sign-in tokens with it (HS256). At
   * least 32 bytes, used as it is. Set it with `wrangler secret put CHERAMI_SECRET`, never in the config.
   */
  CHERAMI_SECRET?: string;
}
/** Serves the files `cherami build` wrote: the prebuilt UI and the brand files under /brand/. */
interface Assets {
  fetch(request: Request): Promise<Response>;
}
/**
 * What a platform gives the board: its database, sign-in, static files and file storage. Every
 * platform entry (`createWorker`, `cherami/node`, `cherami/vercel`) builds these and passes them to
 * the board handler; a new kind of input becomes one more field here.
 */
interface BoardInputs {
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: none (read-only). */
  auth?: AuthAdapter | null;
  assets: Assets;
  /** Where uploaded images are kept. Needed when `images` is on; without it, posts show no images. */
  storage?: FileStorage | null;
  /**
   * The secret shared with the host app (`CHERAMI_SECRET`), for the built-in sign-in: with it, the
   * board accepts HS256 tokens signed with it. Unused when `auth` is given.
   */
  secret?: string | undefined;
}
/** A Workers host's own adapters, in place of the built-in D1 database, JWT handoff and R2 storage. */
interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
  storage?: (env: Env, config: BoardConfig) => FileStorage | null;
}
export { Env as i, Assets as n, BoardInputs as r, Adapters as t };