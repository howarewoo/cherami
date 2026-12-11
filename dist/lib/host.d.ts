import { i as KeyObject, n as JSONWebKeySet, r as JWK, t as CryptoKey } from "./types-DJqhbsBv.js";
/** Longest lifetime a handoff token may have, in seconds. The board rejects longer ones. */
export declare const MAX_TOKEN_LIFETIME = 120;
/** The query parameter carrying the board's sign-in state in the return URL. */
export declare const STATE_PARAM = "cherami_state";
/**
 * The board's "don't prompt" mark on the sign-in URL, `prompt=none`, as in OpenID Connect: the
 * board is checking whether the person is already signed in to your app, and your app must answer
 * without showing its login screen.
 */
export declare const PROMPT_PARAM = "prompt";
/** The answer to a "don't prompt" request when nobody is signed in: `<returnTo>#error=login_required`. */
export declare const NOT_SIGNED_IN = "login_required";
/** Longest lifetime a launch token may have, in seconds. The board rejects longer ones. */
export declare const MAX_LAUNCH_LIFETIME = 60;
/**
 * The `typ` header that marks a launch token (`createLaunchUrl`). The board accepts a token with it
 * only as a launch token, and a launch token only with it, so neither kind passes for the other.
 */
export declare const LAUNCH_TOKEN_TYPE = "cherami-launch+jwt";
/** The fragment parameter a launch URL carries its token in: `#launch=<token>`. */
export declare const LAUNCH_PARAM = "launch";
/** The fewest bytes the shared secret may have, as on the board. */
export declare const MIN_SECRET_BYTES = 32;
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
/**
 * What signs the token: `secret`, the secret shared with the board (its `CHERAMI_SECRET`, at least
 * 32 bytes, used as it is), signing HS256; or `key`, a key pair's private key, whose public half
 * the board reads from `host.jwksUrl` or `keys`. Exactly one.
 */
export type Signer = {
  secret: string;
  key?: never;
} | {
  key: SigningKey;
  secret?: never;
};
/**
 * The board's address: `boardUrl`, its `url` from its config, such as "https://feedback.example.com"
 * or "https://example.com/feedback". `boardOrigin` is the earlier name, for a board at the root of its
 * host: only its origin counts, as before. Exactly one.
 */
export type BoardAddress = {
  boardUrl: string;
  boardOrigin?: never;
} | {
  boardOrigin: string;
  boardUrl?: never;
};
interface HandoffFields {
  user: HostUser;
  /** The board's `host.issuer`, when it sets one. */
  issuer?: string;
  /** Seconds until the token expires: 1 to 120, 120 by default. */
  expiresIn?: number;
}
type HandoffOptions = HandoffFields & BoardAddress;
export type MintOptions = HandoffOptions & {
  /** The sign-in state from the return URL (`checkReturnTo` reads it). It becomes the `nonce` claim. */
  state: string;
} & Signer;
export type HandoffRedirectOptions = Omit<HandoffFields, "user"> & BoardAddress & {
  /** The `return_to` the board opened the sign-in route with. */
  returnTo: string | null | undefined;
  /**
   * The signed-in user, or null to answer a "don't prompt" request (`isNoPrompt`) from someone
   * who isn't signed in: the board then shows itself signed out and doesn't ask again.
   */
  user: HostUser | null;
} & Signer;
/**
 * Checks a sign-in request's return URL. It must be on the board: exactly its origin (scheme, host
 * and port; a string prefix isn't enough) and, for a board under a path, that path or a page under
 * it, matched by whole segments (a board at /feedback refuses /feedbackx, /other and
 * /feedback/../other). It must also carry the board's sign-in state. `boardUrl` is the board's
 * `url`, such as "https://example.com/feedback". Returns the URL and the state, or null: then
 * stop, and never mint a token or redirect anywhere.
 */
export declare function checkReturnTo(returnTo: string | null | undefined, boardUrl: string): {
  returnTo: string;
  state: string;
} | null;
/**
 * Mints the handoff token for a signed-in user: `aud` is the board's address (its `url`: the
 * origin, and the base path for a board under one, with no trailing slash), `exp` at most two
 * minutes after `iat`, a unique `jti` (the board accepts each once), and `nonce` set to the
 * sign-in state. Check the return URL with `checkReturnTo` first, or use `handoffRedirect`.
 */
export declare function mintHandoffToken(options: MintOptions): Promise<string>;
export type LaunchUrlOptions = BoardAddress & {
  /** The person signed in to your app. Only `id` and `name` reach the board. */
  user: HostUser;
  /**
   * The board page to open, relative to the board, such as "/posts/12": "/" (the board's home) by
   * default. Anything that isn't a page on the board (an absolute URL, `//host`, a backslash, an
   * escaped slash, a `.` or `..` segment) opens the board's home instead.
   */
  path?: string;
  /** The board's `host.issuer`, when it sets one. */
  issuer?: string;
  /** Seconds until the token expires: 1 to 60, 60 by default. */
  expiresIn?: number;
} & Signer;
/**
 * A link that opens the board already signed in, for a native app's in-app browser (or any app
 * server): `<board url><path>#launch=<token>`. Call it on your server for the signed-in user, then
 * open the URL straight away. The token is a launch token, marked `typ: cherami-launch+jwt`: `aud`
 * is the board's address, it lives at most 60 seconds, the board accepts it once (`jti`), and it
 * carries only `sub` and `name`. It isn't tied to a browser tab, so anyone holding the link in that
 * minute is signed in as `user`: never send it anywhere but the person's own browser. The board
 * shows "Signed in as {name}. Not you? Sign out" after a launch sign-in.
 */
export declare function createLaunchUrl(options: LaunchUrlOptions): Promise<string>;
/**
 * Whether the board opened the sign-in route marked "don't prompt" (`prompt=none`): it's checking
 * whether the person is already signed in. Then never show your login screen: answer with
 * `handoffRedirect` either way, with `user: null` when nobody is signed in.
 */
export declare function isNoPrompt(request: Request | URL | string): boolean;
/**
 * The whole host side of a sign-in: checks `returnTo`, mints the token and returns the URL to
 * redirect the user to (`<returnTo>#token=<jwt>`), or null when `returnTo` isn't a board URL
 * with a sign-in state. On null, answer with an error and redirect nowhere. With `user: null`,
 * for a "don't prompt" request from someone signed out, the URL says "not signed in"
 * (`<returnTo>#error=login_required`) and holds no token.
 */
export declare function handoffRedirect(options: HandoffRedirectOptions): Promise<string | null>;
/** The sign-in route's options: `handoffRedirect`'s, with how to find and sign in the person. */
export type SignInHandlerOptions = Omit<HandoffFields, "user"> & BoardAddress & {
  /**
   * The person signed in to your app for this request, or null when nobody is. Only `id` and
   * `name` reach the board.
   */
  getUser(request: Request): HostUser | null | undefined | Promise<HostUser | null | undefined>;
  /**
   * Sends someone who isn't signed in through your app's own sign-in, and back to `returnHere`
   * (this route's full URL, `return_to` included) afterwards. Usually a redirect to your sign-in
   * page with `returnHere` as its "next" address.
   */
  signIn(request: Request, returnHere: string): Response | Promise<Response>;
} & Signer;
/**
 * The whole sign-in route (the board's `host.signInUrl`) as a fetch handler: `(request) =>
 * Promise<Response>`, for Workers, Node, Vercel, or Hono as `(c) => handler(c.req.raw)`. It checks
 * `return_to` (on the board's exact address, with the sign-in state) and answers 400 for anything
 * else, never redirecting there. Someone signed out goes through `signIn` and comes back to this
 * same URL; someone signed in gets a fresh token and a 303 back to the board. A "don't prompt"
 * request (`prompt=none`, the board's automatic sign-in) never calls `signIn`: someone signed out
 * goes straight back with "not signed in" and no token. The options are checked now, so a short
 * secret fails when the app starts.
 */
export declare function signInHandler(options: SignInHandlerOptions): (request: Request) => Promise<Response>;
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
export {};