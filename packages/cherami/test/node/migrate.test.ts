// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client as PgClient } from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { libsqlTarget, migrate, openDatabase, postgresConfig, postgresTarget } from "../../src/cli/migrate";
import { createDatabase, POSTGRES_URL } from "./postgres";

const MIGRATIONS = "src/worker/d1/migrations";
const POSTGRES_MIGRATIONS = "src/worker/postgres/migrations";
const sqlFiles = (dir: string) =>
  readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
const ALL = sqlFiles(MIGRATIONS);
const tmp = mkdtempSync(join(tmpdir(), "cherami-migrate-"));
let client: Client | undefined;

afterEach(() => client?.close());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const tables = async (db: Client) =>
  (await db.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).rows.map((row) => row.name);
const recorded = async (db: Client) =>
  (await db.execute("SELECT name FROM cherami_migrations ORDER BY name")).rows.map((row) => row.name);

describe("cherami migrate on libSQL", () => {
  it("applies every migration to an empty database, in order, and a second run changes nothing", async () => {
    client = createClient({ url: `file:${join(tmp, "empty.db")}` });
    const log: string[] = [];
    expect(await migrate(libsqlTarget(client), MIGRATIONS, (line) => log.push(line))).toEqual(ALL);
    expect(await recorded(client)).toEqual(ALL);
    expect(await tables(client)).toEqual(
      expect.arrayContaining(["posts", "votes", "users", "sessions", "moderation_events", "cherami_migrations"]),
    );
    const before = await tables(client);
    expect(await migrate(libsqlTarget(client), MIGRATIONS, (line) => log.push(line))).toEqual([]);
    expect(await tables(client)).toEqual(before);
    expect(await recorded(client)).toEqual(ALL);
    expect(log.at(-1)).toBe("cherami: no migrations to apply");
  });

  it("applies only what's pending to a partly migrated database", async () => {
    const partial = join(tmp, "partial");
    cpSync(MIGRATIONS, partial, { recursive: true, filter: (path) => !path.endsWith(ALL.at(-1)!) });
    client = createClient({ url: `file:${join(tmp, "partly.db")}` });
    expect(await migrate(libsqlTarget(client), partial)).toEqual(ALL.slice(0, -1));
    await client.execute("INSERT INTO users (host_user_id, display_name) VALUES ('h1', 'Maya')");
    expect(await migrate(libsqlTarget(client), MIGRATIONS)).toEqual([ALL.at(-1)]);
    expect((await client.execute("SELECT display_name FROM users")).rows[0]?.display_name).toBe("Maya");
  });

  it("rolls a failing migration back whole and records nothing for it", async () => {
    const broken = join(tmp, "broken");
    cpSync(MIGRATIONS, broken, { recursive: true });
    writeFileSync(join(broken, "9999_broken.sql"), "CREATE TABLE half (id INTEGER);\nSELECT * FROM no_such_table;");
    client = createClient({ url: `file:${join(tmp, "broken.db")}` });
    await expect(migrate(libsqlTarget(client), broken)).rejects.toThrow(/no_such_table/);
    expect(await tables(client)).not.toContain("half");
    expect(await recorded(client)).toEqual(ALL);
  });

  it("opens libSQL URLs and refuses other databases", async () => {
    const target = await openDatabase(`file:${join(tmp, "opened.db")}`);
    expect(target.dialect).toBe("sqlite");
    target.close();
    await expect(openDatabase("mysql://localhost/board")).rejects.toThrow(/can't migrate a mysql: database/);
  });
});

describe("migrations in every dialect", () => {
  it("has a Postgres migration for each SQLite one, with the same number, and no others", () => {
    const numbers = (dir: string) => sqlFiles(dir).map((file) => /^(\d+)_/.exec(file)?.[1] ?? file);
    expect(numbers(POSTGRES_MIGRATIONS)).toEqual(numbers(MIGRATIONS));
    expect(new Set(numbers(MIGRATIONS)).size).toBe(ALL.length);
  });
});

describe.skipIf(!POSTGRES_URL)("cherami migrate on Postgres", () => {
  const PG_ALL = sqlFiles(POSTGRES_MIGRATIONS);
  const databases: Awaited<ReturnType<typeof createDatabase>>[] = [];
  const clients: PgClient[] = [];
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.end().catch(() => {})));
    await Promise.all(databases.map((d) => d.drop()));
  });
  async function connect() {
    const database = await createDatabase();
    databases.push(database);
    const db = new PgClient({ connectionString: database.url });
    await db.connect();
    clients.push(db);
    return { client: db, url: database.url };
  }
  const pgTables = async (db: PgClient) =>
    (await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")).rows.map(
      (row: { tablename: string }) => row.tablename,
    );
  const pgRecorded = async (db: PgClient) =>
    (await db.query("SELECT name FROM cherami_migrations ORDER BY name")).rows.map((row: { name: string }) => row.name);

  it("applies every migration to an empty database, in order, and a second run changes nothing", async () => {
    const { client: db } = await connect();
    const log: string[] = [];
    expect(await migrate(postgresTarget(db), POSTGRES_MIGRATIONS, (line) => log.push(line))).toEqual(PG_ALL);
    expect(await pgRecorded(db)).toEqual(PG_ALL);
    expect(await pgTables(db)).toEqual([
      "cherami_migrations",
      "handoff_tokens",
      "moderation_events",
      "post_images",
      "posts",
      "rate_limits",
      "sessions",
      "users",
      "votes",
    ]);
    expect(await migrate(postgresTarget(db), POSTGRES_MIGRATIONS, (line) => log.push(line))).toEqual([]);
    expect(await pgRecorded(db)).toEqual(PG_ALL);
    expect(log.at(-1)).toBe("cherami: no migrations to apply");
  });

  it("applies only what's pending to a partly migrated database", async () => {
    const partial = join(tmp, "pg-partial");
    cpSync(POSTGRES_MIGRATIONS, partial, { recursive: true, filter: (path) => !path.endsWith(PG_ALL.at(-1)!) });
    const { client: db } = await connect();
    expect(await migrate(postgresTarget(db), partial)).toEqual(PG_ALL.slice(0, -1));
    await db.query("INSERT INTO users (host_user_id, display_name) VALUES ('h1', 'Maya')");
    expect(await migrate(postgresTarget(db), POSTGRES_MIGRATIONS)).toEqual([PG_ALL.at(-1)]);
    expect((await db.query("SELECT display_name FROM users")).rows[0]?.display_name).toBe("Maya");
  });

  it("rolls a failing migration back whole and records nothing for it", async () => {
    const broken = join(tmp, "pg-broken");
    cpSync(POSTGRES_MIGRATIONS, broken, { recursive: true });
    writeFileSync(join(broken, "9999_broken.sql"), "CREATE TABLE half (id INTEGER);\nSELECT * FROM no_such_table;");
    const { client: db } = await connect();
    await expect(migrate(postgresTarget(db), broken)).rejects.toThrow(/no_such_table/);
    expect(await pgTables(db)).not.toContain("half");
    expect(await pgRecorded(db)).toEqual(PG_ALL);
  });

  it("applies each migration once when two deploys migrate at once", async () => {
    const { url } = await connect();
    const open = () => openDatabase(url);
    const targets = await Promise.all([open(), open()]);
    try {
      const applied = await Promise.all(targets.map((target) => migrate(target, POSTGRES_MIGRATIONS)));
      expect(applied.flat().sort()).toEqual(PG_ALL);
    } finally {
      await Promise.all(targets.map((target) => target.close()));
    }
  });

  it("opens postgres:// and postgresql:// URLs", async () => {
    const { url } = await connect();
    for (const scheme of ["postgres:", "postgresql:"]) {
      const target = await openDatabase(url.replace(/^postgres:/, scheme));
      expect(target.dialect).toBe("postgres");
      await target.close();
    }
  });
});

describe("cherami migrate's Postgres TLS", () => {
  const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
  const url = "postgresql://postgres.project:secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres";

  it("takes the CA certificate from DATABASE_CA_CERT, verifying the server as verify-full does", () => {
    const pg = new PgClient(postgresConfig(url, PEM)) as unknown as { ssl: unknown };
    // Node's TLS defaults then check the chain and the server's name.
    expect(pg.ssl).toEqual({ ca: PEM });
    expect((new PgClient(postgresConfig(url, undefined)) as unknown as { ssl: unknown }).ssl).toBe(false);
  });

  it("lets TLS settings in the URL win, as the docs say", () => {
    const pg = new PgClient(postgresConfig(`${url}?sslmode=no-verify`, PEM)) as unknown as {
      ssl: { ca?: string; rejectUnauthorized?: boolean };
    };
    expect(pg.ssl.ca).toBeUndefined();
    expect(pg.ssl.rejectUnauthorized).toBe(false);
  });
});
