/**
 * The deployment's upload limits (`GET /v1/uploads/limits`), against a real
 * HTTP server: `uploads.limits()` reads and keeps them, `upload` refuses a
 * file over its kind's limit before sending a byte, `uploadLarge` chooses
 * between `POST /v1/upload` and the large-upload lane by them, and the
 * server's own "File too large" refusal reads as the same error.
 */
import { afterEach, describe, expect, it } from "vitest"
import { createClient, FileTooLargeError, NodaroError, NotFoundError, StaticTokenAuth, StorageExceededError } from "../../index.js"
import type { ClientOptions, UploadLimits } from "../../index.js"
import { startUploadServer, type LimitsAnswer, type UploadServer, type UploadServerBehaviour } from "../../__tests__/helpers/upload-server.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { isLimitsCall } from "../../__tests__/helpers/limits-calls.js"

/** Small limits, so the files stay small: what is tested is the choice, not the size. */
const LIMITS = {
  data: {
    direct: {
      image: { maxBytes: 500, mimeTypes: ["image/png", "image/jpeg"] },
      audio: { maxBytes: 800, mimeTypes: ["audio/mpeg", "audio/wav"] },
      video: { maxBytes: 1000, mimeTypes: ["video/mp4", "video/quicktime"] },
      document: { maxBytes: 500, mimeTypes: ["application/pdf"] },
    },
    // The server's own tables. `video/x-server-only` and `.srv` are in no SDK
    // copy: a kind read with them proves the server's tables are the ones used.
    typeResolution: {
      aliases: { "audio/x-mpeg": "audio/mpeg", "video/x-server-only": "video/mp4" },
      uninformative: ["", "application/octet-stream"],
      extensions: { mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg", srv: "video/mp4" },
    },
    large: { available: true, kinds: ["video", "audio"], maxBytes: 5000, maxDurationSeconds: 1800 },
  },
}
/** The same limits from a server older than `typeResolution`. */
const { typeResolution: _omitted, ...LIMITS_WITHOUT_TABLES } = LIMITS.data
const OLDER_LIMITS: LimitsAnswer = { status: 200, body: { data: LIMITS_WITHOUT_TABLES }, cacheControl: "private, max-age=300" }
const withLane = (large: Partial<(typeof LIMITS)["data"]["large"]>) => ({ data: { ...LIMITS.data, large: { ...LIMITS.data.large, ...large } } })
const OK_LIMITS: LimitsAnswer = { status: 200, body: LIMITS, cacheControl: "private, max-age=300" }

const file = (bytes: number, name: string, type: string) => new File([new Uint8Array(bytes)], name, { type })

let server: UploadServer | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

/** The server, answering the large lane's routes as the platform does: parts of 1000 bytes on this same server. */
async function serve(behaviour: Omit<UploadServerBehaviour, "tickMs">): Promise<UploadServer> {
  const s = await startUploadServer({
    tickMs: 0,
    answer: (upload) => {
      if (upload.path === "/v1/uploads/large/start") {
        const { sizeBytes } = JSON.parse(Buffer.concat(upload.chunks).toString()) as { sizeBytes: number }
        const parts = Math.ceil(sizeBytes / 1000)
        return { status: 200, body: { token: "tok", partSize: 1000, partUrls: Array.from({ length: parts }, (_, i) => `${s.url}/part/${i + 1}`) } }
      }
      if (upload.path.startsWith("/part/")) return { status: 200, body: {} }
      if (upload.path === "/v1/uploads/large/abort") return { status: 200, body: { data: { aborted: true } } }
      return undefined
    },
    keepBody: true,
    ...behaviour,
  })
  server = s
  return s
}

const clientFor = (s: UploadServer, extra: Partial<ClientOptions> = {}) =>
  createClient({ baseUrl: s.url, auth: new StaticTokenAuth("t"), ...extra })

const paths = (s: UploadServer) => s.received.map((r) => `${r.method} ${r.path}`)

describe("uploads.limits()", () => {
  it("returns the deployment's limits, typed, and keeps them: later and concurrent calls share one request", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const c = clientFor(s)
    const [a, b] = await Promise.all([c.uploads.limits(), c.uploads.limits()])
    const limits: UploadLimits = a
    expect(limits.direct.video).toEqual({ maxBytes: 1000, mimeTypes: ["video/mp4", "video/quicktime"] })
    expect(limits.large).toEqual(LIMITS.data.large)
    expect(b).toBe(a)
    await c.uploads.limits()
    await c.uploads.upload(file(10, "a.png", "image/png"))
    expect(s.limitsReads.count).toBe(1)
  })

  it("reads again when the answer may not be kept (max-age=0)", async () => {
    const s = await serve({ limits: { ...OK_LIMITS, cacheControl: "private, max-age=0" } })
    const c = clientFor(s)
    await c.uploads.limits()
    await c.uploads.limits()
    expect(s.limitsReads.count).toBe(2)
  })

  it("a failed read is kept briefly: later calls throw the same error without asking again; a server without the route throws NotFoundError", async () => {
    const failing = await serve({ limits: { status: 500, body: { error: { code: "internal_error", message: "boom" } } } })
    const c = clientFor(failing)
    const first = await c.uploads.limits().catch((e: unknown) => e)
    expect(first).toBeInstanceOf(NodaroError)
    await expect(c.uploads.limits()).rejects.toBe(first)
    // Uploads in that time go unchecked at once.
    await c.uploads.upload(file(5000, "clip.mp4", "video/mp4"))
    await c.uploads.upload(file(5000, "clip.mp4", "video/mp4"))
    expect(failing.limitsReads.count).toBe(1)
    expect(failing.received).toHaveLength(2)
    await failing.close()

    const older = await serve({})
    await expect(clientFor(older).uploads.limits()).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe("uploads.upload refuses a file over its kind's limit before sending a byte", () => {
  it("one byte over: StorageExceededError file_too_large (413) with the limit and the size, and nothing sent", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const err = await clientFor(s).uploads.upload(file(1001, "clip.mp4", "video/mp4")).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(StorageExceededError)
    const e = err as StorageExceededError
    expect([e.status, e.code, e.reason, e.limitBytes, e.sizeBytes]).toEqual([413, "storage_exceeded", "file_too_large", 1000, 1001])
    expect(e.details).toEqual({ limitBytes: 1000, sizeBytes: 1001, kind: "video" })
    expect(err).toBeInstanceOf(FileTooLargeError)
    expect(e.message).toBe("File too large (1001 B). Maximum for video: 1000 B")
    expect(s.received).toEqual([])
  })

  it("at the limit it is sent", async () => {
    const s = await serve({ limits: OK_LIMITS })
    await expect(clientFor(s).uploads.upload(file(1000, "clip.mp4", "video/mp4"))).resolves.toMatchObject({ sizeBytes: expect.any(Number) })
    expect(paths(s)).toEqual(["POST /v1/upload"])
    expect(s.received[0]!.complete).toBe(true)
  })

  it("reads the kind as the server does: the type first, the name's extension only when the type says nothing", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const c = clientFor(s)
    const refused = async (f: File) => ((await c.uploads.upload(f).catch((e: unknown) => e)) as StorageExceededError).details
    // No type, or a generic one: the extension decides (in any case).
    expect(await refused(file(1001, "clip.MP4", ""))).toMatchObject({ kind: "video" })
    expect(await refused(file(801, "song.mp3", "application/octet-stream"))).toMatchObject({ kind: "audio" })
    // An alias of a type the kind lists, with parameters and in capitals.
    expect(await refused(file(801, "voice", "Audio/X-MPEG; foo=bar"))).toMatchObject({ kind: "audio" })
    // A type that says what it is wins over the name: a PNG named .mp4 is an image (500 B), not a video.
    expect(await refused(file(600, "frame.mp4", "image/png"))).toMatchObject({ kind: "image", limitBytes: 500 })
    // The server's own tables are used, not the SDK's copy.
    expect(await refused(file(1001, "x", "video/x-server-only"))).toMatchObject({ kind: "video" })
    expect(await refused(file(1001, "clip.srv", ""))).toMatchObject({ kind: "video" })
    expect(s.received).toEqual([])
    // A type no kind lists is sent unchecked, whatever its size and name: the
    // server reads the extension only when the type says nothing.
    await expect(c.uploads.upload(file(5000, "notes.mp4", "text/plain"))).resolves.toBeDefined()
    expect(paths(s)).toEqual(["POST /v1/upload"])
  })

  it("concurrent uploads share one limits request", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const c = clientFor(s)
    await Promise.all([c.uploads.upload(file(10, "a.png", "image/png")), c.uploads.upload(file(10, "b.png", "image/png"))])
    expect(s.limitsReads.count).toBe(1)
    expect(s.received).toHaveLength(2)
  })
})

describe("when the limits cannot be read, the upload goes on unchecked", () => {
  it("a failed read (500): the file is sent", async () => {
    const s = await serve({ limits: { status: 500, body: {} } })
    await expect(clientFor(s).uploads.upload(file(5000, "clip.mp4", "video/mp4"))).resolves.toBeDefined()
    expect(paths(s)).toEqual(["POST /v1/upload"])
  })

  it("a slow read: the upload waits no longer than the limits read's own time limit", async () => {
    const s = await serve({ limits: { ...OK_LIMITS, delayMs: 6000 } })
    const started = Date.now()
    // The read gets at most the client's timeoutMs (here 1 s, which also bounds
    // the small upload itself) or 10 s, whichever is less.
    await expect(clientFor(s, { timeoutMs: 1000 }).uploads.upload(file(5000, "clip.mp4", "video/mp4"))).resolves.toBeDefined()
    expect(Date.now() - started).toBeLessThan(scaledTimeout(3000))
    expect(paths(s)).toEqual(["POST /v1/upload"])
  }, scaledTimeout(15_000))

  it("the caller's signal still cancels while the limits are being read, and nothing is sent", async () => {
    const s = await serve({ limits: { ...OK_LIMITS, delayMs: 3000 } })
    const controller = new AbortController()
    const pending = clientFor(s).uploads.upload(file(10, "a.png", "image/png"), { signal: controller.signal })
    setTimeout(() => controller.abort(new Error("stopped")), 50)
    const started = Date.now()
    await expect(pending).rejects.toThrow("stopped")
    expect(Date.now() - started).toBeLessThan(scaledTimeout(1000))
    expect(s.received).toEqual([])
  }, scaledTimeout(15_000))
})

describe("uploads.uploadLarge chooses by the deployment's limits", () => {
  it("a video over its direct limit goes through the large lane; at the limit, through POST /v1/upload", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const c = clientFor(s)
    await expect(c.uploads.uploadLarge(file(2500, "talk.mp4", "video/mp4"))).resolves.toBeDefined()
    const sent = paths(s)
    expect(sent[0]).toBe("POST /v1/uploads/large/start")
    expect(sent.slice(1, -1).sort()).toEqual(["PUT /part/1", "PUT /part/2", "PUT /part/3"])
    expect(sent.at(-1)).toBe("POST /v1/uploads/large/complete")
    expect(s.received.filter((r) => r.method === "PUT").reduce((n, r) => n + r.bytes, 0)).toBe(2500)

    s.received.length = 0
    await c.uploads.uploadLarge(file(1000, "talk.mp4", "video/mp4"))
    expect(paths(s)).toEqual(["POST /v1/upload"])
  })

  it("audio over its direct limit (far under the old 500 MB) goes through the lane too", async () => {
    const s = await serve({ limits: OK_LIMITS })
    await clientFor(s).uploads.uploadLarge(file(900, "song.mp3", "audio/mpeg"))
    expect(paths(s)[0]).toBe("POST /v1/uploads/large/start")
    expect(paths(s)).not.toContain("POST /v1/upload")
  })

  it("the kind is read from the name it is stored under", async () => {
    const s = await serve({ limits: OK_LIMITS })
    await clientFor(s).uploads.uploadLarge(file(1200, "blob", ""), { filename: "talk.mov" })
    expect(paths(s)[0]).toBe("POST /v1/uploads/large/start")
  })

  it("refused before a byte is sent when the lane is closed, does not take the kind, or the file is over the lane's own limit", async () => {
    const closed = await serve({ limits: { ...OK_LIMITS, body: withLane({ available: false }) } })
    const a = (await clientFor(closed).uploads.uploadLarge(file(1001, "talk.mp4", "video/mp4")).catch((e: unknown) => e)) as StorageExceededError
    expect(a).toBeInstanceOf(StorageExceededError)
    expect([a.reason, a.limitBytes, a.sizeBytes]).toEqual(["file_too_large", 1000, 1001])
    expect(closed.received).toEqual([])
    await closed.close()

    const s = await serve({ limits: OK_LIMITS })
    const image = (await clientFor(s).uploads.uploadLarge(file(501, "big.png", "image/png")).catch((e: unknown) => e)) as StorageExceededError
    expect([image.reason, image.limitBytes, image.details.kind]).toEqual(["file_too_large", 500, "image"])
    const huge = (await clientFor(s).uploads.uploadLarge(file(5001, "talk.mp4", "video/mp4")).catch((e: unknown) => e)) as StorageExceededError
    expect([huge.reason, huge.limitBytes, huge.sizeBytes]).toEqual(["file_too_large", 5000, 5001])
    expect(s.received).toEqual([])
  })

  it("without the limits (an older server) it keeps the old choice: POST /v1/upload up to 500 MB", async () => {
    const s = await serve({})
    await clientFor(s).uploads.uploadLarge(file(5000, "talk.mp4", "video/mp4"))
    expect(paths(s)).toEqual(["POST /v1/upload"])
  })
})

describe("the server's own 400 'File too large' reads as the same error", () => {
  const refusing = (message: string) => ({
    answer: (upload: { path: string }) =>
      upload.path === "/v1/upload" ? { status: 400, body: { error: { code: "validation_error", message } } } : undefined,
  })

  it("POST /v1/upload's refusal, with the kind's limit when the limits name it", async () => {
    // The limits say 1000; the server (its setting changed since they were read) refuses 900.
    const s = await serve({ limits: OK_LIMITS, ...refusing("File too large (900 B). Maximum for video: 800 B") })
    const err = (await clientFor(s).uploads.upload(file(900, "clip.mp4", "video/mp4")).catch((e: unknown) => e)) as StorageExceededError
    expect(err).toBeInstanceOf(StorageExceededError)
    expect([err.status, err.reason, err.sizeBytes, err.limitBytes]).toEqual([413, "file_too_large", 900, undefined])
    expect(err.message).toBe("File too large (900 B). Maximum for video: 800 B")
    expect(err.details).toEqual({ sizeBytes: 900, kind: "video" })
  })

  it("the older routes' wording, without limits", async () => {
    const s = await serve(refusing("File too large. Maximum: 50 MB"))
    const err = (await clientFor(s).uploads.uploadLarge(file(900, "song.mp3", "audio/mpeg")).catch((e: unknown) => e)) as StorageExceededError
    expect([err.reason, err.sizeBytes]).toEqual(["file_too_large", 900])
    expect(err.details).toEqual({ sizeBytes: 900 })
  })

  it("any other 400 stays as it was", async () => {
    const s = await serve(refusing("Unsupported file type: text/x-foo. Accepted types: …"))
    const err = (await clientFor(s).uploads.upload(file(10, "a.foo", "text/x-foo")).catch((e: unknown) => e)) as NodaroError
    expect(err).not.toBeInstanceOf(StorageExceededError)
    expect([err.status, err.code]).toEqual([400, "validation_error"])
  })
})

describe("a limits read that never answers", () => {
  it("does not hold the upload past the read's own time, even with a fetch that ignores its abort; the failure is then kept", async () => {
    const s = await serve({ limits: OK_LIMITS })
    let limitsCalls = 0
    // Never answers the limits read, and never looks at the abort signal.
    const stuck: typeof fetch = (input, init) => {
      if (isLimitsCall(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)) {
        limitsCalls++
        return new Promise<Response>(() => undefined)
      }
      return fetch(input, init)
    }
    const c = clientFor(s, { fetch: stuck, timeoutMs: 1000 })
    let started = Date.now()
    await expect(c.uploads.upload(file(5000, "clip.mp4", "video/mp4"))).resolves.toBeDefined()
    expect(Date.now() - started).toBeLessThan(scaledTimeout(3000))
    // The next upload does not wait again: the failed read is kept.
    started = Date.now()
    await expect(c.uploads.upload(file(5000, "clip.mp4", "video/mp4"))).resolves.toBeDefined()
    expect(Date.now() - started).toBeLessThan(scaledTimeout(500))
    expect(limitsCalls).toBe(1)
    expect(s.received).toHaveLength(2)
  }, scaledTimeout(15_000))
})

describe("a server without its own type tables (older than `typeResolution`)", () => {
  it("still refuses a file whose declared type a kind lists; a kind read with the SDK's own copy is sent, for the server to decide", async () => {
    const s = await serve({ limits: OLDER_LIMITS })
    const c = clientFor(s)
    await expect(c.uploads.upload(file(1001, "clip.mp4", "video/mp4"))).rejects.toBeInstanceOf(FileTooLargeError)
    expect(s.received).toEqual([])
    // By extension (an empty type) and by alias: read with the SDK's copy, so not refused here.
    await expect(c.uploads.upload(file(1001, "clip.mp4", ""))).resolves.toBeDefined()
    await expect(c.uploads.upload(file(801, "voice", "audio/x-mpeg"))).resolves.toBeDefined()
    // uploadLarge: the lane still takes such a file when it is open; otherwise POST /v1/upload, never a refusal here.
    await c.uploads.uploadLarge(file(1200, "talk.mp4", ""))
    const sent = paths(s)
    expect(sent.slice(0, 3)).toEqual(["POST /v1/upload", "POST /v1/upload", "POST /v1/uploads/large/start"])
    expect(sent.at(-1)).toBe("POST /v1/uploads/large/complete")
    s.received.length = 0
    const closed = await startUploadServer({ tickMs: 0, limits: { ...OLDER_LIMITS, body: { data: { ...LIMITS_WITHOUT_TABLES, large: { ...LIMITS.data.large, available: false } } } } })
    try {
      await clientFor(closed).uploads.uploadLarge(file(1200, "talk.mp4", ""))
      expect(closed.received.map((r) => r.path)).toEqual(["/v1/upload"])
    } finally {
      await closed.close()
    }
  })
})

describe("kept limits are read again before they refuse a file", () => {
  it("a limit the server raised since does not stop a file it now takes; a file still over is refused after one more read", async () => {
    const body = structuredClone(LIMITS)
    const s = await serve({ limits: { ...OK_LIMITS, body } })
    const c = clientFor(s)
    await c.uploads.upload(file(10, "a.png", "image/png"))
    expect(s.limitsReads.count).toBe(1)
    body.data.direct.video.maxBytes = 3000
    // Within the kept limit: no second read.
    await c.uploads.upload(file(900, "clip.mp4", "video/mp4"))
    expect(s.limitsReads.count).toBe(1)
    // Over the kept 1000, within the server's 3000 now: read again, and sent.
    await expect(c.uploads.upload(file(2000, "clip.mp4", "video/mp4"))).resolves.toBeDefined()
    expect(s.limitsReads.count).toBe(2)
    // Over the fresh 3000: read again once more, then refused with the fresh limit.
    const err = (await c.uploads.upload(file(3001, "clip.mp4", "video/mp4")).catch((e: unknown) => e)) as FileTooLargeError
    expect([err.limitBytes, s.limitsReads.count]).toEqual([3000, 3])
    expect(paths(s)).toEqual(["POST /v1/upload", "POST /v1/upload", "POST /v1/upload"])
  })
})

describe("clients made with withWorkspace", () => {
  it("share the limits with the client they came from (the limits are the deployment's)", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const c = clientFor(s)
    await c.uploads.limits()
    await c.withWorkspace("ws_1").uploads.limits()
    await c.withWorkspace("ws_2").withWorkspace(null).uploads.upload(file(10, "a.png", "image/png"))
    expect(s.limitsReads.count).toBe(1)
  })
})

describe("FileTooLargeError from the server's own answers", () => {
  it("a 400 carrying reason file_too_large is read by its fields, whatever its words", async () => {
    const s = await serve({
      limits: OK_LIMITS,
      answer: (upload) =>
        upload.path === "/v1/upload"
          ? { status: 400, body: { error: { code: "validation_error", message: "Trop grand", reason: "file_too_large", limitBytes: 700, sizeBytes: 900, kind: "video" } } }
          : undefined,
    })
    const err = (await clientFor(s).uploads.upload(file(900, "clip.mp4", "video/mp4")).catch((e: unknown) => e)) as FileTooLargeError
    expect(err).toBeInstanceOf(FileTooLargeError)
    expect(err).toBeInstanceOf(StorageExceededError)
    expect([err.reason, err.limitBytes, err.sizeBytes, err.details.kind]).toEqual(["file_too_large", 700, 900, "video"])
  })

  it("a 413 file_too_large is FileTooLargeError too", async () => {
    const s = await serve({
      answer: (upload) => (upload.path === "/v1/upload" ? { status: 413, body: { error: { code: "file_too_large", message: "File too large.", limitBytes: 100 } } } : undefined),
    })
    const err = (await clientFor(s).uploads.upload(file(900, "clip.mp4", "video/mp4")).catch((e: unknown) => e)) as FileTooLargeError
    expect(err).toBeInstanceOf(FileTooLargeError)
    expect([err.status, err.reason, err.limitBytes]).toEqual([413, "file_too_large", 100])
  })
})

describe("kept limits are read again only when they would refuse the file", () => {
  it("warm uploadLarge calls of a file the lane takes make no extra limits read", async () => {
    const s = await serve({ limits: OK_LIMITS })
    const c = clientFor(s)
    await c.uploads.uploadLarge(file(2500, "talk.mp4", "video/mp4"))
    await c.uploads.uploadLarge(file(2500, "talk.mp4", "video/mp4"))
    expect(s.limitsReads.count).toBe(1)
    expect(paths(s).filter((p) => p === "POST /v1/uploads/large/start")).toHaveLength(2)
    expect(paths(s)).not.toContain("POST /v1/upload")
  })

  it("an uncertain kind (read with the SDK's own copy) is never read again for, since it is never refused", async () => {
    const s = await serve({ limits: OLDER_LIMITS })
    const c = clientFor(s)
    await c.uploads.upload(file(10, "a.png", "image/png"))
    await c.uploads.upload(file(1001, "clip.mp4", ""))
    expect(s.limitsReads.count).toBe(1)
  })

  it("a failing fresh read leaves the decision, and the kept limits, to what was kept", async () => {
    const answer: { status: number; body: unknown; cacheControl: string } = { status: 200, body: LIMITS, cacheControl: "private, max-age=300" }
    const s = await serve({ limits: answer })
    const c = clientFor(s)
    await c.uploads.limits()
    answer.status = 500
    // The kept limits would refuse this image: read again, which fails; the kept limits decide.
    const err = (await c.uploads.upload(file(600, "big.png", "image/png")).catch((e: unknown) => e)) as FileTooLargeError
    expect([err instanceof FileTooLargeError, err.limitBytes]).toEqual([true, 500])
    expect(s.limitsReads.count).toBe(2)
    // The kept limits were not replaced by that failure: a lane file still takes the lane.
    await c.uploads.uploadLarge(file(2500, "talk.mp4", "video/mp4"))
    expect(paths(s)[0]).toBe("POST /v1/uploads/large/start")
    expect(paths(s)).not.toContain("POST /v1/upload")
    await expect(c.uploads.limits()).resolves.toMatchObject({ direct: { video: { maxBytes: 1000 } } })
    expect(s.limitsReads.count).toBe(2)
  })
})

describe("the server's type tables", () => {
  it("are read as own entries only, and a table larger than any real one is not used", async () => {
    // `__proto__` here is an extension the server sent, an own entry: it is read like any other.
    const withProto = JSON.parse(
      JSON.stringify({ data: { ...LIMITS.data, typeResolution: { ...LIMITS.data.typeResolution, extensions: { mp4: "video/mp4" } } } }).replace(
        '"extensions":{',
        '"extensions":{"__proto__":"video/mp4",',
      ),
    ) as unknown
    const s = await serve({ limits: { ...OK_LIMITS, body: withProto } })
    const c = clientFor(s)
    const limits = await c.uploads.limits()
    expect(Object.getPrototypeOf(limits.typeResolution!.extensions)).toBeNull()
    expect(Object.hasOwn(limits.typeResolution!.extensions, "__proto__")).toBe(true)
    await expect(c.uploads.upload(file(1001, "clip.__proto__", ""))).rejects.toBeInstanceOf(FileTooLargeError)
    // Inherited names are no extension: `.constructor` and `.toString` are sent unchecked.
    await expect(c.uploads.upload(file(1001, "a.constructor", ""))).resolves.toBeDefined()
    await expect(c.uploads.upload(file(1001, "a.toString", ""))).resolves.toBeDefined()
    await s.close()

    const huge = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`x${i}`, "video/mp4"]))
    const big = await serve({ limits: { ...OK_LIMITS, body: { data: { ...LIMITS.data, typeResolution: { ...LIMITS.data.typeResolution, extensions: { ...huge, mp4: "video/mp4" } } } } } })
    const fromBig = await clientFor(big).uploads.limits()
    expect(fromBig.typeResolution).toBeUndefined()
    // Without the server's tables, a kind read by extension is not refused here.
    await expect(clientFor(big).uploads.upload(file(1001, "clip.mp4", ""))).resolves.toBeDefined()
  })
})
