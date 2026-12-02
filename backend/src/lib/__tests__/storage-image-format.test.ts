import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Readable } from "node:stream"

// ---------------------------------------------------------------------------
// An image is stored as what its bytes are. Image Overlay asked for WebP wrote
// WebP bytes to `images/<id>.png` served as `image/png`; a WebP link saved to
// storage did the same, and so did a provider's WebP or JPEG result. Every
// image a writer stores — a local file, a saved link, a provider's result — is
// now keyed and typed by its own signature; any other file keeps the `.png`
// stamp.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const uploadParams: Array<{ Key: string; ContentType: string; bytes: number }> = []
  const safeFetchMock = vi.fn()
  const mockSend = vi.fn().mockResolvedValue({ ContentLength: 99 })
  return { uploadParams, safeFetchMock, mockSend }
})

vi.mock("@aws-sdk/client-s3", () => {
  class MockS3Client {
    send = mocks.mockSend
  }
  class Passthrough {
    constructor(params: unknown) {
      Object.assign(this, params)
    }
  }
  return {
    S3Client: MockS3Client,
    PutObjectCommand: Passthrough,
    DeleteObjectCommand: Passthrough,
    DeleteObjectsCommand: Passthrough,
    CopyObjectCommand: Passthrough,
    HeadObjectCommand: Passthrough,
  }
})

vi.mock("@aws-sdk/lib-storage", () => {
  class MockUpload {
    private body: Readable
    private params: { Key: string; ContentType: string }
    constructor({ params }: { params: { Body: Readable; Key: string; ContentType: string } }) {
      this.body = params.Body
      this.params = params
    }
    async done() {
      let bytes = 0
      for await (const chunk of this.body) bytes += (chunk as Buffer).length
      mocks.uploadParams.push({ Key: this.params.Key, ContentType: this.params.ContentType, bytes })
      return {}
    }
    async abort() {
      return {}
    }
  }
  return { Upload: MockUpload }
})

vi.mock("@/lib/config.js", () => ({
  config: {
    R2_ACCOUNT_ID: "test-account",
    R2_ACCESS_KEY_ID: "test-key",
    R2_SECRET_ACCESS_KEY: "test-secret",
    R2_BUCKET_NAME: "test-bucket",
    R2_PUBLIC_URL: "https://r2.test.com",
    EDITION: "cloud",
  },
}))

vi.mock("@/utils/file-validation.js", () => ({
  updateStorageUsage: vi.fn().mockResolvedValue(undefined),
  reserveStorageIfWithinLimit: vi.fn().mockResolvedValue(true),
  refundStorage: vi.fn().mockResolvedValue(undefined),
  getSizeLimit: vi.fn(() => 1_000_000),
}))

vi.mock("@/lib/image-dimensions.js", () => ({
  IMAGE_HEADER_MAX_READ_BYTES: 64,
  noteStoredImage: vi.fn().mockResolvedValue(undefined),
  forgetStoredImage: vi.fn(),
}))

vi.mock("@/lib/safe-fetch.js", () => ({
  safeFetch: mocks.safeFetchMock,
}))

import { uploadToR2, uploadFileToR2 } from "@/lib/storage.js"

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)])
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(40)])
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(40)])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

/** A response whose body arrives in the given chunks. */
function makeResponse(chunks: Buffer[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c))
      controller.close()
    },
  })
  return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response
}

const workDir = mkdtempSync(join(tmpdir(), "storage-image-format-"))
function localFile(name: string, bytes: Buffer): string {
  const path = join(workDir, name)
  writeFileSync(path, bytes)
  return path
}

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true })
})

beforeEach(() => {
  mocks.uploadParams.length = 0
  mocks.safeFetchMock.mockReset()
  mocks.mockSend.mockClear()
})

describe("uploadFileToR2 — an image is keyed and typed by its own bytes", () => {
  it.each([
    ["webp", WEBP, "images/job-1.webp", "image/webp"],
    ["jpeg", JPEG, "images/job-1.jpg", "image/jpeg"],
    ["gif", GIF, "images/job-1.gif", "image/gif"],
    ["png", PNG, "images/job-1.png", "image/png"],
  ])("a %s file ⇒ %s", async (_name, bytes, key, contentType) => {
    // The file's own name says .png: the bytes win (an overlay's output path).
    const url = await uploadFileToR2(localFile("output.png", bytes), "job-1", "image", "user-1")
    expect(url).toBe(`https://r2.test.com/${key}`)
    expect(mocks.uploadParams).toEqual([{ Key: key, ContentType: contentType, bytes: bytes.length }])
  })

  it("an SVG or an unknown file keeps the .png stamp (never served as image/svg+xml)", async () => {
    await uploadFileToR2(localFile("a.svg", SVG), "job-2", "image", "user-1")
    await uploadFileToR2(localFile("b.bin", Buffer.alloc(64)), "job-3", "image", "user-1")
    await uploadFileToR2(localFile("c.png", Buffer.alloc(0)), "job-4", "image", "user-1")
    expect(mocks.uploadParams.map((p) => [p.Key, p.ContentType])).toEqual([
      ["images/job-2.png", "image/png"],
      ["images/job-3.png", "image/png"],
      ["images/job-4.png", "image/png"],
    ])
  })

  it("a suffixed id (an overlay's mask or platform variant) keeps its suffix", async () => {
    const url = await uploadFileToR2(localFile("v.webp", WEBP), "job-5-instagram", "image", "user-1")
    expect(url).toBe("https://r2.test.com/images/job-5-instagram.webp")
  })

  it("the cancellable upload path uses the same key and content type", async () => {
    const url = await uploadFileToR2(localFile("s.webp", WEBP), "job-6", "image", "user-1", { signal: new AbortController().signal })
    expect(url).toBe("https://r2.test.com/images/job-6.webp")
    const put = mocks.mockSend.mock.calls.map((c) => c[0] as { Key?: string; ContentType?: string }).find((c) => c.Key === "images/job-6.webp")
    expect(put?.ContentType).toBe("image/webp")
  })

  it("a video file is not sniffed", async () => {
    const url = await uploadFileToR2(localFile("v.mp4", WEBP), "job-7", "video", "user-1")
    expect(url).toBe("https://r2.test.com/videos/job-7.mp4")
  })
})

describe("uploadToR2 — an image is keyed and typed by its own bytes", () => {
  it("a provider's WebP result is stored as the WebP it is, whatever its address says", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([WEBP]))
    const url = await uploadToR2("https://x.example.com/a.png", "job-10", "image", "user-1")
    expect(url).toBe("https://r2.test.com/images/job-10.webp")
    expect(mocks.uploadParams).toEqual([{ Key: "images/job-10.webp", ContentType: "image/webp", bytes: WEBP.length }])
  })

  it("a variant id keeps its suffix", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([JPEG]))
    const url = await uploadToR2("https://x.example.com/a", "job-10-v1", "image", "user-1")
    expect(url).toBe("https://r2.test.com/images/job-10-v1.jpg")
  })

  it.each([
    ["webp", WEBP, "images/job-11.webp", "image/webp"],
    ["jpeg", JPEG, "images/job-11.jpg", "image/jpeg"],
    ["png", PNG, "images/job-11.png", "image/png"],
    ["svg", SVG, "images/job-11.png", "image/png"],
  ])("a saved %s ⇒ %s, every byte stored", async (_name, bytes, key, contentType) => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([bytes]))
    const url = await uploadToR2("https://x.example.com/download", "job-11", "image", "user-1", { reserveQuota: true })
    expect(url).toBe(`https://r2.test.com/${key}`)
    expect(mocks.uploadParams).toEqual([{ Key: key, ContentType: contentType, bytes: bytes.length }])
  })

  it("a signature split across chunks is still read, and nothing is lost", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([WEBP.subarray(0, 3), WEBP.subarray(3, 9), WEBP.subarray(9)]))
    const url = await uploadToR2("https://x.example.com/download", "job-12", "image", "user-1")
    expect(url).toBe("https://r2.test.com/images/job-12.webp")
    expect(mocks.uploadParams[0]!.bytes).toBe(WEBP.length)
  })

  it("a body shorter than a signature is stored under the .png stamp", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([Buffer.from([1, 2, 3])]))
    const url = await uploadToR2("https://x.example.com/download", "job-13", "image", "user-1")
    expect(url).toBe("https://r2.test.com/images/job-13.png")
    expect(mocks.uploadParams[0]!.bytes).toBe(3)
  })

  it("a video is not sniffed", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([WEBP]))
    const url = await uploadToR2("https://x.example.com/v", "job-14", "video", "user-1")
    expect(url).toBe("https://r2.test.com/videos/job-14.mp4")
  })
})
