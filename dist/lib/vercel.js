import { ipAddress, waitUntil } from "@vercel/functions";
import { fileURLToPath } from "node:url";
import { t as nodeAssets } from "./assets-MgMuy3ux.js";
import { r as configLocation } from "./resolve-B2ynTDfU.js";
import { t as createHandler } from "./handler-BgkyVRyC.js";
// src/vercel/index.ts
/**
* The board as a Vercel Function. Requests are answered at the configured `url`'s origin, so cookies,
* sign-in and links are right on every deployment URL. The client's address comes from Vercel's
* forwarded header, for the per-address rate limits. Pruning after writes runs through Vercel's
* `waitUntil`; a failure is logged and never fails a request.
*/
function createFunction(options) {
	const { config } = options;
	const handler = createHandler(config, {
		database: options.database,
		...options.auth !== void 0 ? { auth: options.auth } : {},
		storage: options.storage ?? null,
		secret: options.secret ?? (process.env.CHERAMI_SECRET || void 0),
		assets: nodeAssets(options.client ?? fileURLToPath(new URL("../client", import.meta.url)))
	});
	const origin = configLocation(config)?.origin;
	return { fetch(request) {
		const url = new URL(request.url);
		const publicUrl = origin ? `${origin}${url.pathname}${url.search}` : url.href;
		return handler(new Request(publicUrl, request), {
			waitUntil,
			clientIp: ipAddress(request) ?? null
		});
	} };
}
export { createFunction };
