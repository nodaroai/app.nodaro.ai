/**
 * A picture's size, read from its header (decided 2026-12-27): the few bytes
 * that state its width and height, never its pixels. The GLB rule
 * (`glb-self-contained.ts`) reads every embedded picture this way before any
 * of them reaches a decoder, so a small file cannot unpack into a picture of
 * any size.
 *
 * Three types are known, by their own first bytes (never by a stated type):
 * PNG (the IHDR chunk), JPEG (the first frame header, SOF) and WebP (its
 * VP8, VP8L or VP8X chunk). Everything else is `undefined`: SVG, AVIF, GIF,
 * KTX2, a picture cut short, a type nobody named.
 */

/** Reads `length` bytes at `offset` of the picture (fewer only at its end). */
export type ImageBytesReader = (offset: number, length: number) => Promise<Uint8Array> | Uint8Array

export interface ImageHeaderSize {
  readonly type: "png" | "jpeg" | "webp"
  readonly width: number
  readonly height: number
}

/** How many JPEG segments are walked looking for the frame header: a real file has a few dozen at most. */
const JPEG_MAX_SEGMENTS = 512

const be16 = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!
const be32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0
const le16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8)
const le24 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)
const ascii = (b: Uint8Array, at: number, text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false
  return true
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

async function jpegSize(read: ImageBytesReader, bytes: number): Promise<ImageHeaderSize | undefined> {
  let at = 2
  for (let n = 0; n < JPEG_MAX_SEGMENTS && at + 4 <= bytes; n++) {
    const head = await read(at, 4)
    if (head.length < 4 || head[0] !== 0xff) return undefined
    const marker = head[1]!
    // A fill byte before a marker.
    if (marker === 0xff) { at += 1; continue }
    // Markers that stand alone: restart markers, TEM.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue }
    // The picture's data begins (or the file ends) before any frame header.
    if (marker === 0xda || marker === 0xd9 || marker === 0x00) return undefined
    const length = be16(head, 2)
    if (length < 2) return undefined
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrameHeader) {
      const frame = await read(at + 4, 5)
      if (frame.length < 5) return undefined
      return { type: "jpeg", height: be16(frame, 1), width: be16(frame, 3) }
    }
    at += 2 + length
  }
  return undefined
}

/** The size a picture of `bytes` bytes states in its header, or nothing when it is not a PNG, a JPEG or a WebP that says one. */
export async function imageHeaderSize(read: ImageBytesReader, bytes: number): Promise<ImageHeaderSize | undefined> {
  if (!Number.isSafeInteger(bytes) || bytes < 12) return undefined
  const head = await read(0, Math.min(30, bytes))
  if (head.length < 12) return undefined
  let size: ImageHeaderSize | undefined
  if (PNG_SIGNATURE.every((byte, i) => head[i] === byte)) {
    if (head.length < 24 || !ascii(head, 12, "IHDR")) return undefined
    size = { type: "png", width: be32(head, 16), height: be32(head, 20) }
  } else if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    size = await jpegSize(read, bytes)
  } else if (ascii(head, 0, "RIFF") && ascii(head, 8, "WEBP")) {
    if (head.length < 30) return undefined
    if (ascii(head, 12, "VP8 ")) {
      // A lossy key frame: its start code, then 14 bits of width and of height.
      if (head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) return undefined
      size = { type: "webp", width: le16(head, 26) & 0x3fff, height: le16(head, 28) & 0x3fff }
    } else if (ascii(head, 12, "VP8L")) {
      if (head[20] !== 0x2f) return undefined
      const bits = (head[21]! | (head[22]! << 8) | (head[23]! << 16) | (head[24]! << 24)) >>> 0
      size = { type: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    } else if (ascii(head, 12, "VP8X")) {
      size = { type: "webp", width: le24(head, 24) + 1, height: le24(head, 27) + 1 }
    }
  }
  if (!size || size.width <= 0 || size.height <= 0) return undefined
  return size
}
