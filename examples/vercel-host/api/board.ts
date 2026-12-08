// The board as a Vercel Function (Node.js runtime). vercel.json sends every request here except
// the files `cherami build` wrote under /assets/ and /brand/, which Vercel's CDN serves.
//   DATABASE_URL         libsql://<your-db>.turso.io: Turso
//   DATABASE_AUTH_TOKEN  Turso's token
//   BOARD_ORIGIN         the board's public URL, https://feedback.<your-domain> (cherami.config.ts)
// Migrations run in the build command (`cherami migrate`), never here.
import { createClient } from "@libsql/client/web";
import { libsqlDatabase } from "cherami";
import { createFunction } from "cherami/vercel";
import config from "../cherami.config.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("cherami: set DATABASE_URL to your Turso database's libsql:// URL");
const authToken = process.env.DATABASE_AUTH_TOKEN;

// @libsql/client/web: Turso over HTTP, with no native module and no local file databases.
export default createFunction({
  config,
  database: libsqlDatabase(createClient(authToken ? { url, authToken } : { url })),
});
