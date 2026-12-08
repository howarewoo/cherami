// The board on a Node server with a libSQL database: a local file, or Turso with an auth token.
// Apply migrations first with `cherami migrate`; the server never does.
//   DATABASE_URL         file:board.db (the default) or libsql://<your-db>.turso.io
//   DATABASE_AUTH_TOKEN  Turso's token, when the database is remote
//   PORT                 8790 by default
import { createClient } from "@libsql/client";
import { libsqlDatabase } from "cherami";
import { serve } from "cherami/node";
import config from "./cherami.config.ts";

const token = process.env.DATABASE_AUTH_TOKEN;
const client = createClient({
  url: process.env.DATABASE_URL ?? "file:board.db",
  ...(token ? { authToken: token } : {}),
});
const board = await serve({
  config,
  database: libsqlDatabase(client),
  assets: "dist/client",
  port: Number(process.env.PORT ?? 8790),
});
console.log(`Lantern feedback board on ${board.url}, public at ${config.origin}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void board.close().finally(() => client.close());
  });
}
