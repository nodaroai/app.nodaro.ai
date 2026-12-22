import { Readable } from "node:stream"
import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"

/**
 * A Segment Objects cutout is a transparent PNG, and it stays one through the
 * store every cutout takes (finalizeJobWithMedia → uploadImageMaybeWatermark,
 * the first cutout and each other alike): kept byte for byte on a paid run,
 * watermarked as a PNG with its transparency on a free run, and recompressed
 * to a WebP that keeps its transparency when it is over the stored-image cap.
 * Through the REAL storage writers, the REAL watermark and real image codecs;
 * only the network edges are stubbed (the provider fetch, the object store).
 */

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  /** Every object written: its key, content type and bytes. */
  stored: [] as Array<{ key: string; contentType: string; body: Buffer }>,
}))

vi.mock("@/lib/config.js", async (importOriginal) => {
  const orig = (await importOriginal()) as { config: Record<string, unknown> }
  return {
    ...orig,
    config: { ...orig.config, R2_PUBLIC_URL: "https://r2.test.com", R2_BUCKET_NAME: "test-bucket", R2_SHARED_WITH_RELAY_TARGET: false },
    hasCredits: () => false,
  }
})
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock("@/lib/safe-fetch.js", () => ({ safeFetch: mocks.safeFetch, isPrivateOrReservedIP: () => false }))
vi.mock("@aws-sdk/client-s3", () => {
  class Command {
    constructor(params: Record<string, unknown>) {
      Object.assign(this, params)
    }
  }
  class PutObjectCommand extends Command {}
  return {
    S3Client: class {
      send = async (cmd: { Key?: string; ContentType?: string; Body?: unknown }) => {
        if (cmd instanceof PutObjectCommand) mocks.stored.push({ key: String(cmd.Key), contentType: String(cmd.ContentType), body: Buffer.from(cmd.Body as Buffer) })
        return {}
      }
    },
    GetObjectCommand: Command,
    PutObjectCommand,
    DeleteObjectCommand: Command,
    DeleteObjectsCommand: Command,
    CopyObjectCommand: Command,
    HeadObjectCommand: Command,
    ListObjectsV2Command: Command,
    CreateBucketCommand: Command,
    PutBucketPolicyCommand: Command,
  }
})
vi.mock("@aws-sdk/lib-storage", () => ({
  Upload: class {
    private params: { Key: string; ContentType: string; Body: Readable }
    constructor({ params }: { params: { Key: string; ContentType: string; Body: Readable } }) {
      this.params = params
    }
    async done() {
      const chunks: Buffer[] = []
      for await (const chunk of this.params.Body) chunks.push(Buffer.from(chunk as Buffer))
      mocks.stored.push({ key: this.params.Key, contentType: this.params.ContentType, body: Buffer.concat(chunks) })
      return {}
    }
  },
}))
vi.mock("@/utils/file-validation.js", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  updateStorageUsage: vi.fn().mockResolvedValue(undefined),
  reserveStorageIfWithinLimit: vi.fn().mockResolvedValue(true),
  refundStorage: vi.fn().mockResolvedValue(undefined),
}))

import { uploadImageMaybeWatermark } from "@/workers/shared.js"

const SIDE = 64

/** A cutout as the model returns it: an opaque red square in the middle of a fully transparent PNG. */
async function cutout(): Promise<Buffer> {
  const square = await sharp({ create: { width: SIDE / 2, height: SIDE / 2, channels: 4, background: { r: 220, g: 30, b: 30, alpha: 1 } } }).png().toBuffer()
  return sharp({ create: { width: SIDE, height: SIDE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: square, top: SIDE / 4, left: SIDE / 4 }])
    .png()
    .toBuffer()
}

/** The alpha of the pixel at (x, y). */
async function alphaAt(image: Buffer, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return data[(y * info.width + x) * info.channels + 3]!
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.stored.length = 0
})

describe("a Segment Objects cutout keeps its transparency through the store", () => {
  it("a paid run: the PNG is stored as delivered, as image/png", async () => {
    const png = await cutout()
    mocks.safeFetch.mockResolvedValueOnce(new Response(new Uint8Array(png)))
    const url = await uploadImageMaybeWatermark("https://provider.example/cut.png", "job-1-objects-1", "user-1", false)
    expect(url).toBe("https://r2.test.com/images/job-1-objects-1.png")
    const [stored] = mocks.stored
    expect([stored!.key, stored!.contentType]).toEqual(["images/job-1-objects-1.png", "image/png"])
    expect(stored!.body.equals(png)).toBe(true)
  })

  it("a free run: watermarked, still a PNG with its transparent background and opaque object", async () => {
    mocks.safeFetch.mockResolvedValueOnce(new Response(new Uint8Array(await cutout())))
    const url = await uploadImageMaybeWatermark("https://provider.example/cut.png", "job-1", "user-1", true)
    expect(url).toBe("https://r2.test.com/images/job-1.png")
    const [stored] = mocks.stored
    expect(stored!.contentType).toBe("image/png")
    const meta = await sharp(stored!.body).metadata()
    expect([meta.format, meta.hasAlpha, meta.width, meta.height]).toEqual(["png", true, SIDE, SIDE])
    expect(await alphaAt(stored!.body, 1, 1)).toBe(0)
    expect(await alphaAt(stored!.body, SIDE / 2, SIDE / 2)).toBe(255)
  })

  it("over the stored-image cap: recompressed to a WebP that keeps its transparency", async () => {
    const png = await cutout()
    // The provider says the file is larger than the cap, so the store refuses it and recompresses.
    mocks.safeFetch
      .mockResolvedValueOnce(new Response(new Uint8Array(png), { headers: { "content-length": String(1024 * 1024 * 1024) } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(png)))
    const url = await uploadImageMaybeWatermark("https://provider.example/cut.png", "job-1", "user-1", false)
    expect(url).toBe("https://r2.test.com/images/job-1.webp")
    const [stored] = mocks.stored
    expect(stored!.contentType).toBe("image/webp")
    const meta = await sharp(stored!.body).metadata()
    expect([meta.format, meta.hasAlpha]).toEqual(["webp", true])
    expect(await alphaAt(stored!.body, 1, 1)).toBe(0)
    expect(await alphaAt(stored!.body, SIDE / 2, SIDE / 2)).toBe(255)
  })
})
