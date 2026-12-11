// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// A stand-in for @vercel/blob's put, get and del on a private store, for vi.mock: the files live in
// memory, and each call is recorded. It keeps the rules of the real store that the adapter depends
// on: a private store refuses public access, a file isn't replaced without allowOverwrite, a missing
// file reads as null and deletes without an error, and one delete names at most 1,000 files.
import type * as Blob from "@vercel/blob";

export const files = new Map<string, { bytes: Uint8Array; contentType: string }>();
export const calls: { name: "put" | "get" | "del"; target: string | string[]; options: unknown }[] = [];
/**
 * Off: downloads come without a Content-Length, as a chunked or compressed response would. The real
 * SDK then reports the blob's size as 0, and so does this stand-in.
 */
export const standIn = { sendLength: true };

const refuse = (message: string) => Promise.reject(new Error(`Vercel Blob: ${message}`));

export const put = (async (pathname: string, body: unknown, options: Blob.PutCommandOptions) => {
  calls.push({ name: "put", target: pathname, options });
  if (options.access !== "private") return refuse("this store is private");
  if (options.addRandomSuffix !== false && options.addRandomSuffix !== undefined) return refuse("unexpected suffix");
  if (files.has(pathname) && !options.allowOverwrite) return refuse("this blob already exists");
  if (!(body instanceof globalThis.Blob)) return refuse("unexpected body");
  files.set(pathname, { bytes: new Uint8Array(await body.arrayBuffer()), contentType: options.contentType ?? "" });
  return { pathname, url: `https://store.private.blob.vercel-storage.com/${pathname}` };
}) as unknown as typeof Blob.put;

export const get = (async (pathname: string, options: Blob.GetCommandOptions) => {
  calls.push({ name: "get", target: pathname, options });
  if (options.access !== "private") return refuse("this store is private");
  const file = files.get(pathname);
  if (!file) return null;
  const length = standIn.sendLength ? String(file.bytes.length) : null;
  return {
    statusCode: 200,
    stream: new Response(file.bytes as Uint8Array<ArrayBuffer>).body!,
    headers: new Headers(length ? { "content-length": length } : {}),
    blob: { pathname, contentType: file.contentType, size: Number(length ?? 0) },
  };
}) as unknown as typeof Blob.get;

export const del = (async (targets: string[] | string, options?: Blob.DeleteCommandOptions) => {
  calls.push({ name: "del", target: targets, options });
  const list = Array.isArray(targets) ? targets : [targets];
  if (list.length > 1000) return refuse("at most 1,000 blobs a request");
  for (const pathname of list) files.delete(pathname);
}) as typeof Blob.del;
