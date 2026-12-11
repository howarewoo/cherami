import { AwsClient } from "aws4fetch";
import { t as knownLength } from "./storage-DmpbnyP2.js";
// src/worker/s3.ts
/** S3's DeleteObjects takes at most 1,000 keys a request. */
const DELETE_BATCH = 1e3;
/**
* File storage in an S3-compatible bucket, addressed path-style (`<endpoint>/<bucket>/<key>`).
* Files are written without an ACL, so they stay as private as the bucket.
*/
function s3Storage(options) {
	const client = new AwsClient({
		accessKeyId: options.accessKeyId,
		secretAccessKey: options.secretAccessKey,
		service: "s3",
		region: options.region,
		retries: 2
	});
	const bucketUrl = `${options.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(options.bucket)}`;
	const fileUrl = (key) => `${bucketUrl}/${encodeURIComponent(key)}`;
	return {
		async put(key, body, { contentType }) {
			await check(await client.fetch(fileUrl(key), {
				method: "PUT",
				headers: { "content-type": contentType },
				body
			}), `storing ${key}`);
		},
		async get(key) {
			const response = await client.fetch(fileUrl(key));
			if (!response.ok) {
				const text = await response.text();
				if (response.status === 404 && errorCode(text) !== "NoSuchBucket") return null;
				throw failure(response.status, text, `reading ${key}`);
			}
			return {
				body: response.body,
				size: knownLength(response.headers.get("content-length")),
				contentType: response.headers.get("content-type")
			};
		},
		async delete(keys) {
			for (let i = 0; i < keys.length; i += DELETE_BATCH) {
				const objects = keys.slice(i, i + DELETE_BATCH).map((key) => `<Object><Key>${escapeXml(key)}</Key></Object>`);
				const body = new TextEncoder().encode(`<Delete><Quiet>true</Quiet>${objects.join("")}</Delete>`);
				const response = await client.fetch(`${bucketUrl}?delete`, {
					method: "POST",
					headers: {
						"content-type": "application/xml",
						"content-md5": md5Base64(body)
					},
					body
				});
				const failed = errorCode(await check(response, "deleting files"));
				if (failed) throw new Error(`cherami: the S3 bucket didn't delete every file: ${failed}`);
			}
		}
	};
}
/** The response's text, or throws with S3's error code when it isn't a success. */
async function check(response, doing) {
	const text = await response.text();
	if (!response.ok) throw failure(response.status, text, doing);
	return text;
}
function failure(status, xml, doing) {
	const code = errorCode(xml);
	return /* @__PURE__ */ new Error(`cherami: the S3 bucket answered ${status}${code ? ` ${code}` : ""} when ${doing}`);
}
const errorCode = (xml) => /<Error>[\s\S]*?<Code>([^<]*)<\/Code>/.exec(xml)?.[1] ?? null;
const escapeXml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** MD5 as base64, for Content-MD5 (an integrity check, not security). Web Crypto has no MD5. */
function md5Base64(data) {
	const blocks = (data.length + 8 >>> 6) + 1;
	const padded = new Uint8Array(blocks * 64);
	padded.set(data);
	padded[data.length] = 128;
	const view = new DataView(padded.buffer);
	view.setUint32(padded.length - 8, data.length * 8 >>> 0, true);
	view.setUint32(padded.length - 4, Math.floor(data.length / 2 ** 29), true);
	const state = [
		0x67452301,
		0xefcdab89,
		0x98badcfe,
		271733878
	];
	for (let offset = 0; offset < padded.length; offset += 64) {
		let [a, b, c, d] = state;
		for (let i = 0; i < 64; i++) {
			const round = i >> 4;
			const [f, g] = round === 0 ? [b & c | ~b & d, i] : round === 1 ? [d & b | ~d & c, (5 * i + 1) % 16] : round === 2 ? [b ^ c ^ d, (3 * i + 5) % 16] : [c ^ (b | ~d), 7 * i % 16];
			const sum = a + f + MD5_K[i] + view.getUint32(offset + g * 4, true) | 0;
			const shift = MD5_S[round * 4 + i % 4];
			[a, d, c] = [
				d,
				c,
				b
			];
			b = b + (sum << shift | sum >>> 32 - shift) | 0;
		}
		state[0] = state[0] + a | 0;
		state[1] = state[1] + b | 0;
		state[2] = state[2] + c | 0;
		state[3] = state[3] + d | 0;
	}
	const digest = /* @__PURE__ */ new DataView(/* @__PURE__ */ new ArrayBuffer(16));
	state.forEach((word, i) => digest.setUint32(i * 4, word, true));
	return btoa(String.fromCharCode(...new Uint8Array(digest.buffer)));
}
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);
const MD5_S = [
	7,
	12,
	17,
	22,
	5,
	9,
	14,
	20,
	4,
	11,
	16,
	23,
	6,
	10,
	15,
	21
];
export { s3Storage };
