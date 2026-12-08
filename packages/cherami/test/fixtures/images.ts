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
