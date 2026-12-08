import { i as KeyObject, n as JSONWebKeySet, r as JWK, t as CryptoKey } from "./types-DJqhbsBv.js";
/** Longest lifetime a handoff token may have, in seconds. The board rejects longer ones. */
export declare const MAX_TOKEN_LIFETIME = 120;
/** The query parameter carrying the board's sign-in state in the return URL. */
export declare const STATE_PARAM = "cherami_state";
/** A key the host signs tokens with, and the ID the board looks it up by in the JWKS. */
export interface SigningKey {
  /** The private key: a CryptoKey, a Node KeyObject, or a private JWK. */
  privateKey: CryptoKey | KeyObject | JWK;
  /** The `kid` published with the public key in the host's JWKS. */
  kid: string;
  /** The signing algorithm, for example "ES256" or "RS256". Public-key algorithms only. */
  alg: string;
}
/** The signed-in host user. Only these two fields reach the board. */
export interface HostUser {
  /** The host's stable user ID (the token's `sub`), up to 255 characters. */
  id: string;
  /** The name shown on the user's posts (the token's `name`). */
  name: string;
}
export interface MintOptions {
  /** The board's `origin` from its config, for example "https://feedback.example.com". */
  boardOrigin: string;
  user: HostUser;
  /** The sign-in state from the return URL (`checkReturnTo` reads it). It becomes the `nonce` claim. */
  state: string;
  key: SigningKey;
  /** The board's `host.issuer`, when it sets one. */
  issuer?: string;
  /** Seconds until the token expires: 1 to 120, 120 by default. */
  expiresIn?: number;
}
/**
 * Checks a sign-in request's return URL. It must be on exactly the board's origin (scheme, host
 * and port; a string prefix isn't enough) and carry the board's sign-in state. Returns the URL
 * and the state, or null: then stop, and never mint a token or redirect anywhere.
 */
export declare function checkReturnTo(returnTo: string | null | undefined, boardOrigin: string): {
  returnTo: string;
  state: string;
} | null;
/**
 * Mints the handoff token for a signed-in user: `aud` is the board's origin, `exp` at most two
 * minutes after `iat`, a unique `jti` (the board accepts each once), and `nonce` set to the
 * sign-in state. Check the return URL with `checkReturnTo` first, or use `handoffRedirect`.
 */
export declare function mintHandoffToken(options: MintOptions): Promise<string>;
/**
 * The whole host side of a sign-in: checks `returnTo`, mints the token and returns the URL to
 * redirect the user to (`<returnTo>#token=<jwt>`), or null when `returnTo` isn't a board URL
 * with a sign-in state. On null, answer with an error and redirect nowhere.
 */
export declare function handoffRedirect(options: Omit<MintOptions, "state"> & {
  returnTo: string | null | undefined;
}): Promise<string | null>;
/**
 * The host's JSON Web Key Set: the public half of each key, with its `kid`, `alg` and `use`.
 * Accepts public or private RSA, EC and OKP keys; only their public members are published.
 */
export declare function publicJwks(keys: Array<{
  key: CryptoKey | KeyObject | JWK;
  kid: string;
  alg: string;
}>): Promise<JSONWebKeySet>;
/**
 * A response serving the key set, for the host's `host.jwksUrl` route. The board caches it for
 * `maxAge` seconds (clamped to 5 to 60 minutes; 10 by default).
 */
export declare function jwksResponse(jwks: JSONWebKeySet, options?: {
  maxAge?: number;
}): Response;