/** Supported JWS "alg" (Algorithm) Header Parameter values. Availability depends on the runtime. */
type JWSAlgorithm = 'HS256' | 'HS384' | 'HS512' | 'RS256' | 'RS384' | 'RS512' | 'PS256' | 'PS384' | 'PS512' | 'ES256' | 'ES384' | 'ES512' | 'EdDSA' | 'Ed25519' | 'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87' | (string & {});
/** Supported JWE "alg" (Algorithm) Header Parameter values. Availability depends on the runtime. */
type JWEKeyManagementAlgorithm = 'dir' | 'A128KW' | 'A192KW' | 'A256KW' | 'A128GCMKW' | 'A192GCMKW' | 'A256GCMKW' | 'ECDH-ES' | 'ECDH-ES+A128KW' | 'ECDH-ES+A192KW' | 'ECDH-ES+A256KW' | 'RSA-OAEP' | 'RSA-OAEP-256' | 'RSA-OAEP-384' | 'RSA-OAEP-512' | 'PBES2-HS256+A128KW' | 'PBES2-HS384+A192KW' | 'PBES2-HS512+A256KW' | (string & {});
/**
 * Supported JWE "enc" (Encryption Algorithm) Header Parameter values. Availability depends on the
 * runtime.
 */
type JWEContentEncryptionAlgorithm = 'A128CBC-HS256' | 'A192CBC-HS384' | 'A256CBC-HS512' | 'A128GCM' | 'A192GCM' | 'A256GCM' | (string & {});
/** JWK "kty" (Key Type) Parameter values supported by this module. */
type JWKKeyType = 'EC' | 'RSA' | 'OKP' | 'AKP' | 'oct' | (string & {});
/**
 * JSON Web Key ({@link https://www.rfc-editor.org/info/rfc7517/ JWK}). "RSA", "EC", "OKP", "AKP",
 * and "oct" key types are supported.
 *
 * > Note: This is declared as a type alias rather than an interface so that it satisfies the implicit index
 * > signature of the `JsonWebKey` types shipped by `@types/node` and `lib.dom`. It spells out the
 * > {@link JWKParameters} members rather than intersecting them so that every JWK member is documented
 * > in one place.
 */
type JWK = {
  /** JWK "kty" (Key Type) Parameter */
  kty?: JWKKeyType;
  /** JWK "alg" (Algorithm) Parameter */
  alg?: JWSAlgorithm | JWEKeyManagementAlgorithm | JWEContentEncryptionAlgorithm;
  /** JWK "key_ops" (Key Operations) Parameter (RFC 7517, Section 4.3). */
  key_ops?: string[];
  /** Web Crypto "ext" (Extractable) member; whether the key may be exported. */
  ext?: boolean;
  /** JWK "use" (Public Key Use) Parameter */
  use?: 'sig' | 'enc' | (string & {});
  /**
   * "x5c" (X.509 Certificate Chain): base64-encoded DER certificates (RFC 7517, Section 4.7; RFC
   * 7515, Section 4.1.6).
   */
  x5c?: string[];
  /** "x5t" (X.509 Certificate SHA-1 Thumbprint): base64url-encoded digest of the DER certificate. */
  x5t?: string;
  /**
   * "x5t#S256" (X.509 Certificate SHA-256 Thumbprint): base64url-encoded digest of the DER
   * certificate.
   */
  'x5t#S256'?: string;
  /** JWK "x5u" (X.509 URL) Parameter: URL of a PEM-encoded certificate or certificate chain. */
  x5u?: string;
  /** JWK "kid" (Key ID) Parameter */
  kid?: string;
  /** JWK "crv" Parameter: Curve for EC keys or Subtype of Key Pair for OKP keys. */
  crv?: string;
  /**
   * Private key material: Base64urlUInt for RSA (RFC 7518, Section 6.3.2.1), base64url-encoded
   * octets for EC (Section 6.2.2.1) or OKP (RFC 8037, Section 2).
   */
  d?: string;
  /** RSA first factor CRT exponent, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  dp?: string;
  /** RSA second factor CRT exponent, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  dq?: string;
  /** RSA public exponent, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  e?: string;
  /** JWK "k" (Key Value): base64url-encoded key octets (RFC 7518, Section 6.4.1). */
  k?: string;
  /** RSA modulus, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  n?: string;
  /** RSA first prime factor, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  p?: string;
  /** RSA second prime factor, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  q?: string;
  /** RSA first CRT coefficient, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
  qi?: string;
  /**
   * Base64url-encoded EC x-coordinate (RFC 7518, Section 6.2.1.2) or OKP public key (RFC 8037,
   * Section 2).
   */
  x?: string;
  /** Base64url-encoded EC y-coordinate (RFC 7518, Section 6.2.1.3). */
  y?: string;
  /** AKP JWK "pub" (Public Key): base64url-encoded public key (RFC 9964, Section 3) */
  pub?: string;
  /**
   * AKP JWK "priv" (Private Key): base64url-encoded private key; ML-DSA uses a 32-octet seed (RFC
   * 9964, Sections 3-4)
   */
  priv?: string;
  /** Additional RSA prime factors. */
  oth?: Array<{
    /** Factor CRT exponent, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
    d?: string;
    /** Prime factor, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
    r?: string;
    /** Factor CRT coefficient, encoded as Base64urlUInt (RFC 7518, Section 6.3). */
    t?: string;
  }>;
};
/** JSON Web Key Set. */
interface JSONWebKeySet {
  /** "keys" Parameter: an array of JWKs (RFC 7517, Section 5.1). */
  keys: JWK[];
}
/** Node.js {@link !KeyObject} representation accepted as key input. */
interface KeyObject {
  type: string;
}
/** The runtime's Web Crypto {@link !CryptoKey} representation accepted as key input. */
type CryptoKey = typeof globalThis extends {
  crypto: {
    subtle: {
      generateKey(...args: any[]): Promise<infer R>;
    };
  };
} ? Extract<R, {
  type: string;
}> : CryptoKeyStructuralFallback;
/** Structural fallback used when the host {@link !CryptoKey} type cannot be inferred. */
interface CryptoKeyStructuralFallback {
  readonly algorithm: {
    name: string;
  };
  readonly extractable: boolean;
  readonly type: string;
  readonly usages: string[];
}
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
export {};