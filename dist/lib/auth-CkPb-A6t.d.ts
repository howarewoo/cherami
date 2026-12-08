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
declare class InvalidHandoff extends Error {}
declare class SignInUnavailable extends Error {}
export { VerifiedUser as a, SignInUnavailable as i, Handoff as n, InvalidHandoff as r, AuthAdapter as t };