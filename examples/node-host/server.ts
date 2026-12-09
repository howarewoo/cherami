// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The board on a Node server with a libSQL database (a local file, or Turso with an auth token) or
// a Postgres one (Neon, Supabase or any Postgres). Apply migrations first with `cherami migrate`;
// the server never does.
//   DATABASE_URL         file:board.db (the default), libsql://<your-db>.turso.io or postgres://…
//   DATABASE_AUTH_TOKEN  Turso's token, when the database is remote
//   PORT                 8790 by default
//   BOARD_URL            the board's public address (cherami.config.ts)
//   CHERAMI_SECRET       the secret shared with the app for sign-in, at least 32 bytes (serve reads it)
import { createClient } from "@libsql/client";
import { libsqlDatabase, postgresDatabase } from "cherami";
import { serve } from "cherami/node";
import { Pool } from "pg";
import config from "./cherami.config.ts";

const url = process.env.DATABASE_URL ?? "file:board.db";
const token = process.env.DATABASE_AUTH_TOKEN;
let database;
let closeDatabase: () => unknown;
if (/^postgres(ql)?:\/\//.test(url)) {
  const pool = new Pool({ connectionString: url });
  // An idle connection that drops (a restart, a failover, a pooler recycling it) is reported
  // here. The pool replaces it; without a listener, Node would exit.
  pool.on("error", (error) => console.error("cherami: idle Postgres connection failed", error));
  database = postgresDatabase(pool);
  closeDatabase = () => pool.end();
} else {
  const client = createClient({ url, ...(token ? { authToken: token } : {}) });
  database = libsqlDatabase(client);
  closeDatabase = () => client.close();
}
const board = await serve({ config, database, assets: "dist/client", port: Number(process.env.PORT ?? 8790) });
console.log(`Lantern feedback board on ${board.url}, public at ${config.url}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void board.close().finally(closeDatabase);
  });
}
