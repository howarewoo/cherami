import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handoffRedirect, jwksResponse, publicJwks } from "../../src/host";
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
});
