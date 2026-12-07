// The frames an agent asks of the editor tab: checked, decoded and re-encoded, asked of the upload policy, and stored briefly under their own prefix.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import sharp from "sharp"

const storage = vi.hoisted(() => ({
  uploads: [] as Array<{ key: string; contentType: string; trackUserId: unknown; options: unknown; buffer: Buffer }>,
}))
vi.mock("@/lib/storage.js", () => ({
  uploadBufferToR2: vi.fn(async (buffer: Buffer, key: string, contentType: string, trackUserId?: string, _conditional?: unknown, options?: unknown) => {
    storage.uploads.push({ key, contentType, trackUserId, options, buffer })
    return `https://cdn.example.com/${key}`
  }),
}))

import { clearUploadPolicies, registerUploadPolicy, type UploadCheckInput } from "../../../../lib/upload-policy.js"
import { EditorAgentRefusal } from "../errors.js"
import { MAX_FRAMES } from "../keys.js"
import { createFrameStore, FRAME_CACHE_CONTROL, frameBytesOf, MAX_FRAME_BYTES, MAX_FRAME_HEIGHT, MAX_FRAME_WIDTH, reencodedFrame } from "../frames-store.js"

const SID = `eas_${"c".repeat(32)}`
const CID = "cmd_00000000-0000-4000-8000-000000000001"
const USER = "00000000-0000-4000-8000-000000000001"
const NOW = Date.parse("2026-12-07T10:00:00Z")

/** A real JPEG of `width` × `height`. */
const jpegBytes = (width = 64, height = 36, shade = 120) =>
  sharp({ create: { width, height, channels: 3, background: { r: shade, g: 80, b: 40 } } }).jpeg({ quality: 70 }).toBuffer()
const b64 = (bytes: Buffer) => bytes.toString("base64")

let small: string
let other: string
let wide: string

beforeAll(async () => {
  small = b64(await jpegBytes())
  other = b64(await jpegBytes(80, 45, 200))
  wide = b64(await jpegBytes(MAX_FRAME_WIDTH + 1, 100))
})

afterEach(() => {
  clearUploadPolicies()
  storage.uploads.length = 0
})

const store = () => createFrameStore({ now: () => NOW })

async function refusalOf(promise: Promise<unknown>): Promise<EditorAgentRefusal> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(EditorAgentRefusal)
  return err as EditorAgentRefusal
}

/** JPEG-looking bytes that are not a picture: the first bytes only. */
function fakeJpeg(size = 64): string {
  const bytes = Buffer.alloc(size, 7)
  bytes[0] = 0xff
  bytes[1] = 0xd8
  bytes[2] = 0xff
  return bytes.toString("base64")
}

describe("editor agent frames", () => {
  it("a body that is not base64 of a JPEG, or above 512 KiB, is refused before it is decoded", () => {
    expect(frameBytesOf(small)).not.toBeNull()
    expect(frameBytesOf(Buffer.from("\x89PNG\r\n\x1a\n0000").toString("base64"))).toBeNull()
    expect(frameBytesOf(fakeJpeg(MAX_FRAME_BYTES))).not.toBeNull()
    expect(frameBytesOf(fakeJpeg(MAX_FRAME_BYTES + 1))).toBeNull()
    expect(frameBytesOf("not base64!")).toBeNull()
    expect(frameBytesOf("")).toBeNull()
  })

  it("only a JPEG that decodes, within 1280 wide and 2048 tall, is taken", async () => {
    expect(await reencodedFrame(Buffer.from(small, "base64"))).not.toBeNull()
    // The first bytes of a JPEG and nothing more.
    expect(await reencodedFrame(Buffer.from(fakeJpeg(), "base64"))).toBeNull()
    // Another format, whatever it starts with.
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toBuffer()
    expect(await reencodedFrame(png)).toBeNull()
    expect(await reencodedFrame(Buffer.from(wide, "base64"))).toBeNull()
    expect(await reencodedFrame(await jpegBytes(64, MAX_FRAME_HEIGHT + 1))).toBeNull()
    expect(await reencodedFrame(await jpegBytes(MAX_FRAME_WIDTH, MAX_FRAME_HEIGHT))).not.toBeNull()
    // A picture cut short does not decode.
    const whole = Buffer.from(small, "base64")
    expect(await reencodedFrame(whole.subarray(0, Math.floor(whole.length / 2)))).toBeNull()
  })

  it("an answer with any image refused stores nothing", async () => {
    const gif = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small, Buffer.from("GIF89a").toString("base64")] } }))
    expect(gif.code).toBe("frames_refused")
    const fake = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small, fakeJpeg()] } }))
    expect(fake.code).toBe("frames_refused")
    expect(fake.details).toEqual({ image: "1" })
    const tooWide = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small], sheet: wide } }))
    expect(tooWide.details).toEqual({ image: "sheet" })
    const big = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small], sheet: fakeJpeg(MAX_FRAME_BYTES + 3) } }))
    expect(big.code).toBe("frames_refused")
    const none = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [] } }))
    expect(none.code).toBe("frames_refused")
    const many = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: Array.from({ length: MAX_FRAMES + 1 }, () => small) } }))
    expect(many.code).toBe("frames_refused")
    expect(storage.uploads).toEqual([])
  })

  it("the upload policy is asked about the re-encoded bytes, with lane editor-frame, and can deny", async () => {
    const seen: UploadCheckInput[] = []
    registerUploadPolicy({
      id: "frames",
      check: (input) => {
        seen.push(input)
        return input.filename === "sheet.jpg" ? { allow: false, reason: "Not here." } : { allow: true }
      },
    })
    const denied = await refusalOf(store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small, other], sheet: small } }))
    expect(denied.code).toBe("upload_blocked")
    expect(denied.details).toEqual({ policyMessage: "Not here." })
    expect(seen.map((s) => [s.lane, s.kind, s.mime, s.userId, s.filename])).toEqual([
      ["editor-frame", "image", "image/jpeg", USER, "0.jpg"],
      ["editor-frame", "image", "image/jpeg", USER, "1.jpg"],
      ["editor-frame", "image", "image/jpeg", USER, "sheet.jpg"],
    ])
    for (const s of seen) {
      expect(Buffer.isBuffer(s.buffer)).toBe(true)
      expect(s.sizeBytes).toBe((s.buffer as Buffer).length)
      expect((await sharp(s.buffer as Buffer).metadata()).format).toBe("jpeg")
    }
    // Every image is asked before any is stored.
    expect(storage.uploads).toEqual([])
  })

  it("what is stored is a re-encoded copy: bytes riding after the picture are not kept", async () => {
    const payload = "AN-UNRELATED-FILE-RIDING-ALONG"
    const carrying = b64(Buffer.concat([Buffer.from(small, "base64"), Buffer.from(payload.repeat(20))]))
    const stored = await store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [carrying] } })
    expect(storage.uploads).toHaveLength(1)
    expect(storage.uploads[0].buffer.includes(payload)).toBe(false)
    expect((await sharp(storage.uploads[0].buffer).metadata()).format).toBe("jpeg")
    // The one frame is the image seen inline: the stored copy, not what the tab sent.
    expect(stored.image).toEqual({ mimeType: "image/jpeg", data: storage.uploads[0].buffer.toString("base64") })
  })

  it("frames are stored under editor-frames-tmp, never cached, and do not count against storage", async () => {
    const stored = await store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small, other], sheet: small } })
    expect(storage.uploads).toHaveLength(3)
    for (const upload of storage.uploads) {
      expect(upload.key).toMatch(new RegExp(`^editor-frames-tmp/${SID}/${CID}/(0|1|sheet)-[0-9a-f]{16}\\.jpg$`))
      expect(upload.contentType).toBe("image/jpeg")
      expect(upload.trackUserId).toBeUndefined()
      expect(upload.options).toEqual({ cacheControl: FRAME_CACHE_CONTROL })
    }
    expect(FRAME_CACHE_CONTROL).toBe("private, no-store")
    expect(stored.urls).toEqual(storage.uploads.slice(0, 2).map((u) => `https://cdn.example.com/${u.key}`))
    expect(stored.sheetUrl).toBe(`https://cdn.example.com/${storage.uploads[2]!.key}`)
    expect(new Date(stored.expiresAt).toISOString()).toBe("2026-12-08T10:00:00.000Z")
    // The sheet is what an agent sees inline.
    expect(stored.image).toEqual({ mimeType: "image/jpeg", data: storage.uploads[2]!.buffer.toString("base64") })
  })

  it("several frames without a sheet give no inline image", async () => {
    const several = await store()({ sessionId: SID, commandId: CID, userId: USER, images: { frames: [small, other] } })
    expect(several.urls).toHaveLength(2)
    expect(several.sheetUrl).toBeUndefined()
    expect(several.image).toBeUndefined()
  })
})
