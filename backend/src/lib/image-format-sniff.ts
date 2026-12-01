import type { ImageOutputFormat } from "@nodaro/shared/models"

/** A raster format an image's leading bytes name: every stored format but SVG. */
export type RasterImageFormat = Exclude<ImageOutputFormat, "svg">

/** How many leading bytes {@link sniffRasterImageFormat} reads. */
export const RASTER_SIGNATURE_BYTES = 12

/**
 * The raster format a file is, by its own signature (PNG, JPEG, WebP, GIF);
 * `undefined` for anything else. An SVG is deliberately not one: text the
 * platform has not made safe must never be served as `image/svg+xml`.
 */
export function sniffRasterImageFormat(buffer: Buffer): RasterImageFormat | undefined {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png"
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg"
  if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "webp"
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString("latin1", 0, 6))) return "gif"
  return undefined
}
