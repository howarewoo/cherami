import { del, get, put } from "@vercel/blob";
import { t as knownLength } from "./storage-DmpbnyP2.js";
// src/worker/vercel-blob.ts
/** Vercel Blob deletes at most 1,000 files a request. */
const DELETE_BATCH = 1e3;
/**
* File storage in a private Vercel Blob store. Files are stored and read as private, so none has a
* public URL: the board serves every file itself. Reads go through Vercel's cache in front of the
* store; the board never replaces a file or reads one it deleted, so a cached copy is never stale.
*/
function vercelBlobStorage(options = {}) {
	const auth = options.token ? { token: options.token } : {};
	return {
		async put(key, body, { contentType }) {
			await put(key, new Blob([body]), {
				access: "private",
				contentType,
				addRandomSuffix: false,
				allowOverwrite: true,
				...auth
			});
		},
		async get(key) {
			const result = await get(key, {
				access: "private",
				...auth
			});
			if (result?.statusCode !== 200) return null;
			const size = knownLength(result.headers.get("content-length"));
			return {
				body: result.stream,
				size,
				contentType: result.blob.contentType
			};
		},
		async delete(keys) {
			for (let i = 0; i < keys.length; i += DELETE_BATCH) await del(keys.slice(i, i + DELETE_BATCH), auth);
		}
	};
}
export { vercelBlobStorage };
