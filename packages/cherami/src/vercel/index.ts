// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami/vercel`: the board as a Vercel Function on the Node.js runtime. Vercel's CDN serves the
// files `cherami build` wrote (see the "Deploy on Vercel" guide for the vercel.json); the function
// answers everything else. It never applies migrations: the host's build command runs
// `cherami migrate`.
import { ipAddress, waitUntil } from "@vercel/functions";
import { fileURLToPath } from "node:url";
import { nodeAssets } from "../node/assets";
import { configLocation } from "../config/resolve";
import type { CheramiConfig } from "../config/types";
import type { AuthAdapter } from "../worker/auth";
import type { Database } from "../worker/database";
import { createHandler } from "../worker/handler";
import type { FileStorage } from "../worker/storage";

export interface FunctionOptions {
  /** The host's cherami.config.ts. Its `url` is the board's public address, on its custom domain. */
  config: CheramiConfig;
  /** The board's database, say `libsqlDatabase(createClient({ url: process.env.DATABASE_URL }))`. */
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: read-only. */
  auth?: AuthAdapter | null;
  /**
   * Where uploaded images are kept, needed when `images` is on: say `vercelBlobStorage()` from
   * cherami/vercel-blob (a private store) or `s3Storage({ … })` from cherami/s3. Keep the bucket
   * private; the board serves every image itself. Left out: none.
   */
  storage?: FileStorage | null;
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
export function createFunction(options: FunctionOptions): BoardFunction {
  const { config } = options;
  const handler = createHandler(config, {
    database: options.database,
    ...(options.auth !== undefined ? { auth: options.auth } : {}),
    storage: options.storage ?? null,
    secret: options.secret ?? (process.env.CHERAMI_SECRET || undefined),
    env: process.env,
    assets: nodeAssets(options.client ?? fileURLToPath(new URL("../client", import.meta.url))),
  });
  // Requests keep their path, the board's base path included: the board takes it off itself.
  const origin = configLocation(config)?.origin;
  return {
    fetch(request) {
      const url = new URL(request.url);
      const publicUrl = origin ? `${origin}${url.pathname}${url.search}` : url.href;
      return handler(new Request(publicUrl, request), { waitUntil, clientIp: ipAddress(request) ?? null });
    },
  };
}
