import { a as resolveConfig, i as publicConfig, n as brandUrl } from "./resolve-DubBurYR.js";
import { n as STATUSES, t as SORTS } from "./types-DSQKj9Vs.js";
import { t as InvalidCursor } from "./database-4cIrRwd_.js";
import { B as concat, D as validateB64, E as validateAlgorithms, F as JWKSMultipleMatchingKeys, H as encode, I as JWKSNoMatchingKey, L as JWSInvalid, M as JOSEAlgNotAllowed, N as JOSENotSupported, O as validateCrit, P as JWKSInvalid, R as JWSSignatureVerificationFailed, S as isJwkSet, V as decoder, _ as JWS_RECOGNIZED, a as jwsAlgorithm, b as encodeAsciiMember, d as jwkToKey, h as snapshotJwk, i as JWS, m as rawKey, p as prepareKey, r as validateClaimsSet, s as checkModulusLength, w as parseJoseHeader, x as isDisjoint, y as decodeBase64url, z as JWTInvalid } from "./jwt_claims_set-C5YpF6ZE.js";
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/http-exception.js
/**
* `HTTPException` must be used when a fatal error such as authentication failure occurs.
*
* @see {@link https://hono.dev/docs/api/exception}
*
* @param {StatusCode} status - status code of HTTPException
* @param {HTTPExceptionOptions} options - options of HTTPException
* @param {HTTPExceptionOptions["res"]} options.res - response of options of HTTPException
* @param {HTTPExceptionOptions["message"]} options.message - message of options of HTTPException
* @param {HTTPExceptionOptions["cause"]} options.cause - cause of options of HTTPException
*
* @example
* ```ts
* import { HTTPException } from 'hono/http-exception'
*
* // ...
*
* app.post('/auth', async (c, next) => {
*   // authentication
*   if (authorized === false) {
*     throw new HTTPException(401, { message: 'Custom error message' })
*   }
*   await next()
* })
* ```
*/
var HTTPException = class extends Error {
	res;
	status;
	/**
	* Creates an instance of `HTTPException`.
	* @param status - HTTP status code for the exception. Defaults to 500.
	* @param options - Additional options for the exception.
	*/
	constructor(status = 500, options) {
		super(options?.message, { cause: options?.cause });
		this.res = options?.res;
		this.status = status;
	}
	/**
	* Returns the response object associated with the exception.
	* If a response object is not provided, a new response is created with the error message and status code.
	* @returns The response object.
	*/
	getResponse() {
		if (this.res) return new Response(this.res.body, {
			status: this.status,
			headers: this.res.headers
		});
		return new Response(this.message, { status: this.status });
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/request/constants.js
const GET_MATCH_RESULT = Symbol();
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/utils/buffer.js
const bufferToFormData = (arrayBuffer, contentType) => {
	return new Response(arrayBuffer, { headers: { "Content-Type": contentType.replace(/^[^;]+/, (mediaType) => mediaType.toLowerCase()) } }).formData();
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/utils/body.js
const MAX_NESTED_OBJECTS = 1e4;
const isRawRequest = (request) => "headers" in request;
const parseBody = async (request, options = Object.create(null)) => {
	const { all = false, dot = false } = options;
	const mediaType = (isRawRequest(request) ? request.headers : request.raw.headers).get("Content-Type")?.split(";")[0].trim().toLowerCase();
	if (mediaType === "multipart/form-data" || mediaType === "application/x-www-form-urlencoded") return parseFormData(request, {
		all,
		dot
	});
	return {};
};
/**
* Parses form data from a request.
*
* @template T - The type of the parsed body data.
* @param {HonoRequest | Request} request - The request object containing form data.
* @param {ParseBodyOptions} options - Options for parsing the form data.
* @returns {Promise<T>} The parsed body data.
*/
async function parseFormData(request, options) {
	if (!isRawRequest(request) && request.bodyCache.formData) return convertFormDataToBodyData(await request.bodyCache.formData, options);
	const headers = isRawRequest(request) ? request.headers : request.raw.headers;
	const arrayBuffer = await request.arrayBuffer();
	const formDataPromise = bufferToFormData(arrayBuffer, headers.get("Content-Type") || "");
	if (!isRawRequest(request)) request.bodyCache.formData = formDataPromise;
	const formData = await formDataPromise;
	if (formData) return convertFormDataToBodyData(formData, options);
	return {};
}
/**
* Converts form data to body data based on the provided options.
*
* @template T - The type of the parsed body data.
* @param {FormData} formData - The form data to convert.
* @param {ParseBodyOptions} options - Options for parsing the form data.
* @returns {T} The converted body data.
*/
function convertFormDataToBodyData(formData, options) {
	const form = Object.create(null);
	const nestingState = { count: 0 };
	formData.forEach((value, key) => {
		if (!(options.all || key.endsWith("[]"))) form[key] = value;
		else handleParsingAllValues(form, key, value);
	});
	if (options.dot) Object.entries(form).forEach(([key, value]) => {
		if (key.includes(".")) {
			handleParsingNestedValues(form, key, value, nestingState);
			delete form[key];
		}
	});
	return form;
}
/**
* Handles parsing all values for a given key, supporting multiple values as arrays.
*
* @param {BodyData} form - The form data object.
* @param {string} key - The key to parse.
* @param {FormDataEntryValue} value - The value to assign.
*/
const handleParsingAllValues = (form, key, value) => {
	if (form[key] !== void 0) {
		if (Array.isArray(form[key])) form[key].push(value);
		else form[key] = [form[key], value];
	} else if (!key.endsWith("[]")) form[key] = value;
	else form[key] = [value];
};
/**
* Handles parsing nested values using dot notation keys.
*
* @param {BodyData} form - The form data object.
* @param {string} key - The dot notation key.
* @param {BodyDataValue} value - The value to assign.
* @param {{ count: number }} state - The state object tracking nesting depth.
*/
const handleParsingNestedValues = (form, key, value, state) => {
	if (/(?:^|\.)(?:__proto__|constructor\.prototype)\./.test(key)) return;
	let nestedForm = form;
	const keys = key.split(".", 34);
	if (keys.length > 33) throwNestingLimitExceeded();
	keys.forEach((key, index) => {
		if (index === keys.length - 1) nestedForm[key] = value;
		else {
			if (!nestedForm[key] || typeof nestedForm[key] !== "object" || Array.isArray(nestedForm[key]) || nestedForm[key] instanceof File) {
				if (state.count++ >= MAX_NESTED_OBJECTS) throwNestingLimitExceeded();
				nestedForm[key] = Object.create(null);
			}
			nestedForm = nestedForm[key];
		}
	});
};
const throwNestingLimitExceeded = () => {
	throw new Error("Nesting limit exceeded");
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/utils/url.js
const splitPath = (path) => {
	const paths = path.split("/");
	if (paths[0] === "") paths.shift();
	return paths;
};
const splitRoutingPath = (routePath) => {
	const { groups, path } = extractGroupsFromPath(routePath);
	const paths = splitPath(path);
	return replaceGroupMarks(paths, groups);
};
const extractGroupsFromPath = (path) => {
	const groups = [];
	path = path.replace(/\{[^}]+\}/g, (match, index) => {
		const mark = `@${index}`;
		groups.push([mark, match]);
		return mark;
	});
	return {
		groups,
		path
	};
};
const replaceGroupMarks = (paths, groups) => {
	for (let i = groups.length - 1; i >= 0; i--) {
		const [mark] = groups[i];
		for (let j = paths.length - 1; j >= 0; j--) if (paths[j].includes(mark)) {
			paths[j] = paths[j].replace(mark, groups[i][1]);
			break;
		}
	}
	return paths;
};
const patternCache = {};
const getPattern = (label, next) => {
	if (label === "*") return "*";
	const match = label.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
	if (match) {
		const cacheKey = `${label}#${next}`;
		if (!patternCache[cacheKey]) {
			if (match[2]) patternCache[cacheKey] = next && next[0] !== ":" && next[0] !== "*" ? [
				cacheKey,
				match[1],
				new RegExp(`^(?:${match[2]})(?=/${next})`)
			] : [
				label,
				match[1],
				new RegExp(`^(?:${match[2]})$`)
			];
			else patternCache[cacheKey] = [
				label,
				match[1],
				true
			];
		}
		return patternCache[cacheKey];
	}
	return null;
};
const tryDecode = (str, decoder) => {
	try {
		return decoder(str);
	} catch {
		return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
			try {
				return decoder(match);
			} catch {
				return match;
			}
		});
	}
};
const decodeURIWithPreservedPercent = (value) => decodeURI(value.includes("%25") ? value.replace(/%25/g, "%2525") : value);
const getPath = (request) => {
	const url = request.url;
	const start = url.charCodeAt(0) === 47 ? 0 : url.indexOf("/", url.indexOf(":") + 4);
	let i = start;
	for (; i < url.length; i++) {
		const charCode = url.charCodeAt(i);
		if (charCode === 37) {
			const queryIndex = url.indexOf("?", i);
			const hashIndex = url.indexOf("#", i);
			const end = queryIndex === -1 ? hashIndex === -1 ? void 0 : hashIndex : hashIndex === -1 ? queryIndex : Math.min(queryIndex, hashIndex);
			const path = url.slice(start, end);
			const decoded = tryDecode(path, decodeURIWithPreservedPercent);
			if (/%(?![0-9A-Fa-f]{2})/.test(path)) {
				const rewritten = new URL("http://localhost");
				rewritten.pathname = decoded.replace(/[\\\t\n\r]/g, encodeURIComponent);
				if (tryDecode(rewritten.pathname, decodeURIWithPreservedPercent) !== decoded) return tryDecode(path.replace(/%(?![0-9A-Fa-f]{2})/g, "%25"), decodeURIWithPreservedPercent);
			}
			return decoded;
		} else if (charCode === 63 || charCode === 35) break;
	}
	return url.slice(start, i);
};
const getPathNoStrict = (request) => {
	const result = getPath(request);
	return result.length > 1 && result.at(-1) === "/" ? result.slice(0, -1) : result;
};
/**
* Merge paths.
* @param {string[]} ...paths - The paths to merge.
* @returns {string} The merged path.
* @example
* mergePath('/api', '/users') // '/api/users'
* mergePath('/api/', '/users') // '/api/users'
* mergePath('/api', '/') // '/api'
* mergePath('/api/', '/') // '/api/'
*/
const mergePath = (base, sub, ...rest) => {
	if (rest.length) sub = mergePath(sub, ...rest);
	return `${base?.[0] === "/" ? "" : "/"}${base}${sub === "/" ? "" : `${base?.at(-1) === "/" ? "" : "/"}${sub?.[0] === "/" ? sub.slice(1) : sub}`}`;
};
const checkOptionalParameter = (path) => {
	if (path.charCodeAt(path.length - 1) !== 63 || !path.includes(":")) return null;
	const segments = path.split("/");
	const results = [];
	let basePath = "";
	segments.forEach((segment) => {
		if (segment !== "" && !/\:/.test(segment)) basePath += "/" + segment;
		else if (/\:/.test(segment)) {
			if (segment.charCodeAt(segment.length - 1) === 63) {
				if (results.length === 0 && basePath === "") results.push("/");
				else results.push(basePath);
				const optionalSegment = segment.slice(0, -1);
				basePath += "/" + optionalSegment;
				results.push(basePath);
			} else basePath += "/" + segment;
		}
	});
	return results.filter((v, i, a) => a.indexOf(v) === i);
};
const tryDecodeURIComponent = (str) => str.indexOf("%") !== -1 ? tryDecode(str, decodeURIComponent_) : str;
const _decodeURI = (value) => {
	if (value.indexOf("+") !== -1) value = value.replace(/\+/g, " ");
	return tryDecodeURIComponent(value);
};
const _getQueryParam = (url, key, multiple) => {
	const hashIndex = url.indexOf("#", 8);
	if (hashIndex !== -1) url = url.slice(0, hashIndex);
	let encoded;
	if (!multiple && key && !/[%+&=]/.test(key)) {
		const queryIndex = url.indexOf("?", 8);
		let keyIndex = queryIndex;
		if (keyIndex === -1) return;
		if (!url.startsWith(key, keyIndex + 1)) keyIndex = url.indexOf(`&${key}`, keyIndex + 1);
		while (keyIndex !== -1) {
			const trailingKeyCode = url.charCodeAt(keyIndex + key.length + 1);
			if (trailingKeyCode === 61 || trailingKeyCode === 38 || isNaN(trailingKeyCode)) {
				if (keyIndex > queryIndex && /(?:^|&)[^=&]*[%+]/.test(url.slice(queryIndex + 1, keyIndex))) break;
				if (trailingKeyCode === 61) {
					const valueIndex = keyIndex + key.length + 2;
					const endIndex = url.indexOf("&", valueIndex);
					return _decodeURI(url.slice(valueIndex, endIndex === -1 ? void 0 : endIndex));
				}
				return "";
			}
			keyIndex = url.indexOf(`&${key}`, keyIndex + 1);
		}
		encoded = /[%+]/.test(url);
		if (!encoded) return;
	}
	const results = Object.create(null);
	encoded ??= /[%+]/.test(url);
	let keyIndex = url.indexOf("?", 8);
	while (keyIndex !== -1) {
		const nextKeyIndex = url.indexOf("&", keyIndex + 1);
		let valueIndex = url.indexOf("=", keyIndex);
		if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) valueIndex = -1;
		let name = url.slice(keyIndex + 1, valueIndex === -1 ? nextKeyIndex === -1 ? void 0 : nextKeyIndex : valueIndex);
		if (encoded) name = _decodeURI(name);
		keyIndex = nextKeyIndex;
		if (name === "") continue;
		let value;
		if (valueIndex === -1) value = "";
		else {
			value = url.slice(valueIndex + 1, nextKeyIndex === -1 ? void 0 : nextKeyIndex);
			if (encoded) value = _decodeURI(value);
		}
		if (multiple) {
			if (!(results[name] && Array.isArray(results[name]))) results[name] = [];
			results[name].push(value);
		} else results[name] ??= value;
	}
	return key ? results[key] : results;
};
const getQueryParam = _getQueryParam;
const getQueryParams = (url, key) => {
	return _getQueryParam(url, key, true);
};
const decodeURIComponent_ = decodeURIComponent;
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/request.js
var HonoRequest = class {
	/**
	* `.raw` can get the raw Request object.
	*
	* @see {@link https://hono.dev/docs/api/request#raw}
	*
	* @example
	* ```ts
	* // For Cloudflare Workers
	* app.post('/', async (c) => {
	*   const metadata = c.req.raw.cf?.hostMetadata?
	*   ...
	* })
	* ```
	*/
	raw;
	#validatedData;
	#matchResult;
	routeIndex = 0;
	/**
	* `.path` can get the pathname of the request.
	*
	* @see {@link https://hono.dev/docs/api/request#path}
	*
	* @example
	* ```ts
	* app.get('/about/me', (c) => {
	*   const pathname = c.req.path // `/about/me`
	* })
	* ```
	*/
	path;
	bodyCache = {};
	constructor(request, path = "/", matchResult = [[]]) {
		this.raw = request;
		this.path = path;
		this.#matchResult = matchResult;
	}
	param(key) {
		return key ? this.#getDecodedParam(key) : this.#getAllDecodedParams();
	}
	#getDecodedParam(key) {
		const paramKey = this.#matchResult[0][this.routeIndex]?.[1][key];
		const param = this.#getParamValue(paramKey);
		return param && tryDecodeURIComponent(param);
	}
	#getAllDecodedParams() {
		const decoded = {};
		const keys = Object.keys(this.#matchResult[0][this.routeIndex]?.[1] ?? {});
		for (const key of keys) {
			const value = this.#getParamValue(this.#matchResult[0][this.routeIndex][1][key]);
			if (value !== void 0) decoded[key] = tryDecodeURIComponent(value);
		}
		return decoded;
	}
	#getParamValue(paramKey) {
		return this.#matchResult[1] ? this.#matchResult[1][paramKey] : paramKey;
	}
	query(key) {
		return getQueryParam(this.url, key);
	}
	queries(key) {
		return getQueryParams(this.url, key);
	}
	header(name) {
		if (name) return this.raw.headers.get(name) ?? void 0;
		const headerData = Object.create(null);
		this.raw.headers.forEach((value, key) => {
			headerData[key] = value;
		});
		return headerData;
	}
	async parseBody(options) {
		return parseBody(this, options);
	}
	#cachedBody = (key) => {
		const { bodyCache, raw } = this;
		const cachedBody = bodyCache[key];
		if (cachedBody) return cachedBody;
		for (const anyCachedKey in bodyCache) return bodyCache[anyCachedKey].then((body) => {
			if (anyCachedKey === "json") body = JSON.stringify(body);
			const contentType = anyCachedKey === "formData" ? void 0 : raw.headers.get("content-type");
			return new Response(body, { headers: contentType ? { "Content-Type": contentType } : void 0 })[key]();
		});
		return bodyCache[key] = raw[key]();
	};
	/**
	* `.json()` can parse Request body of type `application/json`
	*
	* @see {@link https://hono.dev/docs/api/request#json}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.json()
	* })
	* ```
	*/
	json() {
		return this.#cachedBody("text").then((text) => JSON.parse(text));
	}
	/**
	* `.text()` can parse Request body of type `text/plain`
	*
	* @see {@link https://hono.dev/docs/api/request#text}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.text()
	* })
	* ```
	*/
	text() {
		return this.#cachedBody("text");
	}
	/**
	* `.arrayBuffer()` parse Request body as an `ArrayBuffer`
	*
	* @see {@link https://hono.dev/docs/api/request#arraybuffer}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.arrayBuffer()
	* })
	* ```
	*/
	arrayBuffer() {
		return this.#cachedBody("arrayBuffer");
	}
	/**
	* `.bytes()` parses the request body as a `Uint8Array`.
	*
	* @see {@link https://hono.dev/docs/api/request#bytes}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.bytes()
	* })
	* ```
	*/
	bytes() {
		return this.#cachedBody("arrayBuffer").then((buffer) => new Uint8Array(buffer));
	}
	/**
	* Parses the request body as a `Blob`.
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.blob();
	* });
	* ```
	* @see https://hono.dev/docs/api/request#blob
	*/
	blob() {
		return this.#cachedBody("blob");
	}
	/**
	* Parses the request body as `FormData`.
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.formData();
	* });
	* ```
	* @see https://hono.dev/docs/api/request#formdata
	*/
	formData() {
		return this.#cachedBody("formData");
	}
	/**
	* Adds validated data to the request.
	*
	* @param target - The target of the validation.
	* @param data - The validated data to add.
	*/
	addValidatedData(target, data) {
		(this.#validatedData ??= {})[target] = data;
	}
	valid(target) {
		return this.#validatedData?.[target];
	}
	/**
	* `.url` can get the request url strings.
	*
	* @see {@link https://hono.dev/docs/api/request#url}
	*
	* @example
	* ```ts
	* app.get('/about/me', (c) => {
	*   const url = c.req.url // `http://localhost:8787/about/me`
	*   ...
	* })
	* ```
	*/
	get url() {
		return this.raw.url;
	}
	/**
	* `.method` can get the method name of the request.
	*
	* @see {@link https://hono.dev/docs/api/request#method}
	*
	* @example
	* ```ts
	* app.get('/about/me', (c) => {
	*   const method = c.req.method // `GET`
	* })
	* ```
	*/
	get method() {
		return this.raw.method;
	}
	get [GET_MATCH_RESULT]() {
		return this.#matchResult;
	}
	/**
	* `.matchedRoutes` can return a matched route in the handler
	*
	* @deprecated
	*
	* Use matchedRoutes helper defined in "hono/route" instead.
	*
	* @see {@link https://hono.dev/docs/api/request#matchedroutes}
	*
	* @example
	* ```ts
	* app.use('*', async function logger(c, next) {
	*   await next()
	*   c.req.matchedRoutes.forEach(({ handler, method, path }, i) => {
	*     const name = handler.name || (handler.length < 2 ? '[handler]' : '[middleware]')
	*     console.log(
	*       method,
	*       ' ',
	*       path,
	*       ' '.repeat(Math.max(10 - path.length, 0)),
	*       name,
	*       i === c.req.routeIndex ? '<- respond from here' : ''
	*     )
	*   })
	* })
	* ```
	*/
	get matchedRoutes() {
		return this.#matchResult[0].map(([[, route]]) => route);
	}
	/**
	* `.routePath` can retrieve the path registered within the handler
	*
	* @deprecated
	*
	* Use routePath helper defined in "hono/route" instead.
	*
	* @see {@link https://hono.dev/docs/api/request#routepath}
	*
	* @example
	* ```ts
	* app.get('/posts/:id', (c) => {
	*   return c.json({ path: c.req.routePath })
	* })
	* ```
	*/
	get routePath() {
		return this.#matchResult[0].map(([[, route]]) => route)[this.routeIndex].path;
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/utils/html.js
/**
* @module
* HTML utility.
*/
const HtmlEscapedCallbackPhase = {
	Stringify: 1,
	BeforeStream: 2,
	Stream: 3
};
const raw = (value, callbacks) => {
	const escapedString = new String(value);
	escapedString.isEscaped = true;
	escapedString.callbacks = callbacks;
	return escapedString;
};
const resolveCallback = async (str, phase, preserveCallbacks, context, buffer) => {
	if (typeof str === "object" && !(str instanceof String)) {
		if (!(str instanceof Promise)) str = str.toString();
		if (str instanceof Promise) str = await str;
	}
	const callbacks = str.callbacks;
	if (!callbacks?.length) return Promise.resolve(str);
	if (buffer) buffer[0] += str;
	else buffer = [str];
	const resStr = Promise.all(callbacks.map((c) => c({
		phase,
		buffer,
		context
	}))).then((res) => Promise.all(res.filter(Boolean).map((str) => resolveCallback(str, phase, false, context, buffer))).then(() => buffer[0]));
	if (preserveCallbacks) return raw(await resStr, callbacks);
	else return resStr;
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/context.js
const TEXT_PLAIN = "text/plain; charset=UTF-8";
const setDefaultContentType = (contentType, headers) => {
	return {
		"Content-Type": contentType,
		...headers
	};
};
const createResponseInstance = (body, init) => new Response(body, init);
var Context = class {
	#rawRequest;
	#req;
	/**
	* `.env` can get bindings (environment variables, secrets, KV namespaces, D1 database, R2 bucket etc.) in Cloudflare Workers.
	*
	* @see {@link https://hono.dev/docs/api/context#env}
	*
	* @example
	* ```ts
	* // Environment object for Cloudflare Workers
	* app.get('*', async c => {
	*   const counter = c.env.COUNTER
	* })
	* ```
	*/
	env = {};
	#var;
	finalized = false;
	/**
	* `.error` can get the error object from the middleware if the Handler throws an error.
	*
	* @see {@link https://hono.dev/docs/api/context#error}
	*
	* @example
	* ```ts
	* app.use('*', async (c, next) => {
	*   await next()
	*   if (c.error) {
	*     // do something...
	*   }
	* })
	* ```
	*/
	error;
	#status;
	#executionCtx;
	#res;
	#layout;
	#renderer;
	#notFoundHandler;
	#preparedHeaders;
	#matchResult;
	#path;
	/**
	* Creates an instance of the Context class.
	*
	* @param req - The Request object.
	* @param options - Optional configuration options for the context.
	*/
	constructor(req, options) {
		this.#rawRequest = req;
		if (options) {
			this.#executionCtx = options.executionCtx;
			this.env = options.env;
			this.#notFoundHandler = options.notFoundHandler;
			this.#path = options.path;
			this.#matchResult = options.matchResult;
		}
	}
	/**
	* `.req` is the instance of {@link HonoRequest}.
	*/
	get req() {
		this.#req ??= new HonoRequest(this.#rawRequest, this.#path, this.#matchResult);
		return this.#req;
	}
	/**
	* @see {@link https://hono.dev/docs/api/context#event}
	* The FetchEvent associated with the current request.
	*
	* @throws Will throw an error if the context does not have a FetchEvent.
	*/
	get event() {
		if (this.#executionCtx && "respondWith" in this.#executionCtx) return this.#executionCtx;
		else throw Error("This context has no FetchEvent");
	}
	/**
	* @see {@link https://hono.dev/docs/api/context#executionctx}
	* The ExecutionContext associated with the current request.
	*
	* @throws Will throw an error if the context does not have an ExecutionContext.
	*/
	get executionCtx() {
		if (this.#executionCtx) return this.#executionCtx;
		else throw Error("This context has no ExecutionContext");
	}
	/**
	* @see {@link https://hono.dev/docs/api/context#res}
	* The Response object for the current request.
	*/
	get res() {
		return this.#res ||= createResponseInstance(null, { headers: this.#preparedHeaders ??= new Headers() });
	}
	/**
	* Sets the Response object for the current request.
	*
	* @param _res - The Response object to set.
	*/
	set res(_res) {
		if (this.#res && _res) {
			_res = createResponseInstance(_res.body, _res);
			for (const [k, v] of this.#res.headers.entries()) {
				if (k === "content-type") continue;
				if (k === "set-cookie") {
					const cookies = this.#res.headers.getSetCookie();
					_res.headers.delete("set-cookie");
					for (const cookie of cookies) _res.headers.append("set-cookie", cookie);
				} else _res.headers.set(k, v);
			}
		}
		this.#res = _res;
		this.finalized = true;
	}
	/**
	* `.render()` can create a response within a layout.
	*
	* @see {@link https://hono.dev/docs/api/context#render-setrenderer}
	*
	* @example
	* ```ts
	* app.get('/', (c) => {
	*   return c.render('Hello!')
	* })
	* ```
	*/
	render = (...args) => {
		this.#renderer ??= (content) => this.html(content);
		return this.#renderer(...args);
	};
	/**
	* Sets the layout for the response.
	*
	* @param layout - The layout to set.
	* @returns The layout function.
	*/
	setLayout = (layout) => this.#layout = layout;
	/**
	* Gets the current layout for the response.
	*
	* @returns The current layout function.
	*/
	getLayout = () => this.#layout;
	/**
	* `.setRenderer()` can set the layout in the custom middleware.
	*
	* @see {@link https://hono.dev/docs/api/context#render-setrenderer}
	*
	* @example
	* ```tsx
	* app.use('*', async (c, next) => {
	*   c.setRenderer((content) => {
	*     return c.html(
	*       <html>
	*         <body>
	*           <p>{content}</p>
	*         </body>
	*       </html>
	*     )
	*   })
	*   await next()
	* })
	* ```
	*/
	setRenderer = (renderer) => {
		this.#renderer = renderer;
	};
	/**
	* `.header()` can set headers.
	*
	* @see {@link https://hono.dev/docs/api/context#header}
	*
	* @example
	* ```ts
	* app.get('/welcome', (c) => {
	*   // Set headers
	*   c.header('X-Message', 'Hello!')
	*   c.header('Content-Type', 'text/plain')
	*
	*   // Append multiple headers using the append option (e.g. Vary)
	*   c.header('Vary', 'Accept-Encoding', { append: true })
	*   c.header('Vary', 'User-Agent', { append: true })
	*
	*   return c.body('Thank you for coming')
	* })
	* ```
	*/
	header = (name, value, options) => {
		if (this.finalized && !this.#res.bodyUsed) this.#res = createResponseInstance(this.#res.body, this.#res);
		const headers = this.#res ? this.#res.headers : this.#preparedHeaders ??= new Headers();
		if (value === void 0) headers.delete(name);
		else if (options?.append) headers.append(name, value);
		else headers.set(name, value);
	};
	status = (status) => {
		this.#status = status;
	};
	/**
	* `.set()` can set the value specified by the key.
	*
	* @see {@link https://hono.dev/docs/api/context#set-get}
	*
	* @example
	* ```ts
	* app.use('*', async (c, next) => {
	*   c.set('message', 'Hono is hot!!')
	*   await next()
	* })
	* ```
	*/
	set = (key, value) => {
		this.#var ??= /* @__PURE__ */ new Map();
		this.#var.set(key, value);
	};
	/**
	* `.get()` can use the value specified by the key.
	*
	* @see {@link https://hono.dev/docs/api/context#set-get}
	*
	* @example
	* ```ts
	* app.get('/', (c) => {
	*   const message = c.get('message')
	*   return c.text(`The message is "${message}"`)
	* })
	* ```
	*/
	get = (key) => {
		return this.#var ? this.#var.get(key) : void 0;
	};
	/**
	* `.var` can access the value of a variable.
	*
	* @see {@link https://hono.dev/docs/api/context#var}
	*
	* @example
	* ```ts
	* const result = c.var.client.oneMethod()
	* ```
	*/
	get var() {
		if (!this.#var) return {};
		return Object.fromEntries(this.#var);
	}
	#newResponse(data, arg, headers) {
		let responseHeaders = this.#res ? new Headers(this.#res.headers) : this.#preparedHeaders;
		if (typeof arg === "object" && arg.headers) {
			responseHeaders ??= new Headers();
			for (const [key, value] of new Headers(arg.headers)) if (key === "set-cookie") responseHeaders.append(key, value);
			else responseHeaders.set(key, value);
		}
		if (headers) {
			if (!responseHeaders) {
				let count = 0;
				for (const k in headers) if (++count > 1 || typeof headers[k] !== "string") {
					responseHeaders = new Headers();
					break;
				}
			}
			if (responseHeaders) for (const k in headers) {
				const v = headers[k];
				if (typeof v === "string") responseHeaders.set(k, v);
				else {
					responseHeaders.delete(k);
					for (const v2 of v) responseHeaders.append(k, v2);
				}
			}
		}
		const status = typeof arg === "number" ? arg : arg?.status ?? this.#status;
		return createResponseInstance(data, {
			status,
			headers: responseHeaders ?? headers
		});
	}
	newResponse = (...args) => this.#newResponse(...args);
	/**
	* `.body()` can return the HTTP response.
	* You can set headers with `.header()` and set HTTP status code with `.status`.
	* This can also be set in `.text()`, `.json()` and so on.
	*
	* @see {@link https://hono.dev/docs/api/context#body}
	*
	* @example
	* ```ts
	* app.get('/welcome', (c) => {
	*   // Set headers
	*   c.header('X-Message', 'Hello!')
	*   c.header('Content-Type', 'text/plain')
	*   // Set HTTP status code
	*   c.status(201)
	*
	*   // Return the response body
	*   return c.body('Thank you for coming')
	* })
	* ```
	*/
	body = (data, arg, headers) => this.#newResponse(data, arg, headers);
	/**
	* `.text()` can render text as `Content-Type:text/plain`.
	*
	* @see {@link https://hono.dev/docs/api/context#text}
	*
	* @example
	* ```ts
	* app.get('/say', (c) => {
	*   return c.text('Hello!')
	* })
	* ```
	*/
	text = (text, arg, headers) => {
		return !this.#preparedHeaders && !this.#status && !arg && !headers && !this.finalized ? new Response(text) : this.#newResponse(text, arg, setDefaultContentType(TEXT_PLAIN, headers));
	};
	/**
	* `.json()` can render JSON as `Content-Type:application/json`.
	*
	* @see {@link https://hono.dev/docs/api/context#json}
	*
	* @example
	* ```ts
	* app.get('/api', (c) => {
	*   return c.json({ message: 'Hello!' })
	* })
	* ```
	*/
	json = (object, arg, headers) => {
		return this.#newResponse(JSON.stringify(object), arg, setDefaultContentType("application/json", headers));
	};
	html = (html, arg, headers) => {
		const res = (html) => this.#newResponse(html, arg, setDefaultContentType("text/html; charset=UTF-8", headers));
		return typeof html === "object" ? resolveCallback(html, HtmlEscapedCallbackPhase.Stringify, false, {}).then(res) : res(html);
	};
	/**
	* `.redirect()` can Redirect, default status code is 302.
	*
	* @see {@link https://hono.dev/docs/api/context#redirect}
	*
	* @example
	* ```ts
	* app.get('/redirect', (c) => {
	*   return c.redirect('/')
	* })
	* app.get('/redirect-permanently', (c) => {
	*   return c.redirect('/', 301)
	* })
	* ```
	*/
	redirect = (location, status) => {
		const locationString = String(location);
		this.header("Location", !/[^\x00-\xFF]/.test(locationString) ? locationString : encodeURI(locationString));
		return this.newResponse(null, status ?? 302);
	};
	/**
	* `.notFound()` can return the Not Found Response.
	*
	* @see {@link https://hono.dev/docs/api/context#notfound}
	*
	* @example
	* ```ts
	* app.get('/notfound', (c) => {
	*   return c.notFound()
	* })
	* ```
	*/
	notFound = () => {
		this.#notFoundHandler ??= () => createResponseInstance();
		return this.#notFoundHandler(this);
	};
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/compose.js
/**
* Compose middleware functions into a single function based on `koa-compose` package.
*
* @template E - The environment type.
*
* @param {[[Function, unknown], unknown][] | [[Function]][]} middleware - An array of middleware functions and their corresponding parameters.
* @param {ErrorHandler<E>} [onError] - An optional error handler function.
* @param {NotFoundHandler<E>} [onNotFound] - An optional not-found handler function.
*
* @returns {(context: Context, next?: Next) => Promise<Context>} - A composed middleware function.
*/
const compose = (middleware, onError, onNotFound) => {
	return (context, next) => {
		let index = -1;
		return dispatch(0);
		/**
		* Dispatch the middleware functions.
		*
		* @param {number} i - The current index in the middleware array.
		*
		* @returns {Promise<Context>} - A promise that resolves to the context.
		*/
		async function dispatch(i) {
			if (i <= index) throw new Error("next() called multiple times");
			index = i;
			let res;
			let isError = false;
			let handler;
			if (middleware[i]) {
				handler = middleware[i][0][0];
				context.req.routeIndex = i;
			} else handler = i === middleware.length && next || void 0;
			if (handler) try {
				res = await handler(context, () => dispatch(i + 1));
			} catch (err) {
				if (err instanceof Error && onError) {
					context.error = err;
					res = await onError(err, context);
					isError = true;
				} else throw err;
			}
			else if (context.finalized === false && onNotFound) res = await onNotFound(context);
			if (res && (context.finalized === false || isError)) context.res = res;
			return context;
		}
	};
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/helper/route/index.js
/**
* Get matched routes in the handler
*
* @param {Context} c - The context object
* @returns An array of matched routes
*
* @example
* ```ts
* import { matchedRoutes } from 'hono/route'
*
* app.use('*', async function logger(c, next) {
*   await next()
*   matchedRoutes(c).forEach(({ handler, method, path }, i) => {
*     const name = handler.name || (handler.length < 2 ? '[handler]' : '[middleware]')
*     console.log(
*       method,
*       ' ',
*       path,
*       ' '.repeat(Math.max(10 - path.length, 0)),
*       name,
*       i === c.req.routeIndex ? '<- respond from here' : ''
*     )
*   })
* })
* ```
*/
const matchedRoutes = (c) => c.req[GET_MATCH_RESULT][0].map(([[, route]]) => route);
/**
* Get the route path registered within the handler
*
* @param {Context} c - The context object
* @param {number} index - The index of the route from which to retrieve the path, similar to Array.prototype.at(), where a negative number is the index counted from the end of the matching route. Defaults to the current route index.
* @returns The route path registered within the handler
*
* @example
* ```ts
* import { routePath } from 'hono/route'
*
* app.use('*', (c, next) => {
*   console.log(routePath(c)) // '*'
*   console.log(routePath(c, -1)) // '/posts/:id'
*   return next()
* })
*
* app.get('/posts/:id', (c) => {
*   return c.text(routePath(c)) // '/posts/:id'
* })
* ```
*/
const routePath = (c, index) => matchedRoutes(c).at(index ?? c.req.routeIndex)?.path ?? "";
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router.js
/**
* Array of supported HTTP methods.
*/
const METHODS = [
	"get",
	"post",
	"put",
	"delete",
	"options",
	"patch",
	"query"
];
/**
* Error message indicating that a route cannot be added because the matcher is already built.
*/
const MESSAGE_MATCHER_IS_ALREADY_BUILT = "Can not add a route since the matcher is already built.";
/**
* Error class representing an unsupported path error.
*/
var UnsupportedPathError = class extends Error {};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/utils/constants.js
/**
* Constant used to mark a composed handler.
*/
const COMPOSED_HANDLER = "__COMPOSED_HANDLER";
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/utils/mount.js
const countTrailingSlashes = (path) => {
	let index = path.length;
	while (index > 0 && path.charCodeAt(index - 1) === 47) index--;
	return path.length - index;
};
const getPathPrefixLength = (c, pathPrefix, routePath) => {
	if (!/[:*]/.test(pathPrefix)) return pathPrefix.length;
	const path = c.req.path;
	const matchResult = c.req[GET_MATCH_RESULT];
	const paramNames = /* @__PURE__ */ new Set();
	let length = 0;
	for (const part of splitRoutingPath(pathPrefix)) {
		if (part[0] === ":" && part.endsWith("}?")) throw new Error(`mount(): Optional regular expression parameters are not supported in "${routePath}".`);
		const pattern = getPattern(part);
		if (pattern && pattern !== "*") {
			const name = pattern[1];
			if (paramNames.has(name)) throw new Error(`mount(): Duplicate path parameter "${name}" in "${routePath}".`);
			paramNames.add(name);
		}
		if (pattern && pattern !== "*" && pattern[2] !== true) {
			const value = matchResult.length === 2 ? matchResult[1][matchResult[0][c.req.routeIndex][1][pattern[1]]] : matchResult[0][c.req.routeIndex][1][pattern[1]];
			length += value.length + 1;
		} else if (pattern || part.endsWith("*")) {
			const end = path.indexOf("/", length + 1);
			length = end === -1 ? path.length : end;
		} else length += part.length + 1;
	}
	return length;
};
const createMountedRequest = (c, pathPrefix, routePath) => {
	if (/[^/]\*$/.test(routePath)) throw new Error(`mount(): Wildcard must follow "/" in "${routePath}".`);
	const prefixLength = getPathPrefixLength(c, pathPrefix, routePath);
	const path = c.req.path.slice(prefixLength) || "/";
	if (prefixLength > c.req.path.length || path[0] !== "/" || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) throw new HTTPException(400, { message: "Invalid mounted path" });
	const rawUrl = c.req.raw.url;
	if (/^[^/?#]*\/\/[^/?#\\]*[?#\\]/.test(rawUrl)) throw new HTTPException(400, { message: "Invalid mounted path" });
	const rawPathEnd = rawUrl.search(/[?#]/);
	const rawTrailingSlashes = countTrailingSlashes(rawPathEnd === -1 ? rawUrl : rawUrl.slice(0, rawPathEnd));
	if (rawTrailingSlashes > 1 && countTrailingSlashes(c.req.path) === rawTrailingSlashes - 1) throw new HTTPException(400, { message: "Invalid mounted path" });
	const url = new URL(rawUrl);
	url.pathname = path.replace(/[\\\t\n\r]/g, encodeURIComponent);
	if (path.includes("%")) {
		let decoded;
		try {
			decoded = decodeURI(path);
		} catch {}
		if (decoded === void 0) {
			if (tryDecode(url.pathname, (value) => decodeURI(value.replace(/%25/g, "%2525"))) !== path) throw new HTTPException(400, { message: "Invalid mounted path" });
		}
	}
	return new Request(url, c.req.raw);
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/hono-base.js
/**
* @module
* This module is the base module for the Hono object.
*/
const notFoundHandler = (c) => {
	return c.text("404 Not Found", 404);
};
const errorHandler = (err, c) => {
	if ("getResponse" in err) {
		const res = err.getResponse();
		return c.newResponse(res.body, res);
	}
	console.error(err);
	return c.text("Internal Server Error", 500);
};
var Hono$1 = class Hono {
	get;
	post;
	put;
	delete;
	options;
	patch;
	query;
	all;
	on;
	use;
	router;
	getPath;
	_basePath = "/";
	#path = "/";
	routes = [];
	constructor(options = {}) {
		[...METHODS, "all"].forEach((method) => {
			this[method] = (args1, ...args) => {
				const methodName = method.toUpperCase();
				if (typeof args1 === "string") this.#path = args1;
				else this.#addRoute(methodName, this.#path, args1);
				args.forEach((handler) => {
					this.#addRoute(methodName, this.#path, handler);
				});
				return this;
			};
		});
		this.on = (method, path, ...handlers) => {
			for (const p of [path].flat()) {
				this.#path = p;
				for (const m of [method].flat()) {
					const methodName = m.toUpperCase();
					for (const handler of handlers) this.#addRoute(methodName, this.#path, handler);
				}
			}
			return this;
		};
		this.use = (arg1, ...handlers) => {
			if (typeof arg1 === "string") this.#path = arg1;
			else {
				this.#path = "*";
				handlers.unshift(arg1);
			}
			handlers.forEach((handler) => {
				this.#addRoute("ALL", this.#path, handler);
			});
			return this;
		};
		const { strict, ...optionsWithoutStrict } = options;
		Object.assign(this, optionsWithoutStrict);
		this.getPath = strict ?? true ? options.getPath ?? getPath : getPathNoStrict;
	}
	#clone() {
		const clone = new Hono({
			router: this.router,
			getPath: this.getPath
		});
		clone.errorHandler = this.errorHandler;
		clone.#notFoundHandler = this.#notFoundHandler;
		clone.routes = this.routes;
		return clone;
	}
	#notFoundHandler = notFoundHandler;
	errorHandler = errorHandler;
	/**
	* `.route()` allows grouping other Hono instance in routes.
	*
	* @see {@link https://hono.dev/docs/api/routing#grouping}
	*
	* @param {string} path - base Path
	* @param {Hono} app - other Hono instance
	* @returns {Hono} routed Hono instance
	*
	* @example
	* ```ts
	* const app = new Hono()
	* const app2 = new Hono()
	*
	* app2.get("/user", (c) => c.text("user"))
	* app.route("/api", app2) // GET /api/user
	* ```
	*/
	route(path, app) {
		const subApp = this.basePath(path);
		app.routes.map((r) => {
			let handler;
			if (app.errorHandler === errorHandler) handler = r.handler;
			else {
				handler = async (c, next) => (await compose([], app.errorHandler)(c, () => r.handler(c, next))).res;
				handler[COMPOSED_HANDLER] = r.handler;
			}
			subApp.#addRoute(r.method, r.path, handler, r.basePath);
		});
		return this;
	}
	/**
	* `.basePath()` allows base paths to be specified.
	*
	* @see {@link https://hono.dev/docs/api/routing#base-path}
	*
	* @param {string} path - base Path
	* @returns {Hono} changed Hono instance
	*
	* @example
	* ```ts
	* const api = new Hono().basePath('/api')
	* ```
	*/
	basePath(path) {
		const subApp = this.#clone();
		subApp._basePath = mergePath(this._basePath, path);
		return subApp;
	}
	/**
	* `.onError()` handles an error and returns a customized Response.
	*
	* @see {@link https://hono.dev/docs/api/hono#error-handling}
	*
	* @param {ErrorHandler} handler - request Handler for error
	* @returns {Hono} changed Hono instance
	*
	* @example
	* ```ts
	* app.onError((err, c) => {
	*   console.error(`${err}`)
	*   return c.text('Custom Error Message', 500)
	* })
	* ```
	*/
	onError = (handler) => {
		this.errorHandler = handler;
		return this;
	};
	/**
	* `.notFound()` allows you to customize a Not Found Response.
	*
	* @see {@link https://hono.dev/docs/api/hono#not-found}
	*
	* @param {NotFoundHandler} handler - request handler for not-found
	* @returns {Hono} changed Hono instance
	*
	* @example
	* ```ts
	* app.notFound((c) => {
	*   return c.text('Custom 404 Message', 404)
	* })
	* ```
	*/
	notFound = (handler) => {
		this.#notFoundHandler = handler;
		return this;
	};
	/**
	* `.mount()` allows you to mount applications built with other frameworks into your Hono application.
	*
	* @deprecated Use `mount()` from `hono/mount` instead. `.mount()` will be removed in v5.
	*
	* @see {@link https://hono.dev/docs/api/hono#mount}
	*
	* @param {string} path - base Path
	* @param {Function} applicationHandler - other Request Handler
	* @param {MountOptions} [options] - options of `.mount()`
	* @returns {Hono} mounted Hono instance
	* @throws {Error} If automatic request rewriting encounters duplicate path parameter names or an optional regular expression parameter.
	* @throws {HTTPException} With status 400 if automatic request rewriting cannot safely preserve the routed path.
	*
	* @example
	* ```ts
	* import { Router as IttyRouter } from 'itty-router'
	* import { Hono } from 'hono'
	* // Create itty-router application
	* const ittyRouter = IttyRouter()
	* // GET /itty-router/hello
	* ittyRouter.get('/hello', () => new Response('Hello from itty-router'))
	*
	* const app = new Hono()
	* app.mount('/itty-router', ittyRouter.handle)
	* ```
	*
	* @example
	* ```ts
	* const app = new Hono()
	* // Send the request to another application without modification.
	* app.mount('/app', anotherApp, {
	*   replaceRequest: (req) => req,
	* })
	* ```
	*/
	mount(path, applicationHandler, options) {
		let replaceRequest;
		let optionHandler;
		if (options) {
			if (typeof options === "function") optionHandler = options;
			else {
				optionHandler = options.optionHandler;
				if (options.replaceRequest === false) replaceRequest = (request) => request;
				else replaceRequest = options.replaceRequest;
			}
		}
		const getOptions = optionHandler ? (c) => {
			const options = optionHandler(c);
			return Array.isArray(options) ? options : [options];
		} : (c) => {
			let executionContext = void 0;
			try {
				executionContext = c.executionCtx;
			} catch {}
			return [c.env, executionContext];
		};
		const defaultReplaceRequest = (c) => {
			const mountedRoutePath = routePath(c);
			return createMountedRequest(c, mountedRoutePath.replace(/\/?\*$/, ""), mountedRoutePath);
		};
		const handler = async (c, next) => {
			const res = await applicationHandler(replaceRequest ? replaceRequest(c.req.raw) : defaultReplaceRequest(c), ...getOptions(c));
			if (res) return res;
			await next();
		};
		this.#addRoute("ALL", mergePath(path, "*"), handler);
		return this;
	}
	#addRoute(method, path, handler, baseRoutePath) {
		path = mergePath(this._basePath, path);
		const r = {
			basePath: baseRoutePath !== void 0 ? mergePath(this._basePath, baseRoutePath) : this._basePath,
			path,
			method,
			handler
		};
		this.router.add(method, path, [handler, r]);
		this.routes.push(r);
	}
	#handleError(err, c) {
		if (err instanceof Error) return this.errorHandler(err, c);
		throw err;
	}
	#dispatch(request, executionCtx, env, method) {
		if (method === "HEAD") return (async () => new Response(null, await this.#dispatch(request, executionCtx, env, "GET")))();
		const path = this.getPath(request, { env });
		const matchResult = this.router.match(method, path);
		const c = new Context(request, {
			path,
			matchResult,
			env,
			executionCtx,
			notFoundHandler: this.#notFoundHandler
		});
		if (matchResult[0].length === 1) {
			let res;
			try {
				res = matchResult[0][0][0][0](c, async () => {
					c.res = await this.#notFoundHandler(c);
				});
			} catch (err) {
				return this.#handleError(err, c);
			}
			return res instanceof Promise ? res.then((resolved) => resolved || (c.finalized ? c.res : this.#notFoundHandler(c))).catch((err) => this.#handleError(err, c)) : res ?? this.#notFoundHandler(c);
		}
		const composed = compose(matchResult[0], this.errorHandler, this.#notFoundHandler);
		return (async () => {
			try {
				const context = await composed(c);
				if (!context.finalized) throw new Error("Context is not finalized. Did you forget to return a Response object or `await next()`?");
				return context.res;
			} catch (err) {
				return this.#handleError(err, c);
			}
		})();
	}
	/**
	* `.fetch()` will be entry point of your app.
	*
	* @see {@link https://hono.dev/docs/api/hono#fetch}
	*
	* @param {Request} request - request Object of request
	* @param {Env} env - env Object
	* @param {ExecutionContext} executionCtx - context of execution
	* @returns {Response | Promise<Response>} response of request
	*
	*/
	fetch = (request, ...rest) => {
		return this.#dispatch(request, rest[1], rest[0], request.method);
	};
	/**
	* `.request()` is a useful method for testing.
	* You can pass a URL or pathname to send a GET request.
	* app will return a Response object.
	* ```ts
	* test('GET /hello is ok', async () => {
	*   const res = await app.request('/hello')
	*   expect(res.status).toBe(200)
	* })
	* ```
	* @see https://hono.dev/docs/api/hono#request
	*/
	request = (input, requestInit, Env, executionCtx) => {
		if (input instanceof Request) return this.fetch(requestInit ? new Request(input, requestInit) : input, Env, executionCtx);
		input = input.toString();
		return this.fetch(new Request(/^https?:\/\//.test(input) ? input : `http://localhost${mergePath("/", input)}`, requestInit), Env, executionCtx);
	};
	/**
	* `.fire()` automatically adds a global fetch event listener.
	* This can be useful for environments that adhere to the Service Worker API, such as non-ES module Cloudflare Workers.
	* @deprecated
	* Use `fire` from `hono/service-worker` instead.
	* ```ts
	* import { Hono } from 'hono'
	* import { fire } from 'hono/service-worker'
	*
	* const app = new Hono()
	* // ...
	* fire(app)
	* ```
	* @see https://hono.dev/docs/api/hono#fire
	* @see https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
	* @see https://developers.cloudflare.com/workers/reference/migrate-to-module-workers/
	*/
	fire = () => {
		addEventListener("fetch", (event) => {
			event.respondWith(this.#dispatch(event.request, event, void 0, event.request.method));
		});
	};
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/utils.js
const createNullObject = () => Object.create(null);
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/reg-exp-router/matcher.js
const emptyParam = [];
function match(method, path) {
	const matchers = this.buildAllMatchers();
	const match = ((method, path) => {
		const matcher = matchers[method] || matchers["ALL"];
		const staticMatch = matcher[2][path];
		if (staticMatch) return staticMatch;
		const match = path.match(matcher[0]);
		if (!match) return [[], emptyParam];
		const index = match.indexOf("", 1);
		return [matcher[1][index], match];
	});
	this.match = match;
	return match(method, path);
}
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/reg-exp-router/node.js
const LABEL_REG_EXP_STR = "[^/]+";
const ONLY_WILDCARD_REG_EXP_STR = "[^]*";
const TAIL_WILDCARD_REG_EXP_STR = "(?:|/[^]*)";
const PATH_ERROR = Symbol();
const regExpMetaChars = /* @__PURE__ */ new Set(".\\+*[^]$()");
/**
* Sort order:
* 1. literal
* 2. special pattern (e.g. :label{[0-9]+})
* 3. common label pattern (e.g. :label)
* 4. wildcard
*/
function compareKey(a, b) {
	if (a.length === 1) return b.length === 1 ? a < b ? -1 : 1 : -1;
	if (b.length === 1) return 1;
	if (a === "[^]*" || a === "(?:|/[^]*)") return b === "[^]*" ? -1 : 1;
	else if (b === "[^]*" || b === "(?:|/[^]*)") return -1;
	if (a === "[^/]+") return 1;
	else if (b === "[^/]+") return -1;
	return a.length === b.length ? a < b ? -1 : 1 : b.length - a.length;
}
var Node$1 = class Node {
	#index;
	#varIndex;
	#children = createNullObject();
	insert(tokens, index, paramMap, context, keys) {
		let node = this;
		for (let i = 0, len = tokens.length; i < len; i++) {
			const token = tokens[i];
			const pattern = token.length === 1 ? token === "*" ? i === len - 1 ? [
				"",
				"",
				ONLY_WILDCARD_REG_EXP_STR
			] : [
				"",
				"",
				LABEL_REG_EXP_STR
			] : null : token === "/*" ? [
				"",
				"",
				TAIL_WILDCARD_REG_EXP_STR
			] : token.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
			let nextNode;
			if (pattern) {
				const name = pattern[1];
				let regexpStr = pattern[2] || "[^/]+";
				if (name && pattern[2]) {
					if (new RegExp(regexpStr).test("")) throw PATH_ERROR;
					regexpStr = regexpStr.replace(/^\((?!\?:)(?=[^)]+\)$)/, "(?:");
					if (/\((?!\?:)/.test(regexpStr)) throw PATH_ERROR;
					if (regexpStr.length === 1 && regExpMetaChars.has(regexpStr)) throw PATH_ERROR;
				}
				keys.push(regexpStr);
				nextNode = node.#children[regexpStr];
				if (!nextNode) {
					if (regexpStr !== "[^]*" && regexpStr !== "(?:|/[^]*)") {
						for (const k in node.#children) if ((regexpStr.length > 1 || k.length > 1) && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
					}
					nextNode = node.#children[regexpStr] = new Node();
				}
				if (name !== "") {
					nextNode.#varIndex ??= context.varIndex++;
					paramMap.push([name, nextNode.#varIndex]);
				}
			} else {
				keys.push(token);
				nextNode = node.#children[token];
				if (!nextNode) {
					for (const k in node.#children) if (k.length > 1 && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
					nextNode = node.#children[token] = new Node();
				}
			}
			node = nextNode;
		}
		if (node.#index !== void 0) throw PATH_ERROR;
		node.#index = index;
	}
	buildRegExpStr() {
		const strList = Object.keys(this.#children).sort(compareKey).map((k) => {
			const c = this.#children[k];
			const childStr = c.buildRegExpStr();
			return childStr === "" ? "" : (typeof c.#varIndex === "number" ? `(${k})@${c.#varIndex}` : regExpMetaChars.has(k) ? `\\${k}` : k) + childStr;
		}).filter(Boolean);
		if (typeof this.#index === "number" && this.#index !== -1) strList.unshift(`#${this.#index}`);
		if (strList.length === 0) return "";
		if (strList.length === 1) return strList[0];
		return "(?:" + strList.join("|") + ")";
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/reg-exp-router/trie.js
var Trie = class {
	#context = { varIndex: 0 };
	#root = new Node$1();
	#index = 0;
	paths = createNullObject();
	insert(path, isStatic) {
		const keys = [];
		if (isStatic) {
			this.#root.insert(path.split(""), -1, [], this.#context, keys);
			this.paths[path] = [
				-1,
				[],
				keys
			];
			return;
		}
		const paramAssoc = [];
		const groups = [];
		let markedPath = path;
		for (let i = 0;;) {
			let replaced = false;
			markedPath = markedPath.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => {
				const mark = `@\\${i}`;
				groups[i] = [mark, m];
				i++;
				replaced = true;
				return mark;
			});
			if (!replaced) break;
		}
		/**
		*  - pattern (:label, :label{0-9]+}, ...)
		*  - /* wildcard
		*  - character
		*/
		const tokens = markedPath.match(/(?::[^\/]+)|(?:\/\*$)|./gs) || [];
		for (let i = groups.length - 1; i >= 0; i--) {
			const [mark] = groups[i];
			for (let j = tokens.length - 1; j >= 0; j--) if (tokens[j].indexOf(mark) !== -1) {
				tokens[j] = tokens[j].replace(mark, groups[i][1]);
				break;
			}
		}
		this.#root.insert(tokens, this.#index, paramAssoc, this.#context, keys);
		this.paths[path] = [
			this.#index++,
			paramAssoc,
			keys
		];
	}
	buildRegExp() {
		let regexp = this.#root.buildRegExpStr();
		if (regexp === "") return [
			/^$/,
			[],
			[]
		];
		let captureIndex = 0;
		const indexReplacementMap = [];
		const paramReplacementMap = [];
		regexp = regexp.replace(/#(\d+)|@(\d+)|\.\*\$/g, (_, handlerIndex, paramIndex) => {
			if (handlerIndex !== void 0) {
				indexReplacementMap[++captureIndex] = Number(handlerIndex);
				return "$()";
			}
			if (paramIndex !== void 0) {
				paramReplacementMap[Number(paramIndex)] = ++captureIndex;
				return "";
			}
			return "";
		});
		return [
			new RegExp(`^${regexp}`),
			indexReplacementMap,
			paramReplacementMap
		];
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/reg-exp-router/router.js
function endsWithWildcard(keys) {
	const tail = keys[keys.length - 1];
	return tail === "[^]*" || tail === "(?:|/[^]*)";
}
function covers(wildcard, target) {
	const last = wildcard.length - 1;
	for (let i = 0; i < last; i++) if (wildcard[i] !== target[i]) return false;
	return wildcard[last] === "[^]*" || target.length === last || target[last] === "/";
}
var RegExpRouter = class {
	name = "RegExpRouter";
	#handlers;
	#tries;
	constructor() {
		this.#handlers = { ["ALL"]: [] };
		this.#tries = { ["ALL"]: new Trie() };
	}
	#insertPath(method, path) {
		try {
			this.#tries[method].insert(path, !/\*|\/:/.test(path));
		} catch (e) {
			throw e === PATH_ERROR ? new UnsupportedPathError(path) : e;
		}
	}
	add(method, path, handler) {
		const handlers = this.#handlers;
		if (!handlers) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
		const tries = this.#tries;
		if (!handlers[method]) {
			tries[method] = new Trie();
			handlers[method] = [...handlers["ALL"]];
			for (const p in tries["ALL"].paths) this.#insertPath(method, p);
		}
		if (path === "/*") path = "*";
		const methods = method === "ALL" ? Object.keys(handlers) : [method];
		const paths = checkOptionalParameter(path) || [path];
		for (const path of paths) for (const m of methods) {
			if (!tries[m].paths[path]) this.#insertPath(m, path);
			handlers[m].push([handler, path]);
		}
	}
	match = match;
	buildAllMatchers() {
		const matchers = createNullObject();
		for (const method of Object.keys(this.#handlers)) matchers[method] = this.#buildMatcher(method);
		this.#handlers = this.#tries = void 0;
		return matchers;
	}
	#buildMatcher(method) {
		const handlers = this.#handlers[method];
		const trie = this.#tries[method];
		const staticMap = createNullObject();
		const handlerData = [];
		const [regexp, indexReplacementMap, paramReplacementMap] = trie.buildRegExp();
		const own = createNullObject();
		const entries = handlers.map(([h, p], i) => {
			(own[p] ??= []).push(i);
			return [h, trie.paths[p][1].reduceRight((map, [key, varIndex]) => {
				map[key] = paramReplacementMap[varIndex];
				return map;
			}, createNullObject())];
		});
		const wildcards = Object.keys(own).filter((p) => endsWithWildcard(trie.paths[p][2]));
		for (const path in trie.paths) {
			const [index, , keys] = trie.paths[path];
			const indexes = [...own[path]];
			for (const p of wildcards) if (p !== path && covers(trie.paths[p][2], keys)) indexes.push(...own[p]);
			const data = indexes.sort((a, b) => a - b).map((i) => entries[i]);
			if (index === -1) {
				const last = Math.max(-1, ...data.flatMap(([, map]) => Object.values(map)));
				staticMap[path] = [data, last === -1 ? emptyParam : path.match(regexp).slice(0, last + 1)];
			} else handlerData[index] = data;
		}
		return [
			regexp,
			indexReplacementMap.map((i) => handlerData[i]),
			staticMap
		];
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/smart-router/router.js
var SmartRouter = class {
	name = "SmartRouter";
	#routers = [];
	#routes = [];
	constructor(init) {
		this.#routers = init.routers;
	}
	add(method, path, handler) {
		if (!this.#routes) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
		this.#routes.push([
			method,
			path,
			handler
		]);
	}
	match(method, path) {
		if (!this.#routes) throw new Error("Fatal error");
		const routers = this.#routers;
		const routes = this.#routes;
		const len = routers.length;
		let i = 0;
		let res;
		for (; i < len; i++) {
			const router = routers[i];
			try {
				for (let i = 0, len = routes.length; i < len; i++) router.add(...routes[i]);
				res = router.match(method, path);
			} catch (e) {
				if (e instanceof UnsupportedPathError) continue;
				throw e;
			}
			this.match = router.match.bind(router);
			this.#routers = [router];
			this.#routes = void 0;
			break;
		}
		if (i === len) throw new Error("Fatal error");
		this.name = `SmartRouter + ${this.activeRouter.name}`;
		return res;
	}
	get activeRouter() {
		if (this.#routes || this.#routers.length !== 1) throw new Error("No active router has been determined yet.");
		return this.#routers[0];
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/trie-router/node.js
const emptyParams = createNullObject();
let order = 0;
var Node = class Node {
	#methods = [];
	#children = createNullObject();
	#patterns = [];
	#pattern;
	#params = emptyParams;
	insert(method, path, handler) {
		let curNode = this;
		const parts = splitRoutingPath(path);
		const possibleKeys = /* @__PURE__ */ new Set();
		let i = 0;
		for (const p of parts) {
			const nextP = parts[++i];
			const pattern = getPattern(p, nextP) || (nextP === void 0 && p && p.indexOf("*") === p.length - 1 ? p : null);
			const isParam = Array.isArray(pattern);
			const key = isParam ? pattern[0] : pattern || p;
			const child = curNode.#children[key] ||= new Node();
			if (pattern && !child.#pattern) {
				child.#pattern = pattern;
				curNode.#patterns.push(child);
			}
			curNode = child;
			if (isParam) possibleKeys.add(pattern[1]);
		}
		const methodMap = createNullObject();
		methodMap[method] = {
			handler,
			possibleKeys: [...possibleKeys],
			score: ++order
		};
		curNode.#methods.push(methodMap);
	}
	#pushHandlerSets(handlerSets, node, method, nodeParams, params) {
		for (let i = 0, len = node.#methods.length; i < len; i++) {
			const m = node.#methods[i];
			const handlerSet = m[method] || m["ALL"];
			if (handlerSet) {
				handlerSet.params = createNullObject();
				handlerSets.push(handlerSet);
				for (let i = 0, len = handlerSet.possibleKeys.length; i < len; i++) {
					const key = handlerSet.possibleKeys[i];
					handlerSet.params[key] = params?.[key] && !i ? params[key] : nodeParams[key] ?? params?.[key];
				}
			}
		}
	}
	search(method, path) {
		const handlerSets = [];
		this.#params = emptyParams;
		let curNodes = [this];
		const parts = splitPath(path);
		const curNodesQueue = [];
		const len = parts.length;
		let partOffsets = null;
		for (let i = 0; i < len; i++) {
			const part = parts[i];
			const isLast = i === len - 1;
			const tempNodes = [];
			for (let j = 0, len2 = curNodes.length; j < len2; j++) {
				const node = curNodes[j];
				const nextNode = node.#children[part];
				if (nextNode) {
					nextNode.#params = node.#params;
					if (isLast) {
						if (nextNode.#children["*"]) this.#pushHandlerSets(handlerSets, nextNode.#children["*"], method, node.#params);
						this.#pushHandlerSets(handlerSets, nextNode, method, node.#params);
					} else tempNodes.push(nextNode);
				}
				for (const child of node.#patterns) {
					const pattern = child.#pattern;
					const params = node.#params === emptyParams ? {} : { ...node.#params };
					if (typeof pattern === "string") {
						if (pattern === "*" || part.startsWith(pattern.slice(0, -1))) {
							this.#pushHandlerSets(handlerSets, child, method, node.#params);
							if (pattern === "*") {
								child.#params = params;
								tempNodes.push(child);
							}
						}
						continue;
					}
					const [, name, matcher] = pattern;
					if (!part && matcher === true) continue;
					if (matcher !== true) {
						if (!partOffsets) {
							partOffsets = [];
							let offset = path[0] === "/" ? 1 : 0;
							for (let p = 0; p < len; p++) {
								partOffsets[p] = offset;
								offset += parts[p].length + 1;
							}
						}
						const restPathString = path.slice(partOffsets[i]);
						const m = matcher.exec(restPathString);
						if (m) {
							if (!Object.hasOwn(params, name)) params[name] = m[0];
							this.#pushHandlerSets(handlerSets, child, method, node.#params, params);
							if (m[0].length === restPathString.length && child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, node.#params, params);
							for (const _ in child.#children) {
								child.#params = params;
								const componentCount = m[0].match(/\//g)?.length ?? 0;
								(curNodesQueue[componentCount] ||= []).push(child);
								break;
							}
							continue;
						}
					}
					if (matcher === true || matcher.test(part)) {
						if (!Object.hasOwn(params, name)) params[name] = part;
						if (isLast) {
							this.#pushHandlerSets(handlerSets, child, method, params, node.#params);
							if (child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, params, node.#params);
						} else {
							child.#params = params;
							tempNodes.push(child);
						}
					}
				}
			}
			const shifted = curNodesQueue.shift();
			curNodes = shifted ? tempNodes.concat(shifted) : tempNodes;
		}
		if (handlerSets[1]) handlerSets.sort((a, b) => {
			return a.score - b.score;
		});
		return [handlerSets.map(({ handler, params }) => [handler, params])];
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/router/trie-router/router.js
var TrieRouter = class {
	name = "TrieRouter";
	#node = new Node();
	add(method, path, handler) {
		for (const result of checkOptionalParameter(path) || [path]) this.#node.insert(method, result, handler);
	}
	match(method, path) {
		return this.#node.search(method, path);
	}
};
// ../../node_modules/.pnpm/hono@4.13.23/node_modules/hono/dist/hono.js
/**
* The Hono class extends the functionality of the HonoBase class.
* It sets up routing and allows for custom options to be passed.
*
* @template E - The environment type.
* @template S - The schema type.
* @template BasePath - The base path type.
*/
var Hono = class extends Hono$1 {
	/**
	* Creates an instance of the Hono class.
	*
	* @param options - Optional configuration options for the Hono instance.
	*/
	constructor(options = {}) {
		super(options);
		this.router = options.router ?? new SmartRouter({ routers: [new RegExpRouter(), new TrieRouter()] });
	}
};
// src/worker/auth.ts
var InvalidHandoff = class extends Error {};
var SignInUnavailable = class extends Error {};
// src/worker/posts.ts
const EXCERPT_LENGTH = 240;
const DETAILS_MAX = 5e3;
/** The list's short form of a post's details: its first paragraph, at most 240 characters. */
function excerpt(details) {
	const firstParagraph = details.split(/\n\s*\n/)[0]?.trim() ?? "";
	return firstParagraph.length > EXCERPT_LENGTH ? `${firstParagraph.slice(0, 239).trimEnd()}…` : firstParagraph;
}
const length = (text) => [...text].length;
/** A title is one line: runs of whitespace become one space. */
const normalizeTitle = (text) => text.replace(/\s+/g, " ").trim();
const normalizeDetails = (text) => text.replace(/\r\n?/g, "\n").trim();
const isStatus$1 = (value) => STATUSES.includes(value);
/** Validates and normalizes a new post: a one-line title of 1–120 characters, details up to 5,000. */
function parsePostInput(body) {
	const input = typeof body === "object" && body !== null ? body : {};
	const title = typeof input.title === "string" ? normalizeTitle(input.title) : "";
	const details = typeof input.details === "string" ? normalizeDetails(input.details) : "";
	const errors = [];
	if (!title) errors.push({
		field: "title",
		error: "required"
	});
	else if (length(title) > 120) errors.push({
		field: "title",
		error: "too_long",
		max: 120
	});
	if (length(details) > 5e3) errors.push({
		field: "details",
		error: "too_long",
		max: DETAILS_MAX
	});
	return errors.length ? {
		ok: false,
		errors
	} : {
		ok: true,
		value: {
			title,
			details
		}
	};
}
/**
* Validates an admin's change. Every field is optional, but at least one must be given. Title and
* details follow the same rules as a new post; status must be one of the five; hidden a boolean.
*/
function parseModerationInput(body) {
	const input = typeof body === "object" && body !== null ? body : {};
	const value = {};
	const errors = [];
	if ("status" in input) {
		if (isStatus$1(input.status)) value.status = input.status;
		else errors.push({
			field: "status",
			error: "invalid"
		});
	}
	if ("hidden" in input) {
		if (typeof input.hidden === "boolean") value.hidden = input.hidden;
		else errors.push({
			field: "hidden",
			error: "invalid"
		});
	}
	if ("title" in input) {
		const title = typeof input.title === "string" ? normalizeTitle(input.title) : "";
		if (!title) errors.push({
			field: "title",
			error: "required"
		});
		else if (length(title) > 120) errors.push({
			field: "title",
			error: "too_long",
			max: 120
		});
		else value.title = title;
	}
	if ("details" in input) {
		if (typeof input.details !== "string") errors.push({
			field: "details",
			error: "required"
		});
		else {
			const details = normalizeDetails(input.details);
			if (length(details) > 5e3) errors.push({
				field: "details",
				error: "too_long",
				max: DETAILS_MAX
			});
			else value.details = details;
		}
	}
	if (!errors.length && Object.keys(value).length === 0) errors.push({
		field: null,
		error: "empty"
	});
	return errors.length ? {
		ok: false,
		errors
	} : {
		ok: true,
		value
	};
}
// src/worker/d1/index.ts
/**
* The built-in database adapter: Cloudflare D1. Its schema lives in ./migrations (applied with
* `wrangler d1 migrations apply`); `posts.vote_count` is kept in step with `votes` by triggers, and
* `moderation_events` records who changed a post's status, visibility or text, and when.
*/
function d1Database(db) {
	return {
		listPosts: (query) => listPosts(db, query),
		getPost: (id, viewerId, options) => getPost(db, id, viewerId, options?.includeHidden ?? false),
		async moderatePost(id, actorId, change, now) {
			if (!await db.prepare("SELECT 1 AS ok FROM posts WHERE id = ?").bind(id).first()) return null;
			const event = (kind, status, differs, ...params) => db.prepare(`INSERT INTO moderation_events (post_id, actor_id, kind, status, created_at)
             SELECT id, ?, ?, ?, ? FROM posts WHERE id = ? AND (${differs})`).bind(actorId, kind, status, now, id, ...params);
			const statements = [];
			const sets = [];
			const setValues = [];
			const differs = [];
			const differValues = [];
			const field = (column, value) => {
				sets.push(`${column} = ?`);
				setValues.push(value);
				differs.push(`${column} <> ?`);
				differValues.push(value);
			};
			if (change.status !== void 0) {
				statements.push(event("status", change.status, "status <> ?", change.status));
				field("status", change.status);
			}
			if (change.hidden !== void 0) {
				const hidden = change.hidden ? 1 : 0;
				statements.push(event(change.hidden ? "hidden" : "unhidden", null, "hidden <> ?", hidden));
				field("hidden", hidden);
			}
			const edits = ["title", "details"].filter((key) => change[key] !== void 0);
			if (edits.length) {
				statements.push(event("edited", null, edits.map((key) => `${key} <> ?`).join(" OR "), ...edits.map((key) => change[key])));
				for (const key of edits) field(key, change[key]);
			}
			if (!sets.length) return getPost(db, id, actorId, true);
			statements.push(db.prepare(`UPDATE posts SET ${sets.join(", ")}, updated_at = CASE WHEN ${differs.join(" OR ")} THEN ? ELSE updated_at END
             WHERE id = ?`).bind(...setValues, ...differValues, now, id));
			await db.batch(statements);
			return getPost(db, id, actorId, true);
		},
		async upsertUser(user, now) {
			const row = await db.prepare(`INSERT INTO users (host_user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (host_user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at
           RETURNING id`).bind(user.hostUserId, user.displayName, now, now).first();
			if (!row) throw new Error("user upsert returned no row");
			return row.id;
		},
		async createPost(authorId, input, now) {
			const [inserted] = await db.batch([db.prepare("INSERT INTO posts (title, details, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(input.title, input.details, authorId, now, now), db.prepare("INSERT INTO votes (post_id, user_id, created_at) VALUES (last_insert_rowid(), ?, ?)").bind(authorId, now)]);
			const id = inserted?.results[0]?.id;
			if (id === void 0) throw new Error("post insert returned no row");
			const post = await getPost(db, id, authorId, false);
			if (!post) throw new Error("new post not found");
			return post;
		},
		async setVote(postId, userId, voted, now) {
			if (!await db.prepare("SELECT 1 AS ok FROM posts WHERE id = ? AND hidden = 0").bind(postId).first()) return null;
			const change = voted ? db.prepare("INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(postId, userId, now) : db.prepare("DELETE FROM votes WHERE post_id = ? AND user_id = ?").bind(postId, userId);
			const [, count] = await db.batch([change, db.prepare("SELECT vote_count FROM posts WHERE id = ?").bind(postId)]);
			return {
				voted,
				voteCount: count?.results[0]?.vote_count ?? 0
			};
		},
		async useHandoff(tokenId, expiresAt) {
			return (await db.prepare("INSERT INTO handoff_tokens (jti, expires_at) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(tokenId, expiresAt).run()).meta.changes === 1;
		},
		async createSession(session, now) {
			await db.prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(session.idHash, session.userId, now, session.expiresAt).run();
		},
		async findSession(idHash, now) {
			const row = await db.prepare(`SELECT s.user_id, s.expires_at, u.host_user_id, u.display_name
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id_hash = ? AND s.expires_at > ?`).bind(idHash, now).first();
			return row ? {
				userId: row.user_id,
				hostUserId: row.host_user_id,
				displayName: row.display_name,
				expiresAt: row.expires_at
			} : null;
		},
		async extendSession(idHash, expiresAt) {
			await db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").bind(expiresAt, idHash).run();
		},
		async deleteSession(idHash) {
			await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(idHash).run();
		},
		async countRequest(key, windowStart, expiresAt) {
			return (await db.prepare(`INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?, ?, 1, ?)
           ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
           RETURNING count`).bind(key, windowStart, expiresAt).first())?.count ?? 0;
		},
		async pruneExpired(now) {
			await db.batch([
				db.prepare("DELETE FROM handoff_tokens WHERE jti IN (SELECT jti FROM handoff_tokens WHERE expires_at < ? LIMIT 100)").bind(now),
				db.prepare("DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at < ? LIMIT 100)").bind(now),
				db.prepare("DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE expires_at < ? LIMIT 100)").bind(now)
			]);
		}
	};
}
/** Cursor: the last row's sort key and id, so pages stay stable as posts are added. */
function encodeCursor(sort, row) {
	return btoa(JSON.stringify([sort === "top" ? row.vote_count : row.created_at, row.id]));
}
function decodeCursor(cursor) {
	try {
		const value = JSON.parse(atob(cursor));
		if (Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger)) return value;
	} catch {}
	throw new InvalidCursor(cursor);
}
const iso = (ms) => new Date(ms).toISOString();
const toEvent = (row) => ({
	kind: row.kind,
	status: row.status,
	by: { displayName: row.display_name },
	at: iso(row.created_at)
});
const parseEvent = (json) => json ? toEvent(JSON.parse(json)) : null;
function summary(row) {
	return {
		id: row.id,
		title: row.title,
		excerpt: excerpt(row.details),
		status: row.status,
		voteCount: row.vote_count,
		author: { displayName: row.display_name },
		createdAt: iso(row.created_at),
		...row.voted === void 0 ? {} : { voted: row.voted === 1 },
		...row.hidden === void 0 ? {} : {
			hidden: row.hidden === 1,
			moderation: {
				status: parseEvent(row.last_status),
				visibility: parseEvent(row.last_visibility)
			}
		}
	};
}
const votedColumn = (viewerId) => viewerId === null ? "" : ", EXISTS (SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted";
const latestEvent = (kinds) => `(SELECT json_object('kind', e.kind, 'status', e.status, 'display_name', a.display_name, 'created_at', e.created_at)
    FROM moderation_events e JOIN users a ON a.id = e.actor_id
    WHERE e.post_id = p.id AND e.kind IN (${kinds}) ORDER BY e.id DESC LIMIT 1)`;
const moderationColumns = (moderation) => moderation ? `, p.hidden, ${latestEvent("'status'")} AS last_status, ${latestEvent("'hidden', 'unhidden'")} AS last_visibility` : "";
async function listPosts(db, query) {
	const { viewerId, limit } = query;
	const cursor = query.cursor === null ? null : decodeCursor(query.cursor);
	const key = query.sort === "top" ? "p.vote_count" : "p.created_at";
	const moderation = query.moderation ?? false;
	const where = [query.hidden ? "p.hidden = 1" : "p.hidden = 0"];
	const params = [];
	if (query.status) {
		where.push("p.status = ?");
		params.push(query.status);
	}
	if (cursor) {
		where.push(`(${key} < ? OR (${key} = ? AND p.id < ?))`);
		params.push(cursor[0], cursor[0], cursor[1]);
	}
	const list = db.prepare(`SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${votedColumn(viewerId)}${moderationColumns(moderation)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${key} DESC, p.id DESC
       LIMIT ?`).bind(...viewerId === null ? [] : [viewerId], ...params, limit + 1);
	const counts = db.prepare("SELECT hidden, status, COUNT(*) AS count FROM posts GROUP BY hidden, status");
	const [rows, countRows] = await db.batch([list, counts]);
	const posts = rows?.results ?? [];
	const page = posts.slice(0, limit);
	const last = page.at(-1);
	const tally = Object.fromEntries(STATUSES.map((s) => [s, 0]));
	let hidden = 0;
	for (const row of countRows?.results ?? []) if (row.hidden) hidden += row.count;
	else tally[row.status] = row.count;
	const all = Object.values(tally).reduce((sum, n) => sum + n, 0);
	return {
		posts: page.map(summary),
		nextCursor: posts.length > limit && last ? encodeCursor(query.sort, last) : null,
		counts: {
			all,
			...tally,
			...moderation ? { hidden } : {}
		}
	};
}
async function getPost(db, id, viewerId, includeHidden) {
	const select = db.prepare(`SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${votedColumn(viewerId)}${moderationColumns(includeHidden)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ?${includeHidden ? "" : " AND p.hidden = 0"}`).bind(...viewerId === null ? [] : [viewerId], id);
	if (!includeHidden) {
		const row = await select.first();
		return row ? detail(row) : null;
	}
	const [rows, events] = await db.batch([select, db.prepare(`SELECT e.kind, e.status, a.display_name, e.created_at
         FROM moderation_events e JOIN users a ON a.id = e.actor_id
         WHERE e.post_id = ? ORDER BY e.id DESC LIMIT 50`).bind(id)]);
	const row = rows?.results[0];
	if (!row) return null;
	return {
		...detail(row),
		history: (events?.results ?? []).map(toEvent)
	};
}
function detail(row) {
	const { excerpt: _excerpt, ...rest } = summary(row);
	return {
		...rest,
		details: row.details,
		updatedAt: iso(row.updated_at)
	};
}
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jws_verify.js
function prepareVerify(options) {
	return [options && validateAlgorithms("algorithms", options.algorithms), options?.crit];
}
function parseProtectedHeader(encodedProtectedHeader) {
	return encodedProtectedHeader === void 0 ? {} : parseJoseHeader(encodedProtectedHeader, JWSInvalid, "JWS Protected Header is invalid");
}
function encodeCompactUnencodedPayload(payload) {
	try {
		return encode(payload);
	} catch (cause) {
		throw new JWSInvalid("JWS Compact Serialization payload must use only ASCII characters", { cause });
	}
}
async function verifySignature(jws, shared, key, encodeUnencodedPayload, parsedProtected) {
	const { protected: encodedProtectedHeader, header, payload: inputPayload } = jws, protectedHeader = parsedProtected ?? parseProtectedHeader(encodedProtectedHeader);
	if (!isDisjoint(protectedHeader, header)) throw new JWSInvalid("JWS Protected and JWS Unprotected Header Parameter names must be disjoint");
	const joseHeader = {
		...protectedHeader,
		...header
	}, b64 = validateB64(protectedHeader, validateCrit(JWSInvalid, JWS_RECOGNIZED, shared[1], protectedHeader, joseHeader)), { alg } = joseHeader;
	if (typeof alg != "string" || !alg) throw new JWSInvalid("JWS \"alg\" (Algorithm) Header Parameter missing or invalid");
	if (shared[0] && !shared[0].has(alg)) throw new JOSEAlgNotAllowed("\"alg\" (Algorithm) Header Parameter value not allowed");
	if (b64) {
		if (typeof inputPayload != "string") throw new JWSInvalid("JWS Payload must be a string");
	} else if (typeof inputPayload != "string" && !(inputPayload instanceof Uint8Array)) throw new JWSInvalid("JWS Payload must be a string or an Uint8Array instance");
	const signingPayload = b64 || typeof inputPayload != "string" ? inputPayload : encodeUnencodedPayload(inputPayload);
	let resolvedKey = !1;
	typeof key == "function" && (key = await key(protectedHeader, jws), resolvedKey = !0);
	const entry = jwsAlgorithm(alg), signingInput = concat(encodedProtectedHeader !== void 0 ? encode(encodedProtectedHeader) : /* @__PURE__ */ new Uint8Array(), encode("."), typeof signingPayload == "string" ? shared[2] ??= encodeAsciiMember(signingPayload, "payload", JWSInvalid) : signingPayload), signature = decodeBase64url(jws.signature, "signature", JWSInvalid), verificationKey = await prepareKey(entry, key, "verify"), cryptoKey = await rawKey(verificationKey, entry.subtle, "verify");
	entry.minRsaBits && checkModulusLength(entry.alg, cryptoKey);
	let verified = !1;
	try {
		verified = await crypto.subtle.verify(entry.signing, cryptoKey, signature, signingInput);
	} catch (cause) {
		throw new JWSSignatureVerificationFailed(void 0, { cause });
	}
	if (!verified) throw new JWSSignatureVerificationFailed();
	const result = { payload: typeof signingPayload == "string" ? decodeBase64url(signingPayload, "payload", JWSInvalid) : signingPayload };
	return encodedProtectedHeader !== void 0 && (result.protectedHeader = protectedHeader), header !== void 0 && (result.unprotectedHeader = header), resolvedKey ? [{
		...result,
		key: verificationKey
	}, b64] : [result, b64];
}
async function verifyCompact(jws, shared, key) {
	if (jws instanceof Uint8Array && (jws = decoder.decode(jws)), typeof jws != "string") throw new JWSInvalid("Compact JWS must be a string or Uint8Array");
	const { 0: protectedHeader, 1: payload, 2: signature, length } = jws.split(".");
	if (length !== 3) throw new JWSInvalid("Invalid Compact JWS");
	return verifySignature({
		payload,
		protected: protectedHeader,
		signature
	}, shared, key, encodeCompactUnencodedPayload);
}
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/jwt/verify.js
async function jwtVerify(jwt, key, options) {
	const [verified, b64] = await verifyCompact(jwt, prepareVerify(options), key);
	if (!b64) throw new JWTInvalid("JWTs MUST NOT use unencoded payload");
	const payload = validateClaimsSet(verified.protectedHeader, verified.payload, options);
	return {
		...verified,
		payload
	};
}
// ../../node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/jwks/local.js
function isUsableJWK(jwk, entry, alg, kid) {
	const { kty, key_ops: keyOps, ext, kid: jwkKid, alg: jwkAlg, use, crv } = jwk;
	return (ext === void 0 || typeof ext == "boolean") && (keyOps === void 0 || Array.isArray(keyOps) && keyOps.every((operation, index) => typeof operation == "string" && keyOps.indexOf(operation) === index) && keyOps.includes("verify")) && entry.kty.includes(kty) && (kid === void 0 || typeof kid == "string" && kid === jwkKid) && (jwkAlg === void 0 ? kty !== "AKP" : alg === jwkAlg) && (use === void 0 || use === "sig") && (!entry.crv || crv === entry.crv);
}
async function importWithAlgCache(cache, jwk, entry) {
	const cached = cache.get(jwk) || cache.set(jwk, {}).get(jwk), { alg } = entry;
	if (cached[alg] === void 0) {
		const pending = jwkToKey(entry, jwk, !0).then((key) => {
			if (key.type !== "public") throw new JWKSInvalid("JSON Web Key Set members must be public keys");
			return cached[alg] = key, key;
		}).catch((error) => {
			throw cached[alg] === pending && delete cached[alg], error;
		});
		cached[alg] = pending;
	}
	return cached[alg];
}
function createLocalJWKSet(jwks) {
	let snapshot;
	try {
		snapshot = structuredClone(jwks);
	} catch (cause) {
		throw new JWKSInvalid("JSON Web Key Set malformed", { cause });
	}
	if (!isJwkSet(snapshot)) throw new JWKSInvalid("JSON Web Key Set malformed");
	const metadata = snapshot.keys.map((jwk) => {
		const normalized = snapshotJwk(jwk);
		return Array.isArray(normalized.key_ops) && (normalized.key_ops = [...normalized.key_ops]), normalized;
	}), cached = /* @__PURE__ */ new WeakMap();
	return Object.defineProperty(async (protectedHeader, token) => {
		const { alg, kid } = {
			...protectedHeader,
			...token?.header
		}, entry = typeof alg == "string" ? JWS[alg] : void 0;
		if (!entry || entry.secret) throw new JOSENotSupported("Unsupported \"alg\" value for a JSON Web Key Set");
		const candidates = snapshot.keys.filter((_, index) => isUsableJWK(metadata[index], entry, alg, kid)), { 0: jwk, length } = candidates;
		if (!length) throw new JWKSNoMatchingKey();
		if (length !== 1) {
			const error = new JWKSMultipleMatchingKeys();
			throw error[Symbol.asyncIterator] = async function* () {
				for (const jwk2 of candidates) try {
					yield await importWithAlgCache(cached, jwk2, entry);
				} catch {}
			}, error;
		}
		return importWithAlgCache(cached, jwk, entry);
	}, "jwks", { value: () => structuredClone(snapshot) });
}
// src/worker/jwks.ts
const SECOND = 1e3;
const FETCH_TIMEOUT = 3 * SECOND;
const DEFAULT_FRESH = 600 * SECOND;
const MIN_FRESH = 300 * SECOND;
const MAX_FRESH = 3600 * SECOND;
/** An unknown key ID refetches the set at most this often (key rotation). */
const FORCE_INTERVAL = 30 * SECOND;
/** When the host is unreachable, keys fetched within this long still verify tokens. */
const STALE_LIMIT = 86400 * SECOND;
const memory = /* @__PURE__ */ new Map();
const cacheKey = (url) => `https://cherami.internal/jwks?url=${encodeURIComponent(url)}`;
const cache = () => typeof caches === "undefined" ? null : caches.default;
function freshFor(cacheControl) {
	const maxAge = /max-age=(\d+)/.exec(cacheControl ?? "")?.[1];
	if (!maxAge) return DEFAULT_FRESH;
	return Math.min(MAX_FRESH, Math.max(MIN_FRESH, Number(maxAge) * SECOND));
}
function isKeySet(value) {
	return typeof value === "object" && value !== null && Array.isArray(value.keys) && value.keys.every((key) => typeof key === "object" && key !== null);
}
async function fromCacheApi(url, now) {
	const response = await cache()?.match(cacheKey(url));
	if (!response) return null;
	const fetchedAt = Number(response.headers.get("x-cherami-fetched-at"));
	const freshUntil = Number(response.headers.get("x-cherami-fresh-until"));
	const jwks = await response.json().catch(() => null);
	if (!isKeySet(jwks) || !(freshUntil > now)) return null;
	return {
		jwks,
		fetchedAt,
		freshUntil,
		forcedAt: 0
	};
}
async function fromHost(url, now) {
	const response = await fetch(url, {
		headers: { accept: "application/json" },
		signal: AbortSignal.timeout(FETCH_TIMEOUT)
	});
	if (!response.ok) throw new Error(`JWKS answered ${response.status}`);
	const jwks = await response.json();
	if (!isKeySet(jwks)) throw new Error("JWKS is not a key set");
	const fresh = freshFor(response.headers.get("cache-control"));
	const entry = {
		jwks,
		fetchedAt: now,
		freshUntil: now + fresh,
		forcedAt: 0
	};
	await cache()?.put(cacheKey(url), new Response(JSON.stringify(jwks), { headers: {
		"content-type": "application/json",
		"cache-control": `max-age=${Math.ceil(fresh / SECOND)}`,
		"x-cherami-fetched-at": String(now),
		"x-cherami-fresh-until": String(entry.freshUntil)
	} })).catch(() => void 0);
	return entry;
}
/**
* The host's key set. Cached for the response's max-age (clamped to 5–60 minutes, 10 by default).
* `force` refetches, for a token signed with a key ID the cache doesn't know (at most every 30s).
* If the host can't be reached, keys fetched in the last 24 hours keep working.
*/
async function getJwks(url, { force = false, now = Date.now() } = {}) {
	let entry = memory.get(url) ?? null;
	if (entry && !force && now < entry.freshUntil) return entry.jwks;
	if (entry && force && now - entry.forcedAt < FORCE_INTERVAL) return entry.jwks;
	if (!force && !entry) {
		entry = await fromCacheApi(url, now);
		if (entry) {
			memory.set(url, entry);
			return entry.jwks;
		}
	}
	try {
		const fetched = await fromHost(url, now);
		if (force) fetched.forcedAt = now;
		memory.set(url, fetched);
		return fetched.jwks;
	} catch (error) {
		if (entry && now - entry.fetchedAt < STALE_LIMIT) {
			if (force) entry.forcedAt = now;
			return entry.jwks;
		}
		throw new SignInUnavailable("The host's keys can't be fetched", { cause: error });
	}
}
/** Allowed clock difference between the host and the board, in seconds. */
const CLOCK_SKEW = 30;
const MAX_ID_LENGTH = 255;
const MAX_NAME_LENGTH = 80;
const codePoints = (text) => [...text];
/** Display names are stored as given, with whitespace collapsed, at most 80 characters. */
function normalizeDisplayName(name) {
	return codePoints(name.normalize("NFC").replace(/\s+/g, " ").trim()).slice(0, MAX_NAME_LENGTH).join("").trim();
}
const isId = (value) => typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
/**
* Verifies a handoff token minted by the host: signature against the host's JWKS with an allowed
* algorithm, audience = this board's origin, issuer when configured, unexpired, issued within the
* last two minutes, a lifetime of two minutes or less, and the claims the board needs, including
* `nonce`: the sign-in's state, which the board compares with the tab that started it. Only the
* host user ID and display name are read; any other claim is ignored and never stored.
* Single use of the jti is enforced by the board when it records the token.
*/
async function verifyHandoff(token, options) {
	const { origin, host } = options;
	const now = options.now ?? Date.now();
	const verify = async (force) => jwtVerify(token, createLocalJWKSet(await getJwks(host.jwksUrl, {
		force,
		now
	})), {
		audience: origin,
		algorithms: host.algorithms,
		clockTolerance: CLOCK_SKEW,
		maxTokenAge: 150,
		requiredClaims: [
			"sub",
			"exp",
			"iat",
			"jti",
			"nonce"
		],
		currentDate: new Date(now),
		...host.issuer ? { issuer: host.issuer } : {}
	});
	let payload;
	try {
		try {
			({payload} = await verify(false));
		} catch (error) {
			if (!(error instanceof JWKSNoMatchingKey)) throw error;
			({payload} = await verify(true));
		}
	} catch (error) {
		if (error instanceof SignInUnavailable) throw error;
		throw new InvalidHandoff(error instanceof Error ? error.message : "invalid token", { cause: error });
	}
	const { sub, jti, iat, exp, name, nonce } = payload;
	if (!isId(sub) || !isId(jti) || !isId(nonce)) throw new InvalidHandoff("sub, jti and nonce must be short strings");
	if (typeof iat !== "number" || typeof exp !== "number" || exp - iat > 120) throw new InvalidHandoff(`tokens may live at most 120 seconds`);
	const displayName = typeof name === "string" ? normalizeDisplayName(name) : "";
	if (!displayName) throw new InvalidHandoff("the token has no display name (name claim)");
	return {
		user: {
			hostUserId: sub,
			displayName
		},
		tokenId: jti,
		expiresAt: (exp + CLOCK_SKEW) * 1e3,
		state: nonce
	};
}
/**
* The built-in auth adapter: the host's server signs a short-lived JWT for a signed-in user, and
* the board verifies it against the host's published keys. Admins are listed by host user ID.
*/
function jwtAuth(options) {
	return {
		verifyHandoff: (token, now) => verifyHandoff(token, {
			...options,
			now
		}),
		isAdmin: (user) => options.host.adminUserIds.includes(user.hostUserId)
	};
}
// src/worker/board.ts
function defaultAuth(config) {
	return config.host && config.origin ? jwtAuth({
		origin: config.origin,
		host: config.host
	}) : null;
}
/**
* The one place a request's board is resolved: its settings, its adapters and its bindings.
* Nothing else reads `env`. Today a deploy serves one board: the config a host passes to
* `createWorker`, or in this repo's dev build the one bundled at build time. A hosted version
* could resolve the board from the request here without touching routes.
*/
function loadBoard(env, _request, adapters = {}, hostConfig) {
	const config = hostConfig ?? void 0;
	if (!config) throw new Error("cherami: no board config; pass your cherami.config to createWorker");
	return {
		config,
		db: adapters.database ? adapters.database(env, config) : d1Database(env.DB),
		auth: adapters.auth ? adapters.auth(env, config) : defaultAuth(config),
		assets: env.ASSETS
	};
}
// src/worker/html.ts
const escapeAttr = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
/** JSON that is safe inside a <script> element. */
const scriptJson = (value) => JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
/**
* Writes the board's brand into the app shell: title, favicon, colour scheme, the host theme and
* custom CSS (custom CSS last), and the public config the web app reads on start.
*/
function renderShell(response, config) {
	const title = [config.label, config.name].filter(Boolean).join(", ");
	const head = [
		config.favicon ? `<link rel="icon" href="${escapeAttr(config.favicon)}">` : "",
		config.theme ? `<link rel="stylesheet" href="${escapeAttr(config.theme)}">` : "",
		config.customCss ? `<link rel="stylesheet" href="${escapeAttr(config.customCss)}">` : "",
		`<script id="cherami-config" type="application/json">${scriptJson(publicConfig(config))}<\/script>`
	].join("");
	const rewritten = new HTMLRewriter().on("html", { element: (el) => void el.setAttribute("data-ca-scheme", config.colorScheme) }).on("title", { element: (el) => void el.setInnerContent(title) }).on("head", { element: (el) => void el.append(head, { html: true }) }).transform(response);
	const headers = new Headers(rewritten.headers);
	headers.set("cache-control", "no-cache");
	headers.delete("etag");
	headers.delete("last-modified");
	return new Response(rewritten.body, {
		status: rewritten.status,
		headers
	});
}
// src/worker/session.ts
const DAY$1 = 864e5;
/** `__Host-` pins the cookie to this exact host, over HTTPS, for every path. */
const SESSION_COOKIE = "__Host-cherami_session";
/** Sessions last 30 days and are renewed while in use, once less than half is left. */
const SESSION_TTL = 30 * DAY$1;
const RENEW_BELOW = SESSION_TTL / 2;
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sha256(text) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function readSessionToken(request) {
	const header = request.headers.get("cookie");
	if (!header) return null;
	for (const part of header.split(";")) {
		const [name, ...value] = part.trim().split("=");
		if (name === "__Host-cherami_session") return value.join("=") || null;
	}
	return null;
}
function sessionCookie(token, expiresAt, now = Date.now()) {
	const maxAge = Math.max(0, Math.floor((expiresAt - now) / 1e3));
	return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
const clearedSessionCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
/** Starts a session: an opaque random 256-bit value for the cookie, and only its hash stored. */
async function startSession(db, userId, now = Date.now()) {
	const token = base64url(crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32)));
	const expiresAt = now + SESSION_TTL;
	await db.createSession({
		idHash: await sha256(token),
		userId,
		expiresAt
	}, now);
	return {
		token,
		expiresAt
	};
}
/** The live session a cookie value names, renewed when past half its life. */
async function resumeSession(db, token, now = Date.now()) {
	if (!/^[\w-]{43}$/.test(token)) return null;
	const idHash = await sha256(token);
	const session = await db.findSession(idHash, now);
	if (!session) return null;
	let renewedUntil = null;
	if (session.expiresAt - now <= RENEW_BELOW) {
		renewedUntil = now + SESSION_TTL;
		await db.extendSession(idHash, renewedUntil);
	}
	return {
		...session,
		idHash,
		renewedUntil
	};
}
// src/worker/identity.ts
const ANONYMOUS = {
	viewer: { kind: "anonymous" },
	renewedCookie: null
};
async function getViewer(request, board, now = Date.now()) {
	const token = readSessionToken(request);
	if (!token || !board.auth) return ANONYMOUS;
	const session = await resumeSession(board.db, token, now);
	if (!session) return ANONYMOUS;
	const user = {
		hostUserId: session.hostUserId,
		displayName: session.displayName
	};
	return {
		viewer: {
			kind: "user",
			userId: session.userId,
			...user,
			admin: board.auth.isAdmin(user),
			sessionHash: session.idHash
		},
		renewedCookie: session.renewedUntil ? sessionCookie(token, session.renewedUntil, now) : null
	};
}
function can(viewer, action) {
	switch (action) {
		case "read": return true;
		case "post":
		case "vote": return viewer.kind === "user";
		case "admin": return viewer.kind === "user" && viewer.admin;
	}
}
/** What the browser may know about the viewer. */
const publicViewer = (viewer) => viewer.kind === "user" ? {
	displayName: viewer.displayName,
	admin: viewer.admin
} : null;
// src/worker/rate-limit.ts
const MINUTE = 6e4;
/**
* Per-subject limits. Each name lists fixed windows, shortest first; a request passes only if it is
* within every window. Posts and votes are limited per user; token exchanges per (hashed) IP address.
*/
const LIMITS = {
	post: [{
		window: 10 * MINUTE,
		max: 5
	}, {
		window: 864e5,
		max: 20
	}],
	vote: [{
		window: MINUTE,
		max: 60
	}],
	exchange: [{
		window: MINUTE,
		max: 20
	}]
};
/**
* Counts one request against a limit's windows, shortest first, and stops at the first window
* that is full. A refused request is never counted in the longer windows, so retrying after a
* 429 can't use up the daily allowance. Returns null when the request is allowed, or the seconds
* until the full window resets (for Retry-After).
*/
async function consume(db, name, subject, now = Date.now()) {
	for (const { window, max } of LIMITS[name]) {
		const start = Math.floor(now / window) * window;
		if (await db.countRequest(`${name}:${window}:${subject}`, start, start + window) > max) return Math.max(1, Math.ceil((start + window - now) / 1e3));
	}
	return null;
}
// src/worker/app.ts
const isSort = (value) => SORTS.includes(value);
const isStatus = (value) => STATUSES.includes(value);
/**
* The Worker's routes. A host can pass its own database or auth adapter, and its board config
* (see `loadBoard`; `createWorker` in ./factory.ts passes both).
*/
function createApp(adapters = {}, boardConfig) {
	const app = new Hono();
	const noStore = { "cache-control": "no-store" };
	const viewerId = (viewer) => viewer.kind === "user" ? viewer.userId : null;
	app.use(async (c, next) => {
		const board = loadBoard(c.env, c.req.raw, adapters, boardConfig);
		c.set("board", board);
		if (!c.req.path.startsWith("/api/")) {
			c.set("viewer", { kind: "anonymous" });
			return next();
		}
		const { viewer, renewedCookie } = await getViewer(c.req.raw, board);
		c.set("viewer", viewer);
		await next();
		if (renewedCookie && !c.res.headers.has("set-cookie")) c.res.headers.append("set-cookie", renewedCookie);
	});
	app.use("/api/*", async (c, next) => {
		if (!can(c.get("viewer"), "read")) return c.json({ error: "forbidden" }, 403);
		if (c.req.method !== "GET" && c.req.method !== "HEAD") {
			const origin = c.get("board").config.origin ?? new URL(c.req.url).origin;
			if (c.req.header("origin") !== origin) return c.json({ error: "forbidden" }, 403);
			const type = c.req.header("content-type") ?? "";
			if ((c.req.method === "POST" || c.req.method === "PATCH") && !type.startsWith("application/json")) return c.json({ error: "send JSON" }, 415);
		}
		await next();
	});
	/** Answers 401 or 403 when the viewer may not, or null when they may. */
	function denied(c, action) {
		const viewer = c.get("viewer");
		if (can(viewer, action)) return null;
		return viewer.kind === "user" ? c.json({ error: "forbidden" }, 403, noStore) : c.json({ error: "sign_in_required" }, 401, noStore);
	}
	async function limited(c, name, subject) {
		const retryAfter = await consume(c.get("board").db, name, subject);
		if (retryAfter === null) return null;
		return c.json({
			error: "rate_limited",
			retryAfter
		}, 429, {
			...noStore,
			"retry-after": String(retryAfter)
		});
	}
	/**
	* Deletes a bounded batch of expired rows after a write, without delaying the response. Every
	* write adds at most a couple of rows, so pruning on each one keeps the tables bounded.
	*/
	function pruneAfterWrite(c) {
		const pruning = c.get("board").db.pruneExpired(Date.now()).catch((error) => {
			console.error("cherami: pruning expired rows failed", error);
		});
		try {
			c.executionCtx.waitUntil(pruning);
		} catch {}
	}
	async function readJson(c) {
		try {
			return await c.req.json();
		} catch {
			return;
		}
	}
	app.get("/api/session", (c) => c.json({ viewer: publicViewer(c.get("viewer")) }, 200, noStore));
	app.post("/api/session", async (c) => {
		const { db, auth } = c.get("board");
		if (!auth) return c.json({ error: "sign_in_not_configured" }, 404, noStore);
		const body = await readJson(c);
		const token = body?.token;
		const state = body?.state;
		if (typeof token !== "string" || token.length === 0 || token.length > 8192) return c.json({ error: "token required" }, 400, noStore);
		if (typeof state !== "string" || state.length === 0 || state.length > 255) return c.json({ error: "state required" }, 400, noStore);
		const tooMany = await limited(c, "exchange", await sha256(`cherami ${c.req.header("cf-connecting-ip") ?? "unknown"}`));
		if (tooMany) return tooMany;
		const now = Date.now();
		let handoff;
		try {
			handoff = await auth.verifyHandoff(token, now);
		} catch (error) {
			if (error instanceof SignInUnavailable) {
				console.error("cherami: sign-in unavailable", error.cause);
				return c.json({ error: "sign_in_unavailable" }, 503, noStore);
			}
			if (error instanceof InvalidHandoff) {
				console.warn("cherami: rejected handoff token:", error.message);
				return c.json({ error: "sign_in_again" }, 401, noStore);
			}
			throw error;
		}
		if (handoff.state !== state) {
			console.warn("cherami: rejected handoff token: it answers a different sign-in");
			return c.json({ error: "sign_in_again" }, 401, noStore);
		}
		if (!await db.useHandoff(handoff.tokenId, handoff.expiresAt)) {
			console.warn("cherami: rejected handoff token: already used");
			return c.json({ error: "sign_in_again" }, 401, noStore);
		}
		const userId = await db.upsertUser(handoff.user, now);
		const previous = readSessionToken(c.req.raw);
		if (previous) await db.deleteSession(await sha256(previous));
		const session = await startSession(db, userId, now);
		pruneAfterWrite(c);
		return c.json({ viewer: {
			displayName: handoff.user.displayName,
			admin: auth.isAdmin(handoff.user)
		} }, 200, {
			...noStore,
			"set-cookie": sessionCookie(session.token, session.expiresAt, now)
		});
	});
	app.delete("/api/session", async (c) => {
		const viewer = c.get("viewer");
		if (viewer.kind === "user") await c.get("board").db.deleteSession(viewer.sessionHash);
		return c.json({ viewer: null }, 200, {
			...noStore,
			"set-cookie": clearedSessionCookie()
		});
	});
	app.get("/api/posts", async (c) => {
		const sort = c.req.query("sort") ?? "top";
		const status = c.req.query("status") ?? "all";
		const cursorParam = c.req.query("cursor");
		const hidden = c.req.query("hidden");
		if (!isSort(sort)) return c.json({ error: "sort must be top or new" }, 400);
		if (status !== "all" && !isStatus(status)) return c.json({ error: "unknown status" }, 400);
		if (hidden !== void 0 && hidden !== "true") return c.json({ error: "hidden must be true" }, 400);
		if (hidden) {
			const refused = denied(c, "admin");
			if (refused) return refused;
		}
		try {
			const page = await c.get("board").db.listPosts({
				sort,
				status: status === "all" ? null : status,
				cursor: cursorParam ?? null,
				limit: 50,
				viewerId: viewerId(c.get("viewer")),
				hidden: Boolean(hidden),
				moderation: can(c.get("viewer"), "admin")
			});
			return c.json(page, 200, noStore);
		} catch (error) {
			if (error instanceof InvalidCursor) return c.json({ error: "invalid cursor" }, 400);
			throw error;
		}
	});
	app.post("/api/posts", async (c) => {
		const refused = denied(c, "post");
		if (refused) return refused;
		const viewer = c.get("viewer");
		if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
		const input = parsePostInput(await readJson(c));
		if (!input.ok) return c.json({
			error: "invalid",
			fields: input.errors
		}, 400, noStore);
		const tooMany = await limited(c, "post", String(viewer.userId));
		if (tooMany) return tooMany;
		const post = await c.get("board").db.createPost(viewer.userId, input.value, Date.now());
		pruneAfterWrite(c);
		return c.json({ post }, 201, noStore);
	});
	const postId = (value) => {
		const id = Number(value);
		return Number.isSafeInteger(id) && id > 0 ? id : null;
	};
	app.get("/api/posts/:id", async (c) => {
		const id = postId(c.req.param("id"));
		if (!id) return c.json({ error: "not found" }, 404);
		const viewer = c.get("viewer");
		const post = await c.get("board").db.getPost(id, viewerId(viewer), { includeHidden: can(viewer, "admin") });
		if (!post) return c.json({ error: "not found" }, 404);
		return c.json({ post }, 200, noStore);
	});
	app.patch("/api/posts/:id", async (c) => {
		const refused = denied(c, "admin");
		if (refused) return refused;
		const viewer = c.get("viewer");
		if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
		const id = postId(c.req.param("id"));
		if (!id) return c.json({ error: "not found" }, 404, noStore);
		const input = parseModerationInput(await readJson(c));
		if (!input.ok) return c.json({
			error: "invalid",
			fields: input.errors
		}, 400, noStore);
		const post = await c.get("board").db.moderatePost(id, viewer.userId, input.value, Date.now());
		if (!post) return c.json({ error: "not found" }, 404, noStore);
		return c.json({ post }, 200, noStore);
	});
	for (const method of ["put", "delete"]) app[method]("/api/posts/:id/vote", async (c) => {
		const refused = denied(c, "vote");
		if (refused) return refused;
		const viewer = c.get("viewer");
		if (viewer.kind !== "user") return c.json({ error: "sign_in_required" }, 401, noStore);
		const id = postId(c.req.param("id"));
		if (!id) return c.json({ error: "not found" }, 404, noStore);
		const tooMany = await limited(c, "vote", String(viewer.userId));
		if (tooMany) return tooMany;
		const result = await c.get("board").db.setVote(id, viewer.userId, method === "put", Date.now());
		if (!result) return c.json({ error: "not found" }, 404, noStore);
		pruneAfterWrite(c);
		return c.json(result, 200, noStore);
	});
	app.all("/api/*", (c) => c.json({ error: "not found" }, 404));
	app.all("*", async (c) => {
		const { assets, config } = c.get("board");
		let request = c.req.raw;
		if (c.req.header("accept")?.includes("text/html")) {
			const headers = new Headers(request.headers);
			headers.delete("if-none-match");
			headers.delete("if-modified-since");
			request = new Request(request, { headers });
		}
		const response = await assets.fetch(request);
		if (!response.headers.get("content-type")?.includes("text/html")) return response;
		return renderShell(response, config);
	});
	return app;
}
createApp();
// src/worker/factory.ts
/**
* A host's board Worker: `export default createWorker(config)` in the host's Worker entry.
* The config is the host's `cherami.config.ts`, checked once when the Worker starts. Local brand
* files are served from /brand/, where `cherami build` copies them beside the prebuilt UI.
* Pass `adapters` to replace the built-in D1 database or signed-token sign-in.
*/
function createWorker(config, adapters = {}) {
	const app = createApp(adapters, resolveConfig(config, brandUrl));
	return { fetch: (request, env, ctx) => app.fetch(request, env, ctx) };
}
export { InvalidCursor, InvalidHandoff, SignInUnavailable, createWorker, d1Database, jwtAuth };
