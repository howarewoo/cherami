// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// A local stand-in for an S3-compatible bucket, on a free port: just the three requests the S3
// adapter makes (PutObject, GetObject, DeleteObjects), with S3's rules for each that the adapter
// depends on. It checks every request is signed for the right key, region and service, and that
// DeleteObjects carries a correct Content-MD5 and at most 1,000 keys. No cloud service is called.
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export const S3_KEYS = { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" };
export const S3_REGION = "auto";
export const S3_BUCKET = "my-board-images";

export interface S3Request {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  /** For DeleteObjects: the keys it named. */
  keys?: string[];
}

export async function startS3StandIn() {
  const objects = new Map<string, { bytes: Buffer; contentType: string }>();
  const requests: S3Request[] = [];
  /** Keys whose deletion fails, reported in DeleteObjects' result as S3 does. */
  const undeletable = new Set<string>();
  /** Off: downloads are sent in chunks, without a Content-Length, as a proxy in front might. */
  const options = { sendLength: true };

  const server = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(incoming.url ?? "/", "http://stand-in");
    const reply = (status: number, xml = "", headers: Record<string, string> = {}) => {
      outgoing.writeHead(status, { "content-type": "application/xml", ...headers });
      outgoing.end(xml);
    };
    const error = (status: number, code: string) => reply(status, `<Error><Code>${code}</Code></Error>`);
    const record: S3Request = { method: incoming.method ?? "", path: url.pathname, headers: incoming.headers };
    requests.push(record);

    const auth = incoming.headers.authorization ?? "";
    const scope = new RegExp(
      `^AWS4-HMAC-SHA256 Credential=${S3_KEYS.accessKeyId}/\\d{8}/${S3_REGION}/s3/aws4_request,`,
    );
    if (!scope.test(auth) || !incoming.headers["x-amz-date"]) return error(403, "SignatureDoesNotMatch");
    const [, bucket, ...rest] = url.pathname.split("/");
    if (bucket !== S3_BUCKET) return error(404, "NoSuchBucket");
    const key = decodeURIComponent(rest.join("/"));

    if (incoming.method === "PUT" && key) {
      objects.set(key, { bytes: body, contentType: incoming.headers["content-type"] ?? "binary/octet-stream" });
      return reply(200);
    }
    if (incoming.method === "GET" && key) {
      const object = objects.get(key);
      if (!object) return error(404, "NoSuchKey");
      if (!options.sendLength) {
        outgoing.writeHead(200, { "content-type": object.contentType });
        outgoing.write(object.bytes);
        return outgoing.end();
      }
      outgoing.writeHead(200, {
        "content-type": object.contentType,
        "content-length": String(object.bytes.length),
      });
      return outgoing.end(object.bytes);
    }
    if (incoming.method === "POST" && !key && url.search === "?delete") {
      const md5 = createHash("md5").update(body).digest("base64");
      if (incoming.headers["content-md5"] !== md5) return error(400, "InvalidDigest");
      const keys = [...body.toString().matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) =>
        m[1]!.replace(/&#(\d+);/g, (_: string, code: string) => String.fromCharCode(Number(code))),
      );
      record.keys = keys;
      if (keys.length === 0 || keys.length > 1000) return error(400, "MalformedXML");
      const failed = keys.filter((k) => undeletable.has(k));
      for (const k of keys) if (!undeletable.has(k)) objects.delete(k);
      const errors = failed.map((k) => `<Error><Key>${k}</Key><Code>AccessDenied</Code></Error>`).join("");
      return reply(200, `<DeleteResult>${errors}</DeleteResult>`);
    }
    return error(400, "NotImplemented");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    objects,
    requests,
    undeletable,
    options,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
