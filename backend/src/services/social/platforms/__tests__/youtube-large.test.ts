import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"

/** The file on our storage. Every part of it is the same one, so a large file costs no memory. */
const file = { size: 0, etag: "v1", ranges: true, failReads: 0, contentType: "video/mp4", picture: Buffer.alloc(0) as Buffer, pictureStatus: 200 }
const bytes = Buffer.alloc(16 * 1024 * 1024)
const reads: string[] = []
vi.mock("../../../../lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async (url: string, opts: { headers?: Record<string, string> } = {}) => {
    if (url.includes("thumb")) return new Response(new Uint8Array(file.picture), { status: file.pictureStatus })
    const range = opts.headers?.Range
    reads.push(range ?? "whole")
    if (range && file.failReads > 0) {
      file.failReads -= 1
      throw new Error("socket hang up")
    }
    if (!range || !file.ranges) return new Response(new Uint8Array(Math.min(file.size, 1000)), { headers: { "content-length": String(file.size) } })
    const [from, to] = /(\d+)-(\d+)/.exec(range)!.slice(1).map(Number)
    const last = Math.min(to, file.size - 1)
    return {
      ok: true, status: 206, headers: new Headers({ "content-range": `bytes ${from}-${last}/${file.size}`, etag: file.etag }),
      body: (async function* () { yield bytes.subarray(0, last - from + 1) })(),
    }
  }),
}))

import { BadBodyError, NotPublishedError } from "../../providers/types.js"
import { PART_BYTES } from "../video-source.js"
import { youtubePublisher } from "../youtube.js"

const GB = 1024 ** 3
const sent: string[] = []
const thumbs: RequestInit[] = []
let dropPart = 0
let thumbStatus = 200
const realFetch = globalThis.fetch
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval
let clock: ReturnType<typeof setInterval>

beforeEach(() => {
  vi.useFakeTimers()
  clock = realSetInterval(() => vi.advanceTimersByTime(1000), 1)
  Object.assign(file, { size: 1000, etag: "v1", ranges: true, failReads: 0, picture: Buffer.alloc(0), pictureStatus: 200 })
  reads.length = 0
  sent.length = 0
  thumbs.length = 0
  dropPart = 0
  thumbStatus = 200
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    if (url.includes("thumbnails/set")) {
      thumbs.push(init)
      return new Response("{}", { status: thumbStatus })
    }
    if (url.includes("uploadType=resumable")) return new Response(null, { headers: { location: "https://up.test/yt" } })
    const range = (init.headers as Record<string, string>)["Content-Range"]
    sent.push(range)
    if (range.startsWith("bytes */")) return new Response(null, { status: 308 })
    if (sent.length === dropPart) throw new Error("socket hang up")
    const [, last, total] = /-(\d+)\/(\d+)/.exec(range)!.map(Number)
    return last === total - 1 ? Response.json({ id: "vid" }) : new Response(null, { status: 308, headers: { range: `bytes=0-${last}` } })
  }) as typeof fetch
})
afterEach(() => {
  realClearInterval(clock)
  vi.useRealTimers()
  globalThis.fetch = realFetch
})

const post = (request: object = {}, metadata: Record<string, unknown> = {}) =>
  youtubePublisher.publish("tok", { action: "upload-video", title: "T", mediaUrl: "https://cdn.test/a.mp4", ...request }, metadata)

describe("a large video on YouTube", () => {
  it("is read and sent a part at a time, never whole", async () => {
    file.size = PART_BYTES * 40 + 10
    await expect(post()).resolves.toMatchObject({ success: true, platformPostId: "vid" })
    expect(reads).toHaveLength(41)
    expect(reads).not.toContain("whole")
    expect(sent.at(-1)).toBe(`bytes ${PART_BYTES * 40}-${file.size - 1}/${file.size}`)
  })

  it("is refused over 5 GB, and before anything is opened", async () => {
    file.size = 5 * GB + 1
    await expect(post()).rejects.toThrow(/limit is 5 GB/)
    expect(sent).toEqual([])
  })

  it.each([[500_000_001, true], [500_000_000, false]])("of %i bytes, posted while a person waits: refused %s", async (size, refused) => {
    file.size = size
    const posted = post({}, { publishDeadlineMs: Date.now() + 100_000_000 })
    if (refused) await expect(posted).rejects.toThrow(/Schedule it/)
    else await expect(posted).resolves.toMatchObject({ success: true })
  })

  it("is read whole, up to 500 MB, from a server that ignores ranges", async () => {
    file.ranges = false
    await expect(post()).resolves.toMatchObject({ success: true })
    expect(reads.at(-1)).toBe("whole")
    file.size = 500_000_001
    await expect(post()).rejects.toBeInstanceOf(BadBodyError)
  })

  it("survives a dropped read and a dropped part", async () => {
    file.size = PART_BYTES * 3
    file.failReads = 2
    dropPart = 2
    await expect(post()).resolves.toMatchObject({ platformPostId: "vid" })
    // What YouTube holds is asked for before the part is sent again.
    expect(sent.slice(1, 4)).toEqual([sent[1], `bytes */${file.size}`, sent[1]])
  })

  it("never mixes two versions of a file", async () => {
    file.size = PART_BYTES * 3
    const publishing = post()
    const { safeFetch } = await import("../../../../lib/safe-fetch.js")
    const real = vi.mocked(safeFetch).getMockImplementation()!
    vi.mocked(safeFetch).mockImplementation(async (...args) => {
      const res = await real(...args)
      if (reads.length > 1) res.headers.set("etag", "v2")
      return res
    })
    await expect(publishing).rejects.toBeInstanceOf(NotPublishedError)
    vi.mocked(safeFetch).mockImplementation(real)
  })
})

describe("a YouTube thumbnail", () => {
  const thumbnailUrl = "https://cdn.test/thumb"
  const picture = (format: "jpeg" | "png" | "webp") => sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).toFormat(format).toBuffer()
  const typeSent = () => (thumbs[0]!.headers as Record<string, string>)["Content-Type"]

  it.each([["jpeg", "image/jpeg"], ["png", "image/png"], ["webp", "image/jpeg"]] as const)("sends a %s as %s", async (format, type) => {
    file.picture = await picture(format)
    const result = await post({ thumbnailUrl })
    expect(result.warning).toBeUndefined()
    expect(typeSent()).toBe(type)
    expect((await sharp(Buffer.from(thumbs[0]!.body as Uint8Array)).metadata()).format).toBe(type.slice(6))
  })

  it.each([[403, /verified phone number/], [400, /did not take the thumbnail/], [401, /did not take the thumbnail/], [500, /did not take the thumbnail/]])(
    "refused with %i leaves the video published, and says so",
    async (status, words) => {
      file.picture = await picture("png")
      thumbStatus = status
      const result = await post({ thumbnailUrl })
      expect(result).toMatchObject({ success: true, platformPostId: "vid" })
      expect(result.warning).toMatch(words)
    },
  )

  it("that cannot be read leaves the video published, and says so", async () => {
    file.pictureStatus = 404
    expect(await post({ thumbnailUrl })).toMatchObject({ success: true, warning: expect.stringMatching(/could not be used/) })
    Object.assign(file, { pictureStatus: 200, picture: Buffer.from("not a picture") })
    expect((await post({ thumbnailUrl })).warning).toMatch(/could not be used/)
    expect(thumbs).toEqual([])
  })

  it.each([[{}], [{ thumbnailUrl: null }], [{ thumbnailUrl, action: "upload-short" }]])("is not set for %o", async (request) => {
    expect((await post(request)).warning).toBeUndefined()
    expect(thumbs).toEqual([])
  })
})

describe("a YouTube upload that can be cut off", () => {
  it("is marked before the part that creates the video, and its id is kept before the thumbnail", async () => {
    file.size = PART_BYTES * 2
    file.picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).png().toBuffer()
    const steps: string[] = []
    await post({ thumbnailUrl: "https://cdn.test/thumb" }, {
      onSending: async () => { steps.push(`marked after ${sent.length} part`) },
      onSubmitted: async (id: string) => { steps.push(`${id} kept after ${sent.length} parts, ${thumbs.length} thumbnails`) },
    })
    expect(steps).toEqual(["marked after 1 part", "vid kept after 2 parts, 0 thumbnails"])
  })

  it("creates nothing when it cannot be marked", async () => {
    await expect(post({}, { onSending: async () => { throw new Error("db down") } })).rejects.toBeInstanceOf(NotPublishedError)
    expect(sent).toEqual([])
  })

  it("is not uploaded again once its id was kept", async () => {
    const result = await post({ thumbnailUrl: "https://cdn.test/thumb" }, { submittedPostId: "vid" })
    expect(result).toMatchObject({ success: true, platformPostId: "vid", warning: expect.stringMatching(/may not have been set/) })
    expect(sent).toEqual([])
  })
})
