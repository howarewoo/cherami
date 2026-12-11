// SPDX-License-Identifier: MIT
// MIT, not the AGPL, so the host app that runs it isn't covered by the AGPL: see LICENSE.
// `cherami/host`: what a host app's server needs to sign its users in to a board. `signInHandler`
// is the whole sign-in route. Under it: checking the board's return URL, minting the handoff token
// the board verifies (src/worker/handoff.ts) with the shared secret or a private key, and
// publishing a key pair's public keys. `verifyWebhook` checks the board's signed webhooks (./webhook.ts).
// Built on jose and Web APIs, so it runs in Workers and Node.
import { exportJWK, importJWK, SignJWT, type CryptoKey, type JSONWebKeySet, type JWK, type KeyObject } from "jose";
import { isOnBoard, parseLocation, type BoardLocation } from "../config/location.ts";

export { verifyWebhook, WEBHOOK_EVENTS, WebhookVerificationError } from "./webhook.ts";
export type { WebhookActor, WebhookComment, WebhookEventType, WebhookPayload, WebhookPost } from "./webhook.ts";

/** Longest lifetime a handoff token may have, in seconds. The board rejects longer ones. */
export const MAX_TOKEN_LIFETIME = 120;
/** The query parameter carrying the board's sign-in state in the return URL. */
export const STATE_PARAM = "cherami_state";
/**
 * The board's "don't prompt" mark on the sign-in URL, `prompt=none`, as in OpenID Connect: the
 * board is checking whether the person is already signed in to your app, and your app must answer
 * without showing its login screen.
 */
export const PROMPT_PARAM = "prompt";
/** The answer to a "don't prompt" request when nobody is signed in: `<returnTo>#error=login_required`. */
export const NOT_SIGNED_IN = "login_required";

/** Longest lifetime a launch token may have, in seconds. The board rejects longer ones. */
export const MAX_LAUNCH_LIFETIME = 60;
/**
 * The `typ` header that marks a launch token (`createLaunchUrl`). The board accepts a token with it
 * only as a launch token, and a launch token only with it, so neither kind passes for the other.
 */
export const LAUNCH_TOKEN_TYPE = "cherami-launch+jwt";
/** The fragment parameter a launch URL carries its token in: `#launch=<token>`. */
export const LAUNCH_PARAM = "launch";

/** The fewest bytes the shared secret may have, as on the board. */
export const MIN_SECRET_BYTES = 32;

const MAX_ID_LENGTH = 255;
// Public-key algorithms only, the same list the board accepts.
const ASYMMETRIC = /^(RS|PS|ES)(256|384|512)$|^EdDSA$|^Ed25519$/;
// The public members of each key type the board verifies with. Everything else (private members,
// WebCrypto's `key_ops` and `ext`, unknown members) stays out of the published key.
const PUBLIC_MEMBERS: Record<string, readonly string[]> = { RSA: ["n", "e"], EC: ["crv", "x", "y"], OKP: ["crv", "x"] };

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
export type Signer = { secret: string; key?: never } | { key: SigningKey; secret?: never };

/**
 * The board's address: `boardUrl`, its `url` from its config, such as "https://feedback.example.com"
 * or "https://example.com/feedback". `boardOrigin` is the earlier name, for a board at the root of its
 * host: only its origin counts, as before. Exactly one.
 */
export type BoardAddress = { boardUrl: string; boardOrigin?: never } | { boardOrigin: string; boardUrl?: never };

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

export type HandoffRedirectOptions = Omit<HandoffFields, "user"> &
  BoardAddress & {
    /** The `return_to` the board opened the sign-in route with. */
    returnTo: string | null | undefined;
    /**
     * The signed-in user, or null to answer a "don't prompt" request (`isNoPrompt`) from someone
     * who isn't signed in: the board then shows itself signed out and doesn't ask again.
     */
    user: HostUser | null;
  } & Signer;

// CryptoKeys and Node KeyObjects have a `type`; a JWK has `kty`.
const isJwk = (key: CryptoKey | KeyObject | JWK): key is JWK => "kty" in key && !("type" in key);

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** The board's location from its address, `boardUrl` (or `boardOrigin`). */
function locationOf(board: string, name = "boardUrl"): BoardLocation {
  try {
    return parseLocation(board, name);
  } catch (error) {
    throw new TypeError(`cherami/host: ${(error as Error).message.replace(/^cherami: /, "")}`, { cause: error });
  }
}

function boardOf(options: { boardUrl?: string | undefined; boardOrigin?: string | undefined }): BoardLocation {
  if (options.boardUrl !== undefined && options.boardOrigin !== undefined) {
    throw new TypeError("cherami/host: pass boardUrl or boardOrigin, not both");
  }
  if (options.boardUrl !== undefined) return locationOf(options.boardUrl);
  if (options.boardOrigin !== undefined) {
    // As before `boardUrl`, only its origin counts: it's for a board at the root of its host.
    const origin = options.boardOrigin;
    return locationOf(URL.canParse(origin) ? new URL(origin).origin : origin, "boardOrigin");
  }
  throw new TypeError("cherami/host: boardUrl is missing: pass the board's url from its config");
}

/**
 * Checks a sign-in request's return URL. It must be on the board: exactly its origin (scheme, host
 * and port; a string prefix isn't enough) and, for a board under a path, that path or a page under
 * it, matched by whole segments (a board at /feedback refuses /feedbackx, /other and
 * /feedback/../other). It must also carry the board's sign-in state. `boardUrl` is the board's
 * `url`, such as "https://example.com/feedback". Returns the URL and the state, or null: then
 * stop, and never mint a token or redirect anywhere.
 */
export function checkReturnTo(
  returnTo: string | null | undefined,
  boardUrl: string,
): { returnTo: string; state: string } | null {
  const board = locationOf(boardUrl);
  if (typeof returnTo !== "string" || !URL.canParse(returnTo)) return null;
  // User info (`https://u:p@board/`) is the board's origin too, but no board link has it.
  if (!isOnBoard(returnTo, board)) return null;
  const url = new URL(returnTo);
  const state = url.searchParams.get(STATE_PARAM);
  if (!isId(state)) return null;
  url.hash = "";
  return { returnTo: url.href, state };
}

function checkAlg(alg: string) {
  if (!ASYMMETRIC.test(alg)) {
    throw new TypeError(`cherami/host: ${alg} isn't accepted; use a public-key algorithm such as ES256`);
  }
}

function checkSigner(signer: { secret?: string | undefined; key?: SigningKey | undefined }) {
  const { secret, key } = signer;
  if (secret === undefined && key === undefined) {
    throw new TypeError(
      "cherami/host: the secret is missing: pass secret, the board's CHERAMI_SECRET (is it set in your app?), or key for a key pair",
    );
  }
  if (secret !== undefined && key !== undefined) {
    throw new TypeError("cherami/host: pass either secret or key, not both");
  }
  if (secret !== undefined) {
    const bytes = typeof secret === "string" ? new TextEncoder().encode(secret).length : 0;
    if (bytes < MIN_SECRET_BYTES) {
      throw new TypeError(`cherami/host: the secret is ${bytes} bytes; it needs at least ${MIN_SECRET_BYTES}`);
    }
  } else {
    checkAlg(key!.alg);
    if (!isId(key!.kid)) throw new TypeError("cherami/host: the signing key needs a kid");
  }
}

// The secret signs HS256 with its UTF-8 bytes, as the board verifies it; a key signs with its own
// algorithm and names its kid. `typ` is "JWT" for a handoff token, LAUNCH_TOKEN_TYPE for a launch token.
async function signWith(jwt: SignJWT, signer: Signer, typ = "JWT") {
  checkSigner(signer);
  if (signer.secret !== undefined) {
    return jwt.setProtectedHeader({ alg: "HS256", typ }).sign(new TextEncoder().encode(signer.secret));
  }
  const { privateKey, kid, alg } = signer.key;
  jwt.setProtectedHeader({ alg, kid, typ });
  return jwt.sign(isJwk(privateKey) ? await importJWK(privateKey, alg) : privateKey);
}

/**
 * Mints the handoff token for a signed-in user: `aud` is the board's address (its `url`: the
 * origin, and the base path for a board under one, with no trailing slash), `exp` at most two
 * minutes after `iat`, a unique `jti` (the board accepts each once), and `nonce` set to the
 * sign-in state. Check the return URL with `checkReturnTo` first, or use `handoffRedirect`.
 */
export async function mintHandoffToken(options: MintOptions): Promise<string> {
  const { user, state, issuer } = options;
  const expiresIn = options.expiresIn ?? MAX_TOKEN_LIFETIME;
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_TOKEN_LIFETIME) {
    throw new RangeError(`cherami/host: expiresIn must be 1 to ${MAX_TOKEN_LIFETIME} seconds`);
  }
  checkUser(user);
  if (!isId(state)) throw new TypeError("cherami/host: state must be 1 to 255 characters");
  const audience = boardOf(options).url;
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({ name: user.name, nonce: state })
    .setSubject(user.id)
    .setAudience(audience)
    .setIssuedAt(now)
    .setExpirationTime(now + expiresIn)
    .setJti(crypto.randomUUID());
  if (issuer) jwt.setIssuer(issuer);
  return signWith(jwt, options);
}

function checkUser(user: HostUser) {
  if (!isId(user?.id)) throw new TypeError("cherami/host: user.id must be 1 to 255 characters");
  if (typeof user.name !== "string" || !user.name.trim()) throw new TypeError("cherami/host: user.name is empty");
}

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

// Whitespace and control characters (the URL parser drops some of them, which could turn
// "/\t/host" into "//host"), backslashes, and escaped slashes or backslashes.
// `.` and `..` segments (written or escaped as %2e) too: a launch path names a page, it doesn't climb.
const unsafePath = (path: string) =>
  /[\s\\]|%2f|%5c|\/(?:\.|%2e){1,2}(?:[/?#]|$)/i.test(path) ||
  [...path].some((character) => character < " " || character === "\u007f");

/** `path` as a URL on the board, or the board's home when it isn't a page on the board. */
function launchTarget(board: BoardLocation, path: string | undefined): URL {
  const home = new URL(`${board.url}/`);
  if (path === undefined) return home;
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || unsafePath(path)) {
    return home;
  }
  // Resolved first, so `..` (or `%2e%2e`) that climbs out of the board's path is caught.
  const url = URL.canParse(`${board.url}${path}`) ? new URL(`${board.url}${path}`) : null;
  if (!url || !isOnBoard(url, board) || url.pathname.startsWith("//")) return home;
  url.hash = "";
  return url;
}

/**
 * A link that opens the board already signed in, for a native app's in-app browser (or any app
 * server): `<board url><path>#launch=<token>`. Call it on your server for the signed-in user, then
 * open the URL straight away. The token is a launch token, marked `typ: cherami-launch+jwt`: `aud`
 * is the board's address, it lives at most 60 seconds, the board accepts it once (`jti`), and it
 * carries only `sub` and `name`. It isn't tied to a browser tab, so anyone holding the link in that
 * minute is signed in as `user`: never send it anywhere but the person's own browser. The board
 * shows "Signed in as {name}. Not you? Sign out" after a launch sign-in.
 */
export async function createLaunchUrl(options: LaunchUrlOptions): Promise<string> {
  const { user, issuer } = options;
  const expiresIn = options.expiresIn ?? MAX_LAUNCH_LIFETIME;
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_LAUNCH_LIFETIME) {
    throw new RangeError(`cherami/host: expiresIn must be 1 to ${MAX_LAUNCH_LIFETIME} seconds`);
  }
  checkUser(user);
  const board = boardOf(options);
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({ name: user.name })
    .setSubject(user.id)
    .setAudience(board.url)
    .setIssuedAt(now)
    .setExpirationTime(now + expiresIn)
    .setJti(crypto.randomUUID());
  if (issuer) jwt.setIssuer(issuer);
  const url = launchTarget(board, options.path);
  url.hash = `${LAUNCH_PARAM}=${await signWith(jwt, options, LAUNCH_TOKEN_TYPE)}`;
  return url.href;
}

/**
 * Whether the board opened the sign-in route marked "don't prompt" (`prompt=none`): it's checking
 * whether the person is already signed in. Then never show your login screen: answer with
 * `handoffRedirect` either way, with `user: null` when nobody is signed in.
 */
export function isNoPrompt(request: Request | URL | string): boolean {
  const url = typeof request === "string" || request instanceof URL ? request : request.url;
  return URL.canParse(url) && new URL(url).searchParams.get(PROMPT_PARAM) === "none";
}

/** The return URL with the answer in its fragment: a token, or "not signed in" (no token). */
async function answerFor(back: { returnTo: string; state: string }, user: HostUser | null, mint: object) {
  const url = new URL(back.returnTo);
  url.hash = user
    ? `token=${await mintHandoffToken({ ...mint, user, state: back.state } as MintOptions)}`
    : `error=${NOT_SIGNED_IN}`;
  return url.href;
}

/**
 * The whole host side of a sign-in: checks `returnTo`, mints the token and returns the URL to
 * redirect the user to (`<returnTo>#token=<jwt>`), or null when `returnTo` isn't a board URL
 * with a sign-in state. On null, answer with an error and redirect nowhere. With `user: null`,
 * for a "don't prompt" request from someone signed out, the URL says "not signed in"
 * (`<returnTo>#error=login_required`) and holds no token.
 */
export async function handoffRedirect(options: HandoffRedirectOptions): Promise<string | null> {
  const { returnTo, user, ...mint } = options;
  const back = checkReturnTo(returnTo, boardOf(mint).url);
  if (!back) return null;
  return answerFor(back, user, mint);
}

/** The sign-in route's options: `handoffRedirect`'s, with how to find and sign in the person. */
export type SignInHandlerOptions = Omit<HandoffFields, "user"> &
  BoardAddress & {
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

const NO_STORE = { "cache-control": "no-store" };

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
export function signInHandler(options: SignInHandlerOptions): (request: Request) => Promise<Response> {
  const { getUser, signIn, ...mint } = options;
  const board = boardOf(mint).url;
  checkSigner(mint);
  return async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD", ...NO_STORE } });
    }
    const url = new URL(request.url);
    const back = checkReturnTo(url.searchParams.get("return_to"), board);
    if (!back) return new Response("Not a sign-in from the feedback board", { status: 400, headers: NO_STORE });
    const user = (await getUser(request)) ?? null;
    if (!user && !isNoPrompt(url)) return signIn(request, url.href);
    return new Response(null, {
      status: 303,
      headers: { location: await answerFor(back, user, mint), "referrer-policy": "no-referrer", ...NO_STORE },
    });
  };
}

/**
 * The host's JSON Web Key Set: the public half of each key, with its `kid`, `alg` and `use`.
 * Accepts public or private RSA, EC and OKP keys; only their public members are published.
 */
export async function publicJwks(keys: Array<{ key: CryptoKey | KeyObject | JWK; kid: string; alg: string }>) {
  const jwks: JSONWebKeySet = { keys: [] };
  for (const { key, kid, alg } of keys) {
    checkAlg(alg);
    const jwk: Record<string, unknown> = isJwk(key) ? key : await exportJWK(key);
    const kty = String(jwk.kty);
    const members = Object.hasOwn(PUBLIC_MEMBERS, kty) ? PUBLIC_MEMBERS[kty]! : undefined;
    if (!members) throw new TypeError(`cherami/host: ${kty} keys can't be published; use an RSA, EC or OKP key`);
    const published: Record<string, unknown> = { kty };
    for (const member of members) if (jwk[member] !== undefined) published[member] = jwk[member];
    jwks.keys.push({ ...published, kid, alg, use: "sig" });
  }
  return jwks;
}

/**
 * A response serving the key set, for the host's `host.jwksUrl` route. The board caches it for
 * `maxAge` seconds (clamped to 5 to 60 minutes; 10 by default).
 */
export function jwksResponse(jwks: JSONWebKeySet, options: { maxAge?: number } = {}): Response {
  return Response.json(jwks, {
    headers: { "cache-control": `public, max-age=${options.maxAge ?? 600}` },
  });
}
