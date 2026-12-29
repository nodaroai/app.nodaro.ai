/**
 * Crafted GLB files for tests: a header, a JSON chunk and (optionally) a
 * binary chunk, each part overridable so a test can break exactly one rule.
 */
export interface GlbFixtureOptions {
  /** The glTF document (the JSON chunk). Default: one triangle's worth of empty scene. */
  readonly document?: unknown
  /** The JSON chunk's raw bytes, in place of `document`. */
  readonly jsonBytes?: Buffer
  /** The binary chunk's bytes; `null` for a file with no binary chunk. Default: 8 bytes. */
  readonly bin?: Buffer | null
  readonly magic?: number
  readonly version?: number
  /** Added to the header's stated length. */
  readonly lengthDelta?: number
  /** The first chunk's type, in place of JSON. */
  readonly firstChunkType?: number
  /** The second chunk's type, in place of BIN. */
  readonly secondChunkType?: number
  /** Bytes appended after the last chunk (counted in the stated length). */
  readonly trailing?: Buffer
}

export const MINIMAL_GLTF = { asset: { version: "2.0" }, scenes: [{ nodes: [] }], scene: 0, buffers: [{ byteLength: 8 }] }

function padded(bytes: Buffer, fill: number): Buffer {
  const rest = bytes.length % 4
  return rest === 0 ? bytes : Buffer.concat([bytes, Buffer.alloc(4 - rest, fill)])
}

export function buildGlb(options: GlbFixtureOptions = {}): Buffer {
  const json = padded(options.jsonBytes ?? Buffer.from(JSON.stringify(options.document ?? MINIMAL_GLTF), "utf8"), 0x20)
  const parts: Buffer[] = []
  const chunkHeader = (length: number, type: number) => {
    const h = Buffer.alloc(8)
    h.writeUInt32LE(length, 0)
    h.writeUInt32LE(type, 4)
    return h
  }
  parts.push(chunkHeader(json.length, options.firstChunkType ?? 0x4e4f534a), json)
  const bin = options.bin === undefined ? Buffer.alloc(8, 1) : options.bin
  if (bin) {
    const body = padded(bin, 0)
    parts.push(chunkHeader(body.length, options.secondChunkType ?? 0x004e4942), body)
  }
  if (options.trailing) parts.push(options.trailing)
  const body = Buffer.concat(parts)
  const header = Buffer.alloc(12)
  header.writeUInt32LE(options.magic ?? 0x46546c67, 0)
  header.writeUInt32LE(options.version ?? 2, 4)
  header.writeUInt32LE(12 + body.length + (options.lengthDelta ?? 0), 8)
  return Buffer.concat([header, body])
}

/** The first bytes of a PNG that states `width` × `height` (its signature and IHDR chunk; no pixels). */
export function pngHeader(width: number, height: number): Buffer {
  const out = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out, 0)
  out.writeUInt32BE(13, 8)
  out.write("IHDR", 12, "ascii")
  out.writeUInt32BE(width, 16)
  out.writeUInt32BE(height, 20)
  out[24] = 8
  out[25] = 6
  return out
}

/** A JPEG's start: SOI, an application segment of `padding` bytes, then a frame header stating `width` × `height`. */
export function jpegHeader(width: number, height: number, padding = 14): Buffer {
  const app = Buffer.alloc(4 + padding)
  app[0] = 0xff
  app[1] = 0xe0
  app.writeUInt16BE(2 + padding, 2)
  const sof = Buffer.alloc(13)
  sof[0] = 0xff
  sof[1] = 0xc2
  sof.writeUInt16BE(11, 2)
  sof[4] = 8
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  sof[9] = 1
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app, sof, Buffer.from([0xff, 0xda, 0, 2])])
}

/** A WebP's start in one of its three forms, stating `width` × `height`. */
export function webpHeader(form: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Buffer {
  const out = Buffer.alloc(32)
  out.write("RIFF", 0, "ascii")
  out.writeUInt32LE(24, 4)
  out.write("WEBP", 8, "ascii")
  out.write(form, 12, "ascii")
  out.writeUInt32LE(12, 16)
  if (form === "VP8 ") {
    Buffer.from([0x9d, 0x01, 0x2a]).copy(out, 23)
    out.writeUInt16LE(width, 26)
    out.writeUInt16LE(height, 28)
  } else if (form === "VP8L") {
    out[20] = 0x2f
    out.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 21)
  } else {
    out.writeUIntLE(width - 1, 24, 3)
    out.writeUIntLE(height - 1, 27, 3)
  }
  return out
}

/**
 * A glTF document and binary chunk with real geometry: one mesh of
 * `triangles` unshared triangles (the vertex data is zeros), placed by one
 * node, and `images` embedded in the binary chunk after it. `edit` changes
 * the document before it is packed.
 */
export function buildModelGlb(options: { triangles?: number; images?: readonly Buffer[]; edit?: (document: Record<string, any>) => void } = {}): Buffer {
  const points = (options.triangles ?? 1) * 3
  const positions = Buffer.alloc(points * 12)
  const parts: Buffer[] = [positions]
  const document: Record<string, any> = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: points, type: "VEC3" }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }],
    buffers: [{ byteLength: 0 }],
  }
  let at = positions.length
  for (const image of options.images ?? []) {
    const body = image.length % 4 === 0 ? image : Buffer.concat([image, Buffer.alloc(4 - (image.length % 4))])
    document.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: image.length })
    ;(document.images ??= []).push({ bufferView: document.bufferViews.length - 1, mimeType: "image/png" })
    parts.push(body)
    at += body.length
  }
  const bin = Buffer.concat(parts)
  document.buffers[0].byteLength = bin.length
  options.edit?.(document)
  return buildGlb({ document, bin })
}
