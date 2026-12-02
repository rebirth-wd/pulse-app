/**
 * Image uploads for site content (D38) and for a site's own collections and slots (D73). Stored in R2 when the `CONTENT_BUCKET` binding exists; without it
 * uploads are off and images are added by address instead. The file type comes from the bytes, never from the
 * name or header the browser sent.
 */
import { CONTENT_IMAGE_MAX_BYTES } from "@rebirth-wd/shared";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
const TYPE_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([type, ext]) => [ext, type]));
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** The image type the bytes really are, or undefined (SVG, HTML, anything else). */
export function sniffImage(bytes: Uint8Array): string | undefined {
  if (bytes.length < 12) return undefined;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG") return "image/png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(bytes, 8, 12))) return "image/avif";
  return undefined;
}

export const MEDIA_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|avif)$/;
export const mediaKey = (file: string) => `content/${file}`;
export const mediaType = (file: string) => TYPE_BY_EXT[file.split(".").pop() ?? ""] ?? "application/octet-stream";

export type StoreResult = { file: string } | { error: "too_large" | "not_an_image" };

/** Stores one image under a random name. The tenant is kept as metadata, never in the public address. */
export async function storeImage(bucket: R2Bucket, tenantId: string, body: ArrayBuffer): Promise<StoreResult> {
  if (body.byteLength > CONTENT_IMAGE_MAX_BYTES) return { error: "too_large" };
  const type = sniffImage(new Uint8Array(body, 0, Math.min(body.byteLength, 16)));
  if (!type) return { error: "not_an_image" };
  const file = `${crypto.randomUUID()}.${EXT[type]}`;
  await bucket.put(mediaKey(file), body, { httpMetadata: { contentType: type }, customMetadata: { tenantId } });
  return { file };
}
