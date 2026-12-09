// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The board as a Vercel Function (Node.js runtime). vercel.json sends every request here except
// the files `cherami build` wrote under /assets/ and /brand/, which Vercel's CDN serves
// (vercel-path.json does the same under /feedback/, for a board on a path).
//   DATABASE_URL         libsql://<your-db>.turso.io (Turso), or a Postgres URL: Neon's pooled
//                        URL or Supabase's transaction pooler (port 6543)
//   DATABASE_AUTH_TOKEN  Turso's token
//   DATABASE_CA_CERT     a Postgres server's CA certificate (PEM), such as Supabase's
//   BOARD_URL            the board's public address, https://feedback.<your-domain> (cherami.config.ts)
//   CHERAMI_SECRET       the secret shared with your app for sign-in, at least 32 bytes (read by createFunction)
// Migrations run in the build command (`cherami migrate`), never here.
import { createClient } from "@libsql/client/web";
import { attachDatabasePool } from "@vercel/functions";
import { libsqlDatabase, postgresDatabase } from "cherami";
import { createFunction } from "cherami/vercel";
import { Pool } from "pg";
import config from "../cherami.config.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("cherami: set DATABASE_URL to your Turso or Postgres database's URL");
const authToken = process.env.DATABASE_AUTH_TOKEN;

function database() {
  if (/^postgres(ql)?:\/\//.test(url!)) {
    // One small pool per function instance, made once and reused by its requests, through the
    // provider's pooler. attachDatabasePool keeps the instance alive until idle connections close.
    // A CA certificate comes from DATABASE_CA_CERT, not a file path in the URL: the function's
    // bundle only holds files its code imports. cherami migrate reads the same variable.
    const ca = process.env.DATABASE_CA_CERT;
    const pool = new Pool({ connectionString: url, max: 5, ...(ca ? { ssl: { ca } } : {}) });
    // A dropped idle connection (a pooler recycling it, a failover) is reported here; the pool
    // replaces it. Without a listener, Node would exit.
    pool.on("error", (error) => console.error("cherami: idle Postgres connection failed", error));
    attachDatabasePool(pool);
    return postgresDatabase(pool);
  }
  // @libsql/client/web: Turso over HTTP, with no native module and no local file databases.
  return libsqlDatabase(createClient(authToken ? { url: url!, authToken } : { url: url! }));
}

export default createFunction({ config, database: database() });
