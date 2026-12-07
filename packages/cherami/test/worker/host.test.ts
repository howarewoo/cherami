import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { decodeJwt, decodeProtectedHeader, exportJWK, generateKeyPair, type CryptoKey, type JWK } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { checkReturnTo, handoffRedirect, jwksResponse, mintHandoffToken, publicJwks } from "../../src/host";
import { verifyHandoff } from "../../src/worker/handoff";
import { clearJwksCache } from "../../src/worker/jwks";
import { resolveConfig } from "../../src/config/resolve";

// cherami/host against the real board: tokens it mints must pass the board's own verifier.
const board = resolveConfig(example);
const ORIGIN = board.origin!;
const HOST = board.host!;
const STATE = "tab-state-123";
const RETURN_TO = `${ORIGIN}/posts/1?cherami_state=${STATE}`;

let privateKey: CryptoKey;
let key: { privateKey: CryptoKey; kid: string; alg: string };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  privateKey = pair.privateKey;
  key = { privateKey, kid: "lantern-1", alg: "ES256" };
});

beforeEach(async () => {
  await clearJwksCache(HOST.jwksUrl);
  const jwks = await publicJwks([{ key: privateKey, kid: key.kid, alg: key.alg }]);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url === HOST.jwksUrl ? jwksResponse(jwks) : realFetch(input, init);
  });
});
afterEach(() => vi.restoreAllMocks());

const user = { id: "lantern-maya", name: "Maya R." };
const verify = (token: string) => verifyHandoff(token, { origin: ORIGIN, host: HOST });

describe("cherami/host", () => {
  it("mints a token the board accepts, with the board's rules", async () => {
    const token = await mintHandoffToken({ boardOrigin: ORIGIN, issuer: HOST.issuer!, user, state: STATE, key });
    const handoff = await verify(token);
    expect(handoff).toMatchObject({ user: { hostUserId: "lantern-maya", displayName: "Maya R." }, state: STATE });
    const claims = decodeJwt(token);
    expect(claims.aud).toBe(ORIGIN);
    expect(claims.exp! - claims.iat!).toBe(120);
    expect(claims.nonce).toBe(STATE);
    expect(typeof claims.jti).toBe("string");
    expect(decodeProtectedHeader(token)).toMatchObject({ alg: "ES256", kid: "lantern-1" });
  });

  it("gives every token its own jti", async () => {
    const mint = () => mintHandoffToken({ boardOrigin: ORIGIN, user, state: STATE, key });
    expect(decodeJwt(await mint()).jti).not.toBe(decodeJwt(await mint()).jti);
  });

  it("refuses lifetimes over two minutes, and bad users or states", async () => {
    const base = { boardOrigin: ORIGIN, user, state: STATE, key };
    await expect(mintHandoffToken({ ...base, expiresIn: 121 })).rejects.toThrow(/expiresIn/);
    await expect(mintHandoffToken({ ...base, expiresIn: 0 })).rejects.toThrow(/expiresIn/);
    await expect(mintHandoffToken({ ...base, state: "" })).rejects.toThrow(/state/);
    await expect(mintHandoffToken({ ...base, user: { id: "", name: "A" } })).rejects.toThrow(/user\.id/);
    await expect(mintHandoffToken({ ...base, key: { ...key, alg: "HS256" } })).rejects.toThrow(/HS256/);
  });

  it("signs with a private JWK too", async () => {
    const jwk = await exportJWK(privateKey);
    const token = await mintHandoffToken({
      boardOrigin: ORIGIN,
      issuer: HOST.issuer!,
      user,
      state: STATE,
      key: { ...key, privateKey: jwk },
    });
    await expect(verify(token)).resolves.toMatchObject({ state: STATE });
  });

  it("publishes only public key members", async () => {
    const jwks = await publicJwks([{ key: await exportJWK(privateKey), kid: "k", alg: "ES256" }]);
    expect(jwks.keys[0]).not.toHaveProperty("d");
    expect(jwks.keys[0]).toMatchObject({ kid: "k", alg: "ES256", use: "sig", kty: "EC" });
    expect(jwksResponse(jwks).headers.get("cache-control")).toBe("public, max-age=600");
  });

  // WebCrypto's JWK export marks the private key `key_ops: ["sign"]` and `ext: true`. Published
  // as is, the board couldn't import the key to verify, so sign-in would fail.
  it.each([
    [
      "a private JWK with key_ops and ext",
      async () => ({ ...(await exportJWK(privateKey)), key_ops: ["sign"], ext: true }),
    ],
    ["a CryptoKey exported by WebCrypto", async () => (await crypto.subtle.exportKey("jwk", privateKey)) as JWK],
    ["a CryptoKey", async () => privateKey],
  ])("publishes %s as a key the board verifies with", async (_, source) => {
    const jwks = await publicJwks([{ key: await source(), kid: key.kid, alg: key.alg }]);
    expect(jwks.keys[0]).not.toHaveProperty("d");
    expect(jwks.keys[0]).not.toHaveProperty("key_ops");
    expect(jwks.keys[0]).not.toHaveProperty("ext");
    vi.mocked(globalThis.fetch).mockImplementation(async () => jwksResponse(jwks));
    const token = await mintHandoffToken({ boardOrigin: ORIGIN, issuer: HOST.issuer!, user, state: STATE, key });
    await expect(verify(token)).resolves.toMatchObject({ state: STATE });
  });

  describe("checkReturnTo", () => {
    it("accepts only the board's exact origin, with a state", () => {
      expect(checkReturnTo(RETURN_TO, ORIGIN)).toEqual({ returnTo: RETURN_TO, state: STATE });
      expect(checkReturnTo(`${ORIGIN}.evil.example/?cherami_state=x`, ORIGIN)).toBeNull();
      expect(checkReturnTo(`${ORIGIN.replace("http:", "https:")}/?cherami_state=x`, ORIGIN)).toBeNull();
      expect(checkReturnTo("http://localhost:5999/?cherami_state=x", ORIGIN)).toBeNull();
      expect(checkReturnTo(`${ORIGIN}/`, ORIGIN)).toBeNull();
      expect(checkReturnTo("not a url", ORIGIN)).toBeNull();
      expect(checkReturnTo(null, ORIGIN)).toBeNull();
    });
  });

  it("redirects back with the token in the fragment, and signs the user in", async () => {
    const location = await handoffRedirect({
      returnTo: RETURN_TO,
      boardOrigin: ORIGIN,
      issuer: HOST.issuer!,
      user,
      key,
    });
    expect(location).toMatch(new RegExp(`^${RETURN_TO.replace(/[?]/g, "\\?")}#token=`));
    expect(
      await handoffRedirect({ returnTo: "https://evil.example/?cherami_state=x", boardOrigin: ORIGIN, user, key }),
    ).toBeNull();

    // The board exchanges it for a session, the way the web app does.
    const token = new URL(location!).hash.slice("#token=".length);
    await env.DB.prepare("DELETE FROM handoff_tokens").run();
    const response = await exports.default.fetch(`${ORIGIN}/api/session`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ token, state: STATE }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
  });
});
