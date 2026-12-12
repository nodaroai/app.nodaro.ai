import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Readable } from "node:stream"

// ---------------------------------------------------------------------------
// A provider's audio result is stored as what its bytes are. Suno answers an
// MP3, and every result copied from a link was keyed `audios/<id>.wav` and
// served as `audio/wav` whatever it held (seen 2026-12-12: a mashup's ".wav"
// was a 190 kbps MP3). A result copied from a link is now keyed and typed by
// its own signature; a file with no audio signature listed keeps the `.wav`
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

import { uploadToR2 } from "@/lib/storage.js"

const pad = Buffer.alloc(40)
const MP3_TAGGED = Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0, 0, 0, 0, 0]), pad])
const MP3_FRAME = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), pad])
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), pad])
const M4A = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A "), pad])
const FLAC = Buffer.concat([Buffer.from("fLaC"), pad])
const OGG = Buffer.concat([Buffer.from("OggS"), pad])
const AAC = Buffer.concat([Buffer.from([0xff, 0xf1, 0x50, 0x80]), pad])
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), pad])
const UNKNOWN = Buffer.from("not a sound at all, just some words in a file")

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

beforeEach(() => {
  mocks.uploadParams.length = 0
  mocks.safeFetchMock.mockReset()
})

describe("uploadToR2: an audio result is stored as what its bytes are", () => {
  it.each([
    ["an MP3 with a tag", MP3_TAGGED, "mp3", "audio/mpeg"],
    ["an MP3 with no tag", MP3_FRAME, "mp3", "audio/mpeg"],
    ["an M4A", M4A, "m4a", "audio/mp4"],
    ["a FLAC", FLAC, "flac", "audio/flac"],
    ["an Ogg", OGG, "ogg", "audio/ogg"],
    ["an AAC", AAC, "aac", "audio/aac"],
  ])("%s is keyed and typed as itself, never as a WAV", async (_name, bytes, ext, contentType) => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([bytes]))
    const url = await uploadToR2("https://provider.example/result", "job-1", "audio")
    expect(url).toBe(`https://r2.test.com/audios/job-1.${ext}`)
    expect(mocks.uploadParams).toEqual([{ Key: `audios/job-1.${ext}`, ContentType: contentType, bytes: bytes.length }])
  })

  it("a WAV stays a WAV", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([WAV]))
    expect(await uploadToR2("https://provider.example/result.mp3", "job-2", "audio")).toBe("https://r2.test.com/audios/job-2.wav")
    expect(mocks.uploadParams[0]).toMatchObject({ Key: "audios/job-2.wav", ContentType: "audio/wav" })
  })

  it.each([
    ["a file with no audio signature", UNKNOWN],
    ["a container this store has no audio name for", WEBM],
    ["an empty file", Buffer.alloc(0)],
  ])("%s keeps the .wav stamp", async (_name, bytes) => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse(bytes.length ? [bytes] : []))
    expect(await uploadToR2("https://provider.example/result", "job-3", "audio")).toBe("https://r2.test.com/audios/job-3.wav")
    expect(mocks.uploadParams).toEqual([{ Key: "audios/job-3.wav", ContentType: "audio/wav", bytes: bytes.length }])
  })

  it("reads the signature across chunks and stores every byte", async () => {
    const whole = Buffer.concat([MP3_TAGGED, Buffer.alloc(5000, 7)])
    mocks.safeFetchMock.mockResolvedValue(makeResponse([whole.subarray(0, 2), whole.subarray(2, 9), whole.subarray(9)]))
    await uploadToR2("https://provider.example/result", "job-4", "audio")
    expect(mocks.uploadParams).toEqual([{ Key: "audios/job-4.mp3", ContentType: "audio/mpeg", bytes: whole.length }])
  })

  it("the link's name and the server's word are not asked: a '.wav' link of MP3 bytes is an MP3", async () => {
    const response = makeResponse([MP3_FRAME])
    ;(response.headers as Headers).set("content-type", "audio/wav")
    mocks.safeFetchMock.mockResolvedValue(response)
    expect(await uploadToR2("https://provider.example/song.wav", "job-5", "audio")).toBe("https://r2.test.com/audios/job-5.mp3")
  })

  it("a video is untouched by it", async () => {
    mocks.safeFetchMock.mockResolvedValue(makeResponse([MP3_TAGGED]))
    expect(await uploadToR2("https://provider.example/clip", "job-6", "video")).toBe("https://r2.test.com/videos/job-6.mp4")
  })
})
