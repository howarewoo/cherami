// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { sqlDatabase, type SqlDatabase, type SqlStatement } from "../d1";
import type { Database } from "../database";

type Value = string | number | bigint | boolean | null | ArrayBuffer | Uint8Array | Date;
type Statement = { sql: string; args: Value[] };
type ResultSet = { rows: ArrayLike<unknown>; rowsAffected: number };

/**
 * The part of a `@libsql/client` Client the adapter uses, so this package needn't depend on it.
 * `createClient` from `@libsql/client` (Node) or `@libsql/client/web` returns one.
 */
export interface LibsqlClient {
  execute(statement: Statement): Promise<ResultSet>;
  batch(statements: Statement[], mode: "write"): Promise<ResultSet[]>;
}

/**
 * The libSQL database adapter, for a local SQLite file or a Turso database. It runs the D1
 * adapter's SQL (the two are both SQLite) and uses the same migrations, applied with
 * `cherami migrate`. A batch is one write transaction, as in D1.
 */
export function libsqlDatabase(client: LibsqlClient): Database {
  const statement = (sql: string, args: Value[] = []): SqlStatement & Statement => ({
    sql,
    args,
    bind: (...values) => statement(sql, values as Value[]),
    first: async <T>() => ((await client.execute({ sql, args })).rows[0] as T | undefined) ?? null,
    run: async () => ({ meta: { changes: (await client.execute({ sql, args })).rowsAffected } }),
  });
  const db: SqlDatabase = {
    prepare: (sql) => statement(sql),
    async batch<T>(statements: SqlStatement[]) {
      const results = await client.batch(
        (statements as unknown as Statement[]).map(({ sql, args }) => ({ sql, args })),
        "write",
      );
      return results.map((result) => ({ results: Array.from(result.rows) as T[] }));
    },
  };
  return sqlDatabase(db);
}
