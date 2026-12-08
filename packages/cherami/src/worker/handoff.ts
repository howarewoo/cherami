import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet, type JWTPayload } from "jose";
import type { ResolvedHost } from "../config/types";
import { InvalidHandoff, SignInUnavailable, type AuthAdapter, type Handoff } from "./auth";
import { getJwks, type KeySource } from "./jwks";

/** Longest lifetime (exp - iat) a handoff token may have. */
export const MAX_TOKEN_LIFETIME = 120;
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

/**
 * Verifies a handoff token minted by the host: signature against the host's JWKS with an allowed
 * algorithm, audience = this board's origin, issuer when configured, unexpired, issued within the
 * last two minutes, a lifetime of two minutes or less, and the claims the board needs, including
 * `nonce`: the sign-in's state, which the board compares with the tab that started it. Only the
 * host user ID and display name are read; any other claim is ignored and never stored.
 * Single use of the jti is enforced by the board when it records the token.
 */
export async function verifyHandoff(token: string, options: JwtAuthOptions & { now?: number }): Promise<Handoff> {
  const { origin, host } = options;
  const now = options.now ?? Date.now();
  const source = keySource(options);
  const verify = async (force: boolean) =>
    jwtVerify(token, createLocalJWKSet(await getJwks(source, { force, now })), {
      audience: origin,
      algorithms: host.algorithms,
      clockTolerance: CLOCK_SKEW,
      maxTokenAge: MAX_TOKEN_LIFETIME + CLOCK_SKEW,
      requiredClaims: ["sub", "exp", "iat", "jti", "nonce"],
      currentDate: new Date(now),
      ...(host.issuer ? { issuer: host.issuer } : {}),
    });

  let payload: JWTPayload;
  try {
    try {
      ({ payload } = await verify(false));
    } catch (error) {
      // A key ID the cached set doesn't have: the host may have rotated keys. Reload once.
      if (!(error instanceof errors.JWKSNoMatchingKey)) throw error;
      ({ payload } = await verify(true));
    }
  } catch (error) {
    if (error instanceof SignInUnavailable) throw error;
    throw new InvalidHandoff(error instanceof Error ? error.message : "invalid token", { cause: error });
  }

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
 * Options for `jwtAuth`: the board's origin (the token audience), its resolved `host` config, and
 * optionally `keys`, the host's public key set given in-process instead of fetched from
 * `host.jwksUrl`. Without `keys`, `host.jwksUrl` must be set.
 */
export interface JwtAuthOptions {
  origin: string;
  host: ResolvedHost;
  keys?: () => Promise<JSONWebKeySet>;
}

function keySource({ origin, host, keys }: JwtAuthOptions): KeySource {
  if (keys) return { id: origin, keys };
  if (host.jwksUrl) return host.jwksUrl;
  throw new Error(
    "cherami: `host.jwksUrl` is missing. Set it, or pass an auth adapter that gives the keys in-process: `jwtAuth({ origin, host, keys })`",
  );
}

/**
 * The built-in auth adapter: the host's server signs a short-lived JWT for a signed-in user, and
 * the board verifies it against the host's published keys. Admins are listed by host user ID.
 * A host that runs the board in its own Worker passes `keys` so the board never fetches its own
 * domain; they're cached and reloaded for an unknown key ID like fetched keys.
 */
export function jwtAuth(options: JwtAuthOptions): AuthAdapter {
  keySource(options);
  return {
    verifyHandoff: (token, now) => verifyHandoff(token, { ...options, now }),
    isAdmin: (user) => options.host.adminUserIds.includes(user.hostUserId),
  };
}
