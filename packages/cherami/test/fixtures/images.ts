// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// Tiny real images for the upload tests, 3 × 2 pixels each (5 × 4 for the lossless WebP), made
// with Pillow, and a way to add the metadata a phone writes: EXIF with a GPS position and XMP.
const decode = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

export const JPEG = decode(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDIooor5E/SD//Z",
);
export const PNG = decode(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8EaDBAAZMEIqBgQEAF1wBRLUBY34AAAAASUVORK5CYII=",
);
export const WEBP = decode("UklGRjoAAABXRUJQVlA4IC4AAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+6Di/+YJX5Bu1D/7B384D84D+igAA");
export const WEBP_LOSSLESS = decode("UklGRh4AAABXRUJQVlA4TBEAAAAvBMAAEAdQqCIXpYCBiOh/AAA=");
/** An extended WebP (VP8X) with a colour profile (ICCP), as Pillow writes one with `icc_profile`. */
export const WEBP_ICC = decode(
  "UklGRqACAABXRUJQVlA4WAoAAAAgAAAAAgAAAQAASUNDUEwCAAAAAAJMbGNtcwRAAABtbnRyUkdCIFhZWiAH6gAMAAgAAgAkAClhY3NwQVBQTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWxjbXMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAtkZXNjAAABCAAAADZjcHJ0AAABQAAAAEx3dHB0AAABjAAAABRjaGFkAAABoAAAACxyWFlaAAABzAAAABRiWFlaAAAB4AAAABRnWFlaAAAB9AAAABRyVFJDAAACCAAAACBnVFJDAAACCAAAACBiVFJDAAACCAAAACBjaHJtAAACKAAAACRtbHVjAAAAAAAAAAEAAAAMZW5VUwAAABoAAAAcAHMAUgBHAEIAIABiAHUAaQBsAHQALQBpAG4AAG1sdWMAAAAAAAAAAQAAAAxlblVTAAAAMAAAABwATgBvACAAYwBvAHAAeQByAGkAZwBoAHQALAAgAHUAcwBlACAAZgByAGUAZQBsAHlYWVogAAAAAAAA9tYAAQAAAADTLXNmMzIAAAAAAAEMQgAABd7///MlAAAHkwAA/ZD///uh///9ogAAA9wAAMBuWFlaIAAAAAAAAG+gAAA49QAAA5BYWVogAAAAAAAAJJ8AAA+EAAC2w1hZWiAAAAAAAABilwAAt4cAABjZcGFyYQAAAAAAAwAAAAJmZgAA8qcAAA1ZAAAT0AAACltjaHJtAAAAAAADAAAAAKPXAABUewAATM0AAJmaAAAmZgAAD1xWUDggLgAAANABAJ0BKgMAAgABQCYloAJ0ugH4AAOwAP7oOL/5glfkG7UP/sHfzgPzgP6KAAA=",
);
export const GIF = decode("R0lGODdhAwACAIEAAMhQKAAAAAAAAAAAACwAAAAAAwACAAAIBgABCBwYEAA7");

const text = (value: string) => [...value].map((char) => char.charCodeAt(0));
const concat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((part) => [...part]));

/** A JPEG segment: marker, then its length (which counts itself) and data. */
const segment = (marker: number, data: number[]) => [
  0xff,
  marker,
  (data.length + 2) >> 8,
  (data.length + 2) & 0xff,
  ...data,
];

/**
 * EXIF (APP1) whose GPS IFD says 40° 26′ 46″ N: a big-endian TIFF whose first IFD has one entry,
 * GPSInfo, pointing at a GPS IFD with GPSLatitudeRef and GPSLatitude.
 */
export const EXIF_GPS = segment(0xe1, [
  ...text("Exif\0\0"),
  ...[0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8],
  // IFD0 at 8: one entry, GPSInfo (0x8825, LONG) = 26; no next IFD.
  ...[0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0],
  // GPS IFD at 26: GPSLatitudeRef (ASCII "N"), GPSLatitude (3 RATIONALs at 56); no next IFD.
  ...[0, 2, 0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0, 0, 2, 0, 5, 0, 0, 0, 3, 0, 0, 0, 56, 0, 0, 0, 0],
  ...[0, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 1, 0, 0, 0, 46, 0, 0, 0, 1],
]);

/** XMP (APP1) with the same position. */
export const XMP_GPS = segment(0xe1, [
  ...text("http://ns.adobe.com/xap/1.0/\0"),
  ...text('<x:xmpmeta xmlns:x="adobe:ns:meta/"><exif:GPSLatitude>40,26.7667N</exif:GPSLatitude></x:xmpmeta>'),
]);

/** JPEG with EXIF GPS, XMP and a comment after its JFIF segment, as a phone photo has. */
export function jpegWithGps() {
  const jfifEnd = 4 + ((JPEG[4]! << 8) | JPEG[5]!);
  return concat(
    JPEG.subarray(0, jfifEnd),
    EXIF_GPS,
    XMP_GPS,
    segment(0xfe, text("Taken at home")),
    JPEG.subarray(jfifEnd),
  );
}

/** Whether `bytes` contains `needle` as ASCII. */
export const contains = (bytes: Uint8Array, needle: string) => new TextDecoder("latin1").decode(bytes).includes(needle);

const u32be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u32le = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

/** A PNG chunk (its CRC isn't checked by the board, so it's left as zero here). */
const pngChunk = (type: string, data: number[]) => [...u32be(data.length), ...text(type), ...data, 0, 0, 0, 0];

/** PNG with C2PA (caBX), a private chunk (zxIf, as ImageMagick writes EXIF) and a text chunk before IEND. */
export function pngWithMetadata() {
  const iend = PNG.length - 12;
  return concat(
    PNG.subarray(0, iend),
    pngChunk("caBX", text("jumb c2pa.assertions stds.exif GPSLatitude")),
    pngChunk("zxIf", text("MM\0*GPSLatitude")),
    pngChunk("tEXt", text("Comment\0Taken at home")),
    PNG.subarray(iend),
  );
}

/** WEBP_ICC with EXIF, XMP and C2PA chunks added, and the EXIF and XMP flags set. */
export function webpWithMetadata() {
  const chunk = (type: string, data: number[]) => [
    ...text(type),
    ...u32le(data.length),
    ...data,
    ...(data.length % 2 ? [0] : []),
  ];
  const file = concat(
    WEBP_ICC,
    chunk("EXIF", text("MM\0*GPSLatitude")),
    chunk("XMP ", text("<exif:GPSLatitude>40,26.7N</exif:GPSLatitude>")),
    chunk("C2PA", text("jumb c2pa stds.exif GPSLatitude")),
  );
  file[20] = file[20]! | 0x0c;
  file.set(u32le(file.length - 8), 4);
  return file;
}

/** The NETSCAPE2.0 application extension: loop forever. */
export const GIF_LOOP = [0x21, 0xff, 11, ...text("NETSCAPE2.0"), 3, 1, 0, 0, 0];

/** Where a GIF's blocks start: after the header, the screen descriptor and its colour table. */
const gifBlocks = (gif: Uint8Array) => 13 + (gif[10]! & 0x80 ? 3 * 2 ** ((gif[10]! & 7) + 1) : 0);

/** GIF with the loop extension inserted (kept by the board) and nothing else. */
export function gifWithLoop() {
  const at = gifBlocks(GIF);
  return concat(GIF.subarray(0, at), GIF_LOOP, GIF.subarray(at));
}

/** gifWithLoop plus a comment, an XMP application extension and a plain-text extension. */
export function gifWithMetadata() {
  const at = gifBlocks(GIF);
  const xmp = text("<x:xmpmeta><exif:GPSLatitude>40,26.7N</exif:GPSLatitude></x:xmpmeta>");
  return concat(
    GIF.subarray(0, at),
    [0x21, 0xfe, 13, ...text("Taken at home"), 0],
    [0x21, 0xff, 11, ...text("XMP DataXMP"), xmp.length, ...xmp, 0],
    GIF_LOOP,
    [0x21, 0x01, 12, ...new Array(12).fill(0), 3, ...text("GPS"), 0],
    GIF.subarray(at),
  );
}

/** JPEG with C2PA (APP11), a second picture's index (MPF in APP2) and a JFXX thumbnail (APP0). */
export function jpegWithOtherMetadata() {
  const jfifEnd = 4 + ((JPEG[4]! << 8) | JPEG[5]!);
  return concat(
    JPEG.subarray(0, jfifEnd),
    segment(0xeb, [...text("JP\0\0"), ...text("jumb c2pa GPSLatitude")]),
    segment(0xe2, [...text("MPF\0"), ...text("MM\0*GPS")]),
    segment(0xe0, [...text("JFXX\0"), 0x10, 1, 2, 3]),
    JPEG.subarray(jfifEnd),
  );
}
