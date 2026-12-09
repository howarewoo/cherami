// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createLocalJWKSet, decodeProtectedHeader, errors, jwtVerify, type JSONWebKeySet, type JWTPayload } from "jose";
import type { ResolvedHost } from "../config/types";
import { InvalidHandoff, SignInUnavailable, type AuthAdapter, type Handoff, type Launch } from "./auth";
import { parseLocation } from "../config/location";
import { getJwks, type KeySource } from "./jwks";

/** Longest lifetime (exp - iat) a handoff token may have. */
export const MAX_TOKEN_LIFETIME = 120;
/** Longest lifetime (exp - iat) a launch token may have. */
export const MAX_LAUNCH_LIFETIME = 60;
/** The `typ` header that marks a launch token, as `cherami/host` mints it. */
export const LAUNCH_TOKEN_TYPE = "cherami-launch+jwt";
/** Allowed clock difference between the host and the board, in seconds. */
const CLOCK_SKEW = 30;
const MAX_ID_LENGTH = 255;
const MAX_NAME_LENGTH = 80;

const codePoints = (text: string) => [...text];

/** Display names are stored as given, with whitespace collapsed, at most 80 characters. */
export function normalizeDisplayName(name: string) {
  return codePoints(name.normalize("NFC").replace(/\s+/g, " ").trim()).slice(0, MAX_NAME_LENGTH).join("").trim();
}

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;

// The header's algorithm for a log line: the header is the sender's text, so only a short name.
const algName = (alg: unknown) => (typeof alg === "string" && /^[\w-]{1,16}$/.test(alg) ? alg : "an unknown algorithm");

/** The fewest bytes a shared secret may have. */
export const MIN_SECRET_BYTES = 32;
/** The one algorithm a shared secret signs with. */
const SECRET_ALG = "HS256";

/**
 * Refuses a shared secret (`CHERAMI_SECRET`) shorter than 32 bytes. The secret is used as it is,
 * as the UTF-8 bytes of the string, never decoded. The message gives its length, never its value.
 */
export function checkSecret(secret: string) {
  const bytes = new TextEncoder().encode(secret).length;
  if (bytes < MIN_SECRET_BYTES) {
    throw new Error(
      `cherami: CHERAMI_SECRET is ${bytes} bytes; it needs at least ${MIN_SECRET_BYTES}. Make a new one with: node -e "console.log(crypto.randomBytes(32).toString('base64url'))"`,
    );
  }
}

/** What tells the kinds of token apart: a launch token's `typ` header, and how long each may live. */
interface TokenKind {
  /** The claims the kind needs. */
  requiredClaims: string[];
  /** Longest lifetime, in seconds. */
  maxLifetime: number;
  /** Whether it's a launch token: its `typ` must be LAUNCH_TOKEN_TYPE, and no other kind's may be. */
  launch: boolean;
}

// `typ` compared as RFC 7515 says: case-insensitive, with an optional "application/" in front.
const isLaunchType = (typ: unknown) =>
  typeof typ === "string" && typ.toLowerCase().replace(/^application\//, "") === LAUNCH_TOKEN_TYPE;

/**
 * Checks a token's signature and the claims every token the board accepts shares: audience = this
 * board's address (its `url`), issuer when configured, unexpired, issued within the kind's
 * lifetime, its `typ` header for its kind (a launch token is marked, and nothing else may be), and
 * `requiredClaims` present. Which key verifies it is pinned per key source, never chosen by the
 * token's header: HS256 only with the shared secret, and the configured public-key algorithms only
 * with the host's key set. A token signed any other way, `none` included, is refused. Each kind of
 * token the board accepts names its own required claims (`kind`), and checks the rest itself.
 */
async function verifyToken(token: string, options: JwtAuthOptions, now: number, kind: TokenKind): Promise<JWTPayload> {
  const { host, secret } = options;
  const claims = {
    audience: audienceOf(options),
    clockTolerance: CLOCK_SKEW,
    maxTokenAge: kind.maxLifetime + CLOCK_SKEW,
    requiredClaims: kind.requiredClaims,
    currentDate: new Date(now),
    ...(host.issuer ? { issuer: host.issuer } : {}),
  };
  let alg: unknown;
  let typ: unknown;
  try {
    ({ alg, typ } = decodeProtectedHeader(token));
  } catch (error) {
    throw new InvalidHandoff(error instanceof Error ? error.message : "invalid token", { cause: error });
  }
  // Before the signature, so a token of the wrong kind costs no key fetch.
  if (kind.launch && !isLaunchType(typ)) throw new InvalidHandoff("it isn't a launch token (typ)");
  if (!kind.launch && isLaunchType(typ)) throw new InvalidHandoff("a launch token can't be used as a handoff token");
  const source = keySourceOrNull(options);
  try {
    if (alg === SECRET_ALG) {
      if (secret === undefined) {
        throw new InvalidHandoff("the token is signed with HS256, but CHERAMI_SECRET isn't set on the board");
      }
      try {
        return (await jwtVerify(token, new TextEncoder().encode(secret), { ...claims, algorithms: [SECRET_ALG] }))
          .payload;
      } catch (error) {
        if (!(error instanceof errors.JWSSignatureVerificationFailed)) throw error;
        throw new InvalidHandoff(
          "signature verification failed: the token isn't signed with the board's CHERAMI_SECRET",
          {
            cause: error,
          },
        );
      }
    }
    if (!source) {
      throw new InvalidHandoff(
        `the token is signed with ${algName(alg)}, but the board only has CHERAMI_SECRET, which verifies HS256 tokens`,
      );
    }
    // Checked before the keys are read, so a token signed some other way (`none`, HS384) costs no fetch.
    if (typeof alg !== "string" || !host.algorithms.includes(alg)) {
      throw new InvalidHandoff(`"alg" (Algorithm) Header Parameter value not allowed`);
    }
    const verify = async (force: boolean) =>
      jwtVerify(token, createLocalJWKSet(await getJwks(source, { force, now })), {
        ...claims,
        algorithms: host.algorithms,
      });
    try {
      return (await verify(false)).payload;
    } catch (error) {
      // A key ID the cached set doesn't have: the host may have rotated keys. Reload once.
      if (!(error instanceof errors.JWKSNoMatchingKey)) throw error;
      return (await verify(true)).payload;
    }
  } catch (error) {
    if (error instanceof SignInUnavailable || error instanceof InvalidHandoff) throw error;
    throw new InvalidHandoff(error instanceof Error ? error.message : "invalid token", { cause: error });
  }
}

/**
 * Verifies a handoff token minted by the host (see `verifyToken` for the signature and shared
 * claims), with a lifetime of two minutes or less and the claims the board needs, including
 * `nonce`: the sign-in's state, which the board compares with the tab that started it. Only the
 * host user ID and display name are read; any other claim is ignored and never stored.
 * Single use of the jti is enforced by the board when it records the token.
 */
export async function verifyHandoff(token: string, options: JwtAuthOptions & { now?: number }): Promise<Handoff> {
  const now = options.now ?? Date.now();
  const payload = await verifyToken(token, options, now, {
    requiredClaims: ["sub", "exp", "iat", "jti", "nonce"],
    maxLifetime: MAX_TOKEN_LIFETIME,
    launch: false,
  });

  const { sub, jti, iat, exp, name, nonce } = payload;
  if (!isId(sub) || !isId(jti) || !isId(nonce)) throw new InvalidHandoff("sub, jti and nonce must be short strings");
  if (typeof iat !== "number" || typeof exp !== "number" || exp - iat > MAX_TOKEN_LIFETIME) {
    throw new InvalidHandoff(`tokens may live at most ${MAX_TOKEN_LIFETIME} seconds`);
  }
  const displayName = typeof name === "string" ? normalizeDisplayName(name) : "";
  if (!displayName) throw new InvalidHandoff("the token has no display name (name claim)");
  return { user: { hostUserId: sub, displayName }, tokenId: jti, expiresAt: (exp + CLOCK_SKEW) * 1000, state: nonce };
}

/**
 * Verifies a launch token minted by `createLaunchUrl` (see `verifyToken` for the signature and
 * shared claims): marked `typ: cherami-launch+jwt`, living 60 seconds or less, with `sub`, `name`
 * and `jti` and no `nonce`, since it answers no sign-in a tab started. Only the host user ID and
 * display name are read. Single use of the jti is enforced by the board when it records the token.
 */
export async function verifyLaunch(token: string, options: JwtAuthOptions & { now?: number }): Promise<Launch> {
  const now = options.now ?? Date.now();
  const payload = await verifyToken(token, options, now, {
    requiredClaims: ["sub", "exp", "iat", "jti"],
    maxLifetime: MAX_LAUNCH_LIFETIME,
    launch: true,
  });
  const { sub, jti, iat, exp, name } = payload;
  if (payload.nonce !== undefined) throw new InvalidHandoff("a launch token has no nonce");
  if (!isId(sub) || !isId(jti)) throw new InvalidHandoff("sub and jti must be short strings");
  if (typeof iat !== "number" || typeof exp !== "number" || exp - iat > MAX_LAUNCH_LIFETIME) {
    throw new InvalidHandoff(`launch tokens may live at most ${MAX_LAUNCH_LIFETIME} seconds`);
  }
  const displayName = typeof name === "string" ? normalizeDisplayName(name) : "";
  if (!displayName) throw new InvalidHandoff("the token has no display name (name claim)");
  return { user: { hostUserId: sub, displayName }, tokenId: jti, expiresAt: (exp + CLOCK_SKEW) * 1000 };
}

/**
 * Options for `jwtAuth`: the board's address (the token audience), its resolved `host` config, and
 * what verifies tokens: `secret`, the shared secret the app signs HS256 tokens with (the board's
 * `CHERAMI_SECRET`), and the host's public keys, from `keys` given in-process or fetched from
 * `host.jwksUrl`. At least one is needed. With both, each verifies only its own algorithms.
 */
export type JwtAuthOptions = {
  host: ResolvedHost;
  keys?: () => Promise<JSONWebKeySet>;
  /** The shared secret, at least 32 bytes, used as it is (never decoded). Never put it in the config. */
  secret?: string;
} & (
  | {
      /**
       * The board's address, `url` in the board config (`board.url` in an adapter factory), such as
       * "https://example.com/feedback": the audience every token must name exactly.
       */
      url: string;
      origin?: never;
    }
  | {
      /** The earlier name for `url`, for a board at the root of its host: `board.origin`. */
      origin: string;
      url?: never;
    }
);

/**
 * The audience: the board's address with no trailing slash, as `cherami/host` mints it. A board at
 * the root of its host has its origin as its address, so tokens minted before `url` still match.
 */
function audienceOf(options: JwtAuthOptions): string {
  const address = options.url ?? options.origin;
  if (typeof address !== "string" || !address) throw new Error("cherami: jwtAuth needs `url`, the board's address");
  return parseLocation(address, options.url !== undefined ? "url" : "origin").url;
}

function keySourceOrNull(options: JwtAuthOptions): KeySource | null {
  if (options.keys) return { id: audienceOf(options), keys: options.keys };
  return options.host.jwksUrl ?? null;
}

/**
 * The built-in auth adapter: the host's server signs a short-lived JWT for a signed-in user, and
 * the board verifies it with the shared secret (HS256) or against the host's public keys. Admins
 * are listed by host user ID. A host that runs the board in its own Worker either shares the
 * secret, or passes `keys` so the board never fetches its own domain; keys are cached and reloaded
 * for an unknown key ID like fetched keys. A secret under 32 bytes is refused here, at start-up.
 */
export function jwtAuth(options: JwtAuthOptions): AuthAdapter {
  audienceOf(options);
  if (options.secret !== undefined) checkSecret(options.secret);
  else if (!keySourceOrNull(options)) {
    throw new Error(
      "cherami: `host.jwksUrl` is missing and CHERAMI_SECRET isn't set. Set the CHERAMI_SECRET secret (see Connect sign-in), or set `host.jwksUrl`, or pass the keys in-process: `jwtAuth({ url, host, keys })`",
    );
  }
  return {
    verifyHandoff: (token, now) => verifyHandoff(token, { ...options, now }),
    verifyLaunch: (token, now) => verifyLaunch(token, { ...options, now }),
    isAdmin: (user) => options.host.adminUserIds.includes(user.hostUserId),
  };
}
