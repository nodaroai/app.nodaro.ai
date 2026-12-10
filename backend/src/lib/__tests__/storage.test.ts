import { Readable } from "node:stream"
import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => {
  // MUTABLE on purpose: the shared-bucket passthrough (spec §9.2) is read as
  // `config.R2_SHARED_WITH_RELAY_TARGET` at call time inside uploadToR2, so a
  // test flips this field and resets it in beforeEach. A frozen literal would
  // make the flag untestable without a second test file.
  const config = {
    R2_ACCOUNT_ID: "test-account",
    R2_ACCESS_KEY_ID: "test-key",
    R2_SECRET_ACCESS_KEY: "test-secret",
    R2_BUCKET_NAME: "test-bucket",
    R2_PUBLIC_URL: "https://r2.test.com",
    R2_SHARED_WITH_RELAY_TARGET: false,
    EDITION: "cloud",
  }
  const mockSend = vi.fn().mockResolvedValue({})
  const putCalls: unknown[] = []
  const deleteCalls: unknown[] = []
  const deleteObjectsCalls: unknown[] = []
  const uploadBodies: unknown[] = []
  const copyCalls: unknown[] = []
  const headCalls: unknown[] = []
  const safeFetchMock = vi.fn()
  return { config, mockSend, putCalls, deleteCalls, deleteObjectsCalls, uploadBodies, copyCalls, headCalls, safeFetchMock }
})

vi.mock("@aws-sdk/client-s3", () => {
  class MockS3Client {
    send = mocks.mockSend
  }
  class MockPutObjectCommand {
    constructor(params: unknown) {
      Object.assign(this, params)
      mocks.putCalls.push(params)
    }
  }
  class MockDeleteObjectCommand {
    constructor(params: unknown) {
      Object.assign(this, params)
      mocks.deleteCalls.push(params)
    }
  }
  class MockDeleteObjectsCommand {
    constructor(params: unknown) {
      Object.assign(this, params)
      mocks.deleteObjectsCalls.push(params)
    }
  }
  class MockCopyObjectCommand {
    constructor(params: unknown) {
      Object.assign(this, params)
      mocks.copyCalls.push(params)
    }
  }
  class MockHeadObjectCommand {
    constructor(params: unknown) {
      Object.assign(this, params)
      mocks.headCalls.push(params)
    }
  }
  return {
    S3Client: MockS3Client,
    GetObjectCommand: class { constructor(params: unknown) { Object.assign(this, params) } },
    PutObjectCommand: MockPutObjectCommand,
    DeleteObjectCommand: MockDeleteObjectCommand,
    DeleteObjectsCommand: MockDeleteObjectsCommand,
    CopyObjectCommand: MockCopyObjectCommand,
    HeadObjectCommand: MockHeadObjectCommand,
  }
})

// Drain the body stream so our byte-counter Transform runs end-to-end.
// Real `@aws-sdk/lib-storage` Upload consumes the Body stream; mocking that
// read faithfully is what lets size-enforcement tests fail as expected.
vi.mock("@aws-sdk/lib-storage", () => {
  class MockUpload {
    private body: Readable
    constructor({ params }: { params: { Body: Readable } }) {
      this.body = params.Body
      mocks.uploadBodies.push(params.Body)
    }
    async done() {
      for await (const _ of this.body) {
        // consume; errors in the body (e.g. size-limit Transform) surface here
      }
      return {}
    }
    async abort() {
      return {}
    }
  }
  return { Upload: MockUpload }
})

vi.mock("@/lib/config.js", () => ({
  config: mocks.config,
}))

vi.mock("@/utils/file-validation.js", () => ({
  updateStorageUsage: vi.fn().mockResolvedValue(undefined),
  reserveStorageIfWithinLimit: vi.fn().mockResolvedValue(true),
  refundStorage: vi.fn().mockResolvedValue(undefined),
  // Small caps keep size tests cheap; real values are 25MB/500MB/50MB.
  getSizeLimit: vi.fn((category: string) =>
    category === "image" ? 1024 : category === "video" ? 4096 : 2048,
  ),
}))

vi.mock("@/lib/safe-fetch.js", () => ({
  safeFetch: mocks.safeFetchMock,
}))

// The source download's pauses between re-sends resolve at once.
const pauses = vi.hoisted(() => ({ sleep: vi.fn(async (_ms: number) => undefined) }))
vi.mock("@/lib/sleep.js", () => pauses)

// The legal hold (lib/legal-hold.ts): the keys the database says are evidence.
const hold = vi.hoisted(() => ({ held: new Set<string>(), unavailable: false }))
vi.mock("@/lib/legal-hold.js", () => {
  class LegalHoldUnavailableError extends Error {}
  return {
    LegalHoldUnavailableError,
    heldAmong: vi.fn(async (keys: readonly string[]) => {
      if (hold.unavailable) throw new LegalHoldUnavailableError("down")
      return new Set(keys.filter((k) => hold.held.has(k)))
    }),
  }
})

import {
  uploadToR2,
  uploadBufferToR2,
  deleteFromR2,
  batchDeleteFromR2,
  headR2Object,
  r2KeyFromOurUrl,
  mediaObjectKey,
  copyRecastObject,
  moveObjectToEvidence,
  restoreObjectFromEvidence,
  StorageLimitError,
  isStorageLimitError,
} from "@/lib/storage.js"
import { KEPT_STORAGE_PREFIXES } from "@/lib/kept-storage-prefixes.js"
import { STORAGE_LINK_COPY_FETCH_MS } from "@/lib/storage-timeouts.js"

describe("StorageLimitError / isStorageLimitError (the typed quota signal callers stop on)", () => {
  it("recognizes the typed error and the legacy message prefix; rejects everything else", () => {
    const typed = new StorageLimitError(1024)
    expect(isStorageLimitError(typed)).toBe(true)
    expect(typed.code).toBe("storage-limit-exceeded")
    expect(typed.message).toContain("storage-limit-exceeded")
    // The message prefix stays detectable, so a wrapped/rethrown legacy error still counts.
    expect(isStorageLimitError(new Error("storage-limit-exceeded: atomic reservation refused"))).toBe(true)
    expect(isStorageLimitError(new Error("network down"))).toBe(false)
    expect(isStorageLimitError("nope")).toBe(false)
    expect(isStorageLimitError(null)).toBe(false)
  })
})

describe("copyRecastObject (recast fork)", () => {
  beforeEach(() => {
    mocks.copyCalls.length = 0
    mocks.headCalls.length = 0
    mocks.mockSend.mockResolvedValue({ ContentLength: 4242 })
  })

  it("copies R2-to-R2 to the fork key with an audio-correct ContentType and returns the source size", async () => {
    const result = await copyRecastObject("https://r2.test.com/audios/orig-music-s1.wav", "audios/fork-x9f-music-s1.wav")
    expect(result).toEqual({ url: "https://r2.test.com/audios/fork-x9f-music-s1.wav", bytes: 4242 })
    expect(mocks.copyCalls).toHaveLength(1)
    expect(mocks.copyCalls[0]).toMatchObject({
      Bucket: "test-bucket",
      Key: "audios/fork-x9f-music-s1.wav",
      CopySource: "/test-bucket/audios/orig-music-s1.wav",
      ContentType: "audio/wav",
      MetadataDirective: "REPLACE",
    })
  })

  it("sets video/mp4 for an mp4 dest and image/png for a png dest", async () => {
    await copyRecastObject("https://r2.test.com/videos/orig-seg1.mp4", "videos/fork-x1-seg1.mp4")
    await copyRecastObject("https://r2.test.com/images/orig-board.png", "images/fork-x2-board.png")
    expect((mocks.copyCalls[0] as { ContentType: string }).ContentType).toBe("video/mp4")
    expect((mocks.copyCalls[1] as { ContentType: string }).ContentType).toBe("image/png")
  })

  it("a failed source HEAD does not report 0 bytes: the copy's size is read from the destination", async () => {
    // The caller reserves quota from `bytes` — 0 would reserve nothing for a copy that happened.
    mocks.mockSend.mockImplementation(async (cmd: { constructor: { name: string }; Key?: string }) => {
      if (cmd.constructor.name === "MockHeadObjectCommand") {
        if (cmd.Key === "videos/orig-big.mp4") throw Object.assign(new Error("timed out"), { name: "TimeoutError" })
        return { ContentLength: 7_000_000_000 }
      }
      return {}
    })
    const result = await copyRecastObject("https://r2.test.com/videos/orig-big.mp4", "videos/fork-x3-big.mp4")
    expect(result).toEqual({ url: "https://r2.test.com/videos/fork-x3-big.mp4", bytes: 7_000_000_000 })
    expect(mocks.copyCalls).toHaveLength(1)
  })

  it("throws on a foreign (non-R2) source URL rather than silently pointing at it", async () => {
    await expect(copyRecastObject("https://evil.example.com/x.wav", "audios/fork-x.wav")).rejects.toThrow()
  })
})

describe("mediaObjectKey (#754)", () => {
  it("pluralizes the type and defaults the extension per media type", () => {
    expect(mediaObjectKey("job-1", "audio")).toBe("audios/job-1.wav")
    expect(mediaObjectKey("job-1", "video")).toBe("videos/job-1.mp4")
    expect(mediaObjectKey("job-1", "image")).toBe("images/job-1.png")
  })
  it("takes an explicit extension for writers that already encoded (mp3 speech, revoice)", () => {
    expect(mediaObjectKey("job-1", "audio", "mp3")).toBe("audios/job-1.mp3")
  })
})
import {
  updateStorageUsage,
  reserveStorageIfWithinLimit,
  refundStorage,
} from "@/utils/file-validation.js"

// Build a fetch-Response-like object with a WHATWG ReadableStream body.
// `chunks` are emitted in order; pass `headerLength` to advertise a
// Content-Length (may be a lie or omitted entirely).
function makeResponse({
  chunks,
  headerLength,
  ok = true,
  status = 200,
}: {
  chunks: Uint8Array[]
  headerLength?: number | null
  ok?: boolean
  status?: number
}) {
  const headers = new Headers()
  if (headerLength !== null && headerLength !== undefined) {
    headers.set("content-length", String(headerLength))
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c)
      controller.close()
    },
  })
  return { ok, status, headers, body } as unknown as Response
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockSend.mockResolvedValue({})
  mocks.putCalls.length = 0
  mocks.deleteCalls.length = 0
  mocks.deleteObjectsCalls.length = 0
  mocks.uploadBodies.length = 0
  mocks.safeFetchMock.mockReset()
  // Default OFF — every pre-existing test in this file asserts the copy
  // behaviour, which is what the flag must leave untouched.
  mocks.config.R2_SHARED_WITH_RELAY_TARGET = false
})

// ---------- uploadBufferToR2 ----------

describe("uploadBufferToR2", () => {
  it("calls send with PutObjectCommand params", async () => {
    const buf = Buffer.from("hello")
    await uploadBufferToR2(buf, "images/test.png", "image/png")

    expect(mocks.mockSend).toHaveBeenCalledTimes(1)
    expect(mocks.putCalls).toHaveLength(1)
    expect(mocks.putCalls[0]).toEqual(
      expect.objectContaining({
        Bucket: "test-bucket",
        Key: "images/test.png",
        Body: buf,
        ContentType: "image/png",
      }),
    )
  })

  it("stores with the year-long immutable cache header unless the caller names its own", async () => {
    await uploadBufferToR2(Buffer.from("a"), "images/a.png", "image/png")
    await uploadBufferToR2(Buffer.from("b"), "editor-frames-tmp/s/c/0.jpg", "image/jpeg", undefined, undefined, { cacheControl: "private, no-store" })
    expect(mocks.putCalls[0]).toEqual(expect.objectContaining({ CacheControl: "public, max-age=31536000, immutable" }))
    expect(mocks.putCalls[1]).toEqual(expect.objectContaining({ Key: "editor-frames-tmp/s/c/0.jpg", CacheControl: "private, no-store" }))
  })

  it("returns the correct R2 public URL", async () => {
    const url = await uploadBufferToR2(
      Buffer.from("data"),
      "videos/abc.mp4",
      "video/mp4",
    )

    expect(url).toBe("https://r2.test.com/videos/abc.mp4")
  })

  it("tracks storage when userId is provided", async () => {
    const buf = Buffer.from("track me")
    await uploadBufferToR2(buf, "images/t.png", "image/png", "user-123")

    expect(updateStorageUsage).toHaveBeenCalledWith("user-123", buf.length)
  })

  it("does not track storage when userId is omitted", async () => {
    await uploadBufferToR2(Buffer.from("no track"), "images/t.png", "image/png")

    expect(updateStorageUsage).not.toHaveBeenCalled()
  })
})

// ---------- deleteFromR2 ----------

describe("deleteFromR2", () => {
  it.each(["retained-images", "retained-videos"])("refuses a %s snapshot before sending a physical delete", async (prefix) => {
    await expect(deleteFromR2(`${prefix}/00000000-0000-4000-8000-000000000001`)).rejects.toThrow("cannot be deleted")
    expect(mocks.deleteCalls).toHaveLength(0)
  })
  it("skips a past build's styling file — never deleted, and never a refusal that stops a sweep", async () => {
    await expect(deleteFromR2("site-assets/assets/index-Dz56B_55.css")).resolves.toBeUndefined()
    expect(mocks.deleteCalls).toHaveLength(0)
  })
  it("skips a model maker's mark — the operator's file, which no user's asset row may delete", async () => {
    // Any address on our own storage can be saved as an asset a user owns
    // (POST /v1/library/save-generated); a permanent delete of that asset
    // reaches this call with the operator's key.
    await expect(deleteFromR2("brand/makers/google.svg")).resolves.toBeUndefined()
    expect(mocks.deleteCalls).toHaveLength(0)
  })
  it.each(KEPT_STORAGE_PREFIXES.map((k) => k.prefix))("skips every key under the kept prefix %s", async (prefix) => {
    await expect(deleteFromR2(`${prefix}some/file.svg`)).resolves.toBeUndefined()
    expect(mocks.deleteCalls).toHaveLength(0)
  })
  it("calls send with DeleteObjectCommand params", async () => {
    await deleteFromR2("images/old.png")

    expect(mocks.mockSend).toHaveBeenCalledTimes(1)
    expect(mocks.deleteCalls).toHaveLength(1)
    expect(mocks.deleteCalls[0]).toEqual(
      expect.objectContaining({
        Bucket: "test-bucket",
        Key: "images/old.png",
      }),
    )
  })
  it("leaves a key held as evidence of a complaint alone, with no physical delete", async () => {
    hold.held.add("images/evidence.png")
    try {
      await expect(deleteFromR2("images/evidence.png")).resolves.toBeUndefined()
      expect(mocks.deleteCalls).toHaveLength(0)
    } finally {
      hold.held.clear()
    }
  })
})

describe("batchDeleteFromR2 and the legal hold", () => {
  it("a hold that cannot be read deletes nothing and reports every key as failed (never kept), so the retry pass tries again", async () => {
    hold.unavailable = true
    try {
      const result = await batchDeleteFromR2(["images/evidence.png", "images/old.png"])
      expect(result.deleted).toBe(0)
      expect(result.errors).toBe(2)
      expect(result.kept).toEqual([])
      expect(result.notDeleted).toEqual(["images/evidence.png", "images/old.png"])
      expect(mocks.deleteObjectsCalls).toHaveLength(0)
      await expect(deleteFromR2("images/old.png")).rejects.toThrow("down")
      expect(mocks.deleteCalls).toHaveLength(0)
    } finally {
      hold.unavailable = false
    }
  })

  it("reports a held key as kept and not deleted, and deletes the rest", async () => {
    hold.held.add("images/evidence.png")
    try {
      const result = await batchDeleteFromR2(["images/evidence.png", "images/old.png"])
      expect(result.kept).toEqual(["images/evidence.png"])
      expect(result.notDeleted).toEqual(["images/evidence.png"])
      expect(mocks.deleteObjectsCalls).toHaveLength(1)
      expect(mocks.deleteObjectsCalls[0]).toEqual(expect.objectContaining({ Delete: { Objects: [{ Key: "images/old.png" }] } }))
    } finally {
      hold.held.clear()
    }
  })
})

describe("a restricted file's move to and from evidence (migration 583)", () => {
  // The bucket as a set of keys: HEAD answers from it, COPY and DELETE change it.
  const bucket = new Set<string>()
  const notFound = () => Object.assign(new Error("not found"), { name: "NotFound", $metadata: { httpStatusCode: 404 } })
  beforeEach(() => {
    bucket.clear()
    mocks.copyCalls.length = 0
    mocks.deleteCalls.length = 0
    mocks.headCalls.length = 0
    mocks.mockSend.mockImplementation(async (cmd: { constructor: { name: string }; Key?: string; CopySource?: string }) => {
      switch (cmd.constructor.name) {
        case "MockHeadObjectCommand":
          if (!bucket.has(cmd.Key!)) throw notFound()
          // One file's bytes wherever they sit: the same ETag at both ends.
          return { ContentLength: 12, ETag: '"same"' }
        case "MockCopyObjectCommand":
          bucket.add(cmd.Key!)
          return {}
        case "MockDeleteObjectCommand":
          bucket.delete(cmd.Key!)
          return {}
        default:
          return {}
      }
    })
  })

  it("copies the object under the evidence prefix, confirms it, then deletes the original — the one delete that asks no hold", async () => {
    bucket.add("videos/a.mp4")
    expect(await moveObjectToEvidence("videos/a.mp4", "r-1")).toBe("moved")
    expect([...bucket]).toEqual(["evidence/r-1/videos/a.mp4"])
    expect(mocks.copyCalls[0]).toMatchObject({ Key: "evidence/r-1/videos/a.mp4", CopySource: "/test-bucket/videos/a.mp4", MetadataDirective: "COPY" })
    expect(mocks.deleteCalls).toEqual([expect.objectContaining({ Key: "videos/a.mp4" })])
  })

  it("is idempotent: a move cut short is finished, a finished one is left alone, nothing stored is said so", async () => {
    bucket.add("videos/a.mp4")
    bucket.add("evidence/r-1/videos/a.mp4")
    expect(await moveObjectToEvidence("videos/a.mp4", "r-1")).toBe("moved")
    expect(mocks.copyCalls).toHaveLength(0)
    expect(mocks.deleteCalls).toHaveLength(1)
    expect(await moveObjectToEvidence("videos/a.mp4", "r-1")).toBe("already_there")
    expect(mocks.deleteCalls).toHaveLength(1)
    expect(await moveObjectToEvidence("videos/gone.mp4", "r-1")).toBe("missing")
    expect(mocks.copyCalls).toHaveLength(0)
  })

  it("a lift moves the bytes back to the same key and deletes the evidence copy", async () => {
    bucket.add("evidence/r-1/videos/a.mp4")
    expect(await restoreObjectFromEvidence("videos/a.mp4", "r-1")).toBe("moved")
    expect([...bucket]).toEqual(["videos/a.mp4"])
    expect(mocks.copyCalls[0]).toMatchObject({ Key: "videos/a.mp4", CopySource: "/test-bucket/evidence/r-1/videos/a.mp4" })
    expect(mocks.deleteCalls).toEqual([expect.objectContaining({ Key: "evidence/r-1/videos/a.mp4" })])
  })

  it("both ends holding different bytes: nothing is deleted, in either direction", async () => {
    const etags = new Map([["videos/a.mp4", '"new"'], ["evidence/r-1/videos/a.mp4", '"old"']])
    bucket.add("videos/a.mp4")
    bucket.add("evidence/r-1/videos/a.mp4")
    mocks.mockSend.mockImplementation(async (cmd: { constructor: { name: string }; Key?: string }) => {
      if (cmd.constructor.name === "MockHeadObjectCommand") {
        if (!bucket.has(cmd.Key!)) throw notFound()
        return { ContentLength: 12, ETag: etags.get(cmd.Key!) }
      }
      return {}
    })
    await expect(restoreObjectFromEvidence("videos/a.mp4", "r-1")).rejects.toThrow("different bytes")
    await expect(moveObjectToEvidence("videos/a.mp4", "r-1")).rejects.toThrow("different bytes")
    expect(mocks.deleteCalls).toHaveLength(0)
    expect(mocks.copyCalls).toHaveLength(0)
  })

  it("a key under a kept prefix (another restriction's evidence included) is never the ordinary side of a move", async () => {
    await expect(moveObjectToEvidence("evidence/r-0/videos/a.mp4", "r-1")).rejects.toThrow("kept prefix")
    await expect(restoreObjectFromEvidence("brand/makers/x.svg", "r-1")).rejects.toThrow("kept prefix")
    expect(mocks.headCalls).toHaveLength(0)
  })

  it("encodes the copy's source: a key with a space and a non-ASCII letter", async () => {
    bucket.add("videos/a b é.mp4")
    expect(await moveObjectToEvidence("videos/a b é.mp4", "r-1")).toBe("moved")
    expect(mocks.copyCalls[0]).toMatchObject({ CopySource: "/test-bucket/videos/a%20b%20%C3%A9.mp4" })
  })

  it("no writer writes under the evidence prefix", async () => {
    await expect(uploadBufferToR2(Buffer.from("x"), "evidence/r-1/videos/a.mp4", "video/mp4")).rejects.toThrow("evidence prefix")
    expect(mocks.putCalls).toHaveLength(0)
  })

  it("a copy that does not land leaves the original where it is", async () => {
    bucket.add("videos/a.mp4")
    mocks.mockSend.mockImplementation(async (cmd: { constructor: { name: string }; Key?: string }) => {
      if (cmd.constructor.name === "MockHeadObjectCommand") {
        if (cmd.Key === "videos/a.mp4") return { ContentLength: 12 }
        throw notFound()
      }
      return {}
    })
    await expect(moveObjectToEvidence("videos/a.mp4", "r-1")).rejects.toThrow("did not land")
    expect(mocks.deleteCalls).toHaveLength(0)
  })
})

describe("r2KeyFromOurUrl", () => {
  it("returns only the canonical object path from a signed URL", () => {
    expect(r2KeyFromOurUrl("https://r2.test.com/videos/base.mp4?X-Signature=secret#preview"))
      .toBe("videos/base.mp4")
  })

  it("rejects foreign, prefix-confused, malformed, and empty URLs", () => {
    expect(r2KeyFromOurUrl("https://foreign.example/videos/base.mp4")).toBeNull()
    expect(r2KeyFromOurUrl("https://r2.test.com.evil.example/videos/base.mp4")).toBeNull()
    expect(r2KeyFromOurUrl("not a URL")).toBeNull()
    expect(r2KeyFromOurUrl("https://r2.test.com/")).toBeNull()
  })
})

// ---------- batchDeleteFromR2 ----------

describe("batchDeleteFromR2", () => {
  it("refuses the entire batch when it contains retained bytes", async () => {
    await expect(batchDeleteFromR2(["images/ordinary.png", "retained-images/00000000-0000-4000-8000-000000000001"]))
      .rejects.toThrow("cannot be deleted")
    expect(mocks.deleteObjectsCalls).toHaveLength(0)
  })
  it("deletes the rest of a batch and leaves past builds' styling files where they are", async () => {
    mocks.mockSend.mockResolvedValueOnce({ Deleted: [{ Key: "images/a.png" }], Errors: [] })
    const result = await batchDeleteFromR2(["images/a.png", "site-assets/assets/index-Dz56B_55.css"])
    // The skipped file is still there: reported as not deleted, never as gone.
    expect(result).toEqual({ deleted: 1, errors: 0, notDeleted: ["site-assets/assets/index-Dz56B_55.css"], kept: ["site-assets/assets/index-Dz56B_55.css"] })
    expect(mocks.deleteObjectsCalls).toEqual([expect.objectContaining({ Delete: { Objects: [{ Key: "images/a.png" }] } })])
  })
  it("a batch of only archived styling files sends nothing", async () => {
    expect(await batchDeleteFromR2(["site-assets/assets/index-Dz56B_55.css"]))
      .toEqual({ deleted: 0, errors: 0, notDeleted: ["site-assets/assets/index-Dz56B_55.css"], kept: ["site-assets/assets/index-Dz56B_55.css"] })
    expect(mocks.mockSend).not.toHaveBeenCalled()
  })
  it("deletes the rest of a batch and leaves every kept prefix's files — a maker's mark included — where they are", async () => {
    const keptKeys = KEPT_STORAGE_PREFIXES.map((k) => `${k.prefix}x.svg`)
    expect(keptKeys).toContain("brand/makers/x.svg")
    mocks.mockSend.mockResolvedValueOnce({ Deleted: [{ Key: "images/a.png" }], Errors: [] })
    const result = await batchDeleteFromR2(["images/a.png", ...keptKeys])
    expect(result).toEqual({ deleted: 1, errors: 0, notDeleted: keptKeys, kept: keptKeys })
    expect(mocks.deleteObjectsCalls).toEqual([expect.objectContaining({ Delete: { Objects: [{ Key: "images/a.png" }] } })])
  })
  it("returns zeroes for empty array without calling send", async () => {
    const result = await batchDeleteFromR2([])

    expect(result).toEqual({ deleted: 0, errors: 0, notDeleted: [], kept: [] })
    expect(mocks.mockSend).not.toHaveBeenCalled()
  })

  it("sends a single batch for <= 1000 keys", async () => {
    const keys = Array.from({ length: 5 }, (_, i) => `key-${i}`)

    mocks.mockSend.mockResolvedValueOnce({
      Deleted: keys.map((Key) => ({ Key })),
      Errors: [],
    })

    const result = await batchDeleteFromR2(keys)

    expect(result).toEqual({ deleted: 5, errors: 0, notDeleted: [], kept: [] })
    expect(mocks.mockSend).toHaveBeenCalledTimes(1)
    expect(mocks.deleteObjectsCalls).toHaveLength(1)
    expect(mocks.deleteObjectsCalls[0]).toEqual(
      expect.objectContaining({
        Bucket: "test-bucket",
        Delete: {
          Objects: keys.map((Key) => ({ Key })),
        },
      }),
    )
  })

  it("counts deleted and errors from response", async () => {
    mocks.mockSend.mockResolvedValueOnce({
      Deleted: [{ Key: "a" }, { Key: "b" }],
      Errors: [{ Key: "c", Code: "AccessDenied" }],
    })

    const result = await batchDeleteFromR2(["a", "b", "c"])

    expect(result).toEqual({ deleted: 2, errors: 1, notDeleted: ["c"], kept: [] })
  })

  it("an error that names no key leaves every key the response did not list as deleted unconfirmed", async () => {
    mocks.mockSend.mockResolvedValueOnce({
      Deleted: [{ Key: "a" }],
      Errors: [{ Code: "InternalError" }],
    })

    const result = await batchDeleteFromR2(["a", "b", "c"])

    expect(result).toEqual({ deleted: 1, errors: 1, notDeleted: ["b", "c"], kept: [] })
  })

  it("reports only the failed chunk's keys as not deleted", async () => {
    const keys = Array.from({ length: 1001 }, (_, i) => `key-${i}`)
    mocks.mockSend.mockResolvedValueOnce({ Deleted: keys.slice(0, 1000).map((Key) => ({ Key })), Errors: [] })
    mocks.mockSend.mockRejectedValueOnce(new Error("network failure"))

    const result = await batchDeleteFromR2(keys)

    expect(result).toEqual({ deleted: 1000, errors: 1, notDeleted: ["key-1000"], kept: [] })
  })

  it("chunks into multiple batches for > 1000 keys", async () => {
    const keys = Array.from({ length: 1500 }, (_, i) => `key-${i}`)

    // First batch: 1000 keys
    mocks.mockSend.mockResolvedValueOnce({
      Deleted: Array.from({ length: 1000 }, (_, i) => ({ Key: `key-${i}` })),
      Errors: [],
    })
    // Second batch: 500 keys
    mocks.mockSend.mockResolvedValueOnce({
      Deleted: Array.from({ length: 500 }, (_, i) => ({ Key: `key-${1000 + i}` })),
      Errors: [],
    })

    const result = await batchDeleteFromR2(keys)

    expect(result).toEqual({ deleted: 1500, errors: 0, notDeleted: [], kept: [] })
    expect(mocks.mockSend).toHaveBeenCalledTimes(2)
  })

  it("counts all keys as errors when send throws", async () => {
    mocks.mockSend.mockRejectedValueOnce(new Error("network failure"))

    const result = await batchDeleteFromR2(["a", "b", "c"])

    expect(result).toEqual({ deleted: 0, errors: 3, notDeleted: ["a", "b", "c"], kept: [] })
  })
})

// ---------- uploadToR2 (URL streaming) ----------
//
// These tests exercise the size-enforcement behaviour that closes the
// save-to-storage quota-bypass bug. getSizeLimit is mocked to small caps
// (image=1024, video=4096, audio=2048) so tests don't allocate megabytes
// of buffer just to cross a threshold.

// Provider network failures (decided 2026-12-10): a store's source download is
// a GET of a file the provider already made, so a dropped connection is sent
// again (twice) instead of failing a finished job.
describe("uploadToR2 — the source download rides out a dropped connection", () => {
  const dropped = () =>
    Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })

  beforeEach(() => {
    pauses.sleep.mockClear()
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
  })

  it("sends the download again after a network failure and stores the file", async () => {
    mocks.safeFetchMock
      .mockRejectedValueOnce(dropped())
      .mockRejectedValueOnce(dropped())
      .mockResolvedValueOnce(makeResponse({ chunks: [new Uint8Array(100)], headerLength: 100 }))
    const url = await uploadToR2("https://src.example/x.png", "job-net-1", "image", "user-net")
    expect(url).toBe("https://r2.test.com/images/job-net-1.png")
    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(3)
    expect(pauses.sleep.mock.calls.map((c) => c[0])).toEqual([1_000, 3_000])
  })

  it("gives up after two re-sends", async () => {
    mocks.safeFetchMock.mockRejectedValue(dropped())
    await expect(uploadToR2("https://src.example/x.png", "job-net-2", "image", "user-net")).rejects.toThrow("fetch failed")
    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(3)
    mocks.safeFetchMock.mockReset()
  })

  it("shares the link copy's one time limit: a re-send gets what is left, and none is made without room", async () => {
    let now = 1_000_000
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
    try {
      // The first try fails 60 s in: the re-send gets the rest of the two minutes.
      mocks.safeFetchMock
        .mockImplementationOnce(async () => {
          now += 60_000
          throw dropped()
        })
        .mockResolvedValueOnce(makeResponse({ chunks: [new Uint8Array(100)], headerLength: 100 }))
      await uploadToR2("https://src.example/x.png", "job-net-5", "image", "user-net")
      const limits = mocks.safeFetchMock.mock.calls.map((c) => (c[1] as { timeoutMs: number }).timeoutMs)
      expect(limits).toEqual([STORAGE_LINK_COPY_FETCH_MS, STORAGE_LINK_COPY_FETCH_MS - 60_000])

      // A try that fails with too little of the limit left is not sent again.
      mocks.safeFetchMock.mockClear()
      mocks.safeFetchMock.mockImplementationOnce(async () => {
        now += STORAGE_LINK_COPY_FETCH_MS - 5_000
        throw dropped()
      })
      await expect(uploadToR2("https://src.example/x.png", "job-net-6", "image", "user-net")).rejects.toThrow("fetch failed")
      expect(mocks.safeFetchMock).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
    }
  })

  it("never sends again a download its own guard refused, nor an answer", async () => {
    mocks.safeFetchMock.mockRejectedValueOnce(new Error("safeFetch: refusing private address"))
    await expect(uploadToR2("https://src.example/x.png", "job-net-3", "image", "user-net")).rejects.toThrow("safeFetch:")
    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(1)
    mocks.safeFetchMock.mockResolvedValueOnce(makeResponse({ chunks: [new Uint8Array(0)], ok: false, status: 404 }))
    await expect(uploadToR2("https://src.example/x.png", "job-net-4", "image", "user-net")).rejects.toThrow("404")
    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(2)
    expect(pauses.sleep).not.toHaveBeenCalled()
  })
})

describe("uploadToR2 — streaming size enforcement", () => {
  it("tracks counted bytes when Content-Length is absent", async () => {
    const payload = new Uint8Array(500) // below 1024 cap
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )

    const url = await uploadToR2("https://src.example/x.png", "job-1", "image", "user-1")

    expect(url).toBe("https://r2.test.com/images/job-1.png")
    expect(updateStorageUsage).toHaveBeenCalledWith("user-1", 500)
  })

  it("tracks counted bytes even when Content-Length lies low", async () => {
    // Header claims 10 bytes but actual body is 800. Track the truth.
    const payload = new Uint8Array(800)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: 10 }),
    )

    await uploadToR2("https://src.example/x.png", "job-2", "image", "user-2")

    expect(updateStorageUsage).toHaveBeenCalledWith("user-2", 800)
  })

  it("early-rejects when Content-Length exceeds per-type cap", async () => {
    // Image cap is 1024. Advertise 2000 upfront — must reject before streaming.
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [new Uint8Array(0)], headerLength: 2000 }),
    )

    await expect(
      uploadToR2("https://src.example/big.png", "job-3", "image", "user-3"),
    ).rejects.toThrow(/size|limit|exceed/i)

    expect(mocks.uploadBodies).toHaveLength(0) // upload was never started
    expect(updateStorageUsage).not.toHaveBeenCalled()
  })

  it("early-rejects when Content-Length exceeds remaining quota", async () => {
    // Image cap is 1024, remaining quota is 500 → effective cap 500.
    // Header advertises 600 → early reject.
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [new Uint8Array(0)], headerLength: 600 }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-4", "image", "user-4", {
        remainingQuotaBytes: 500,
      }),
    ).rejects.toThrow(/size|limit|exceed|quota/i)

    expect(mocks.uploadBodies).toHaveLength(0)
    expect(updateStorageUsage).not.toHaveBeenCalled()
  })

  it("aborts mid-stream when body exceeds per-type cap without Content-Length", async () => {
    // No header, but body is 2000 bytes (> 1024 image cap). The counter
    // Transform must error mid-stream and propagate up through Upload.done().
    const chunks = [new Uint8Array(800), new Uint8Array(800), new Uint8Array(400)]
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks, headerLength: null }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-5", "image", "user-5"),
    ).rejects.toThrow(/size|limit|exceed/i)

    // Upload started (body handed over) but failed. Storage not tracked.
    expect(updateStorageUsage).not.toHaveBeenCalled()
  })

  it("aborts mid-stream when body exceeds Content-Length (lying header)", async () => {
    // Header advertises 500 (passes early check against 1024 cap), but body
    // actually delivers 2000. Mid-stream enforcement must stop the upload.
    const chunks = [new Uint8Array(800), new Uint8Array(800), new Uint8Array(400)]
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks, headerLength: 500 }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-6", "image", "user-6"),
    ).rejects.toThrow(/size|limit|exceed/i)

    expect(updateStorageUsage).not.toHaveBeenCalled()
  })

  it("aborts mid-stream when body exceeds remaining quota", async () => {
    // Remaining quota = 500, image cap = 1024 → effective cap 500.
    // Body streams 1200 bytes without a Content-Length header.
    const chunks = [new Uint8Array(400), new Uint8Array(400), new Uint8Array(400)]
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks, headerLength: null }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-7", "image", "user-7", {
        remainingQuotaBytes: 500,
      }),
    ).rejects.toThrow(/size|limit|exceed|quota/i)

    expect(updateStorageUsage).not.toHaveBeenCalled()
  })

  it("does NOT delete the R2 key on upload failure (a concurrent finalizer may own a live object at the same deterministic key)", async () => {
    // Keys are deterministic (`images/<jobId>.png`), and the worker and the
    // reconcile cron can finalize the same job concurrently. A failure-path
    // delete here destroyed the OTHER writer's successfully-uploaded object
    // while the job stayed `completed` — permanent 404 for a charged job
    // (incident 2026-06-10, job 7955772a). Incomplete multipart uploads never
    // materialize an object (lib-storage aborts them), so there is nothing of
    // ours to clean up; the key must be left untouched.
    const chunks = [new Uint8Array(2000)]
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks, headerLength: null }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-8", "image", "user-8"),
    ).rejects.toThrow()

    expect(mocks.deleteCalls).toHaveLength(0)
  })

  it("throws when the upstream fetch returns a non-ok status", async () => {
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [], headerLength: 0, ok: false, status: 404 }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-9", "image", "user-9"),
    ).rejects.toThrow(/404/)

    expect(updateStorageUsage).not.toHaveBeenCalled()
  })
})

// ---------- uploadToR2 — atomic quota reservation ----------
//
// These tests cover the concurrent-upload oversubscription fix: reserveQuota
// pre-reserves effectiveCap via RPC, refunds the unused portion on success,
// and refunds the full reservation on failure. trackStorage is skipped in
// the reserved path because the RPC already committed the write.

describe("uploadToR2 — atomic quota reservation", () => {
  const reserveMock = vi.mocked(reserveStorageIfWithinLimit)
  const refundMock = vi.mocked(refundStorage)
  const trackMock = vi.mocked(updateStorageUsage)

  it("reserves effectiveCap before streaming and refunds unused bytes on success", async () => {
    // Image type cap (mocked) = 1024, snapshot says 800 remaining →
    // effectiveCap = 800. Actual body is 500 → refund 300.
    const payload = new Uint8Array(500)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )
    reserveMock.mockResolvedValueOnce(true)

    await uploadToR2("https://src.example/x.png", "job-r1", "image", "user-r1", {
      remainingQuotaBytes: 800,
      reserveQuota: true,
    })

    expect(reserveMock).toHaveBeenCalledWith("user-r1", 800)
    expect(refundMock).toHaveBeenCalledWith("user-r1", 300)
    expect(trackMock).not.toHaveBeenCalled()
  })

  it("rejects when the reservation RPC returns false (concurrent exhaustion)", async () => {
    // Two parallel callers each try to reserve 800 bytes; second one must
    // be turned away by the RPC because the first already committed.
    const payload = new Uint8Array(200)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )
    reserveMock.mockResolvedValueOnce(false)

    await expect(
      uploadToR2("https://src.example/x.png", "job-r2", "image", "user-r2", {
        remainingQuotaBytes: 800,
        reserveQuota: true,
      }),
    ).rejects.toThrow(/storage|limit|quota/i)

    expect(mocks.uploadBodies).toHaveLength(0)
    expect(refundMock).not.toHaveBeenCalled()
    expect(trackMock).not.toHaveBeenCalled()
  })

  it("refunds the full reservation when the upload fails mid-stream", async () => {
    // Reserve 800, then body overflows the cap → stream aborts → full refund.
    const chunks = [new Uint8Array(400), new Uint8Array(400), new Uint8Array(400)]
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks, headerLength: null }),
    )
    reserveMock.mockResolvedValueOnce(true)

    await expect(
      uploadToR2("https://src.example/x.png", "job-r3", "image", "user-r3", {
        remainingQuotaBytes: 800,
        reserveQuota: true,
      }),
    ).rejects.toThrow(/size|limit|exceed/i)

    expect(reserveMock).toHaveBeenCalledWith("user-r3", 800)
    expect(refundMock).toHaveBeenCalledWith("user-r3", 800)
    expect(trackMock).not.toHaveBeenCalled()
  })

  it("skips refund when actual upload matches the reservation exactly", async () => {
    // effectiveCap = 800, body = 800, so nothing to refund.
    const payload = new Uint8Array(800)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )
    reserveMock.mockResolvedValueOnce(true)

    await uploadToR2("https://src.example/x.png", "job-r4", "image", "user-r4", {
      remainingQuotaBytes: 800,
      reserveQuota: true,
    })

    expect(reserveMock).toHaveBeenCalledWith("user-r4", 800)
    expect(refundMock).not.toHaveBeenCalled()
    expect(trackMock).not.toHaveBeenCalled()
  })

  it("leaves the non-reserve path using trackStorage (back-compat)", async () => {
    const payload = new Uint8Array(300)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )

    await uploadToR2("https://src.example/x.png", "job-r5", "image", "user-r5")

    expect(reserveMock).not.toHaveBeenCalled()
    expect(refundMock).not.toHaveBeenCalled()
    expect(trackMock).toHaveBeenCalledWith("user-r5", 300)
  })

  it("short-circuits Content-Length early-reject without consuming the reservation", async () => {
    // Content-Length advertises a value larger than effectiveCap → caller
    // must fail before reserving, so the user's quota isn't held unnecessarily.
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [new Uint8Array(0)], headerLength: 5000 }),
    )

    await expect(
      uploadToR2("https://src.example/x.png", "job-r6", "image", "user-r6", {
        remainingQuotaBytes: 800,
        reserveQuota: true,
      }),
    ).rejects.toThrow(/size|limit|exceed/i)

    expect(reserveMock).not.toHaveBeenCalled()
    expect(refundMock).not.toHaveBeenCalled()
    expect(trackMock).not.toHaveBeenCalled()
  })
})

// ---------- uploadToR2 — the shared-bucket passthrough ----------
//
// Spec 2026-09-04-sai-local-development §9.2 (D16/D17), invariants 10 and 10a.
//
// A near end relaying generation to a hosted instance that writes to the SAME
// bucket receives a finished output that is ALREADY an object in its own
// bucket. Copying it doubles the bytes and splits ownership of one object
// across two databases. The flag says "I share a bucket with my relay target";
// off, this code must not exist as far as any deployment can tell.

describe("uploadToR2 — shared-bucket passthrough (R2_SHARED_WITH_RELAY_TARGET)", () => {
  const trackMock = vi.mocked(updateStorageUsage)

  // INVARIANT 10, and the most important test in this workstream: the flag is
  // NOT a no-op, so the flag-off behaviour has to be pinned explicitly.
  // Today (and on every mainline deployment) an already-ours URL is still
  // downloaded and re-uploaded under the new job's key, and two jobs never
  // share an object.
  it("flag OFF: still downloads and re-uploads a URL already in our own bucket", async () => {
    const payload = new Uint8Array(500)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )

    const url = await uploadToR2(
      "https://r2.test.com/images/far-end-job.png",
      "near-job-1",
      "image",
      "user-1",
    )

    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(1)
    expect(url).toBe("https://r2.test.com/images/near-job-1.png")
    expect(trackMock).toHaveBeenCalledWith("user-1", 500)
  })

  // The same assertion for the string form the compose files actually write.
  // config.ts parses "false" to boolean false (config.test.ts pins that); this
  // asserts the consequence at the only place that reads the flag.
  it("flag parsed from the REAL schema out of the string 'false': byte-identical to flag OFF", async () => {
    // Closes the loop end to end rather than trusting a hand-picked literal:
    // run the real env schema over the exact string a compose file writes and
    // feed ITS result to the only code that reads the flag. Under
    // z.coerce.boolean() this test is the one that would go red.
    // `importActual` deliberately bypasses this file's config mock; the
    // resetModules is what makes the schema re-read process.env.
    const previous = process.env.R2_SHARED_WITH_RELAY_TARGET
    process.env.R2_SHARED_WITH_RELAY_TARGET = "false"
    vi.resetModules()
    const actual = await vi.importActual<typeof import("@/lib/config.js")>("@/lib/config.js")
    mocks.config.R2_SHARED_WITH_RELAY_TARGET = actual.config.R2_SHARED_WITH_RELAY_TARGET
    if (previous === undefined) delete process.env.R2_SHARED_WITH_RELAY_TARGET
    else process.env.R2_SHARED_WITH_RELAY_TARGET = previous

    expect(mocks.config.R2_SHARED_WITH_RELAY_TARGET).toBe(false)

    const payload = new Uint8Array(320)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )

    const url = await uploadToR2(
      "https://r2.test.com/images/far-end-job.png",
      "near-job-1b",
      "image",
      "user-1b",
    )

    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(1)
    expect(url).toBe("https://r2.test.com/images/near-job-1b.png")
    expect(trackMock).toHaveBeenCalledWith("user-1b", 320)
  })

  it("flag ON: returns an already-ours URL unchanged, fetching and uploading nothing", async () => {
    mocks.config.R2_SHARED_WITH_RELAY_TARGET = true

    const url = await uploadToR2(
      "https://r2.test.com/images/far-end-job.png",
      "near-job-2",
      "image",
      "user-2",
    )

    expect(url).toBe("https://r2.test.com/images/far-end-job.png")
    expect(mocks.safeFetchMock).not.toHaveBeenCalled()
    expect(mocks.uploadBodies).toHaveLength(0)
  })

  // INVARIANT 10a: no increment here is exactly why the delete paths must not
  // decrement either. A relay-owned object is never counted against this
  // instance's quota, in either direction.
  it("flag ON: counts nothing against the caller's storage quota", async () => {
    mocks.config.R2_SHARED_WITH_RELAY_TARGET = true

    await uploadToR2("https://r2.test.com/videos/far-end.mp4", "near-job-3", "video", "user-3")

    expect(trackMock).not.toHaveBeenCalled()
    expect(vi.mocked(reserveStorageIfWithinLimit)).not.toHaveBeenCalled()
  })

  it("flag ON: a FOREIGN url is still downloaded and re-uploaded", async () => {
    mocks.config.R2_SHARED_WITH_RELAY_TARGET = true
    const payload = new Uint8Array(400)
    mocks.safeFetchMock.mockResolvedValueOnce(
      makeResponse({ chunks: [payload], headerLength: null }),
    )

    const url = await uploadToR2("https://vendor.example/out.png", "near-job-4", "image", "user-4")

    expect(mocks.safeFetchMock).toHaveBeenCalledTimes(1)
    expect(url).toBe("https://r2.test.com/images/near-job-4.png")
    expect(trackMock).toHaveBeenCalledWith("user-4", 400)
  })
})

it.each([undefined, 1])("bounds actual object bytes when ContentLength is %s", async (ContentLength) => {
  const { readR2Object } = await import("../storage.js")
  const body = Readable.from([Buffer.alloc(3), Buffer.alloc(3), Buffer.alloc(3)])
  mocks.mockSend.mockResolvedValue({ Body: body, ContentLength, ContentType: "video/mp4" })
  const result = await readR2Object("retained-videos/test", { maxBytes: 5 })
  expect(result?.body.length).toBe(0)
  expect(body.destroyed).toBe(true)
})

describe("headR2Object (the failed-delete retry's still-the-same-object check)", () => {
  it("returns the object's LastModified", async () => {
    const when = new Date("2026-10-01T00:00:00Z")
    mocks.mockSend.mockResolvedValueOnce({ LastModified: when })
    await expect(headR2Object("videos/a.mp4")).resolves.toEqual({ exists: true, lastModified: when })
  })

  it("a 404 means the object is gone", async () => {
    mocks.mockSend.mockRejectedValueOnce(Object.assign(new Error("not found"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }))
    await expect(headR2Object("videos/a.mp4")).resolves.toEqual({ exists: false })
  })

  it("any other error throws, so the retry never acts on a guess", async () => {
    mocks.mockSend.mockRejectedValueOnce(Object.assign(new Error("slow down"), { $metadata: { httpStatusCode: 503 } }))
    await expect(headR2Object("videos/a.mp4")).rejects.toThrow(/slow down/)
  })

  it("returns the object's ETag and Content-Type when storage gives them, and passes the caller's abort signal (the maker-mark check)", async () => {
    const when = new Date("2026-10-15T00:00:00Z")
    const signal = new AbortController().signal
    mocks.mockSend.mockResolvedValueOnce({ LastModified: when, ETag: '"abc123"', ContentType: "image/svg+xml" })
    await expect(headR2Object("brand/makers/google.svg", { abortSignal: signal })).resolves.toEqual({
      exists: true,
      lastModified: when,
      etag: '"abc123"',
      contentType: "image/svg+xml",
    })
    expect(mocks.mockSend.mock.calls.at(-1)?.[1]).toEqual({ abortSignal: signal })
  })
})

describe("a blocked result's held files (lib/held-keys.ts): never written, copied, addressed or read here", () => {
  const HELD = `held/content-check/11111111-2222-4333-8444-555555555555/${"0".repeat(32)}/a.mp4`
  beforeEach(() => {
    mocks.putCalls.length = 0
    mocks.copyCalls.length = 0
    mocks.mockSend.mockReset()
    mocks.mockSend.mockResolvedValue({ ContentLength: 10 })
  })

  it("no writer writes under the held prefix, and no copy names one at either end", async () => {
    const storage = await import("@/lib/storage.js")
    await expect(uploadBufferToR2(Buffer.from("x"), HELD, "video/mp4")).rejects.toThrow("held prefix")
    await expect(copyRecastObject("https://r2.test.com/videos/a.mp4", HELD)).rejects.toThrow("held prefix")
    await expect(copyRecastObject(`https://r2.test.com/${HELD}`, "videos/fork-a.mp4")).rejects.toThrow("held prefix")
    await expect(storage.copyOwnObjectToKey(HELD, "presets/p.png", "user-1")).rejects.toThrow("held prefix")
    await expect(storage.copyOwnObjectToKey("images/a.png", HELD, "user-1")).rejects.toThrow("held prefix")
    await expect(storage.copyToTemplateKept(`https://r2.test.com/${HELD}`, "t-1", "user-1")).rejects.toThrow("held prefix")
    await expect(storage.copyR2ObjectToPrefix(`https://r2.test.com/${HELD}`, "clones/")).rejects.toThrow("held prefix")
    await expect(storage.copyToTemplatePreview(`https://r2.test.com/${HELD}`, "t-1", "video", "user-1")).rejects.toThrow("held prefix")
    expect(mocks.putCalls).toHaveLength(0)
    expect(mocks.copyCalls).toHaveLength(0)
  })

  it("no public address is built for a held key", async () => {
    const { r2Url } = await import("@/lib/storage.js")
    expect(() => r2Url(HELD)).toThrow("held prefix")
    expect(r2Url("videos/a.mp4")).toBe("https://r2.test.com/videos/a.mp4")
  })

  it("the readers answer a held key as not present, and only the admin's stream reads one", async () => {
    const storage = await import("@/lib/storage.js")
    expect(await storage.readR2Object(HELD)).toBeNull()
    expect(await storage.streamR2Object(HELD)).toBeNull()
    await expect(storage.downloadR2ObjectToFile(HELD, "/tmp/never")).rejects.toThrow("held prefix")
    expect(mocks.mockSend).not.toHaveBeenCalled()
    await expect(storage.streamHeldR2Object("videos/a.mp4")).rejects.toThrow("not a held file")
    mocks.mockSend.mockResolvedValueOnce({ Body: Readable.from(["x"]), ContentType: "video/mp4", ContentLength: 1 })
    const streamed = await storage.streamHeldR2Object(HELD, { range: "bytes=0-" })
    expect(streamed).toMatchObject({ contentType: "video/mp4", contentLength: 1 })
    expect(mocks.mockSend.mock.calls[0]?.[0]).toMatchObject({ Key: HELD, Range: "bytes=0-" })
  })

  it("the delete helpers skip a held key as a kept prefix's", async () => {
    await expect(deleteFromR2(HELD)).resolves.toBeUndefined()
    expect(await batchDeleteFromR2([HELD])).toEqual({ deleted: 0, errors: 0, notDeleted: [HELD], kept: [HELD] })
    expect(mocks.mockSend).not.toHaveBeenCalled()
  })
})
