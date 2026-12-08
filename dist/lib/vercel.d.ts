import { r as CheramiConfig } from "./types-CaOTM2ye.js";
import { t as AuthAdapter } from "./auth-CkPb-A6t.js";
import { t as Database } from "./database-BW_Q5gCn.js";
export interface FunctionOptions {
  /** The host's cherami.config.ts. Its `origin` is the board's public URL, its custom domain. */
  config: CheramiConfig;
  /** The board's database, say `libsqlDatabase(createClient({ url: process.env.DATABASE_URL }))`. */
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: read-only. */
  auth?: AuthAdapter | null;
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
 * The board as a Vercel Function. Requests are answered as the configured `origin`, so cookies,
 * sign-in and links are right on every deployment URL. The client's address comes from Vercel's
 * forwarded header, for the per-address rate limits. Pruning after writes runs through Vercel's
 * `waitUntil`; a failure is logged and never fails a request.
 */
export declare function createFunction(options: FunctionOptions): BoardFunction;