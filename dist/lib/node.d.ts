import { Server } from "node:http";
import { r as CheramiConfig } from "./types-CaOTM2ye.js";
import { t as AuthAdapter } from "./auth-CkPb-A6t.js";
import { t as Database } from "./database-BW_Q5gCn.js";
import { n as Assets } from "./board-BOBGr2Cc.js";
/**
 * The files `cherami build` wrote (the prebuilt UI and /brand/), served the way Workers static
 * assets serve them for a board: the same content types and cache headers, an ETag, 304s, a
 * redirect from `/index.html` (or `x.html`) to the clean path, and the app's index.html for any
 * other path (`not_found_handling: "single-page-application"`). The build output never changes
 * while the server runs, so the folder is listed once, here, and only those files are ever
 * served or kept in memory: one entry per file, whatever spelling a request uses.
 */
export declare function nodeAssets(directory: string): Assets;
export interface ServeOptions {
  /** The host's cherami.config.ts. Its `origin` is the board's public URL, also behind a proxy. */
  config: CheramiConfig;
  /** The board's database, say `libsqlDatabase(createClient({ url: "file:board.db" }))`. */
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: read-only. */
  auth?: AuthAdapter | null;
  /** Where `cherami build` wrote the board's files. Default: dist/client. */
  assets?: string;
  /** Default: 3000. */
  port?: number;
  /** Default: every address. */
  hostname?: string;
  /**
   * A header your proxy sets to the client's IP address (`fly-client-ip`, `x-real-ip`, or
   * `x-forwarded-for`, whose last address is used), for the per-address rate limits. Only set it
   * when every request comes through that proxy. Default: the connection's address.
   */
  clientIpHeader?: string;
}
export interface BoardServer {
  server: Server;
  /** The address it listens on, like http://127.0.0.1:3000 (not the public `origin`). */
  url: string;
  close(): Promise<void>;
}
/**
 * Starts the board on a Node HTTP server. Requests are answered as the configured `origin`, so
 * cookies, sign-in and links are right behind a proxy or TLS terminator. Pruning after writes
 * runs in the background; a failure is logged and never fails a request.
 */
export declare function serve(options: ServeOptions): Promise<BoardServer>;