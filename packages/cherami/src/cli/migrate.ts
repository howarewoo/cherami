// `cherami migrate`: applies the board's pending migrations to a database a Node (or, later,
// Vercel) host runs on. Workers hosts keep `wrangler d1 migrations apply`. It runs only when the
// host runs it, from its own deploy script: never when a server starts, and never from init or
// upgrade.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** The SQL dialects the board ships migrations for. SQLite covers D1 and libSQL. */
export type Dialect = "sqlite";

/** Each dialect's migrations folder, relative to dist/ in the package. */
export const MIGRATIONS_DIR: Record<Dialect, string> = {
  sqlite: "migrations",
};

/** A database open for migrating: which dialect it speaks, and how to apply one migration. */
export interface MigrationTarget {
  dialect: Dialect;
  /**
   * Applies one migration and records it, in one transaction, unless it's recorded already.
   * True when it applied it.
   */
  apply(name: string, sql: string): Promise<boolean>;
  close(): void;
}

const LIBSQL_URL = /^(file:|libsql:|https?:|wss?:)/;

/**
 * Opens the database a URL names: a libSQL URL (`file:`, `libsql://`, `https://`, `wss://`) is
 * SQLite through `@libsql/client`, which the host installs. Postgres URLs come next (cherami#28).
 */
export async function openDatabase(url: string, authToken?: string): Promise<MigrationTarget> {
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
  throw new Error(`cherami migrate: can't migrate a ${scheme} database; use a libSQL URL (file:, libsql://, https://)`);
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
