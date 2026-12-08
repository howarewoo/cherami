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

/**
 * JPEG: keeps the image data, JFIF (APP0), the colour profile (APP2) and Adobe's colour marker
 * (APP14). Every other APPn segment (EXIF and XMP are APP1, IPTC is APP13) and comments are
 * dropped, and so is anything after the end marker.
 */
function jpeg(b: Uint8Array): Parsed | null {
  const keep = new Set([0xe0, 0xe2, 0xee]);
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
      parts.push(b.subarray(at, at + 2));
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
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (!(isApp && !keep.has(marker)) && marker !== 0xfe) parts.push(b.subarray(at, end));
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

/** PNG: drops the EXIF chunk, the text chunks (tEXt, zTXt, iTXt) and the time chunk. */
function png(b: Uint8Array): Parsed | null {
  const drop = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
  const d = view(b);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let width = 0;
  let height = 0;
  let at = 8;
  while (true) {
    need(b, at + 12);
    const length = d.getUint32(at);
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    const end = at + 12 + length;
    need(b, end);
    if (at === 8) {
      if (type !== "IHDR" || length < 8) return null;
      width = d.getUint32(at + 8);
      height = d.getUint32(at + 12);
    }
    if (!drop.has(type)) parts.push(b.subarray(at, end));
    at = end;
    if (type === "IEND") return { width, height, bytes: concat(parts) };
  }
}

/** WebP: drops the EXIF and XMP chunks and clears their flags in the extended header. */
function webp(b: Uint8Array): Parsed | null {
  const d = view(b);
  const riffEnd = Math.min(b.length, 8 + d.getUint32(4, true));
  const chunks: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let at = 12;
  while (at + 8 <= riffEnd) {
    const type = String.fromCharCode(...b.subarray(at, at + 4));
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
    } else if (type === "EXIF" || type === "XMP ") {
      // dropped
    } else {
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

/** GIF: kept as it is (it has no EXIF), for its size. */
function gif(b: Uint8Array): Parsed | null {
  need(b, 10);
  const d = view(b);
  return { width: d.getUint16(6, true), height: d.getUint16(8, true), bytes: b };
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
