// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { describe, expect, it } from "vitest";
import { checkImage, isImageId, newImageId } from "../../src/worker/images";
import {
  contains,
  GIF,
  gifWithLoop,
  gifWithMetadata,
  JPEG,
  jpegWithGps,
  jpegWithOtherMetadata,
  PNG,
  pngWithMetadata,
  WEBP,
  WEBP_ICC,
  WEBP_LOSSLESS,
  webpWithMetadata,
} from "../fixtures/images";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("checking an image from its bytes", () => {
  it("knows JPEG, PNG, WebP and GIF by their bytes, with their size in pixels", () => {
    expect(checkImage(JPEG)).toMatchObject({ type: "image/jpeg", width: 3, height: 2 });
    expect(checkImage(PNG)).toMatchObject({ type: "image/png", width: 3, height: 2 });
    expect(checkImage(WEBP)).toMatchObject({ type: "image/webp", width: 3, height: 2 });
    expect(checkImage(WEBP_LOSSLESS)).toMatchObject({ type: "image/webp", width: 5, height: 4 });
    expect(checkImage(GIF)).toMatchObject({ type: "image/gif", width: 3, height: 2 });
  });

  it("refuses SVG, text, an empty file and an image cut short", () => {
    expect(checkImage(bytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(checkImage(bytes("not really a png"))).toBeNull();
    expect(checkImage(new Uint8Array())).toBeNull();
    expect(checkImage(JPEG.subarray(0, 300))).toBeNull();
    expect(checkImage(PNG.subarray(0, 40))).toBeNull();
    expect(checkImage(WEBP.subarray(0, 20))).toBeNull();
    expect(checkImage(GIF.subarray(0, 8))).toBeNull();
  });

  it("strips EXIF with a GPS position, XMP and comments from a JPEG and keeps the image", () => {
    const photo = jpegWithGps();
    expect(contains(photo, "Exif") && contains(photo, "GPSLatitude")).toBe(true);
    const checked = checkImage(photo);
    expect(checked).toMatchObject({ type: "image/jpeg", width: 3, height: 2 });
    for (const marker of ["Exif", "GPSLatitude", "ns.adobe.com/xap", "Taken at home"]) {
      expect(contains(checked!.bytes, marker)).toBe(false);
    }
    expect(checked!.bytes).toEqual(JPEG);
  });

  it("drops anything after a JPEG's end marker", () => {
    const trailing = Uint8Array.from([...JPEG, ...bytes("GPS 40.4462N")]);
    expect(checkImage(trailing)!.bytes).toEqual(JPEG);
  });

  it("strips EXIF and text chunks from a PNG", () => {
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length);
      new DataView(out.buffer).setUint32(0, data.length);
      out.set(bytes(type), 4);
      out.set(data, 8);
      return out; // The CRC isn't checked here.
    };
    const iend = PNG.length - 12;
    const tagged = Uint8Array.from([
      ...PNG.subarray(0, iend),
      ...chunk("tEXt", bytes("Location\0Home")),
      ...chunk("eXIf", bytes("MM\0*GPS")),
      ...PNG.subarray(iend),
    ]);
    const checked = checkImage(tagged)!;
    expect(contains(checked.bytes, "Location")).toBe(false);
    expect(contains(checked.bytes, "eXIf")).toBe(false);
    expect(checked.bytes).toEqual(PNG);
  });

  it("strips EXIF and XMP chunks from an extended WebP and clears their flags", () => {
    const vp8 = WEBP.subarray(12);
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(8 + data.length + (data.length % 2));
      out.set(bytes(type));
      new DataView(out.buffer).setUint32(4, data.length, true);
      out.set(data, 8);
      return out;
    };
    // VP8X: flags EXIF (0x08) and XMP (0x04), canvas 3 × 2 (stored minus one).
    const vp8x = chunk("VP8X", Uint8Array.from([0x0c, 0, 0, 0, 2, 0, 0, 1, 0, 0]));
    const body = Uint8Array.from([
      ...vp8x,
      ...vp8,
      ...chunk("EXIF", bytes("MM\0*GPS")),
      ...chunk("XMP ", bytes("<exif:GPSLatitude/>")),
    ]);
    const file = Uint8Array.from([...bytes("RIFF"), 0, 0, 0, 0, ...bytes("WEBP"), ...body]);
    new DataView(file.buffer).setUint32(4, file.length - 8, true);
    const checked = checkImage(file)!;
    expect(checked).toMatchObject({ type: "image/webp", width: 3, height: 2 });
    expect(contains(checked.bytes, "GPS")).toBe(false);
    expect(checked.bytes[20]).toBe(0);
    expect(new DataView(checked.bytes.buffer).getUint32(4, true)).toBe(checked.bytes.length - 8);
  });

  // Each file below is a real image with metadata added; stripping must give back exactly the
  // original image, so it still decodes, with none of the metadata left.
  it("keeps only the JPEG segments it needs: no C2PA, MPF or JFXX thumbnail", () => {
    const checked = checkImage(jpegWithOtherMetadata())!;
    for (const marker of ["c2pa", "MPF", "JFXX", "GPS"]) expect(contains(checked.bytes, marker)).toBe(false);
    expect(checked.bytes).toEqual(JPEG);
  });

  it("keeps only the PNG chunks it needs: no C2PA, private or text chunks", () => {
    const tagged = pngWithMetadata();
    expect(contains(tagged, "caBX") && contains(tagged, "zxIf")).toBe(true);
    const checked = checkImage(tagged)!;
    for (const marker of ["caBX", "zxIf", "tEXt", "GPS"]) expect(contains(checked.bytes, marker)).toBe(false);
    expect(checked.bytes).toEqual(PNG);
  });

  it("keeps only the WebP chunks it needs: the colour profile stays, EXIF, XMP and C2PA go", () => {
    const tagged = webpWithMetadata();
    expect(checkImage(WEBP_ICC)!.bytes).toEqual(WEBP_ICC);
    const checked = checkImage(tagged)!;
    expect(checked).toMatchObject({ type: "image/webp", width: 3, height: 2 });
    for (const marker of ["EXIF", "XMP ", "C2PA", "GPS"]) expect(contains(checked.bytes, marker)).toBe(false);
    expect(checked.bytes).toEqual(WEBP_ICC);
  });

  it("keeps only the GIF blocks it needs: the loop count stays, comments, text and XMP go", () => {
    const tagged = gifWithMetadata();
    expect(contains(tagged, "XMP DataXMP")).toBe(true);
    const checked = checkImage(tagged)!;
    expect(checked).toMatchObject({ type: "image/gif", width: 3, height: 2 });
    for (const marker of ["XMP", "Taken at home", "GPS"]) expect(contains(checked.bytes, marker)).toBe(false);
    expect(checked.bytes).toEqual(gifWithLoop());
    expect(checkImage(GIF)!.bytes).toEqual(GIF);
  });

  it("makes random, URL-safe image IDs", () => {
    const ids = new Set(Array.from({ length: 100 }, newImageId));
    expect(ids.size).toBe(100);
    expect([...ids].every(isImageId)).toBe(true);
    expect(isImageId("../../etc/passwd")).toBe(false);
  });
});
