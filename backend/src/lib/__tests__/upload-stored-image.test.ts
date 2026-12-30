import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"

/**
 * An uploaded picture's record of its own stored file (decided 2026-12-29):
 * the pixel size read from the bytes the lane stored, with the address it
 * describes. The upload's answer and the Media record carry it, and an
 * estimate reads it only for that exact address. It is the stored file's size
 * as a browser shows it, never a size sent with the upload.
 */

const db = vi.hoisted(() => ({ inserted: [] as Array<Record<string, unknown>> }))
vi.mock("../supabase.js", () => ({
  supabase: {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        db.inserted.push(row)
        return { select: () => ({ single: async () => ({ data: { id: "asset-1" }, error: null }) }) }
      },
    }),
  },
}))
vi.mock("../storage.js", () => ({
  s3: { send: vi.fn(async () => ({})) },
  withObjectAcl: <T>(input: T) => input,
}))

import { recordUploadedMedia, storedImageRecord, uploadedMediaRow } from "../upload-media.js"

const URL = "https://cdn.test/uploads/images/file-1.jpg"
const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 30, g: 90, b: 200 } } })

const uploaded = (buffer: Buffer, more: Record<string, unknown> = {}) =>
  recordUploadedMedia({
    userId: "user-1",
    category: "image",
    buffer,
    mime: "image/jpeg",
    r2Key: "uploads/images/file-1.jpg",
    publicUrl: URL,
    filename: "photo.jpg",
    originalFilename: "photo.jpg",
    thumbStem: "uploads/images/file-1",
    ext: "jpg",
    sourceColumns: { source: "web", source_detail: null },
    ...more,
  })

beforeEach(() => {
  db.inserted.length = 0
})

describe("an uploaded picture's record of its stored file", () => {
  it("is the size of the bytes stored, tied to the address they were stored at: in the answer and on the Media record", async () => {
    const recorded = await uploaded(await picture(3840, 2160).jpeg().toBuffer())
    expect(recorded.storedImage).toEqual({ url: URL, width: 3840, height: 2160 })
    expect((db.inserted[0]!.metadata as Record<string, unknown>).storedImage).toEqual({ url: URL, width: 3840, height: 2160 })
    expect(db.inserted[0]!.r2_url).toBe(URL)
  })

  it("is the size a browser shows: a photo stored on its side with a quarter-turn tag reads turned", async () => {
    const turned = await picture(400, 300).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const recorded = await uploaded(turned)
    expect(recorded.storedImage).toEqual({ url: URL, width: 300, height: 400 })
    // The file's own metadata keeps the size as stored; the record is the one an estimate reads.
    expect(recorded.metadata).toMatchObject({ width: 400, height: 300 })
  })

  it("is never a size sent with the upload: what a keyed upload sent cannot stand in for it", async () => {
    const sent = { storedImage: { url: URL, width: 64, height: 64 }, width: 64, height: 64 }
    await uploaded(await picture(3000, 4000).png().toBuffer(), { recordMetadata: sent })
    expect((db.inserted[0]!.metadata as Record<string, unknown>).storedImage).toEqual({ url: URL, width: 3000, height: 4000 })
    // Bytes nothing reads a size from: no record, and the sent one is dropped.
    db.inserted.length = 0
    const recorded = await uploaded(Buffer.from("not a picture"), { recordMetadata: sent })
    expect(recorded.storedImage).toBeNull()
    expect((db.inserted[0]!.metadata as Record<string, unknown>).storedImage).toBeUndefined()
  })

  it("is written for an image only, and not by a lane that never held the bytes", async () => {
    expect(await storedImageRecord(URL, Buffer.alloc(0))).toBeNull()
    const stored = await recordUploadedMedia({
      userId: "user-1",
      category: "image",
      mime: "image/png",
      r2Key: "uploads/images/big.png",
      publicUrl: "https://cdn.test/uploads/images/big.png",
      filename: "big.png",
      originalFilename: "big.png",
      sourceColumns: { source: "web", source_detail: null },
      stored: { sizeBytes: 9, metadata: { width: 320, height: 180, format: "png" }, thumbnailUrl: null, thumbnailKey: null },
    })
    expect(stored.storedImage).toBeNull()
    expect((db.inserted[0]!.metadata as Record<string, unknown>).storedImage).toBeUndefined()
  })

  it("stays off a record whose file is at another address", () => {
    const row = uploadedMediaRow(
      { userId: "user-1", category: "image", mime: "image/png", r2Key: "k", publicUrl: URL, filename: "a.png", originalFilename: "a.png", sourceColumns: { source: "web", source_detail: null } },
      { sizeBytes: 1, metadata: null, thumbnailUrl: null, storedImage: { url: "https://cdn.test/uploads/images/other.png", width: 10, height: 10 } },
    )
    expect((row.metadata as Record<string, unknown>).storedImage).toBeUndefined()
  })
})
