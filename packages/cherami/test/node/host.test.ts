import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JWK } from "jose";
import { handoffRedirect, jwksResponse, mintHandoffToken, publicJwks } from "../../src/host";
import { verifyHandoff } from "../../src/worker/handoff";
import { clearJwksCache } from "../../src/worker/jwks";

// cherami/host in Node, with a Node KeyObject, checked by the board's own verifier.
const ORIGIN = "https://feedback.lantern.example";
const host = {
  jwksUrl: "https://lantern.example/.well-known/jwks.json",
  issuer: "https://lantern.example",
  algorithms: ["RS256"],
  adminUserIds: [],
};

afterEach(() => vi.restoreAllMocks());

describe("cherami/host in Node", () => {
  it("mints with a KeyObject and the board verifies it", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwks = await publicJwks([{ key: publicKey, kid: "rsa-1", alg: "RS256" }]);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(jwks));
    await clearJwksCache(host.jwksUrl);

    const location = await handoffRedirect({
      returnTo: `${ORIGIN}/?cherami_state=s1`,
      boardOrigin: ORIGIN,
      issuer: host.issuer,
      user: { id: "lantern-jonas", name: "Jonas P." },
      key: { privateKey, kid: "rsa-1", alg: "RS256" },
    });
    const token = new URL(location!).hash.slice("#token=".length);
    const handoff = await verifyHandoff(token, { origin: ORIGIN, host });
    expect(handoff).toMatchObject({ user: { hostUserId: "lantern-jonas", displayName: "Jonas P." }, state: "s1" });
  });

  it("publishes a WebCrypto private JWK (key_ops and ext) as a key the board verifies with", async () => {
    const { privateKey } = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", privateKey)) as JWK;
    expect(jwk).toMatchObject({ key_ops: ["sign"], ext: true });
    const jwks = await publicJwks([{ key: jwk, kid: "rsa-2", alg: "RS256" }]);
    expect(jwks.keys[0]).not.toHaveProperty("key_ops");
    expect(jwks.keys[0]).not.toHaveProperty("ext");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(jwks));
    await clearJwksCache(host.jwksUrl);

    const token = await mintHandoffToken({
      boardOrigin: ORIGIN,
      issuer: host.issuer,
      user: { id: "lantern-jonas", name: "Jonas P." },
      state: "s2",
      key: { privateKey: jwk, kid: "rsa-2", alg: "RS256" },
    });
    await expect(verifyHandoff(token, { origin: ORIGIN, host })).resolves.toMatchObject({ state: "s2" });
  });
});
