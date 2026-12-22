/**
 * The deployment's direct upload limit (`UPLOAD_DIRECT_MAX_MB`, lib/upload-limits.ts)
 * on the web upload routes, set here to 30 MiB: between the image limit
 * (25 MB, kept) and the audio and video limits (50 and 500 MB, lowered).
 *   - `POST /v1/upload` takes an audio or video file of exactly the limit and
 *     refuses one byte more with its usual 400 `validation_error`, naming the
 *     lowered limit; an image keeps its own 25 MB;
 *   - `/v1/upload/image` and `/v1/upload/audio` likewise, with their own words;
 *   - a declared length over the limit is refused before the file is read
 *     (a real server and a raw socket, so the test reads what the server took in),
 *     and a body with no declared length is read no further than the limit.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { connect, type AddressInfo, type Socket } from "node:net"

const stored = vi.hoisted(() => ({ puts: [] as string[] }))
vi.mock("../../lib/storage.js", () => ({
  s3: { send: vi.fn(async (cmd: { input: { Key: string } }) => { stored.puts.push(cmd.input.Key) }) },
  withObjectAcl: <T>(x: T) => x,
}))
vi.mock("../../lib/supabase.js", () => ({
  supabase: { from: vi.fn(() => ({ insert: vi.fn(() => ({ select: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: { id: "asset-1" }, error: null }) })) })) })) },
}))
vi.mock("../../utils/file-validation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/file-validation.js")>()),
  reserveStorageIfWithinLimit: vi.fn().mockResolvedValue(true),
  checkStorageQuota: vi.fn(),
  refundStorage: vi.fn(),
}))
vi.mock("../../utils/thumbnail.js", () => ({
  processImage: vi.fn(async () => ({ thumbnail: Buffer.from("thumb"), metadata: { width: 4, height: 4 } })),
  processVideo: vi.fn(async () => ({ thumbnail: Buffer.from("thumb"), metadata: {} })),
  processAudio: vi.fn(async () => ({ metadata: {} })),
}))

import { uploadRoutes } from "../upload.js"
import { config } from "../../lib/config.js"
import { REFUSAL_DRAIN_BYTES, REFUSAL_DRAIN_MS } from "../../lib/upload-refusal.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const USER = "00000000-0000-4000-8000-000000000001"
const MB = 1024 * 1024
const CAP = 30 * MB
const BOUNDARY = "----direct-limit"

function formHead(filename: string, type: string): Buffer {
  return Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`)
}
const formTail = Buffer.from(`\r\n--${BOUNDARY}--\r\n`)
const formHeaders = { "content-type": `multipart/form-data; boundary=${BOUNDARY}` }
const form = (name: string, type: string, bytes: number) => Buffer.concat([formHead(name, type), Buffer.alloc(bytes, 7), formTail])

let app: FastifyInstance
let port: number
let saved: number
const sockets: Socket[] = []

beforeAll(async () => {
  saved = config.UPLOAD_DIRECT_MAX_MB
  config.UPLOAD_DIRECT_MAX_MB = 30
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { sockets.push(req.raw.socket) })
  app.addHook("preHandler", async (req) => { req.userId = USER })
  await app.register(uploadRoutes)
  await app.listen({ port: 0, host: "127.0.0.1" })
  port = (app.server.address() as AddressInfo).port
})
afterAll(async () => {
  config.UPLOAD_DIRECT_MAX_MB = saved
  await app.close()
})
beforeEach(() => {
  stored.puts.length = 0
  sockets.length = 0
})

/**
 * A form whose file keeps streaming (`fileBytes` of it) from a sender that
 * does not stop on the answer: with a declared `Content-Length` when
 * `declare` is given, else chunked. Resolves with the answer and what was sent.
 */
function streamForm(path: string, head: Buffer, fileBytes: number, declare?: number): Promise<{ status: number; body: string; written: number }> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1")
    const chunk = Buffer.alloc(256 * 1024, 7)
    const chunked = declare === undefined
    let received = ""
    let written = 0
    let done = false
    const finish = () => {
      if (done) return
      done = true
      socket.destroy()
      const split = received.indexOf("\r\n\r\n")
      resolve({ status: Number(received.slice(9, 12)) || 0, body: split >= 0 ? received.slice(split + 4) : "", written })
    }
    socket.on("data", (d: Buffer) => { received += d.toString("latin1") })
    socket.on("error", () => undefined)
    socket.on("close", () => setTimeout(finish, 20))
    socket.write(
      `POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${formHeaders["content-type"]}\r\n` +
        (chunked ? "Transfer-Encoding: chunked\r\n" : `Content-Length: ${declare}\r\n`) +
        "\r\n",
    )
    const frame = (b: Buffer) => (chunked ? Buffer.concat([Buffer.from(`${b.length.toString(16)}\r\n`), b, Buffer.from("\r\n")]) : b)
    socket.write(frame(head))
    const pump = () => {
      while (!done && !socket.destroyed && written < fileBytes) {
        const piece = chunk.subarray(0, Math.min(chunk.length, fileBytes - written))
        written += piece.length
        if (!socket.write(frame(piece))) { socket.once("drain", pump); return }
      }
    }
    socket.on("connect", pump)
    setTimeout(finish, REFUSAL_DRAIN_MS + 4_000)
  })
}

/** What the server may read when it refuses before the file: the refusal's allowance, a read's worth beyond it, and the form's head. */
const EARLY_READ_BOUND = REFUSAL_DRAIN_BYTES + 512 * 1024 + 4096

describe("POST /v1/upload under a 30 MiB direct limit", () => {
  it.each([
    ["clip.webm", "video/webm", "video"],
    ["a.mp3", "audio/mpeg", "audio"],
  ])("%s: takes a file of exactly the limit and refuses one byte more with the usual 400, naming the limit", async (name, type, kind) => {
    const ok = await app.inject({ method: "POST", url: "/v1/upload", headers: formHeaders, payload: form(name, type, CAP) })
    expect(ok.statusCode).toBe(200)
    stored.puts.length = 0
    const over = await app.inject({ method: "POST", url: "/v1/upload", headers: formHeaders, payload: form(name, type, CAP + 1) })
    expect(over.statusCode).toBe(400)
    expect(over.json().error).toEqual({ code: "validation_error", message: `File too large (30.0 MB). Maximum for ${kind}: 30.0 MB`, reason: "file_too_large", limitBytes: CAP, sizeBytes: expect.any(Number), kind: kind })
    expect(over.json().error.sizeBytes).toBeGreaterThan(CAP)
    expect(stored.puts).toEqual([])
  }, scaledTimeout(30_000))

  it("an image keeps its own 25 MB, lower than the setting", async () => {
    const over = await app.inject({ method: "POST", url: "/v1/upload", headers: formHeaders, payload: form("a.png", "image/png", 25 * MB + 1) })
    expect(over.statusCode).toBe(400)
    expect(over.json().error.message).toBe("File too large (25.0 MB). Maximum for image: 25.0 MB")
  }, scaledTimeout(30_000))

  it("a declared length over the limit is refused before the file is read, naming the limit", async () => {
    const planned = 200 * MB
    const r = await streamForm("/v1/upload", formHead("clip.webm", "video/webm"), planned, planned + 1024)
    expect(r.status).toBe(400)
    expect(JSON.parse(r.body)).toEqual({
      error: { code: "validation_error", message: expect.stringMatching(/^File too large \(\d+\.\d MB\)\. Maximum for video: 30\.0 MB$/), reason: "file_too_large", limitBytes: CAP, sizeBytes: expect.any(Number), kind: "video" },
    })
    expect(r.written).toBeLessThan(planned)
    expect(sockets[0]!.bytesRead).toBeLessThan(EARLY_READ_BOUND)
    expect(stored.puts).toEqual([])
  }, scaledTimeout(30_000))

  it("a video with no declared length is read no further than the limit, not the form's 500 MB", async () => {
    const planned = CAP + 20 * REFUSAL_DRAIN_BYTES
    const r = await streamForm("/v1/upload", formHead("clip.webm", "video/webm"), planned)
    expect(r.status).toBe(400)
    expect(JSON.parse(r.body).error.message).toMatch(/Maximum for video: 30\.0 MB$/)
    expect(r.written).toBeLessThan(planned)
    expect(sockets[0]!.bytesRead).toBeLessThan(CAP + EARLY_READ_BOUND)
    expect(stored.puts).toEqual([])
  }, scaledTimeout(30_000))
})

describe("/v1/upload/image and /v1/upload/audio under a 30 MiB direct limit", () => {
  const legacyTooLarge = (path: string) => ({
    error: { code: "validation_error", message: "File too large. Maximum: 30 MB", reason: "file_too_large", limitBytes: CAP, sizeBytes: expect.any(Number), kind: path.endsWith("/image") ? "image" : "audio" },
  })

  it.each([
    ["/v1/upload/image", "a.png", "image/png"],
    ["/v1/upload/audio", "a.mp3", "audio/mpeg"],
  ])("%s takes a file of exactly the limit and refuses one byte more, naming the limit", async (path, name, type) => {
    const ok = await app.inject({ method: "POST", url: path, headers: formHeaders, payload: form(name, type, CAP) })
    expect(ok.statusCode).toBe(200)
    const over = await app.inject({ method: "POST", url: path, headers: formHeaders, payload: form(name, type, CAP + 1) })
    expect(over.statusCode).toBe(400)
    expect(over.json()).toEqual(legacyTooLarge(path))
  }, scaledTimeout(30_000))

  it.each([
    ["/v1/upload/image", "a.png", "image/png"],
    ["/v1/upload/audio", "a.mp3", "audio/mpeg"],
  ])("%s: a declared length over the limit is refused before the file is read", async (path, name, type) => {
    const planned = 100 * MB
    const r = await streamForm(path, formHead(name, type), planned, planned + 1024)
    expect(r.status).toBe(400)
    expect(JSON.parse(r.body)).toEqual(legacyTooLarge(path))
    expect(sockets[0]!.bytesRead).toBeLessThan(EARLY_READ_BOUND)
    expect(stored.puts).toEqual([])
  }, scaledTimeout(30_000))
})
