// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami/node`: the board on a plain Node server (22 or later), for Docker, Fly, Railway,
// Render or any VPS. It serves the files `cherami build` wrote and never applies migrations:
// the host runs `cherami migrate` from its deploy script.
import type { AddressInfo } from "node:net";
import { getRequestListener } from "@hono/node-server";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { configLocation } from "../config/resolve";
import type { CheramiConfig } from "../config/types";
import type { AuthAdapter } from "../worker/auth";
import type { Database } from "../worker/database";
import { createHandler } from "../worker/handler";
import type { FileStorage } from "../worker/storage";
import { nodeAssets } from "./assets";

export { nodeAssets } from "./assets";

export interface ServeOptions {
  /**
   * The host's cherami.config.ts. Its `url` is the board's public address, also behind a proxy:
   * forward the board's whole path to the server, base path included.
   */
  config: CheramiConfig;
  /** The board's database, say `libsqlDatabase(createClient({ url: "file:board.db" }))`. */
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: read-only. */
  auth?: AuthAdapter | null;
  /**
   * Where uploaded images are kept, needed when `images` is on: say `s3Storage({ … })` from
   * cherami/s3. Keep the bucket private; the board serves every image itself. Left out: none.
   */
  storage?: FileStorage | null;
  /**
   * The secret shared with your app for the built-in sign-in, at least 32 bytes. Default: the
   * CHERAMI_SECRET environment variable. Never put it in the config.
   */
  secret?: string;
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
  /** The address it listens on, like http://127.0.0.1:3000 (not the public `url`). */
  url: string;
  close(): Promise<void>;
}

/**
 * Starts the board on a Node HTTP server. Requests are answered at the configured `url`'s origin, so
 * cookies, sign-in and links are right behind a proxy or TLS terminator. Pruning after writes
 * runs in the background; a failure is logged and never fails a request.
 */
export async function serve(options: ServeOptions): Promise<BoardServer> {
  const { config } = options;
  const handler = createHandler(config, {
    database: options.database,
    ...(options.auth !== undefined ? { auth: options.auth } : {}),
    storage: options.storage ?? null,
    secret: options.secret ?? (process.env.CHERAMI_SECRET || undefined),
    env: process.env,
    assets: nodeAssets(options.assets ?? "dist/client"),
  });
  // Requests keep their path, the board's base path included: the board takes it off itself.
  const origin = configLocation(config)?.origin;
  const ipHeader = options.clientIpHeader?.toLowerCase();

  const listener = getRequestListener(
    (request, env) => {
      const incoming = env.incoming as IncomingMessage;
      let clientIp = incoming.socket.remoteAddress ?? null;
      if (ipHeader) {
        const value = request.headers.get(ipHeader);
        clientIp = value ? (value.split(",").at(-1)?.trim() ?? null) : clientIp;
      }
      // A standard Request (Hono's Node server passes a lighter stand-in), at the public origin.
      const url = new URL(request.url);
      const publicUrl = origin ? `${origin}${url.pathname}${url.search}` : url.href;
      return handler(new Request(publicUrl, request), { clientIp });
    },
    { overrideGlobalObjects: false },
  );
  const server = createServer(listener);
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? 3000, options.hostname, () => {
      server.off("error", fail);
      done();
    });
  });
  const address = server.address() as AddressInfo;
  const host = ["::", "0.0.0.0"].includes(address.address)
    ? "localhost"
    : address.family === "IPv6"
      ? `[${address.address}]`
      : address.address;
  return {
    server,
    url: `http://${host}:${address.port}`,
    close: () =>
      new Promise((done, fail) => {
        server.close((error) => (error ? fail(error) : done()));
        server.closeAllConnections();
      }),
  };
}
