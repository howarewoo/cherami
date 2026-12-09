// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami migrate`: applies the board's pending migrations to a database a Node (or, later,
// Vercel) host runs on: libSQL or Postgres. Workers hosts keep `wrangler d1 migrations apply`. It runs only when the
// host runs it, from its own deploy script: never when a server starts, and never from init or
// upgrade.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** The SQL dialects the board ships migrations for. SQLite covers D1 and libSQL. */
export type Dialect = "sqlite" | "postgres";

/**
 * Each dialect's migrations folder, relative to dist/ in the package. Every dialect has the same
 * numbered migrations (test/node/migrate.test.ts checks), so a schema change lands in all of them.
 */
export const MIGRATIONS_DIR: Record<Dialect, string> = {
  sqlite: "migrations",
  postgres: "migrations-postgres",
};

/** A database open for migrating: which dialect it speaks, and how to apply one migration. */
export interface MigrationTarget {
  dialect: Dialect;
  /**
   * Applies one migration and records it, in one transaction, unless it's recorded already.
   * True when it applied it.
   */
  apply(name: string, sql: string): Promise<boolean>;
  close(): void | Promise<void>;
}

const LIBSQL_URL = /^(file:|libsql:|https?:|wss?:)/;
const POSTGRES_URL = /^postgres(ql)?:\/\//;

/**
 * Opens the database a URL names: a libSQL URL (`file:`, `libsql://`, `https://`, `wss://`) is
 * SQLite through `@libsql/client`, and a `postgres://` or `postgresql://` URL is Postgres through
 * `pg`. The host installs the one it uses.
 */
export async function openDatabase(url: string, authToken?: string): Promise<MigrationTarget> {
  if (POSTGRES_URL.test(url)) {
    let Client: typeof import("pg").Client;
    try {
      ({ Client } = (await import("pg")).default);
    } catch (error) {
      throw new Error("cherami migrate: a Postgres database needs pg; install it beside cherami", { cause: error });
    }
    const client = new Client(postgresConfig(url));
    await client.connect();
    return postgresTarget(client);
  }
  if (LIBSQL_URL.test(url) || url === ":memory:") {
    let libsql: typeof import("@libsql/client");
    try {
      libsql = await import("@libsql/client");
    } catch (error) {
      throw new Error("cherami migrate: a libSQL database needs @libsql/client; install it beside cherami", {
        cause: error,
      });
    }
    return libsqlTarget(libsql.createClient(authToken ? { url, authToken } : { url }));
  }
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(url)?.[0] ?? url;
  throw new Error(
    `cherami migrate: can't migrate a ${scheme} database; use a libSQL URL (file:, libsql://, https://) or a Postgres URL (postgres://)`,
  );
}

/**
 * `pg`'s settings for a Postgres URL. DATABASE_CA_CERT, when set, holds the PEM certificate of the
 * CA the server's certificate must chain to (Supabase's, say), for hosts where a file path in the
 * URL's `sslrootcert` doesn't reach the running code, such as a Vercel Function. pg then checks
 * the certificate and the server's name, as `sslmode=verify-full` does. TLS settings in the URL
 * (`sslmode`, `sslrootcert`) take precedence in pg, so leave them out when you use it.
 */
export function postgresConfig(url: string, ca = process.env.DATABASE_CA_CERT) {
  return ca ? { connectionString: url, ssl: { ca } } : { connectionString: url };
}

type LibsqlClient = import("@libsql/client").Client;

/** Migrating a libSQL database. Applied migrations are recorded in cherami_migrations. */
export function libsqlTarget(client: LibsqlClient): MigrationTarget {
  let ready: Promise<unknown> | undefined;
  return {
    dialect: "sqlite",
    async apply(name, sql) {
      ready ??= client.execute(
        "CREATE TABLE IF NOT EXISTS cherami_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
      );
      await ready;
      const tx = await client.transaction("write");
      try {
        const done = await tx.execute({ sql: "SELECT 1 FROM cherami_migrations WHERE name = ?", args: [name] });
        if (done.rows.length > 0) return false;
        await tx.executeMultiple(sql);
        await tx.execute({
          sql: "INSERT INTO cherami_migrations (name, applied_at) VALUES (?, ?)",
          args: [name, Date.now()],
        });
        await tx.commit();
        return true;
      } finally {
        tx.close();
      }
    },
    close: () => client.close(),
  };
}

/**
 * Migrating a Postgres database over one connection. Applied migrations are recorded in
 * cherami_migrations, as on libSQL. Each migration runs in one transaction holding an advisory
 * lock, so two deploys migrating at once take turns. It names no prepared statement and holds no
 * lock past its transaction, so it works through a transaction-mode pooler too.
 */
export function postgresTarget(client: import("pg").Client): MigrationTarget {
  return {
    dialect: "postgres",
    async apply(name, sql) {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('cherami_migrations'))");
        await client.query(
          "CREATE TABLE IF NOT EXISTS cherami_migrations (name TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)",
        );
        const done = await client.query("SELECT 1 FROM cherami_migrations WHERE name = $1", [name]);
        if (done.rows.length > 0) {
          await client.query("ROLLBACK");
          return false;
        }
        await client.query(sql);
        await client.query("INSERT INTO cherami_migrations (name, applied_at) VALUES ($1, $2)", [name, Date.now()]);
        await client.query("COMMIT");
        return true;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    },
    close: () => client.end(),
  };
}

/**
 * Applies a dialect's pending migrations from `dir` in file-name order. A migration that's
 * already recorded is skipped, so a second run changes nothing. Returns the ones it applied.
 */
export async function migrate(target: MigrationTarget, dir: string, log: (message: string) => void = () => {}) {
  const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (await target.apply(file, await readFile(join(dir, file), "utf8"))) {
      applied.push(file);
      log(`cherami: applied ${file}`);
    }
  }
  log(applied.length ? `cherami: ${applied.length} migration(s) applied` : "cherami: no migrations to apply");
  return applied;
}
