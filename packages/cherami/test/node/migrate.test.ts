import { createClient, type Client } from "@libsql/client";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { libsqlTarget, migrate, openDatabase } from "../../src/cli/migrate";

const MIGRATIONS = "src/worker/d1/migrations";
const ALL = readdirSync(MIGRATIONS)
  .filter((file) => file.endsWith(".sql"))
  .sort();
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
