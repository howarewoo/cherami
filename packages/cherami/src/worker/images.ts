// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * Checking an uploaded image from its bytes alone: its type (JPEG, PNG, WebP or GIF, never SVG or
 * anything else), its size in pixels, and a copy without the metadata a phone writes into it, such
 * as the place a photo was taken. The browser's file name, type and claimed size are never used.
 */

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/** The largest image file the board accepts, in bytes (5 MB). */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** The most images one post can have. */
export const IMAGES_PER_POST = 4;
/** The longest side, in pixels, the board accepts. */
const MAX_SIDE = 16384;

export interface CheckedImage {
  type: ImageType;
  width: number;
  height: number;
  /** The file without its metadata (EXIF, XMP, IPTC, comments and text chunks). */
  bytes: Uint8Array;
}

/** The image in these bytes without its metadata, or null when they aren't an image the board accepts. */
export function checkImage(input: Uint8Array): CheckedImage | null {
  try {
    const type = sniff(input);
    if (!type) return null;
    const result =
      type === "image/jpeg"
        ? jpeg(input)
        : type === "image/png"
          ? png(input)
          : type === "image/webp"
            ? webp(input)
            : gif(input);
    if (!result) return null;
    const { width, height } = result;
    if (!(width >= 1 && height >= 1 && width <= MAX_SIDE && height <= MAX_SIDE)) return null;
    return { type, ...result };
  } catch {
    // A file cut short or malformed reads past its end.
    return null;
  }
}

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));

function sniff(b: Uint8Array): ImageType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(b, 0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "image/webp";
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return "image/gif";
  return null;
}

class Truncated extends Error {}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
function need(b: Uint8Array, end: number) {
  if (end > b.length) throw new Truncated();
}
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

type Parsed = { width: number; height: number; bytes: Uint8Array };

const ascii4 = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));
const startsWith = (b: Uint8Array, at: number, text: string) => ascii(b, at, text);

/**
 * JPEG, by an allow-list of segments: the frame, Huffman, arithmetic-coding, quantization and
 * restart-interval tables and the scans, plus JFIF (APP0), the colour profile (an APP2 that is
 * ICC_PROFILE) and Adobe's colour marker (APP14). Everything else goes: EXIF and XMP (APP1), MPF
 * (APP2), C2PA (APP11), IPTC (APP13), comments, and anything after the end marker.
 */
function jpeg(b: Uint8Array): Parsed | null {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  const d = view(b);
  let width = 0;
  let height = 0;
  let at = 2;
  while (at < b.length) {
    need(b, at + 2);
    if (b[at] !== 0xff) throw new Truncated();
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(at, at + 2));
      return width && height ? { width, height, bytes: concat(parts) } : null;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    need(b, at + 4);
    const length = d.getUint16(at + 2);
    if (length < 2) throw new Truncated();
    const end = at + 2 + length;
    need(b, end);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      need(b, at + 9);
      height = d.getUint16(at + 5);
      width = d.getUint16(at + 7);
    }
    const body = at + 4;
    const keep =
      isSof ||
      [0xc4, 0xcc, 0xdb, 0xdd, 0xda, 0xdc].includes(marker) ||
      (marker === 0xe0 && startsWith(b, body, "JFIF\0")) ||
      (marker === 0xe2 && startsWith(b, body, "ICC_PROFILE\0")) ||
      (marker === 0xee && startsWith(b, body, "Adobe"));
    if (keep) parts.push(b.subarray(at, end));
    at = end;
    if (marker === 0xda) {
      // Entropy-coded data runs to the next marker that isn't a stuffed 0xFF00 or a restart.
      const start = at;
      while (at < b.length - 1 && !(b[at] === 0xff && b[at + 1] !== 0 && !(b[at + 1]! >= 0xd0 && b[at + 1]! <= 0xd7)))
        at++;
      if (at >= b.length - 1) throw new Truncated();
      parts.push(b.subarray(start, at));
    }
  }
  throw new Truncated();
}

/**
 * PNG, by an allow-list of chunks: the critical ones, colour (gAMA, cHRM, sRGB, iCCP, sBIT, cICP),
 * transparency (tRNS), pixel size (pHYs) and animation (acTL, fcTL, fdAT). Everything else goes:
 * EXIF, text, time, C2PA (caBX) and any private chunk.
 */
const PNG_CHUNKS = new Set([
  ...["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "cICP", "pHYs"],
  ...["acTL", "fcTL", "fdAT"],
]);
function png(b: Uint8Array): Parsed | null {
  const d = view(b);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let width = 0;
  let height = 0;
  let at = 8;
  while (true) {
    need(b, at + 12);
    const length = d.getUint32(at);
    const type = ascii4(b, at + 4);
    const end = at + 12 + length;
    need(b, end);
    if (at === 8) {
      if (type !== "IHDR" || length < 8) return null;
      width = d.getUint32(at + 8);
      height = d.getUint32(at + 12);
    }
    if (PNG_CHUNKS.has(type)) parts.push(b.subarray(at, end));
    at = end;
    if (type === "IEND") return { width, height, bytes: concat(parts) };
  }
}

/**
 * WebP, by an allow-list of chunks: the image (VP8, VP8L, ALPH), animation (ANIM, ANMF), the
 * colour profile (ICCP) and the extended header (VP8X), whose EXIF and XMP flags are cleared.
 * Everything else goes: EXIF, XMP, C2PA and any unknown chunk.
 */
const WEBP_CHUNKS = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
function webp(b: Uint8Array): Parsed | null {
  const d = view(b);
  const riffEnd = Math.min(b.length, 8 + d.getUint32(4, true));
  const chunks: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let at = 12;
  while (at + 8 <= riffEnd) {
    const type = ascii4(b, at);
    const size = d.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    need(b, at + 8 + size);
    const data = at + 8;
    if (type === "VP8X" && size >= 10) {
      width = 1 + (b[data + 4]! | (b[data + 5]! << 8) | (b[data + 6]! << 16));
      height = 1 + (b[data + 7]! | (b[data + 8]! << 8) | (b[data + 9]! << 16));
      const chunk = b.slice(at, Math.min(end, b.length));
      chunk[8] = chunk[8]! & ~0x0c; // the EXIF and XMP flags
      chunks.push(chunk);
    } else if (WEBP_CHUNKS.has(type)) {
      if (
        !width &&
        type === "VP8 " &&
        size >= 10 &&
        b[data + 3] === 0x9d &&
        b[data + 4] === 0x01 &&
        b[data + 5] === 0x2a
      ) {
        width = d.getUint16(data + 6, true) & 0x3fff;
        height = d.getUint16(data + 8, true) & 0x3fff;
      } else if (!width && type === "VP8L" && size >= 5 && b[data] === 0x2f) {
        const bits = d.getUint32(data + 1, true);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      chunks.push(b.subarray(at, Math.min(end, b.length)));
    }
    at = end;
  }
  if (!width || !height || !chunks.length) return null;
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 12));
  view(header).setUint32(4, body.length + 4, true);
  return { width, height, bytes: concat([header, body]) };
}

/**
 * GIF, by an allow-list of blocks: the screen and its colour table, each image with its colour
 * table and data, graphic control (timing and transparency) and the NETSCAPE2.0 loop count.
 * Everything else goes: comments, plain text and other application extensions such as XMP.
 */
function gif(b: Uint8Array): Parsed | null {
  need(b, 13);
  const d = view(b);
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);
  let at = 13 + colours(b[10]!);
  need(b, at);
  const parts: Uint8Array[] = [b.subarray(0, at)];
  // Data sub-blocks: a length byte, that many bytes, until a zero length.
  const subBlocks = (from: number) => {
    let i = from;
    while (true) {
      need(b, i + 1);
      const n = b[i]!;
      i += 1 + n;
      if (n === 0) return i;
    }
  };
  while (true) {
    need(b, at + 1);
    const block = b[at]!;
    if (block === 0x3b) {
      parts.push(b.subarray(at, at + 1));
      return { width: d.getUint16(6, true), height: d.getUint16(8, true), bytes: concat(parts) };
    }
    if (block === 0x2c) {
      need(b, at + 10);
      const end = subBlocks(at + 10 + colours(b[at + 9]!) + 1);
      parts.push(b.subarray(at, end));
      at = end;
    } else if (block === 0x21) {
      need(b, at + 2);
      const label = b[at + 1]!;
      const end = subBlocks(at + 2);
      const loop = label === 0xff && b[at + 2] === 11 && startsWith(b, at + 3, "NETSCAPE2.0");
      if (label === 0xf9 || loop) parts.push(b.subarray(at, end));
      at = end;
    } else {
      throw new Truncated();
    }
  }
}

/** A new image ID: 128 random bits, URL-safe. It's the image's storage key and the end of its URL. */
export function newImageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export const isImageId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{22}$/.test(value);
