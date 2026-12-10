import { A as decode, B as concat, C as isObject, D as validateB64, H as encode$1, L as JWSInvalid, N as JOSENotSupported, O as validateCrit, T as serializeJoseHeader, U as encoder, _ as JWS_RECOGNIZED, a as jwsAlgorithm, c as invalidKeyInput, d as jwkToKey, f as normalizeJwk, g as validateExtractableOption, i as JWS, j as encode, k as validateCritDuplicates, l as isCryptoKey, m as rawKey, n as jwtClaimsSetBytes, o as table, p as prepareKey, s as checkModulusLength, t as JWTClaimsBuilder, u as isKeyObject, v as assertNotSet, x as isDisjoint, z as JWTInvalid } from "./jwt_claims_set-C5YpF6ZE.js";
import { n as isOnBoard, r as parseLocation } from "./location-CrVlNbII.js";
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
/**
* The board's "don't prompt" mark on the sign-in URL, `prompt=none`, as in OpenID Connect: the
* board is checking whether the person is already signed in to your app, and your app must answer
* without showing its login screen.
*/
const PROMPT_PARAM = "prompt";
/** The answer to a "don't prompt" request when nobody is signed in: `<returnTo>#error=login_required`. */
const NOT_SIGNED_IN = "login_required";
/** Longest lifetime a launch token may have, in seconds. The board rejects longer ones. */
const MAX_LAUNCH_LIFETIME = 60;
/**
* The `typ` header that marks a launch token (`createLaunchUrl`). The board accepts a token with it
* only as a launch token, and a launch token only with it, so neither kind passes for the other.
*/
const LAUNCH_TOKEN_TYPE = "cherami-launch+jwt";
/** The fragment parameter a launch URL carries its token in: `#launch=<token>`. */
const LAUNCH_PARAM = "launch";
/** The fewest bytes the shared secret may have, as on the board. */
const MIN_SECRET_BYTES = 32;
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
/** The board's location from its address, `boardUrl` (or `boardOrigin`). */
function locationOf(board, name = "boardUrl") {
	try {
		return parseLocation(board, name);
	} catch (error) {
		throw new TypeError(`cherami/host: ${error.message.replace(/^cherami: /, "")}`, { cause: error });
	}
}
function boardOf(options) {
	if (options.boardUrl !== void 0 && options.boardOrigin !== void 0) throw new TypeError("cherami/host: pass boardUrl or boardOrigin, not both");
	if (options.boardUrl !== void 0) return locationOf(options.boardUrl);
	if (options.boardOrigin !== void 0) {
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
function checkReturnTo(returnTo, boardUrl) {
	const board = locationOf(boardUrl);
	if (typeof returnTo !== "string" || !URL.canParse(returnTo)) return null;
	if (!isOnBoard(returnTo, board)) return null;
	const url = new URL(returnTo);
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
function checkSigner(signer) {
	const { secret, key } = signer;
	if (secret === void 0 && key === void 0) throw new TypeError("cherami/host: the secret is missing: pass secret, the board's CHERAMI_SECRET (is it set in your app?), or key for a key pair");
	if (secret !== void 0 && key !== void 0) throw new TypeError("cherami/host: pass either secret or key, not both");
	if (secret !== void 0) {
		const bytes = typeof secret === "string" ? new TextEncoder().encode(secret).length : 0;
		if (bytes < 32) throw new TypeError(`cherami/host: the secret is ${bytes} bytes; it needs at least 32`);
	} else {
		checkAlg(key.alg);
		if (!isId(key.kid)) throw new TypeError("cherami/host: the signing key needs a kid");
	}
}
async function signWith(jwt, signer, typ = "JWT") {
	checkSigner(signer);
	if (signer.secret !== void 0) return jwt.setProtectedHeader({
		alg: "HS256",
		typ
	}).sign(new TextEncoder().encode(signer.secret));
	const { privateKey, kid, alg } = signer.key;
	jwt.setProtectedHeader({
		alg,
		kid,
		typ
	});
	return jwt.sign(isJwk(privateKey) ? await importJWK(privateKey, alg) : privateKey);
}
/**
* Mints the handoff token for a signed-in user: `aud` is the board's address (its `url`: the
* origin, and the base path for a board under one, with no trailing slash), `exp` at most two
* minutes after `iat`, a unique `jti` (the board accepts each once), and `nonce` set to the
* sign-in state. Check the return URL with `checkReturnTo` first, or use `handoffRedirect`.
*/
async function mintHandoffToken(options) {
	const { user, state, issuer } = options;
	const expiresIn = options.expiresIn ?? 120;
	if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 120) throw new RangeError(`cherami/host: expiresIn must be 1 to 120 seconds`);
	checkUser(user);
	if (!isId(state)) throw new TypeError("cherami/host: state must be 1 to 255 characters");
	const audience = boardOf(options).url;
	const now = Math.floor(Date.now() / 1e3);
	const jwt = new SignJWT({
		name: user.name,
		nonce: state
	}).setSubject(user.id).setAudience(audience).setIssuedAt(now).setExpirationTime(now + expiresIn).setJti(crypto.randomUUID());
	if (issuer) jwt.setIssuer(issuer);
	return signWith(jwt, options);
}
function checkUser(user) {
	if (!isId(user?.id)) throw new TypeError("cherami/host: user.id must be 1 to 255 characters");
	if (typeof user.name !== "string" || !user.name.trim()) throw new TypeError("cherami/host: user.name is empty");
}
const unsafePath = (path) => /[\s\\]|%2f|%5c|\/(?:\.|%2e){1,2}(?:[/?#]|$)/i.test(path) || [...path].some((character) => character < " " || character === "");
/** `path` as a URL on the board, or the board's home when it isn't a page on the board. */
function launchTarget(board, path) {
	const home = new URL(`${board.url}/`);
	if (path === void 0) return home;
	if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || unsafePath(path)) return home;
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
async function createLaunchUrl(options) {
	const { user, issuer } = options;
	const expiresIn = options.expiresIn ?? 60;
	if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 60) throw new RangeError(`cherami/host: expiresIn must be 1 to 60 seconds`);
	checkUser(user);
	const board = boardOf(options);
	const now = Math.floor(Date.now() / 1e3);
	const jwt = new SignJWT({ name: user.name }).setSubject(user.id).setAudience(board.url).setIssuedAt(now).setExpirationTime(now + expiresIn).setJti(crypto.randomUUID());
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
function isNoPrompt(request) {
	const url = typeof request === "string" || request instanceof URL ? request : request.url;
	return URL.canParse(url) && new URL(url).searchParams.get("prompt") === "none";
}
/** The return URL with the answer in its fragment: a token, or "not signed in" (no token). */
async function answerFor(back, user, mint) {
	const url = new URL(back.returnTo);
	url.hash = user ? `token=${await mintHandoffToken({
		...mint,
		user,
		state: back.state
	})}` : `error=${NOT_SIGNED_IN}`;
	return url.href;
}
/**
* The whole host side of a sign-in: checks `returnTo`, mints the token and returns the URL to
* redirect the user to (`<returnTo>#token=<jwt>`), or null when `returnTo` isn't a board URL
* with a sign-in state. On null, answer with an error and redirect nowhere. With `user: null`,
* for a "don't prompt" request from someone signed out, the URL says "not signed in"
* (`<returnTo>#error=login_required`) and holds no token.
*/
async function handoffRedirect(options) {
	const { returnTo, user, ...mint } = options;
	const back = checkReturnTo(returnTo, boardOf(mint).url);
	if (!back) return null;
	return answerFor(back, user, mint);
}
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
function signInHandler(options) {
	const { getUser, signIn, ...mint } = options;
	const board = boardOf(mint).url;
	checkSigner(mint);
	return async (request) => {
		if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", {
			status: 405,
			headers: {
				allow: "GET, HEAD",
				...NO_STORE
			}
		});
		const url = new URL(request.url);
		const back = checkReturnTo(url.searchParams.get("return_to"), board);
		if (!back) return new Response("Not a sign-in from the feedback board", {
			status: 400,
			headers: NO_STORE
		});
		const user = await getUser(request) ?? null;
		if (!user && !isNoPrompt(url)) return signIn(request, url.href);
		return new Response(null, {
			status: 303,
			headers: {
				location: await answerFor(back, user, mint),
				"referrer-policy": "no-referrer",
				...NO_STORE
			}
		});
	};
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
export { MIN_SECRET_BYTES as a, STATE_PARAM as c, handoffRedirect as d, isNoPrompt as f, signInHandler as g, publicJwks as h, MAX_TOKEN_LIFETIME as i, checkReturnTo as l, mintHandoffToken as m, LAUNCH_TOKEN_TYPE as n, NOT_SIGNED_IN as o, jwksResponse as p, MAX_LAUNCH_LIFETIME as r, PROMPT_PARAM as s, LAUNCH_PARAM as t, createLaunchUrl as u };
