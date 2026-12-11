import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => {
  const config = { R2_BUCKET_NAME: "test-bucket", STORAGE_OBJECT_ACL: "", STORAGE_DELETES: "on" }
  const sent: Array<{ name: string; input: Record<string, unknown> }> = []
  const bucket = new Map<string, { size: number; contentType?: string }>()
  const deleteAnswer: { value: unknown; throws: boolean } = { value: null, throws: false }
  return { config, sent, bucket, deleteAnswer }
})

vi.mock("@aws-sdk/client-s3", () => {
  class Command {
    readonly input: Record<string, unknown>
    constructor(input: Record<string, unknown>) {
      this.input = input
    }
  }
  return {
    CopyObjectCommand: class CopyObjectCommand extends Command {},
    DeleteObjectsCommand: class DeleteObjectsCommand extends Command {},
  }
})

vi.mock("@/lib/config.js", () => ({ config: h.config }))

vi.mock("@/lib/storage.js", () => ({
  s3: {
    send: vi.fn(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      h.sent.push({ name: cmd.constructor.name, input: cmd.input })
      if (cmd.constructor.name === "CopyObjectCommand") {
        const from = decodeURIComponent(String(cmd.input.CopySource).replace(/^\/test-bucket\//, ""))
        const source = h.bucket.get(from)
        if (source) h.bucket.set(String(cmd.input.Key), { size: source.size, contentType: String(cmd.input.ContentType) })
        return {}
      }
      if (h.deleteAnswer.throws) throw new Error("storage down")
      return h.deleteAnswer.value ?? { Deleted: ((cmd.input.Delete as { Objects: Array<{ Key: string }> }).Objects).map((o) => ({ Key: o.Key })), Errors: [] }
    }),
  },
  headR2Object: vi.fn(async (key: string) => {
    const object = h.bucket.get(key)
    return object ? { exists: true, sizeBytes: object.size, ...(object.contentType ? { contentType: object.contentType } : {}) } : { exists: false }
  }),
}))

import {
  CONTENT_CHECK_HELD_PREFIX,
  contentCheckHeldKeyOf,
  heldFileNameOf,
  heldKeyToken,
  isContentCheckHeldKeyOf,
  isHeldKey,
  jobIdOfContentCheckHeldKey,
} from "@/lib/held-keys.js"
import { copyObjectToHeldKey, deleteHeldObjects, HELD_OBJECT_CACHE_CONTROL, MAX_SINGLE_COPY_BYTES, withHeldObjectParams } from "@/lib/held-objects.js"
import { KEPT_STORAGE_PREFIXES, keptStoragePrefix } from "@/lib/kept-storage-prefixes.js"
import { isOwnedObjectKey } from "@/lib/job-key-family.js"

const JOB = "11111111-2222-4333-8444-555555555555"
/** The random part of a held key, as the tests spell it (32 hex digits). */
const RANDOM_PART = "0".repeat(32)

beforeEach(() => {
  h.sent.length = 0
  h.bucket.clear()
  h.config.STORAGE_OBJECT_ACL = ""
  h.config.STORAGE_DELETES = "on"
  h.deleteAnswer.value = null
  h.deleteAnswer.throws = false
})

describe("held keys (lib/held-keys.ts)", () => {
  it("are held/content-check/<job id>/<128-bit hex>/<the source's file name>", () => {
    const key = contentCheckHeldKeyOf(JOB, `videos/${JOB}.mp4`)
    expect(key).toMatch(new RegExp(`^held/content-check/${JOB}/[0-9a-f]{32}/${JOB}\\.mp4$`))
    expect(isHeldKey(key)).toBe(true)
    expect(jobIdOfContentCheckHeldKey(key)).toBe(JOB)
    expect(isContentCheckHeldKeyOf(JOB, key)).toBe(true)
    expect(isContentCheckHeldKeyOf("99999999-2222-4333-8444-555555555555", key)).toBe(false)
  })

  it("draw a fresh 128-bit token for every file", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => heldKeyToken()))
    expect(tokens.size).toBe(50)
    for (const t of tokens) expect(t).toMatch(/^[0-9a-f]{32}$/)
    expect(contentCheckHeldKeyOf(JOB, "images/a.png")).not.toBe(contentCheckHeldKeyOf(JOB, "images/a.png"))
  })

  it("keep only a plain file name from the source", () => {
    expect(heldFileNameOf("images/a b/../é.png")).toBe("_.png")
    expect(heldFileNameOf("videos/..hidden.mp4")).toBe("hidden.mp4")
    expect(heldFileNameOf("folder/")).toBe("file")
  })

  it("answer no job for any other shape", () => {
    expect(jobIdOfContentCheckHeldKey(`held/content-check/${JOB}/${RANDOM_PART}/a.png`)).toBe(JOB)
    expect(jobIdOfContentCheckHeldKey(`held/content-check/${JOB}/short/a.png`)).toBeNull()
    expect(jobIdOfContentCheckHeldKey(`held/content-check/not-a-job/${RANDOM_PART}/a.png`)).toBeNull()
    expect(jobIdOfContentCheckHeldKey(`held/content-check/${JOB}/${RANDOM_PART}/a/b.png`)).toBeNull()
    expect(jobIdOfContentCheckHeldKey(`held/other/${JOB}/${RANDOM_PART}/a.png`)).toBeNull()
    expect(jobIdOfContentCheckHeldKey(`images/${JOB}.png`)).toBeNull()
  })

  it("sit under a kept prefix, and are never a job's own file", () => {
    expect(KEPT_STORAGE_PREFIXES.map((k) => k.prefix)).toContain("held/")
    expect(keptStoragePrefix(`${CONTENT_CHECK_HELD_PREFIX}${JOB}/${RANDOM_PART}/${JOB}.mp4`)).toBeDefined()
    // The copy keeps the source's name, so its stem is the job's: still never the job's own.
    expect(isOwnedObjectKey(JOB, `held/content-check/${JOB}/${RANDOM_PART}/${JOB}.mp4`)).toBe(false)
    expect(isOwnedObjectKey(JOB, `videos/${JOB}.mp4`)).toBe(true)
  })
})

describe("copyObjectToHeldKey", () => {
  const held = `held/content-check/${JOB}/${RANDOM_PART}/${JOB}.mp4`

  it("copies with the source's type, a never-cached header and no ACL where objects carry none", async () => {
    h.bucket.set(`videos/${JOB}.mp4`, { size: 1234, contentType: "video/mp4" })
    expect(await copyObjectToHeldKey(`videos/${JOB}.mp4`, held)).toEqual({ status: "copied", bytes: 1234, contentType: "video/mp4" })
    const copy = h.sent.find((s) => s.name === "CopyObjectCommand")!.input
    expect(copy).toMatchObject({ Bucket: "test-bucket", Key: held, CopySource: `/test-bucket/videos/${JOB}.mp4`, MetadataDirective: "REPLACE", ContentType: "video/mp4", CacheControl: HELD_OBJECT_CACHE_CONTROL })
    expect(HELD_OBJECT_CACHE_CONTROL).toBe("private, no-store")
    expect("ACL" in copy).toBe(false)
  })

  it("is private where this deployment makes objects public by their own ACL", async () => {
    h.config.STORAGE_OBJECT_ACL = "public-read"
    h.bucket.set(`videos/${JOB}.mp4`, { size: 1, contentType: "video/mp4" })
    await copyObjectToHeldKey(`videos/${JOB}.mp4`, held)
    expect(h.sent.find((s) => s.name === "CopyObjectCommand")!.input.ACL).toBe("private")
    expect(withHeldObjectParams({ Bucket: "b", Key: "k", CopySource: "s" })).toEqual({ Bucket: "b", Key: "k", CopySource: "s", ACL: "private" })
  })

  it("answers missing for a source that is not there, and sends no copy", async () => {
    expect(await copyObjectToHeldKey(`videos/${JOB}.mp4`, held)).toEqual({ status: "missing" })
    expect(h.sent).toHaveLength(0)
  })

  it("refuses any destination but a content-check held key, any kept or held source, and a deployment that deletes nothing", async () => {
    h.bucket.set(`videos/${JOB}.mp4`, { size: 1 })
    await expect(copyObjectToHeldKey(`videos/${JOB}.mp4`, `videos/${JOB}-copy.mp4`)).rejects.toThrow("not a content-check held key")
    await expect(copyObjectToHeldKey(held, `held/content-check/${JOB}/${"f".repeat(32)}/x.mp4`)).rejects.toThrow("kept prefix")
    await expect(copyObjectToHeldKey("evidence/r-1/videos/a.mp4", held)).rejects.toThrow("kept prefix")
    h.config.STORAGE_DELETES = "skip"
    await expect(copyObjectToHeldKey(`videos/${JOB}.mp4`, held)).rejects.toThrow("storage deletes are off")
    expect(h.sent).toHaveLength(0)
  })

  it("does not copy a file larger than one copy call takes: it is answered too large, never half-copied", async () => {
    h.bucket.set(`videos/${JOB}.mp4`, { size: MAX_SINGLE_COPY_BYTES + 1, contentType: "video/mp4" })
    expect(await copyObjectToHeldKey(`videos/${JOB}.mp4`, held)).toEqual({ status: "too_large" })
    expect(h.sent).toHaveLength(0)
  })

  it("carries the hold's deadline to every storage call of the copy", async () => {
    h.bucket.set(`videos/${JOB}.mp4`, { size: 1, contentType: "video/mp4" })
    const { s3, headR2Object } = await import("@/lib/storage.js")
    vi.mocked(headR2Object).mockClear()
    vi.mocked(s3.send).mockClear()
    const signal = new AbortController().signal
    await copyObjectToHeldKey(`videos/${JOB}.mp4`, held, { signal })
    expect(vi.mocked(headR2Object).mock.calls.every((c) => (c[1] as { abortSignal?: unknown } | undefined)?.abortSignal === signal)).toBe(true)
    expect((vi.mocked(s3.send).mock.calls[0] as unknown[])[1]).toMatchObject({ abortSignal: signal })
  })

  it("never names a held key's random part in an error", async () => {
    const shaped = `held/content-check/${JOB}/${"9".repeat(32)}/x.mp4`
    await expect(copyObjectToHeldKey(shaped, `videos/${JOB}-copy.mp4`)).rejects.toThrow(/not a content-check held key/)
    await expect(copyObjectToHeldKey(shaped, held)).rejects.toThrow(`held/content-check/${JOB}/<random>/x.mp4`)
    await expect(copyObjectToHeldKey(shaped, held)).rejects.not.toThrow("9".repeat(32))
  })

  it("throws when the copy did not land", async () => {
    h.bucket.set(`videos/${JOB}.mp4`, { size: 1 })
    const { s3 } = await import("@/lib/storage.js")
    vi.mocked(s3.send).mockImplementationOnce(async () => ({}))
    await expect(copyObjectToHeldKey(`videos/${JOB}.mp4`, held)).rejects.toThrow("did not land")
  })
})

describe("deleteHeldObjects", () => {
  const a = `held/content-check/${JOB}/${RANDOM_PART}/a.png`
  const b = `held/content-check/${JOB}/${"a".repeat(32)}/b.png`

  it("sends one DeleteObjects for content-check held keys and answers what storage confirmed", async () => {
    expect(await deleteHeldObjects([a, b, a])).toEqual({ deleted: [a, b], notDeleted: [], skipped: false })
    expect(h.sent).toEqual([{ name: "DeleteObjectsCommand", input: { Bucket: "test-bucket", Delete: { Objects: [{ Key: a }, { Key: b }] } } }])
  })

  it("answers a key storage did not delete, and every key of a call that threw", async () => {
    h.deleteAnswer.value = { Deleted: [{ Key: a }], Errors: [{ Key: b, Code: "InternalError" }] }
    expect(await deleteHeldObjects([a, b])).toEqual({ deleted: [a], notDeleted: [b], skipped: false })
    h.deleteAnswer.value = null
    h.deleteAnswer.throws = true
    expect(await deleteHeldObjects([a, b])).toEqual({ deleted: [], notDeleted: [a, b], skipped: false })
  })

  it("sends nothing for any other key, and nothing on a deployment that deletes nothing", async () => {
    await expect(deleteHeldObjects([a, `images/${JOB}.png`])).rejects.toThrow("not a content-check held key")
    await expect(deleteHeldObjects(["held/other/x.png"])).rejects.toThrow("not a content-check held key")
    h.config.STORAGE_DELETES = "skip"
    expect(await deleteHeldObjects([a])).toEqual({ deleted: [], notDeleted: [a], skipped: true })
    expect(h.sent).toHaveLength(0)
  })
})
