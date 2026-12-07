import { A as decode, B as concat, C as isObject, D as validateB64, H as encode$1, L as JWSInvalid, N as JOSENotSupported, O as validateCrit, T as serializeJoseHeader, U as encoder, _ as JWS_RECOGNIZED, a as jwsAlgorithm, c as invalidKeyInput, d as jwkToKey, f as normalizeJwk, g as validateExtractableOption, i as JWS, j as encode, k as validateCritDuplicates, l as isCryptoKey, m as rawKey, n as jwtClaimsSetBytes, o as table, p as prepareKey, s as checkModulusLength, t as JWTClaimsBuilder, u as isKeyObject, v as assertNotSet, x as isDisjoint, z as JWTInvalid } from "./jwt_claims_set-C5YpF6ZE.js";
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jwe_algorithms.js
const wrap = [["encrypt", "wrapKey"], ["decrypt", "unwrapKey"]];
const derive = [[], ["deriveBits"]];
const none = [[], []];
function rsaes(bits) {
	return {
		kty: ["RSA"],
		mode: "key-encryption",
		subtle: {
			name: "RSA-OAEP",
			hash: `SHA-${bits}`
		},
		usages: wrap,
		ops: ["wrapKey", "unwrapKey"]
	};
}
function ecdh(mode) {
	return {
		kty: ["EC", "OKP"],
		rawKeyFormats: ["raw"],
		mode,
		subtle: { name: "ECDH" },
		resolve: ({ kty, crv, asymmetricKeyType }) => {
			if (crv === "X25519" || asymmetricKeyType === "x25519") return { name: "X25519" };
			if (kty === "OKP") throw new JOSENotSupported("Invalid or unsupported JWK \"alg\" (Algorithm) Parameter value");
			return {
				name: "ECDH",
				namedCurve: crv
			};
		},
		usages: derive,
		ops: [void 0, "deriveBits"]
	};
}
function aeskw(bits, gcm = !1) {
	return {
		kty: ["oct"],
		mode: "key-wrapping",
		secret: !0,
		subtle: {
			name: gcm ? "AES-GCM" : "AES-KW",
			length: bits
		},
		usages: none,
		ops: gcm ? ["encrypt", "decrypt"] : ["wrapKey", "unwrapKey"]
	};
}
function pbes2() {
	return {
		kty: ["oct"],
		mode: "key-wrapping",
		secret: !0,
		subtle: { name: "PBKDF2" },
		usages: none,
		ops: ["deriveBits", "deriveBits"]
	};
}
const JWE = table({
	dir: {
		kty: ["oct"],
		mode: "direct-encryption",
		secret: !0,
		subtle: { name: "AES-GCM" },
		usages: none,
		ops: ["encrypt", "decrypt"]
	},
	"RSA-OAEP": rsaes(1),
	"RSA-OAEP-256": rsaes(256),
	"RSA-OAEP-384": rsaes(384),
	"RSA-OAEP-512": rsaes(512),
	"ECDH-ES": ecdh("direct-key-agreement"),
	"ECDH-ES+A128KW": ecdh("key-agreement-with-key-wrapping"),
	"ECDH-ES+A192KW": ecdh("key-agreement-with-key-wrapping"),
	"ECDH-ES+A256KW": ecdh("key-agreement-with-key-wrapping"),
	A128KW: aeskw(128),
	A192KW: aeskw(192),
	A256KW: aeskw(256),
	A128GCMKW: aeskw(128, !0),
	A192GCMKW: aeskw(192, !0),
	A256GCMKW: aeskw(256, !0),
	"PBES2-HS256+A128KW": pbes2(),
	"PBES2-HS384+A192KW": pbes2(),
	"PBES2-HS512+A256KW": pbes2()
});
const contentOps = ["encrypt", "decrypt"];
function contentEncryption(bits, cbc = !1) {
	return {
		kty: ["oct"],
		secret: !0,
		subtle: {
			name: cbc ? "AES-CBC" : "AES-GCM",
			length: bits
		},
		usages: none,
		ops: contentOps,
		cekBits: bits,
		ivBits: cbc ? 128 : 96,
		cbc
	};
}
table({
	A128GCM: contentEncryption(128),
	A192GCM: contentEncryption(192),
	A256GCM: contentEncryption(256),
	"A128CBC-HS256": contentEncryption(256, !0),
	"A192CBC-HS384": contentEncryption(384, !0),
	"A256CBC-HS512": contentEncryption(512, !0)
});
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jws_sign.js
async function createSignature(input, key, rejectUnencoded) {
	let [payload, protectedHeader, unprotectedHeader, crit] = input, encodedProtectedHeader = "";
	if (protectedHeader !== void 0) {
		const normalized = serializeJoseHeader(JWSInvalid, protectedHeader);
		protectedHeader = normalized[0], encodedProtectedHeader = encode(normalized[1]);
	}
	if (unprotectedHeader !== void 0 && (unprotectedHeader = serializeJoseHeader(JWSInvalid, unprotectedHeader)[0]), !protectedHeader && !unprotectedHeader) throw new JWSInvalid("either setProtectedHeader or setUnprotectedHeader must be called before #sign()");
	if (!isDisjoint(protectedHeader, unprotectedHeader)) throw new JWSInvalid("JWS Protected and JWS Unprotected Header Parameter names must be disjoint");
	const joseHeader = {
		...protectedHeader,
		...unprotectedHeader
	};
	validateCritDuplicates(JWSInvalid, protectedHeader);
	const b64 = validateB64(protectedHeader, validateCrit(JWSInvalid, JWS_RECOGNIZED, crit, protectedHeader, joseHeader));
	b64 || rejectUnencoded?.();
	const { alg } = joseHeader;
	if (typeof alg != "string" || !alg) throw new JWSInvalid("JWS \"alg\" (Algorithm) Header Parameter missing or invalid");
	const entry = jwsAlgorithm(alg);
	let encodedPayload = "", signingPayload = payload, signingInput;
	if (b64) {
		const encodedPayloadCache = input[4];
		encodedPayloadCache ? (encodedPayload = encodedPayloadCache[0] ??= encode(payload), signingPayload = encodedPayloadCache[1] ??= encode$1(encodedPayload)) : (encodedPayload = encode(payload), signingInput = encoder.encode(`${encodedProtectedHeader}.${encodedPayload}`));
	}
	signingInput ??= concat(encode$1(encodedProtectedHeader), encode$1("."), signingPayload);
	const signingKey = await rawKey(await prepareKey(entry, key, "sign"), entry.subtle, "sign");
	entry.minRsaBits && checkModulusLength(entry.alg, signingKey);
	const jws = {
		signature: encode(new Uint8Array(await crypto.subtle.sign(entry.signing, signingKey, signingInput))),
		payload: encodedPayload
	};
	return protectedHeader && (jws.protected = encodedProtectedHeader), unprotectedHeader && (jws.header = unprotectedHeader), [jws, b64];
}
async function createCompactSignature(payload, protectedHeader, crit, key, rejectUnencoded) {
	const [jws] = await createSignature([
		payload,
		protectedHeader,
		void 0,
		crit
	], key, rejectUnencoded);
	return `${jws.protected}.${jws.payload}.${jws.signature}`;
}
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/jwt/sign.js
const SignJWT_base = JWTClaimsBuilder;
var SignJWT = class extends SignJWT_base {
	#protectedHeader;
	setProtectedHeader(protectedHeader) {
		return assertNotSet(this.#protectedHeader, "setProtectedHeader"), this.#protectedHeader = protectedHeader, this;
	}
	async sign(key, options) {
		return createCompactSignature(jwtClaimsSetBytes(this), this.#protectedHeader, options?.crit, key, () => {
			throw new JWTInvalid("JWTs MUST NOT use unencoded payload");
		});
	}
};
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/key_algorithm.js
function unsupportedAlg(source = "JWK \"alg\" (Algorithm) Parameter") {
	throw new JOSENotSupported(`Invalid or unsupported ${source} value`);
}
function keyAlgorithm(alg, source) {
	return (typeof alg == "string" ? JWS[alg] ?? JWE[alg] : void 0) ?? unsupportedAlg(source);
}
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/key/export.js
async function exportJWK(key) {
	if (isKeyObject(key)) if (key.type === "secret") key = key.export();
	else return key.export({ format: "jwk" });
	if (key instanceof Uint8Array) return {
		kty: "oct",
		k: encode(key)
	};
	if (!isCryptoKey(key)) throw new TypeError(invalidKeyInput(key, "CryptoKey", "KeyObject", "Uint8Array"));
	if (!key.extractable) throw new TypeError("non-extractable CryptoKey cannot be exported as a JWK");
	const jwk = await crypto.subtle.exportKey("jwk", key);
	delete jwk.ext, delete jwk.key_ops, delete jwk.use, jwk.kty !== "AKP" && delete jwk.alg;
	for (const parameter of Object.keys(jwk)) jwk[parameter] === void 0 && delete jwk[parameter];
	return jwk;
}
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/key/import.js
async function importJWK(jwk, alg, options) {
	if (!isObject(jwk)) throw new TypeError("JWK must be an object");
	const normalized = normalizeJwk(jwk), extractable = validateExtractableOption(options?.extractable), { alg: jwkAlg } = normalized;
	if (alg ??= jwkAlg, normalized.kty !== "oct" && !alg) throw new TypeError("\"alg\" argument is required when \"jwk.alg\" is not present");
	switch (normalized.kty) {
		case "oct":
			if (typeof normalized.k != "string") throw new TypeError("missing \"k\" (Key Value) Parameter value");
			return decode(normalized.k);
		case "AKP":
			if (typeof jwkAlg != "string" || !jwkAlg) throw new TypeError("missing \"alg\" (Algorithm) Parameter value");
			if (alg !== jwkAlg) throw new TypeError("JWK alg and alg option value mismatch");
			return jwkToKey(keyAlgorithm(alg), normalized, extractable);
		case "RSA":
		case "EC":
		case "OKP": return jwkToKey(keyAlgorithm(alg), normalized, extractable);
		default: throw new JOSENotSupported("Unsupported \"kty\" (Key Type) Parameter value");
	}
}
// src/host/index.ts
/** Longest lifetime a handoff token may have, in seconds. The board rejects longer ones. */
const MAX_TOKEN_LIFETIME = 120;
/** The query parameter carrying the board's sign-in state in the return URL. */
const STATE_PARAM = "cherami_state";
const MAX_ID_LENGTH = 255;
const ASYMMETRIC = /^(RS|PS|ES)(256|384|512)$|^EdDSA$|^Ed25519$/;
const PUBLIC_MEMBERS = {
	RSA: ["n", "e"],
	EC: [
		"crv",
		"x",
		"y"
	],
	OKP: ["crv", "x"]
};
const isJwk = (key) => "kty" in key && !("type" in key);
const isId = (value) => typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
function originOf(boardOrigin) {
	if (!URL.canParse(boardOrigin)) throw new TypeError("cherami/host: boardOrigin is not a URL");
	return new URL(boardOrigin).origin;
}
/**
* Checks a sign-in request's return URL. It must be on exactly the board's origin (scheme, host
* and port; a string prefix isn't enough) and carry the board's sign-in state. Returns the URL
* and the state, or null: then stop, and never mint a token or redirect anywhere.
*/
function checkReturnTo(returnTo, boardOrigin) {
	if (typeof returnTo !== "string" || !URL.canParse(returnTo)) return null;
	const url = new URL(returnTo);
	if (url.origin !== originOf(boardOrigin)) return null;
	const state = url.searchParams.get(STATE_PARAM);
	if (!isId(state)) return null;
	url.hash = "";
	return {
		returnTo: url.href,
		state
	};
}
function checkAlg(alg) {
	if (!ASYMMETRIC.test(alg)) throw new TypeError(`cherami/host: ${alg} isn't accepted; use a public-key algorithm such as ES256`);
}
async function signingKey(key) {
	checkAlg(key.alg);
	if (!isId(key.kid)) throw new TypeError("cherami/host: the signing key needs a kid");
	return isJwk(key.privateKey) ? importJWK(key.privateKey, key.alg) : key.privateKey;
}
/**
* Mints the handoff token for a signed-in user: `aud` is the board's origin, `exp` at most two
* minutes after `iat`, a unique `jti` (the board accepts each once), and `nonce` set to the
* sign-in state. Check the return URL with `checkReturnTo` first, or use `handoffRedirect`.
*/
async function mintHandoffToken(options) {
	const { user, state, key, issuer } = options;
	const expiresIn = options.expiresIn ?? 120;
	if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 120) throw new RangeError(`cherami/host: expiresIn must be 1 to 120 seconds`);
	if (!isId(user.id)) throw new TypeError("cherami/host: user.id must be 1 to 255 characters");
	if (typeof user.name !== "string" || !user.name.trim()) throw new TypeError("cherami/host: user.name is empty");
	if (!isId(state)) throw new TypeError("cherami/host: state must be 1 to 255 characters");
	const audience = originOf(options.boardOrigin);
	const now = Math.floor(Date.now() / 1e3);
	const jwt = new SignJWT({
		name: user.name,
		nonce: state
	}).setProtectedHeader({
		alg: key.alg,
		kid: key.kid,
		typ: "JWT"
	}).setSubject(user.id).setAudience(audience).setIssuedAt(now).setExpirationTime(now + expiresIn).setJti(crypto.randomUUID());
	if (issuer) jwt.setIssuer(issuer);
	return jwt.sign(await signingKey(key));
}
/**
* The whole host side of a sign-in: checks `returnTo`, mints the token and returns the URL to
* redirect the user to (`<returnTo>#token=<jwt>`), or null when `returnTo` isn't a board URL
* with a sign-in state. On null, answer with an error and redirect nowhere.
*/
async function handoffRedirect(options) {
	const { returnTo, ...mint } = options;
	const back = checkReturnTo(returnTo, mint.boardOrigin);
	if (!back) return null;
	const token = await mintHandoffToken({
		...mint,
		state: back.state
	});
	const url = new URL(back.returnTo);
	url.hash = `token=${token}`;
	return url.href;
}
/**
* The host's JSON Web Key Set: the public half of each key, with its `kid`, `alg` and `use`.
* Accepts public or private RSA, EC and OKP keys; only their public members are published.
*/
async function publicJwks(keys) {
	const jwks = { keys: [] };
	for (const { key, kid, alg } of keys) {
		checkAlg(alg);
		const jwk = isJwk(key) ? key : await exportJWK(key);
		const kty = String(jwk.kty);
		const members = Object.hasOwn(PUBLIC_MEMBERS, kty) ? PUBLIC_MEMBERS[kty] : void 0;
		if (!members) throw new TypeError(`cherami/host: ${kty} keys can't be published; use an RSA, EC or OKP key`);
		const published = { kty };
		for (const member of members) if (jwk[member] !== void 0) published[member] = jwk[member];
		jwks.keys.push({
			...published,
			kid,
			alg,
			use: "sig"
		});
	}
	return jwks;
}
/**
* A response serving the key set, for the host's `host.jwksUrl` route. The board caches it for
* `maxAge` seconds (clamped to 5 to 60 minutes; 10 by default).
*/
function jwksResponse(jwks, options = {}) {
	return Response.json(jwks, { headers: { "cache-control": `public, max-age=${options.maxAge ?? 600}` } });
}
export { MAX_TOKEN_LIFETIME, STATE_PARAM, checkReturnTo, handoffRedirect, jwksResponse, mintHandoffToken, publicJwks };
