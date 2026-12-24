/**
 * The large-upload lane against real local HTTP servers, one for the API and
 * one for storage, through both transports: Node's own `fetch`, and a browser's
 * `XMLHttpRequest` (a stand-in that sends real requests to the same servers).
 *
 *  - the route: over `large.thresholdBytes` (when the deployment sends it) or
 *    over the kind's direct limit, a lane kind goes through the lane;
 *  - resume: a new client (a reloaded page) with the saved key sends only the
 *    parts storage does not hold; the same call made again with the key too;
 *  - `complete` is never followed by an abort: a lost answer is asked again;
 *  - a part that fails is tried again after a wait;
 *  - the caller's abort aborts the upload before `complete`, never after;
 *  - an older server keeps today's behaviour.
 */
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createClient,
  FileTooLargeError,
  IdempotencyKeyReusedError,
  idempotencyKeyOf,
  LargeUploadUnavailableError,
  NodaroError,
  StaticTokenAuth,
  webStorageResume,
} from "../../index.js"
import type { ClientOptions, UploadLimits, UploadResult } from "../../index.js"
import { LANE_TIMING } from "../../upload-lane.js"
import { RESUME_TIMING, resumeIdOf } from "../../upload-resume.js"
import { UPLOAD_KEY_PATTERN } from "../../upload-key.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const PART = 1000

// ---------------------------------------------------------------- the servers

interface LaneUpload {
  readonly key: string | undefined
  readonly token: string
  readonly sizeBytes: number
  readonly filename: string
  readonly mimeType: string
  readonly parts: Map<number, number>
  completed?: UploadResult
  aborted: boolean
}

interface LaneBehaviour {
  /** The limits the API answers (404 when undefined: a server older than the route). */
  limits?: Partial<UploadLimits["large"]> | "none"
  /** A server older than resuming: its start answers no `state` and ignores the key. */
  older?: boolean
  /** A part's answer by its number and try (1-based); undefined stores it. */
  part?: (partNumber: number, attempt: number) => number | undefined
  /** How many `complete` answers are lost (the work is done, the connection cut before the answer). */
  loseCompleteAnswers?: number
  /** How many `complete` calls answer `409 upload_completing` first. */
  completingFirst?: number
  /** How many `complete` calls answer `503 large_upload_busy` first, and the `Retry-After` they send (none: no header). */
  keyBusyFirst?: { readonly calls: number; readonly retryAfter?: string }
  /** Holds `complete`'s answer this long (ms). */
  completeDelayMs?: number
  /** Holds each part's answer this long (ms). */
  partDelayMs?: number
  /** Called when a part request arrives. */
  onPart?: (partNumber: number) => void
  /** Called when `complete` arrives. */
  onComplete?: () => void
  /**
   * The start's answer by its call (1-based): `lose` does the work and cuts the connection before
   * answering; a status and body answer that instead (nothing opened); undefined answers as usual.
   */
  start?: (call: number) => "lose" | { readonly status: number; readonly body: unknown; readonly headers?: Record<string, string> } | undefined
  /** Called when a start arrives. */
  onStart?: () => void
  /** `POST /v1/upload`'s answer by its call (1-based), once the body has arrived; undefined stores it. */
  direct?: (call: number) => { readonly status: number; readonly body: unknown } | undefined
}

interface LaneServers {
  readonly api: string
  readonly log: string[]
  readonly uploads: LaneUpload[]
  readonly attempts: Map<string, number[]>
  readonly behaviour: LaneBehaviour
  /** The most part requests the storage server had open at once. */
  readonly peak: { open: number; most: number }
  /** The `Idempotency-Key` each start was sent with. */
  readonly startKeys: Array<string | undefined>
  close(): Promise<void>
}

const body = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

const send = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers })
  res.end(JSON.stringify(value))
}

const resultOf = (u: LaneUpload): UploadResult => ({
  url: `https://cdn.example.com/uploads/videos/${u.token}.mp4`,
  assetId: `asset_${u.token}`,
  thumbnailUrl: null,
  category: "video",
  filename: u.filename,
  mimeType: u.mimeType,
  sizeBytes: u.sizeBytes,
  r2Key: `uploads/videos/${u.token}.mp4`,
})

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function startLane(behaviour: LaneBehaviour = {}): Promise<LaneServers> {
  const log: string[] = []
  const uploads: LaneUpload[] = []
  const attempts = new Map<string, number[]>()
  let completeCalls = 0
  let lost = 0
  let tokens = 0
  let starts = 0
  let directs = 0
  const startKeys: Array<string | undefined> = []
  const peak = { open: 0, most: 0 }

  const storage = createServer(async (req, res) => {
    const [, , token, n] = (req.url ?? "").split("/")
    const partNumber = Number(n)
    log.push(`PUT part ${partNumber}`)
    peak.open++
    peak.most = Math.max(peak.most, peak.open)
    res.on("close", () => peak.open--)
    behaviour.onPart?.(partNumber)
    if (behaviour.partDelayMs) await new Promise((r) => setTimeout(r, behaviour.partDelayMs))
    const bytes = await body(req)
    const tries = attempts.get(`${token}:${partNumber}`) ?? []
    tries.push(Date.now())
    attempts.set(`${token}:${partNumber}`, tries)
    const refused = behaviour.part?.(partNumber, tries.length)
    if (refused !== undefined) return send(res, refused, {})
    uploads.find((u) => u.token === token)?.parts.set(partNumber, bytes.length)
    res.writeHead(200, { ETag: `"${token}-${partNumber}"` })
    res.end()
  })
  const storageUrl = await listen(storage)

  const api = createServer(async (req, res) => {
    const url = new URL(req.url ?? "", "http://x")
    const raw = await body(req)
    const json = raw.length > 0 && req.headers["content-type"]?.includes("json") ? (JSON.parse(raw.toString()) as Record<string, unknown>) : {}
    const key = req.headers["idempotency-key"] as string | undefined
    if (url.pathname !== "/v1/uploads/limits") log.push(`${req.method} ${url.pathname}`)
    if (url.pathname === "/v1/uploads/limits") {
      if (behaviour.limits === "none") return send(res, 404, { statusCode: 404, error: "Not Found", message: "Route GET:/v1/uploads/limits not found" })
      return send(res, 200, {
        data: {
          direct: { image: { maxBytes: 500, mimeTypes: ["image/png"] }, video: { maxBytes: 5000, mimeTypes: ["video/mp4"] } },
          large: { available: true, kinds: ["video", "audio"], maxBytes: 100_000, maxDurationSeconds: 1800, ...(behaviour.limits ?? {}) },
        },
      })
    }
    if (url.pathname === "/v1/upload") {
      const planned = behaviour.direct?.(++directs)
      if (planned) return send(res, planned.status, planned.body)
      return send(res, 200, { data: { ...resultOf({ token: "direct", sizeBytes: raw.length, filename: "f", mimeType: "video/mp4" } as LaneUpload) } })
    }
    if (url.pathname === "/v1/uploads/large/start") {
      startKeys.push(key)
      behaviour.onStart?.()
      const planned = behaviour.start?.(++starts)
      if (planned !== undefined && planned !== "lose") return send(res, planned.status, planned.body, planned.headers)
      const keyed = behaviour.older ? undefined : key
      const held = keyed === undefined ? undefined : uploads.find((u) => u.key === keyed && !u.aborted)
      if (held && (held.sizeBytes !== json.sizeBytes || held.mimeType !== json.mimeType)) {
        return send(res, 422, { error: { code: "idempotency_key_reused", message: "This key was sent with another file." } })
      }
      if (held?.completed) return send(res, 200, { state: "completed", data: held.completed })
      const upload: LaneUpload = held ?? {
        key: keyed,
        token: `tok${++tokens}`,
        sizeBytes: json.sizeBytes as number,
        filename: json.filename as string,
        mimeType: json.mimeType as string,
        parts: new Map(),
        aborted: false,
      }
      if (!held) uploads.push(upload)
      const partUrls = Array.from({ length: Math.ceil(upload.sizeBytes / PART) }, (_, i) => `${storageUrl}/part/${upload.token}/${i + 1}`)
      const answer = { token: upload.token, partSize: PART, partUrls }
      if (behaviour.older) return send(res, 200, answer)
      const received = [...upload.parts].map(([partNumber, sizeBytes]) => ({ partNumber, sizeBytes }))
      if (planned === "lose") {
        req.socket.destroy()
        return
      }
      return send(res, 200, { state: "open", ...answer, received }, held ? { "Idempotent-Replayed": "true" } : {})
    }
    if (url.pathname === "/v1/uploads/large/complete") {
      completeCalls++
      behaviour.onComplete?.()
      const upload = uploads.find((u) => u.token === json.token)
      if (!upload || upload.aborted) return send(res, 410, { error: { code: "upload_gone", message: "gone" } })
      if (completeCalls <= (behaviour.completingFirst ?? 0)) {
        return send(res, 409, { error: { code: "upload_completing", message: "This upload is being completed." } })
      }
      if (behaviour.keyBusyFirst && completeCalls <= behaviour.keyBusyFirst.calls) {
        const retryAfter = behaviour.keyBusyFirst.retryAfter
        return send(res, 503, { error: { code: "large_upload_busy", message: "busy" } }, retryAfter === undefined ? {} : { "Retry-After": retryAfter })
      }
      const stored = [...upload.parts.values()].reduce((a, b) => a + b, 0)
      if (stored !== upload.sizeBytes) return send(res, 400, { error: { code: "upload_incomplete", message: "parts missing" } })
      upload.completed ??= resultOf(upload)
      if (behaviour.completeDelayMs) await new Promise((r) => setTimeout(r, behaviour.completeDelayMs))
      if (lost < (behaviour.loseCompleteAnswers ?? 0)) {
        lost++
        req.socket.destroy()
        return
      }
      return send(res, 200, { data: upload.completed })
    }
    if (url.pathname === "/v1/uploads/large/abort") {
      const upload = uploads.find((u) => u.token === json.token)
      if (upload && !upload.completed) upload.aborted = true
      return send(res, 200, { data: { aborted: true } })
    }
    if (url.pathname.startsWith("/v1/uploads/by-key/")) {
      const k = decodeURIComponent(url.pathname.split("/").pop()!)
      const done = uploads.find((u) => u.key === k && u.completed)
      return done ? send(res, 200, { data: done.completed }) : send(res, 404, { error: { code: "not_found", message: "none" } })
    }
    return send(res, 404, {})
  })
  const apiUrl = await listen(api)

  return {
    api: apiUrl,
    log,
    uploads,
    attempts,
    behaviour,
    peak,
    startKeys,
    close: async () => {
      for (const s of [api, storage]) {
        s.closeAllConnections()
        await new Promise<void>((resolve) => s.close(() => resolve()))
      }
    },
  }
}

// ---------------------------------------------------------------- a browser's XMLHttpRequest, over real sockets

class NodeXhr {
  method = ""
  url = ""
  status = 0
  statusText = ""
  responseText = ""
  private headers: Record<string, string> = {}
  private responseHeaders = ""
  private req: ReturnType<typeof httpRequest> | undefined
  private aborted = false
  readonly upload: { onprogress: ((e: ProgressEvent) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  open(method: string, url: string): void {
    this.method = method
    this.url = url
  }
  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value
  }
  getAllResponseHeaders(): string {
    return this.responseHeaders
  }
  abort(): void {
    this.aborted = true
    this.req?.destroy()
    this.onabort?.()
  }
  send(sent: unknown): void {
    void this.run(sent)
  }
  private async run(sent: unknown): Promise<void> {
    const headers = { ...this.headers }
    let data: Buffer
    if (sent instanceof FormData) {
      const r = new Response(sent)
      headers["Content-Type"] = r.headers.get("content-type")!
      data = Buffer.from(await r.arrayBuffer())
    } else if (typeof sent === "string") data = Buffer.from(sent)
    else if (sent instanceof Blob) data = Buffer.from(await sent.arrayBuffer())
    else data = Buffer.alloc(0)
    if (this.aborted) return
    const req = httpRequest(this.url, { method: this.method, headers: { ...headers, "Content-Length": String(data.length) } }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (c: Buffer) => chunks.push(c))
      res.on("end", () => {
        if (this.aborted) return
        this.status = res.statusCode ?? 0
        this.statusText = res.statusMessage ?? ""
        this.responseText = Buffer.concat(chunks).toString()
        this.responseHeaders = Object.entries(res.headers)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
          .join("\r\n")
        this.onload?.()
      })
    })
    this.req = req
    req.on("error", () => {
      if (!this.aborted) this.onerror?.()
    })
    const step = 256
    for (let at = 0; at < data.length; at += step) {
      const end = Math.min(at + step, data.length)
      await new Promise<void>((resolve) => req.write(data.subarray(at, end), () => resolve()))
      if (this.aborted) return
      this.upload.onprogress?.({ loaded: end, total: data.length, lengthComputable: true } as ProgressEvent)
    }
    req.end(() => {
      if (!this.aborted) this.upload.onload?.()
    })
  }
}

// ---------------------------------------------------------------- the tests

const video = (size: number, name = "talk.mp4") => new File([new Uint8Array(size).fill(7)], name, { type: "video/mp4", lastModified: 1_700_000_000_000 })

/** A video that says it is `size` bytes without holding them (for a route chosen by size alone). */
const sized = (size: number) => {
  class Sized extends File {
    override get size(): number {
      return size
    }
  }
  return new Sized([], "big.mp4", { type: "video/mp4", lastModified: 1_700_000_000_000 })
}

/** A Web Storage stand-in over a Map: what a page's `sessionStorage` would keep across a reload. */
function memoryStorage() {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  }
}

let lane: LaneServers | undefined
const WAITS = { ...LANE_TIMING }
const STORE_WAITS = { ...RESUME_TIMING }
beforeEach(() => {
  LANE_TIMING.partRetryWaitsMs = [40, 80]
  LANE_TIMING.busyWaitMs = 20
  LANE_TIMING.unansweredWaitMs = 20
})
afterEach(async () => {
  Object.assign(LANE_TIMING, WAITS)
  Object.assign(RESUME_TIMING, STORE_WAITS)
  vi.unstubAllGlobals()
  await lane?.close()
  lane = undefined
})

async function serve(behaviour: LaneBehaviour = {}): Promise<LaneServers> {
  lane = await startLane(behaviour)
  return lane
}

const clientFor = (s: LaneServers, extra: Partial<ClientOptions> = {}) => createClient({ baseUrl: s.api, auth: new StaticTokenAuth("t"), ...extra })
const parts = (s: LaneServers) => s.log.filter((l) => l.startsWith("PUT part")).map((l) => Number(l.split(" ")[2]))
const api = (s: LaneServers) => s.log.filter((l) => !l.startsWith("PUT part"))

describe.each([
  ["Node (fetch)", false],
  ["a browser (XMLHttpRequest)", true],
] as const)("the large-upload lane, %s", (_name, browser) => {
  beforeEach(() => {
    if (browser) vi.stubGlobal("XMLHttpRequest", NodeXhr)
  })

  describe("the route", () => {
    it("over large.thresholdBytes a lane kind goes through the lane; under it, or without it, through POST /v1/upload", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 } })
      const progress: Array<[number, number]> = []
      const result = await clientFor(s).uploads.upload(video(3500), { onProgress: (p) => progress.push([p.loaded, p.total]) })
      expect(result.sizeBytes).toBe(3500)
      expect(api(s)).toEqual(["POST /v1/uploads/large/start", "POST /v1/uploads/large/complete"])
      expect(parts(s).sort()).toEqual([1, 2, 3, 4])
      // Bytes sent of the file's size, never going down, ending at the size.
      expect(progress.at(-1)).toEqual([3500, 3500])
      expect(progress.every(([loaded, total], i) => total === 3500 && (i === 0 || loaded > progress[i - 1]![0]))).toBe(true)

      s.log.length = 0
      await clientFor(s).uploads.upload(video(1500))
      expect(s.log).toEqual(["POST /v1/upload"])
    })

    it("without large.thresholdBytes, upload() never takes the lane: a file over its direct limit is refused, as before; uploadLarge sends it", async () => {
      const s = await serve()
      await clientFor(s).uploads.upload(video(3500))
      expect(s.log).toEqual(["POST /v1/upload"])
      s.log.length = 0
      const err = await clientFor(s).uploads.upload(video(5001)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(FileTooLargeError)
      expect((err as FileTooLargeError).limitBytes).toBe(5000)
      expect(s.log).toEqual([])
      await clientFor(s).uploads.uploadLarge(video(5001))
      expect(api(s)).toEqual(["POST /v1/uploads/large/start", "POST /v1/uploads/large/complete"])
    })

    it("a file of exactly large.thresholdBytes stays direct; one byte over takes the lane", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 } })
      await clientFor(s).uploads.upload(video(2000))
      expect(s.log).toEqual(["POST /v1/upload"])
      s.log.length = 0
      await clientFor(s).uploads.upload(video(2001))
      expect(api(s)).toEqual(["POST /v1/uploads/large/start", "POST /v1/uploads/large/complete"])
    })

    it("a lane whose maxBytes is 0 is closed: a file over its direct limit is refused by both calls, nothing sent", async () => {
      const s = await serve({ limits: { maxBytes: 0, thresholdBytes: 2000 } })
      expect((await clientFor(s).uploads.limits())?.large.available).toBe(false)
      await expect(clientFor(s).uploads.upload(video(5001))).rejects.toBeInstanceOf(FileTooLargeError)
      await expect(clientFor(s).uploads.uploadLarge(video(5001))).rejects.toBeInstanceOf(FileTooLargeError)
      // Under the direct limit it is simply sent there.
      await clientFor(s).uploads.upload(video(3500))
      expect(s.log).toEqual(["POST /v1/upload"])
    })

    it("chosen by the threshold, a file POST /v1/upload takes goes there when the lane turns out not to be offered (404 or 409)", async () => {
      for (const answer of [
        { status: 404, body: { statusCode: 404, error: "Not Found" } },
        { status: 409, body: { error: { code: "large_upload_unavailable", message: "closed" } } },
      ]) {
        const s = await serve({ limits: { thresholdBytes: 2000 }, start: () => answer })
        const progress: number[] = []
        const result = await clientFor(s).uploads.upload(video(3500), { onProgress: (p) => progress.push(p.loaded) })
        expect(result.r2Key).toContain("direct")
        expect(api(s)).toEqual(["POST /v1/uploads/large/start", "POST /v1/upload"])
        expect(progress.at(-1)).toBe(3500)
        await s.close()
        lane = undefined
      }
      // Over the direct limit there is nowhere else to go: the lane's refusal is thrown.
      const s = await serve({ start: () => ({ status: 409, body: { error: { code: "large_upload_unavailable", message: "closed" } } }) })
      await expect(clientFor(s).uploads.uploadLarge(video(5001))).rejects.toBeInstanceOf(LargeUploadUnavailableError)
      expect(api(s)).toEqual(["POST /v1/uploads/large/start"])
    })

    it("chosen by the threshold, a file POST /v1/upload takes goes there when the lane refuses its start for a passing reason", async () => {
      const passing = [
        { status: 503, body: { error: { code: "large_upload_busy", message: "busy" } } },
        { status: 429, body: { error: { code: "too_many_open_uploads", message: "too many" } } },
        { status: 429, body: { error: { code: "rate_limited", message: "too many starts" } } },
      ]
      for (const answer of passing) {
        const s = await serve({ limits: { thresholdBytes: 2000 }, start: () => answer })
        const storage = memoryStorage()
        const result = await clientFor(s).uploads.upload(video(3500), { resume: webStorageResume(storage) })
        expect(result.r2Key).toContain("direct")
        expect(api(s)).toEqual(["POST /v1/uploads/large/start", "POST /v1/upload"])
        // The fallback finished the upload: its key is forgotten, as after the lane.
        expect(storage.items.size).toBe(0)
        await s.close()
        lane = undefined
      }
      // Over the direct limit only the lane takes it: its refusal is thrown, nothing else sent.
      for (const answer of passing) {
        const s = await serve({ limits: { thresholdBytes: 2000 }, start: () => answer })
        const err = await clientFor(s).uploads.upload(video(5001)).catch((e: unknown) => e)
        expect(err).toBeInstanceOf(NodaroError)
        expect((err as NodaroError).code).toBe(answer.body.error.code)
        expect(api(s)).toEqual(["POST /v1/uploads/large/start"])
        await s.close()
        lane = undefined
      }
      // A refusal that is not passing is thrown as it is, even for a file POST /v1/upload takes.
      const s = await serve({ limits: { thresholdBytes: 2000 }, start: () => ({ status: 422, body: { error: { code: "media_too_large", message: "too large" } } }) })
      await expect(clientFor(s).uploads.upload(video(3500))).rejects.toMatchObject({ code: "media_too_large" })
      expect(api(s)).toEqual(["POST /v1/uploads/large/start"])
    })

    it("limits answer the parts' origin, and only an origin: anything else is left out", async () => {
      const s = await serve({ limits: { uploadOrigin: "https://media.example.com" } })
      expect((await clientFor(s).uploads.limits())?.large.uploadOrigin).toBe("https://media.example.com")
      for (const bad of ["https://media.example.com/bucket", "https://media.example.com/?sig=1", "not an address"]) {
        const t = await serve({ limits: { uploadOrigin: bad } })
        expect((await clientFor(t).uploads.limits())?.large.uploadOrigin).toBeUndefined()
        await t.close()
      }
      lane = undefined
      await s.close()
    })

    it("an older server (no limits): upload() uses POST /v1/upload, whatever the size", async () => {
      const s = await serve({ limits: "none" })
      await clientFor(s).uploads.upload(video(9000))
      expect(s.log).toEqual(["POST /v1/upload"])
    })
  })

  describe("resume", () => {
    it("after a reload, a new client with the saved key sends only the parts storage does not hold", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 }, part: (n) => (n === 3 ? 500 : undefined) })
      const storage = memoryStorage()
      const resume = webStorageResume(storage)
      const err = await clientFor(s).uploads.upload(video(3500), { resume }).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(NodaroError)
      expect((err as NodaroError).code).toBe("upload_part_failed")
      const key = idempotencyKeyOf(err)!
      expect(key).toMatch(UPLOAD_KEY_PATTERN)
      // The store holds the key and nothing else: no token, no address.
      expect([...storage.items.values()]).toEqual([key])
      expect(JSON.stringify([...storage.items])).not.toContain("tok")
      // Interrupted, not given up: the upload stays open on the server.
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")

      // The page reloads: a new client, the same store, the same file.
      s.behaviour.part = undefined
      s.log.length = 0
      const progress: number[] = []
      const result = await clientFor(s).uploads.upload(video(3500), { resume, onProgress: (p) => progress.push(p.loaded) })
      expect(result.sizeBytes).toBe(3500)
      expect(parts(s)).toEqual([3])
      expect(s.uploads).toHaveLength(1)
      // The held parts count as sent from the start.
      expect(progress[0]).toBeGreaterThanOrEqual(2500)
      expect(storage.items.size).toBe(0)
    })

    it("the same call made again with the caller's key resumes too, and a key whose file is stored returns it without a byte sent", async () => {
      const s = await serve({ part: (n, attempt) => (n === 2 && attempt <= 3 ? 503 : undefined) })
      const err = await clientFor(s).uploads.uploadLarge(video(6000), { idempotencyKey: "caller-key-01" }).catch((e: unknown) => e)
      const key = idempotencyKeyOf(err)!
      expect(key).toBe("caller-key-01")
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
      s.log.length = 0
      const result = await clientFor(s).uploads.uploadLarge(video(6000), { idempotencyKey: key })
      expect(parts(s)).toEqual([2])
      s.log.length = 0
      await expect(clientFor(s).uploads.uploadLarge(video(6000), { idempotencyKey: key })).resolves.toEqual(result)
      expect(s.log).toEqual(["POST /v1/uploads/large/start"])
    })

    it("with a generated key and no way to resume, an interrupted upload is aborted: it holds no open slot", async () => {
      const s = await serve({ part: (n) => (n === 2 ? 503 : undefined) })
      const err = await clientFor(s).uploads.uploadLarge(video(6000)).catch((e: unknown) => e)
      expect((err as NodaroError).code).toBe("upload_part_failed")
      expect(api(s)).toContain("POST /v1/uploads/large/abort")
      expect(s.uploads[0]!.aborted).toBe(true)
    })

    it("two files of the same name, size and last-modified time but other bytes are kept apart: the second never resumes the first", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 }, part: (n) => (n === 3 ? 500 : undefined) })
      const storage = memoryStorage()
      const resume = webStorageResume(storage)
      const first = video(3500)
      const second = new File([new Uint8Array(3500).fill(9)], first.name, { type: first.type, lastModified: first.lastModified })
      await clientFor(s).uploads.upload(first, { resume }).catch(() => undefined)
      expect(storage.items.size).toBe(1)
      s.behaviour.part = undefined
      s.log.length = 0
      const result = await clientFor(s).uploads.upload(second, { resume })
      expect(result.sizeBytes).toBe(3500)
      // Its own upload, every part sent: nothing of the first file's upload was used.
      expect(s.uploads).toHaveLength(2)
      expect(parts(s).sort()).toEqual([1, 2, 3, 4])
      expect(s.uploads[1]!.key).not.toBe(s.uploads[0]!.key)
      // The first file's key is still kept for it.
      expect(storage.items.size).toBe(1)
      expect(await resumeIdOf(first)).not.toBe(await resumeIdOf(second))
    })

    it("a saved key the start refuses (422) is dropped and the upload starts anew with a new key; progress never goes down", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 }, start: (n) => (n === 1 ? { status: 422, body: { error: { code: "idempotency_key_reused", message: "another file" } } } : undefined) })
      const storage = memoryStorage()
      const resume = webStorageResume(storage)
      const file = video(3500)
      await webStorageResume(storage).save((await resumeIdOf(file))!, "kept-key-123")
      const progress: number[] = []
      const result = await clientFor(s).uploads.upload(file, { resume, onProgress: (p) => progress.push(p.loaded) })
      expect(result.sizeBytes).toBe(3500)
      expect(s.startKeys[0]).toBe("kept-key-123")
      expect(s.startKeys[1]).toMatch(UPLOAD_KEY_PATTERN)
      expect(s.startKeys[1]).not.toBe("kept-key-123")
      expect(storage.items.size).toBe(0)
      expect(progress.every((p, i) => i === 0 || p > progress[i - 1]!)).toBe(true)
    })

    it("a direct try refused for its saved key is thrown with the key once the whole file was shown as sent; otherwise tried again with a new key", async () => {
      const reused = { status: 422, body: { error: { code: "idempotency_key_reused", message: "another file" } } }
      const s = await serve({ direct: (n) => (n === 1 ? reused : undefined) })
      const storage = memoryStorage()
      const file = video(3500)
      await webStorageResume(storage).save((await resumeIdOf(file))!, "kept-key-789")
      const progress: number[] = []
      const outcome = await clientFor(s).uploads.upload(file, { resume: webStorageResume(storage), onProgress: (p) => progress.push(p.loaded) }).catch((e: unknown) => e)
      if (browser) {
        // The request's body went up in full (100 % shown) before the refusal: never sent again under 100 %.
        expect(progress.at(-1)).toBe(3500)
        expect(outcome).toBeInstanceOf(IdempotencyKeyReusedError)
        expect(idempotencyKeyOf(outcome)).toBe("kept-key-789")
        expect(api(s)).toEqual(["POST /v1/upload"])
      } else {
        // fetch shows no body progress: nothing was shown as sent, so the file goes again with a new key.
        expect(outcome).not.toBeInstanceOf(Error)
        expect(api(s)).toEqual(["POST /v1/upload", "POST /v1/upload"])
        expect(progress.filter((p) => p === 3500)).toHaveLength(1)
      }
      // Without onProgress nothing is shown: the same refusal is tried again with a new key.
      await s.close()
      lane = undefined
      const again = await serve({ direct: (n) => (n === 1 ? reused : undefined) })
      await webStorageResume(storage).save((await resumeIdOf(file))!, "kept-key-790")
      await expect(clientFor(again).uploads.upload(file, { resume: webStorageResume(storage) })).resolves.toBeDefined()
      expect(api(again)).toEqual(["POST /v1/upload", "POST /v1/upload"])
    })

    it("after the lane fell back to POST /v1/upload, its 422 for a saved key follows the same rule: a new key when nothing was shown as sent", async () => {
      const s = await serve({
        limits: { thresholdBytes: 2000 },
        start: () => ({ status: 404, body: { statusCode: 404, error: "Not Found" } }),
        direct: (n) => (n === 1 ? { status: 422, body: { error: { code: "idempotency_key_reused", message: "another file" } } } : undefined),
      })
      const storage = memoryStorage()
      const file = video(3500)
      await webStorageResume(storage).save((await resumeIdOf(file))!, "kept-key-791")
      await expect(clientFor(s).uploads.upload(file, { resume: webStorageResume(storage) })).resolves.toBeDefined()
      expect(api(s)).toEqual(["POST /v1/uploads/large/start", "POST /v1/upload", "POST /v1/uploads/large/start", "POST /v1/upload"])
      expect(s.startKeys[1]).not.toBe("kept-key-791")
    })

    it("a 422 from complete (the parts were sent) is never retried with a new key", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 } })
      const storage = memoryStorage()
      const resume = webStorageResume(storage)
      const file = video(3500)
      await webStorageResume(storage).save((await resumeIdOf(file))!, "kept-key-456")
      s.behaviour.onComplete = () => {
        s.uploads[0]!.aborted = true
      }
      // complete answers 410 for an aborted upload in this stand-in; answer 422 instead.
      const err = await clientFor(s, {
        fetch: async (input, init) => {
          const res = await fetch(input, init)
          return String(input).endsWith("/complete")
            ? new Response(JSON.stringify({ error: { code: "idempotency_key_reused", message: "another file" } }), { status: 422 })
            : res
        },
      }).uploads.upload(file, { resume }).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(IdempotencyKeyReusedError)
      expect(s.startKeys).toEqual(["kept-key-456"])
    })

    it("a start whose answer was lost is sent again with the same key, and the upload it opened is the one used", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 }, start: (n) => (n === 1 ? "lose" : undefined) })
      const result = await clientFor(s).uploads.upload(video(3500))
      expect(result.sizeBytes).toBe(3500)
      expect(s.startKeys).toHaveLength(2)
      expect(s.startKeys[1]).toBe(s.startKeys[0])
      expect(s.uploads).toHaveLength(1)
    })

    it("409 upload_in_progress on start is asked again after its wait, then the upload goes on", async () => {
      const s = await serve({
        limits: { thresholdBytes: 2000 },
        start: (n) =>
          n === 1 ? { status: 409, body: { error: { code: "upload_in_progress", message: "busy", retryAfterSeconds: 0 } }, headers: { "Retry-After": "0" } } : undefined,
      })
      await expect(clientFor(s).uploads.upload(video(3500))).resolves.toMatchObject({ sizeBytes: 3500 })
      // The same key both times, one upload opened.
      expect(s.startKeys).toHaveLength(2)
      expect(s.startKeys[1]).toBe(s.startKeys[0])
      expect(s.uploads).toHaveLength(1)
    })

    it("on a page whose API is on another origin, without the limits no key is made: the start goes without one", async () => {
      vi.stubGlobal("location", { origin: "https://page.example" })
      const s = await serve({ limits: "none", start: () => ({ status: 409, body: { error: { code: "large_upload_unavailable", message: "closed" } } }) })
      const storage = memoryStorage()
      await clientFor(s).uploads.uploadLarge(sized(600 * 1024 * 1024), { resume: webStorageResume(storage) }).catch(() => undefined)
      expect(s.startKeys).toEqual([undefined])
      expect(storage.items.size).toBe(0)
    })

    it("keeps the saved key for an interruption, clears it for a refusal", async () => {
      for (const [status, kept] of [
        [503, true],
        [429, true],
        [413, false],
        [400, false],
      ] as const) {
        const s = await serve({
          limits: { thresholdBytes: 2000 },
          start: () => ({ status, body: { error: { code: status === 413 ? "storage_limit_exceeded" : "failed", message: "no" } } }),
        })
        const storage = memoryStorage()
        await clientFor(s).uploads.upload(video(3500), { resume: webStorageResume(storage) }).catch(() => undefined)
        expect([status, storage.items.size]).toEqual([status, kept ? 1 : 0])
        await s.close()
        lane = undefined
      }
    })

    it("where the runtime cannot make the file's digest, the file is not resumed: nothing stored, and an interruption aborts", async () => {
      vi.stubGlobal("crypto", { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto), randomUUID: () => globalThis.crypto.randomUUID() })
      const s = await serve({ limits: { thresholdBytes: 2000 } })
      const storage = memoryStorage()
      await expect(clientFor(s).uploads.upload(video(3500), { resume: webStorageResume(storage) })).resolves.toMatchObject({ sizeBytes: 3500 })
      expect(storage.items.size).toBe(0)
      s.behaviour.part = (n) => (n === 2 ? 503 : undefined)
      await clientFor(s).uploads.upload(video(3500), { resume: webStorageResume(storage) }).catch(() => undefined)
      expect(storage.items.size).toBe(0)
      expect(api(s)).toContain("POST /v1/uploads/large/abort")
    })

    it("a key the store could not save does not keep the upload open: an interrupted upload is aborted, as without a store", async () => {
      RESUME_TIMING.storeAnswerMs = 50
      for (const save of [() => Promise.reject(new Error("full")), () => new Promise<void>(() => undefined)]) {
        const s = await serve({ limits: { thresholdBytes: 2000 }, part: (n) => (n === 2 ? 503 : undefined) })
        const store = { load: () => null, save, clear: () => undefined }
        await clientFor(s).uploads.upload(video(3500), { resume: store }).catch(() => undefined)
        expect(api(s)).toContain("POST /v1/uploads/large/abort")
        expect(s.uploads[0]!.aborted).toBe(true)
        await s.close()
        lane = undefined
      }
    })

    it("a key loaded from the store stays open when interrupted even if saving it again fails: it is in the store already", async () => {
      const s = await serve({ limits: { thresholdBytes: 2000 }, part: (n) => (n === 2 ? 503 : undefined) })
      const store = { load: () => "kept-key-555", save: () => Promise.reject(new Error("full")), clear: () => undefined }
      const err = await clientFor(s).uploads.upload(video(3500), { resume: store }).catch((e: unknown) => e)
      expect(idempotencyKeyOf(err)).toBe("kept-key-555")
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
      expect(s.uploads[0]!.aborted).toBe(false)
    })

    it("a file whose id cannot be made in time is not resumed, and a cancel does not wait for it", async () => {
      RESUME_TIMING.storeAnswerMs = 50
      class SlowFile extends File {
        override slice(): Blob {
          return { arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) } as unknown as Blob
        }
      }
      const base = video(3500)
      const slow = new SlowFile([new Uint8Array(3500)], base.name, { type: base.type, lastModified: base.lastModified })
      expect(await resumeIdOf(slow)).toBeUndefined()
      const controller = new AbortController()
      controller.abort(new Error("stopped"))
      RESUME_TIMING.storeAnswerMs = 60_000
      const t = Date.now()
      expect(await resumeIdOf(slow, controller.signal)).toBeUndefined()
      expect(Date.now() - t).toBeLessThan(scaledTimeout(1_000))
    })

    it("a store whose clear never answers does not hold up a cancel's rejection", async () => {
      RESUME_TIMING.storeAnswerMs = 60_000
      const controller = new AbortController()
      const s = await serve({ limits: { thresholdBytes: 2000 }, onPart: () => controller.abort(new Error("stopped")) })
      const store = { load: () => null, save: () => undefined, clear: () => new Promise<void>(() => undefined) }
      const t = Date.now()
      await expect(clientFor(s).uploads.upload(video(3500), { signal: controller.signal, resume: store })).rejects.toThrow("stopped")
      expect(Date.now() - t).toBeLessThan(scaledTimeout(5_000))
    })

    it("a resume store that never answers does not hold the upload up", async () => {
      RESUME_TIMING.storeAnswerMs = 50
      const s = await serve({ limits: { thresholdBytes: 2000 } })
      const never = new Promise<never>(() => undefined)
      const hanging = { load: () => never, save: () => never, clear: () => never }
      const t = Date.now()
      await expect(clientFor(s).uploads.upload(video(3500), { resume: hanging })).resolves.toMatchObject({ sizeBytes: 3500 })
      expect(Date.now() - t).toBeLessThan(scaledTimeout(2_000))
      // Cancelled while the store hangs: the call ends at once with the signal's reason.
      RESUME_TIMING.storeAnswerMs = 60_000
      const controller = new AbortController()
      const pending = clientFor(s).uploads.upload(video(3500), { resume: hanging, signal: controller.signal })
      setTimeout(() => controller.abort(new Error("stopped")), 30)
      await expect(pending).rejects.toThrow("stopped")
    })
  })

  describe("complete is never followed by an abort", () => {
    it("a lost answer is asked again and the stored file is returned", async () => {
      const s = await serve({ loseCompleteAnswers: 2 })
      const result = await clientFor(s).uploads.uploadLarge(video(6000))
      expect(result.sizeBytes).toBe(6000)
      expect(api(s).filter((l) => l.endsWith("/complete"))).toHaveLength(3)
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
    })

    it("409 upload_completing is asked again", async () => {
      const s = await serve({ completingFirst: 1 })
      await expect(clientFor(s).uploads.uploadLarge(video(6000))).resolves.toMatchObject({ sizeBytes: 6000 })
      expect(api(s).filter((l) => l.endsWith("/complete"))).toHaveLength(2)
    })

    it("503 large_upload_busy with Retry-After (an earlier upload with the key still holds the file) is asked again, never aborted", async () => {
      const s = await serve({ keyBusyFirst: { calls: 2, retryAfter: "0" } })
      await expect(clientFor(s).uploads.uploadLarge(video(6000))).resolves.toMatchObject({ sizeBytes: 6000 })
      expect(api(s).filter((l) => l.endsWith("/complete"))).toHaveLength(3)
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
    })

    it("503 large_upload_busy past the answer allowance is thrown with the key, nothing aborted", async () => {
      const s = await serve({ keyBusyFirst: { calls: 1000, retryAfter: "0" } })
      const err = await clientFor(s, { uploadAnswerTimeoutMs: 300 }).uploads.uploadLarge(video(6000)).catch((e: unknown) => e)
      expect(err).toMatchObject({ status: 503, code: "large_upload_busy", retryAfterSec: 0 })
      expect(idempotencyKeyOf(err)).toMatch(UPLOAD_KEY_PATTERN)
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
    })

    it("503 large_upload_busy without Retry-After (a server that does not say it will clear) is thrown at once", async () => {
      const s = await serve({ keyBusyFirst: { calls: 1 } })
      const err = await clientFor(s).uploads.uploadLarge(video(6000)).catch((e: unknown) => e)
      expect(err).toMatchObject({ status: 503, code: "large_upload_busy" })
      expect(api(s).filter((l) => l.endsWith("/complete"))).toHaveLength(1)
    })

    it(
      "answers lost past the answer allowance: a truthful error with the key, nothing aborted, and byKey finds the file",
      async () => {
        const s = await serve({ loseCompleteAnswers: 1000 })
        const c = clientFor(s, { uploadAnswerTimeoutMs: 300 })
        const started = Date.now()
        const err = await c.uploads.uploadLarge(video(6000)).catch((e: unknown) => e)
        expect(Date.now() - started).toBeLessThan(scaledTimeout(3000))
        // The connection cut (a TypeError), or the SDK's own timer (an AbortError / TimeoutError): an answer lost either way.
        expect(err instanceof TypeError || ["AbortError", "TimeoutError"].includes((err as Error).name)).toBe(true)
        const key = idempotencyKeyOf(err)!
        expect(key).toMatch(UPLOAD_KEY_PATTERN)
        expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
        expect(s.uploads[0]!.aborted).toBe(false)
        await expect(c.uploads.byKey(key)).resolves.toMatchObject({ sizeBytes: 6000 })
      },
      scaledTimeout(10_000),
    )
  })

  describe("parts", () => {
    it("a failed part is tried again after a wait, and a refused one is not", async () => {
      const s = await serve({ part: (n, attempt) => (n === 2 && attempt < 3 ? 500 : undefined) })
      await clientFor(s).uploads.uploadLarge(video(6000))
      const tries = [...s.attempts].find(([k]) => k.endsWith(":2"))![1]
      expect(tries).toHaveLength(3)
      expect(tries[1]! - tries[0]!).toBeGreaterThanOrEqual(35)
      expect(tries[2]! - tries[1]!).toBeGreaterThanOrEqual(75)

      const refused = await serve({ part: (n) => (n === 1 ? 403 : undefined) })
      await clientFor(refused).uploads.uploadLarge(video(6000)).catch(() => undefined)
      expect([...refused.attempts].find(([k]) => k.endsWith(":1"))![1]).toHaveLength(1)
    })

    it("at most `concurrency` parts are on their way at once", async () => {
      const s = await serve({ partDelayMs: 30 })
      await clientFor(s).uploads.uploadLarge(video(8000), { concurrency: 2 })
      expect(s.peak.most).toBe(2)
    })

    it("a concurrency that is not a finite number sends 3 at a time", async () => {
      for (const concurrency of [Number.NaN, Number.POSITIVE_INFINITY]) {
        const s = await serve({ partDelayMs: 30 })
        await expect(clientFor(s).uploads.uploadLarge(video(8000), { concurrency })).resolves.toMatchObject({ sizeBytes: 8000 })
        expect(s.peak.most).toBe(3)
        await s.close()
        lane = undefined
      }
    })

    it("a part that fails with others on their way: no new part starts, and nothing is left unhandled", async () => {
      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown) => unhandled.push(reason)
      process.on("unhandledRejection", onUnhandled)
      try {
        const s = await serve({ partDelayMs: 40, part: (n) => (n === 1 ? 403 : undefined) })
        const err = await clientFor(s).uploads.uploadLarge(video(8000), { concurrency: 3 }).catch((e: unknown) => e)
        expect((err as NodaroError).code).toBe("upload_part_failed")
        // Parts 1–3 went out together; after part 1 failed, at most the ones already on their way finished.
        expect(parts(s).length).toBeLessThan(8)
        await new Promise((r) => setTimeout(r, 100))
        expect(unhandled).toEqual([])
      } finally {
        process.off("unhandledRejection", onUnhandled)
      }
    })
  })

  describe("the caller's abort", () => {
    it("before complete: the upload is aborted on the server and the saved key cleared", async () => {
      const controller = new AbortController()
      const s = await serve({ limits: { thresholdBytes: 2000 }, onPart: () => controller.abort(new Error("stopped")) })
      const storage = memoryStorage()
      await expect(clientFor(s).uploads.upload(video(3500), { signal: controller.signal, resume: webStorageResume(storage) })).rejects.toThrow("stopped")
      expect(api(s)).toContain("POST /v1/uploads/large/abort")
      expect(api(s)).not.toContain("POST /v1/uploads/large/complete")
      expect(s.uploads[0]!.aborted).toBe(true)
      // The clear is made even on the caller's abort; its item goes once the name's digest is made.
      await vi.waitFor(() => expect(storage.items.size).toBe(0))
    })

    it("after complete was sent: the saved key is kept, and the file is found by it", async () => {
      const controller = new AbortController()
      const s = await serve({ limits: { thresholdBytes: 2000 }, completeDelayMs: 100, onComplete: () => setTimeout(() => controller.abort(new Error("stopped")), 20) })
      const storage = memoryStorage()
      const c = clientFor(s)
      await expect(c.uploads.upload(video(3500), { signal: controller.signal, resume: webStorageResume(storage) })).rejects.toThrow("stopped")
      expect(storage.items.size).toBe(1)
      await new Promise((r) => setTimeout(r, 150))
      await expect(c.uploads.byKey([...storage.items.values()][0]!)).resolves.toMatchObject({ sizeBytes: 3500 })
    })

    it("while the start is on its way: the saved key is kept (the server may have opened the upload under it)", async () => {
      const controller = new AbortController()
      const s = await serve({ limits: { thresholdBytes: 2000 }, onStart: () => controller.abort(new Error("stopped")) })
      const storage = memoryStorage()
      await expect(clientFor(s).uploads.upload(video(3500), { signal: controller.signal, resume: webStorageResume(storage) })).rejects.toThrow("stopped")
      expect(storage.items.size).toBe(1)
    })

    it("after complete was sent: nothing is aborted, and the file is stored", async () => {
      const controller = new AbortController()
      const s = await serve({ completeDelayMs: 100, onComplete: () => setTimeout(() => controller.abort(new Error("stopped")), 20) })
      const c = clientFor(s)
      await expect(c.uploads.uploadLarge(video(6000), { signal: controller.signal })).rejects.toThrow("stopped")
      await new Promise((r) => setTimeout(r, 150))
      expect(api(s)).not.toContain("POST /v1/uploads/large/abort")
      expect(s.uploads[0]!.completed).toBeDefined()
      expect(s.uploads[0]!.aborted).toBe(false)
    })
  })

  describe("a server older than resuming", () => {
    it("a part that keeps failing aborts the upload, as before", async () => {
      const s = await serve({ older: true, part: (n) => (n === 2 ? 500 : undefined) })
      const err = await clientFor(s).uploads.uploadLarge(video(6000)).catch((e: unknown) => e)
      expect((err as NodaroError).code).toBe("upload_part_failed")
      expect(api(s)).toContain("POST /v1/uploads/large/abort")
    })

    it("a call made again with the key opens a new upload there and still succeeds", async () => {
      const s = await serve({ older: true })
      await clientFor(s).uploads.uploadLarge(video(6000), { idempotencyKey: "older-key-1" })
      await clientFor(s).uploads.uploadLarge(video(6000), { idempotencyKey: "older-key-1" })
      expect(s.uploads).toHaveLength(2)
    })
  })
})

describe("webStorageResume", () => {
  it("keeps one item per file, under the prefix and a digest of the file's id", async () => {
    const storage = memoryStorage()
    const store = webStorageResume(storage, "p:")
    await store.save("a", "key-a-0000")
    expect(await store.load("a")).toBe("key-a-0000")
    expect([...storage.items.keys()]).toEqual([expect.stringMatching(/^p:[0-9a-f]{64}$/)])
    await store.clear("a")
    expect(await store.load("a")).toBeNull()
  })

  it("a store that fails never fails the upload", async () => {
    const s = await serve({ limits: { thresholdBytes: 2000 } })
    const broken = {
      load: () => {
        throw new Error("denied")
      },
      save: () => Promise.reject(new Error("full")),
      clear: () => {
        throw new Error("denied")
      },
    }
    await expect(clientFor(s).uploads.upload(video(3500), { resume: broken })).resolves.toMatchObject({ sizeBytes: 3500 })
  })
})
