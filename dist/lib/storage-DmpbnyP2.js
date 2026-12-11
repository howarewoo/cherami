// src/worker/storage.ts
/** A Content-Length header's byte count, or null when it's missing or not a byte count. */
function knownLength(header) {
	return header !== null && /^\d+$/.test(header.trim()) ? Number(header) : null;
}
/** The built-in file storage: a Cloudflare R2 bucket binding. */
function r2Storage(bucket) {
	return {
		async put(key, body, { contentType }) {
			await bucket.put(key, body, { httpMetadata: { contentType } });
		},
		async get(key) {
			const object = await bucket.get(key);
			if (!object) return null;
			return {
				body: object.body,
				size: object.size,
				contentType: object.httpMetadata?.contentType ?? null
			};
		},
		async delete(keys) {
			for (let i = 0; i < keys.length; i += 1e3) await bucket.delete(keys.slice(i, i + 1e3));
		}
	};
}
export { r2Storage as n, knownLength as t };
