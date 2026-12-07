import { a as Labels, d as Status, i as HostConfig, r as CheramiConfig, s as ResolvedHost, t as BoardConfig, u as Sort } from "./types-DConAaAV.js";
import { a as ModerationChange, c as PostInput, i as SessionRecord, l as PostPage, n as InvalidCursor, o as ModerationEvent, r as PostQuery, s as PostDetail, t as Database, u as PostSummary } from "./database-BPK06V21.js";
/**
 * The auth adapter: turns the host app's sign-in handoff into a verified user, and says whether a
 * user is an admin. The built-in adapter verifies a signed JWT against the host's JWKS
 * (`jwtAuth` in ./handoff.ts). The board keeps the verified user in its own session, so later
 * requests resolve to the same user through `getViewer` (./identity.ts), and `can()` asks
 * `isAdmin` for admin actions.
 */
interface AuthAdapter {
  /**
   * Verifies a handoff credential from the host. Throws `InvalidHandoff` when it is expired,
   * forged or malformed ("please sign in again"), or `SignInUnavailable` when it can't be checked
   * right now (reading the board still works).
   */
  verifyHandoff(credential: string, now: number): Promise<Handoff>;
  isAdmin(user: VerifiedUser): boolean;
}
/** Who the host says the user is. The board stores nothing else about them. */
interface VerifiedUser {
  hostUserId: string;
  displayName: string;
}
interface Handoff {
  user: VerifiedUser;
  /** Unique per credential; the board accepts each one once. */
  tokenId: string;
  /** When the credential expires (ms); its ID is remembered until then. */
  expiresAt: number;
  /**
   * The sign-in request it answers: the `cherami_state` the board put in the return URL, which
   * the host must sign into the credential. The board checks it against the tab that started.
   */
  state: string;
}
export declare class InvalidHandoff extends Error {}
export declare class SignInUnavailable extends Error {}
/** Bindings the Worker runtime provides. Only `loadBoard` reads them. */
interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}
/** A host's own adapters, in place of the built-in D1 database and JWT handoff. */
interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
}
/**
 * A host's board Worker: `export default createWorker(config)` in the host's Worker entry.
 * The config is the host's `cherami.config.ts`, checked once when the Worker starts. Local brand
 * files are served from /brand/, where `cherami build` copies them beside the prebuilt UI.
 * Pass `adapters` to replace the built-in D1 database or signed-token sign-in.
 */
export declare function createWorker(config: CheramiConfig, adapters?: Adapters): ExportedHandler<Env>;
/**
 * The built-in auth adapter: the host's server signs a short-lived JWT for a signed-in user, and
 * the board verifies it against the host's published keys. Admins are listed by host user ID.
 */
export declare function jwtAuth(options: {
  origin: string;
  host: ResolvedHost;
}): AuthAdapter;
/**
 * The built-in database adapter: Cloudflare D1. Its schema lives in ./migrations (applied with
 * `wrangler d1 migrations apply`); `posts.vote_count` is kept in step with `votes` by triggers, and
 * `moderation_events` records who changed a post's status, visibility or text, and when.
 */
export declare function d1Database(db: D1Database): Database;
export { type Adapters, type AuthAdapter, type BoardConfig, type CheramiConfig, type Database, type Env, type Handoff, type HostConfig, InvalidCursor, type Labels, type ModerationChange, type ModerationEvent, type PostDetail, type PostInput, type PostPage, type PostQuery, type PostSummary, type SessionRecord, type Sort, type Status, type VerifiedUser };