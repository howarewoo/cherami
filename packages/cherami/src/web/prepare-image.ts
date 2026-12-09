// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/** The most images a post can have, and the largest file the board takes (as the server: src/worker/images.ts). */
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** How the hint and messages write the largest file. */
export const MAX_IMAGE_SIZE_TEXT = "5 MB";
/** Photos are shrunk to about this many pixels on their longest side before they upload. */
const LONG_EDGE = 2000;

export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
const TYPES = IMAGE_ACCEPT.split(",");

export type Refusal = "heic" | "type" | "size";

/** Why the browser won't take a file before trying it: a HEIC photo, another type, or a GIF over the limit. */
export function refusal(file: File): Refusal | null {
  if (/^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) return "heic";
  if (!TYPES.includes(file.type)) return "type";
  // GIFs upload as they are, to keep their animation.
  if (file.type === "image/gif" && file.size > MAX_IMAGE_BYTES) return "size";
  return null;
}

/**
 * The file to upload: a GIF as it is, and anything else drawn again at most 2000 pixels on its
 * longest side, which also leaves its metadata (such as where a photo was taken) behind and turns
 * a rotated phone photo the right way up. Resolves to null when even that is over the limit, and
 * rejects when the browser can't read the image. Where the browser can't draw it (no
 * createImageBitmap), the file goes as it is; the server checks and strips it either way.
 */
export async function prepareImage(file: File): Promise<Blob | null> {
  if (file.type === "image/gif" || typeof createImageBitmap !== "function") {
    return file.size <= MAX_IMAGE_BYTES ? file : null;
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const draw = (background: boolean) => {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (background) {
        // JPEG has no transparency: what was see-through becomes white, not black.
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    };
    const encode = (type: string) =>
      new Promise<Blob | null>((done) => canvas.toBlob(done, type, type === "image/png" ? undefined : 0.86));
    draw(false);
    const same = await encode(file.type);
    // Some browsers can't write WebP and fall back to PNG; any accepted type will do.
    if (same && same.size <= MAX_IMAGE_BYTES && TYPES.includes(same.type)) return same;
    draw(true);
    const jpeg = await encode("image/jpeg");
    return jpeg && jpeg.size <= MAX_IMAGE_BYTES ? jpeg : null;
  } finally {
    bitmap.close();
  }
}
