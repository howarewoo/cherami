import { r as CheramiConfig } from "./types-D94zTreK.js";
import { t as AuthAdapter } from "./auth-CW8Ro9Uf.js";
import { t as Database } from "./database-1nrCMauL.js";
export interface FunctionOptions {
  /** The host's cherami.config.ts. Its `url` is the board's public address, on its custom domain. */
  config: CheramiConfig;
  /** The board's database, say `libsqlDatabase(createClient({ url: process.env.DATABASE_URL }))`. */
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: read-only. */
  auth?: AuthAdapter | null;
  /**
   * The secret shared with your app for the built-in sign-in, at least 32 bytes. Default: the
   * CHERAMI_SECRET environment variable. Never put it in the config.
   */
  secret?: string;
  /**
   * The prebuilt UI's folder, for the page the board brands. Default: the installed package's own
   * (`cherami build` copies the same index.html), so the function needs no build output.
   */
  client?: string;
}
/** A Vercel Function: `export default createFunction({ … })` from a file in `api/`. */
export interface BoardFunction {
  fetch(request: Request): Promise<Response>;
}
/**
 * The board as a Vercel Function. Requests are answered at the configured `url`'s origin, so cookies,
 * sign-in and links are right on every deployment URL. The client's address comes from Vercel's
 * forwarded header, for the per-address rate limits. Pruning after writes runs through Vercel's
 * `waitUntil`; a failure is logged and never fails a request.
 */
export declare function createFunction(options: FunctionOptions): BoardFunction;