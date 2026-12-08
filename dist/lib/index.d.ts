import { a as Labels, d as Status, i as HostConfig, r as CheramiConfig, s as ResolvedHost, t as BoardConfig, u as Sort } from "./types-CaOTM2ye.js";
import { i as Env, n as Assets, r as BoardInputs, t as Adapters } from "./board-BOBGr2Cc.js";
import { a as VerifiedUser, i as SignInUnavailable, n as Handoff, r as InvalidHandoff, t as AuthAdapter } from "./auth-CkPb-A6t.js";
import { n as JSONWebKeySet } from "./types-DJqhbsBv.js";
import { a as TRENDING_WINDOW, c as PostDetail, d as PostSummary, i as SessionRecord, l as PostInput, n as InvalidCursor, o as ModerationChange, r as PostQuery, s as ModerationEvent, t as Database, u as PostPage } from "./database-BW_Q5gCn.js";
/**
 * A host's board Worker: `export default createWorker(config)` in the host's Worker entry.
 * The config is the host's `cherami.config.ts`, checked once when the Worker starts. Local brand
 * files are served from /brand/, where `cherami build` copies them beside the prebuilt UI.
 * Pass `adapters` to replace the built-in D1 database or signed-token sign-in. It's the Cloudflare
 * entry to the same routes `createHandler` serves anywhere else.
 */
export declare function createWorker(config: CheramiConfig, adapters?: Adapters): ExportedHandler<Env>;
/** What a platform can pass with each request. Both are optional. */
interface RequestContext {
  /** Keeps background work going after the response. Without it, that work runs unawaited. */
  waitUntil?(promise: Promise<unknown>): void;
  /** The client's IP address, for the per-address rate limits on sign-in and `/mcp`. */
  clientIp?: string | null;
}
/** A board on any platform: a standard Request in, a Response out. */
type BoardHandler = (request: Request, context?: RequestContext) => Promise<Response>;
/**
 * The board as a platform-neutral handler, for a platform entry to serve: `createWorker` on
 * Cloudflare and `serve` in `cherami/node` are built on it. The config is checked once, here.
 * `inputs` are the board's database, sign-in and static files, or a function making them for the
 * resolved config.
 */
export declare function createHandler(config: CheramiConfig, inputs: BoardInputs | ((config: BoardConfig) => BoardInputs)): BoardHandler;
/**
 * Options for `jwtAuth`: the board's origin (the token audience), its resolved `host` config, and
 * optionally `keys`, the host's public key set given in-process instead of fetched from
 * `host.jwksUrl`. Without `keys`, `host.jwksUrl` must be set.
 */
interface JwtAuthOptions {
  origin: string;
  host: ResolvedHost;
  keys?: () => Promise<JSONWebKeySet>;
}
/**
 * The built-in auth adapter: the host's server signs a short-lived JWT for a signed-in user, and
 * the board verifies it against the host's published keys. Admins are listed by host user ID.
 * A host that runs the board in its own Worker passes `keys` so the board never fetches its own
 * domain; they're cached and reloaded for an unknown key ID like fetched keys.
 */
export declare function jwtAuth(options: JwtAuthOptions): AuthAdapter;
/**
 * The built-in database adapter: Cloudflare D1. Its schema lives in ./migrations (applied with
 * `wrangler d1 migrations apply`); `posts.vote_count` is kept in step with `votes` by triggers, and
 * `moderation_events` records who changed a post's status, visibility or text, and when.
 */
export declare function d1Database(db: D1Database): Database;
type Value = string | number | bigint | boolean | null | ArrayBuffer | Uint8Array | Date;
type Statement = {
  sql: string;
  args: Value[];
};
type ResultSet = {
  rows: ArrayLike<unknown>;
  rowsAffected: number;
};
/**
 * The part of a `@libsql/client` Client the adapter uses, so this package needn't depend on it.
 * `createClient` from `@libsql/client` (Node) or `@libsql/client/web` returns one.
 */
interface LibsqlClient {
  execute(statement: Statement): Promise<ResultSet>;
  batch(statements: Statement[], mode: "write"): Promise<ResultSet[]>;
}
/**
 * The libSQL database adapter, for a local SQLite file or a Turso database. It runs the D1
 * adapter's SQL (the two are both SQLite) and uses the same migrations, applied with
 * `cherami migrate`. A batch is one write transaction, as in D1.
 */
export declare function libsqlDatabase(client: LibsqlClient): Database;
type Row = Record<string, unknown>;
interface Result {
  rows: Row[];
  rowCount: number | null;
  fields: {
    name: string;
    dataTypeID: number;
  }[];
}
/** A connection or pool that runs one statement, as `pg` does (`$1`, `$2`… parameters). */
interface PostgresQueryable {
  query(text: string, values?: unknown[]): Promise<Result>;
}
/**
 * The part of a `pg` Pool the adapter uses, so this package needn't depend on it: `new Pool()`
 * from `pg`, or the Pool of `@neondatabase/serverless`, which has the same API.
 */
interface PostgresPool extends PostgresQueryable {
  connect(): Promise<PostgresQueryable & {
    release(destroy?: boolean | Error): void;
  }>;
}
/**
 * The Postgres database adapter, for Neon, Supabase or any Postgres, over a `pg` Pool. Its schema
 * lives in ./migrations, the same tables as the SQLite migrations, applied with `cherami migrate`.
 * It never names a prepared statement, so it works through transaction-mode poolers (Neon's
 * pooled URL, Supabase's pooler). Writes that must happen together run in one transaction.
 */
export declare function postgresDatabase(pool: PostgresPool): Database;
export { type Adapters, type Assets, type AuthAdapter, type BoardConfig, type BoardHandler, type BoardInputs, type CheramiConfig, type Database, type Env, type Handoff, type HostConfig, InvalidCursor, InvalidHandoff, type JwtAuthOptions, type Labels, type LibsqlClient, type ModerationChange, type ModerationEvent, type PostDetail, type PostInput, type PostPage, type PostQuery, type PostSummary, type PostgresPool, type PostgresQueryable, type RequestContext, type SessionRecord, SignInUnavailable, type Sort, type Status, TRENDING_WINDOW, type VerifiedUser };