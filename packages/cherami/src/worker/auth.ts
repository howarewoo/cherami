/**
 * The auth adapter: turns the host app's sign-in handoff into a verified user, and says whether a
 * user is an admin. The built-in adapter verifies a signed JWT against the host's JWKS
 * (`jwtAuth` in ./handoff.ts). The board keeps the verified user in its own session, so later
 * requests resolve to the same user through `getViewer` (./identity.ts), and `can()` asks
 * `isAdmin` for admin actions.
 */
export interface AuthAdapter {
  /**
   * Verifies a handoff credential from the host. Throws `InvalidHandoff` when it is expired,
   * forged or malformed ("please sign in again"), or `SignInUnavailable` when it can't be checked
   * right now (reading the board still works).
   */
  verifyHandoff(credential: string, now: number): Promise<Handoff>;
  isAdmin(user: VerifiedUser): boolean;
}

/** Who the host says the user is. The board stores nothing else about them. */
export interface VerifiedUser {
  hostUserId: string;
  displayName: string;
}

export interface Handoff {
  user: VerifiedUser;
  /** Unique per credential; the board accepts each one once. */
  tokenId: string;
  /** When the credential expires (ms); its ID is remembered until then. */
  expiresAt: number;
}

export class InvalidHandoff extends Error {}
export class SignInUnavailable extends Error {}
