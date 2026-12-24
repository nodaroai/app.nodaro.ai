/**
 * An upload through a front that closes a connection once it has waited a set
 * time with no answer bytes (a proxy's idle cut: 60 seconds in front of the
 * API). Modelled at scale by a small in-process proxy whose cut comes after
 * `IDLE_MS` of no response bytes (counted from the end of the request), in
 * front of a server whose work takes longer than that: the server finishes and
 * stores the file, but its answer never reaches the client.
 *
 * What the SDK does (`uploads.upload`, Node's own fetch):
 *  - one request: the body is sent once; the lost answer is recovered by the
 *    call's retry key (`GET /v1/uploads/by-key/:key`), which returns the stored
 *    file once its work is done;
 *  - parts: the parts go straight to storage; the cut `complete` is asked
 *    again with the same upload, and returns the one stored file.
 * Either way the call's one key is on every keyed request (the upload, its asks by key, the large upload's start),
 * every complete names the one upload opened under it, and the server stores one file.
 */
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createClient, StaticTokenAuth } from "../../index.js"
import type { UploadResult } from "../../index.js"
import { LANE_TIMING } from "../../upload-lane.js"
import { UPLOAD_RECOVERY_TIMING } from "../../upload-key.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/** The proxy's cut: what stands for 60 seconds (scaled on a slow CI host). */
const IDLE_MS = scaledTimeout(300)
/** The server's work on a file: well past the cut, so a slow host never finishes it in time. */
const WORK_MS = IDLE_MS * 3
const PART = 1000

const servers: Server[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections()
    await new Promise<void>((resolve) => s.close(() => resolve()))
  }
})

const LANE_WAITS = { ...LANE_TIMING }
const RECOVERY_WAITS = { ...UPLOAD_RECOVERY_TIMING }
beforeEach(() => {
  LANE_TIMING.busyWaitMs = 50
  LANE_TIMING.unansweredWaitMs = 50
  UPLOAD_RECOVERY_TIMING.minWaitMs = 50
  UPLOAD_RECOVERY_TIMING.unansweredWaitMs = 50
})
afterEach(() => {
  Object.assign(LANE_TIMING, LANE_WAITS)
  Object.assign(UPLOAD_RECOVERY_TIMING, RECOVERY_WAITS)
})

async function listen(server: Server): Promise<string> {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const readBody = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

const send = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers })
  res.end(JSON.stringify(value))
}

/** A front that closes the client's connection after `idleMs` with no response bytes from the API. */
async function idleCutProxy(upstream: string, idleMs: number): Promise<{ url: string; cuts: string[] }> {
  const cuts: string[] = []
  const target = new URL(upstream)
  const proxy = createServer((req, res) => {
    const out = httpRequest({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers })
    let timer: NodeJS.Timeout | undefined
    let cut = false
    req.on("end", () => {
      timer = setTimeout(() => {
        cut = true
        cuts.push(`${req.method} ${req.url}`)
        // The front gives up on the client; the API's work goes on (its late answer is read and dropped).
        req.socket.destroy()
      }, idleMs)
    })
    out.on("response", (answer) => {
      clearTimeout(timer)
      if (cut) return void answer.resume()
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    out.on("error", () => {
      clearTimeout(timer)
      if (!cut) req.socket.destroy()
    })
    req.pipe(out)
  })
  return { url: await listen(proxy), cuts }
}

interface Stored {
  readonly key: string | undefined
  readonly result: UploadResult
}

/** The API: limits, a one-request upload and the large-upload lane, each storing its file after `WORK_MS`. */
async function api() {
  const stored: Stored[] = []
  const keys: Array<string | undefined> = []
  /** The `Idempotency-Key` each complete was sent with. */
  const completeKeys: Array<string | undefined> = []
  const bodies: number[] = []
  const working = new Set<string>()
  const lane = new Map<string, { key: string | undefined; sizeBytes: number; parts: Map<number, number>; done?: UploadResult; completing?: boolean }>()
  let tokens = 0

  const storage = createServer(async (req, res) => {
    const [, , token, n] = (req.url ?? "").split("/")
    const bytes = await readBody(req)
    lane.get(token!)?.parts.set(Number(n), bytes.length)
    res.writeHead(200, { ETag: `"${token}-${n}"` })
    res.end()
  })
  const storageUrl = await listen(storage)

  const resultOf = (name: string, sizeBytes: number): UploadResult => ({
    url: `https://cdn.example.com/uploads/videos/${name}.mp4`,
    assetId: `asset_${name}`,
    thumbnailUrl: null,
    category: "video",
    filename: "clip.mp4",
    mimeType: "video/mp4",
    sizeBytes,
    r2Key: `uploads/videos/${name}.mp4`,
  })
  const storeOnce = (key: string | undefined, result: UploadResult): UploadResult => {
    const prior = stored.find((s) => key !== undefined && s.key === key)
    if (prior) return prior.result
    stored.push({ key, result })
    return result
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "", "http://x")
    const raw = await readBody(req)
    const key = req.headers["idempotency-key"] as string | undefined
    if (url.pathname === "/v1/uploads/limits") {
      return send(res, 200, {
        data: {
          direct: { video: { maxBytes: 5000, mimeTypes: ["video/mp4"] } },
          large: { available: true, kinds: ["video", "audio"], maxBytes: 100_000, maxDurationSeconds: 1800, thresholdBytes: 4000 },
        },
      })
    }
    if (url.pathname === "/v1/upload") {
      keys.push(key)
      bodies.push(raw.length)
      if (key) working.add(key)
      await new Promise((r) => setTimeout(r, WORK_MS))
      const result = storeOnce(key, resultOf(`direct-${stored.length + 1}`, 3000))
      if (key) working.delete(key)
      return send(res, 200, { data: result })
    }
    if (url.pathname.startsWith("/v1/uploads/by-key/")) {
      const asked = decodeURIComponent(url.pathname.split("/").pop()!)
      keys.push(asked)
      if (working.has(asked)) {
        return send(res, 409, { error: { code: "upload_in_progress", message: "still running", retryAfterSeconds: 1 } }, { "Retry-After": "1" })
      }
      const found = stored.find((s) => s.key === asked)
      return found ? send(res, 200, { data: found.result }) : send(res, 404, { error: { code: "not_found", message: "none" } })
    }
    const json = raw.length > 0 ? (JSON.parse(raw.toString()) as Record<string, unknown>) : {}
    if (url.pathname === "/v1/uploads/large/start") {
      keys.push(key)
      const token = `tok${++tokens}`
      const sizeBytes = json.sizeBytes as number
      lane.set(token, { key, sizeBytes, parts: new Map() })
      const partUrls = Array.from({ length: Math.ceil(sizeBytes / PART) }, (_, i) => `${storageUrl}/part/${token}/${i + 1}`)
      return send(res, 200, { state: "open", token, partSize: PART, partUrls, received: [] })
    }
    if (url.pathname === "/v1/uploads/large/complete") {
      const token = json.token as string
      keys.push(`complete:${token}`)
      completeKeys.push(key)
      const upload = lane.get(token)
      if (!upload) return send(res, 410, { error: { code: "upload_gone", message: "gone" } })
      if (upload.done) return send(res, 200, { data: upload.done })
      if (upload.completing) return send(res, 409, { error: { code: "upload_completing", message: "This upload is being completed." } })
      upload.completing = true
      await new Promise((r) => setTimeout(r, WORK_MS))
      upload.done = storeOnce(upload.key, resultOf(`lane-${stored.length + 1}`, upload.sizeBytes))
      upload.completing = false
      return send(res, 200, { data: upload.done })
    }
    return send(res, 404, {})
  })
  return { url: await listen(server), stored, keys, completeKeys, bodies, lane }
}

const video = (bytes: number) => new File([new Uint8Array(bytes)], "clip.mp4", { type: "video/mp4" })

describe("an upload through a front that cuts a connection after a time with no answer", () => {
  it(
    "one request: the body is sent once, the answer the front cut is recovered by the retry key, and one file is stored",
    async () => {
      const server = await api()
      const front = await idleCutProxy(server.url, IDLE_MS)
      const client = createClient({ baseUrl: front.url, auth: new StaticTokenAuth("t"), uploadAnswerTimeoutMs: 10_000 })
      const result = await client.uploads.upload(video(3000))
      // The body-carrying request is the one cut (later asks by key may be cut too on a slow host, and are asked again).
      expect(front.cuts).toContain("POST /v1/upload")
      // One body (the file in its form), never sent again.
      expect(server.bodies).toHaveLength(1)
      expect(server.bodies[0]).toBeGreaterThanOrEqual(3000)
      expect(server.stored).toHaveLength(1)
      expect(result).toEqual(server.stored[0]!.result)
      // The upload's key, then the same key on every ask by key.
      expect(new Set(server.keys)).toEqual(new Set([server.stored[0]!.key]))
      expect(server.stored[0]!.key).toEqual(expect.any(String))
    },
    scaledTimeout(20_000),
  )

  it(
    "in parts: the complete the front cut is asked again with the same upload, and returns the one stored file",
    async () => {
      const server = await api()
      const front = await idleCutProxy(server.url, IDLE_MS)
      const client = createClient({ baseUrl: front.url, auth: new StaticTokenAuth("t"), uploadAnswerTimeoutMs: 10_000 })
      const result = await client.uploads.upload(video(12_000))
      expect(front.cuts).toContain("POST /v1/uploads/large/complete")
      expect(server.lane.size).toBe(1)
      const [token, upload] = [...server.lane.entries()][0]!
      expect(upload.parts.size).toBe(12)
      expect(server.stored).toHaveLength(1)
      expect(result).toEqual(server.stored[0]!.result)
      // One start with the call's key; every complete for that one upload.
      const starts = server.keys.filter((k) => !k?.startsWith("complete:"))
      expect(starts).toEqual([upload.key])
      expect(upload.key).toEqual(expect.any(String))
      const completes = server.keys.filter((k) => k?.startsWith("complete:"))
      expect(completes.length).toBeGreaterThanOrEqual(2)
      expect(new Set(completes)).toEqual(new Set([`complete:${token}`]))
      // A complete names its upload by the token the keyed start answered (it sends no key of its own): every one
      // carries that token, and none carries another key.
      expect(server.completeKeys.length).toBe(completes.length)
      expect(server.completeKeys.every((k) => k === undefined || k === upload.key)).toBe(true)
    },
    scaledTimeout(20_000),
  )
})
