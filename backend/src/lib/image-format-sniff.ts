import { IMAGE_OUTPUT_FORMAT_EXT, IMAGE_OUTPUT_FORMAT_MIME, type ImageOutputFormat } from "@nodaro/shared/models"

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

/**
 * The extension and content type an image is stored under, by its own bytes
 * (IMAGES ARE STORED AS WHAT THEIR BYTES ARE, lib/storage.ts): a PNG, JPEG,
 * WebP or GIF under its own; anything else (an SVG included) under `png` /
 * `image/png`, as every image used to be.
 */
export function storedImageType(buffer: Buffer): { readonly ext: string; readonly contentType: string } {
  const format = sniffRasterImageFormat(buffer) ?? "png"
  return { ext: IMAGE_OUTPUT_FORMAT_EXT[format], contentType: IMAGE_OUTPUT_FORMAT_MIME[format] }
}
