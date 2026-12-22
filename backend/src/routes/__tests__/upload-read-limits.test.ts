/**
 * The web upload routes stop reading a file at its own limit instead of the
 * form's 500 MB cap: `/v1/upload/image` and `/v1/upload/audio` at their 50 MB,
 * `/v1/upload` at the file's kind's limit (an image's 25 MB) as soon as its
 * type is known. The answer is the same status and body as before; past it,
 * what is still arriving is read only within the refusal's allowance
 * (lib/upload-refusal.ts), then the connection is closed. A real server and a
 * raw socket, so the test reads how many bytes the server actually took in.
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

import { uploadRoutes } from "../upload.js"
import { REFUSAL_DRAIN_BYTES, REFUSAL_DRAIN_MS } from "../../lib/upload-refusal.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const USER = "00000000-0000-4000-8000-000000000001"
const MB = 1024 * 1024
const LEGACY_LIMIT = 50 * MB
const IMAGE_LIMIT = 25 * MB
const legacyTooLarge = (path: string) => ({
  error: {
    code: "validation_error",
    message: "File too large. Maximum: 50 MB",
    reason: "file_too_large", limitBytes: 50 * 1024 * 1024, sizeBytes: expect.any(Number), kind: path.endsWith("/image") ? "image" : "audio",
  },
})
const BOUNDARY = "----read-limits"

function formHead(filename: string, type: string): Buffer {
  return Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`)
}
const formTail = Buffer.from(`\r\n--${BOUNDARY}--\r\n`)
const formHeaders = { "content-type": `multipart/form-data; boundary=${BOUNDARY}` }

let app: FastifyInstance
let port: number
const sockets: Socket[] = []

beforeAll(async () => {
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { sockets.push(req.raw.socket) })
  app.addHook("preHandler", async (req) => { req.userId = USER })
  await app.register(uploadRoutes)
  await app.listen({ port: 0, host: "127.0.0.1" })
  port = (app.server.address() as AddressInfo).port
})
afterAll(async () => { await app.close() })
beforeEach(() => {
  stored.puts.length = 0
  sockets.length = 0
})

/**
 * A form whose file keeps streaming (`fileBytes` of it, never the closing
 * boundary unless it all goes out) from a sender that does not stop on the
 * answer. Resolves with the answer and what the server read.
 */
function streamForm(path: string, head: Buffer, fileBytes: number): Promise<{ status: number; body: string; written: number }> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1")
    const chunk = Buffer.alloc(256 * 1024, 7)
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
    socket.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${formHeaders["content-type"]}\r\nTransfer-Encoding: chunked\r\n\r\n`)
    const frame = (b: Buffer) => Buffer.concat([Buffer.from(`${b.length.toString(16)}\r\n`), b, Buffer.from("\r\n")])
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

/** What the server may read in all: the limit, the refusal's allowance, a read's worth beyond it, and the form's head. */
const readBound = (limit: number) => limit + REFUSAL_DRAIN_BYTES + 512 * 1024 + 4096

describe("each web upload route stops reading at its own limit", () => {
  it.each([
    ["/v1/upload/image", "big.png", "image/png"],
    ["/v1/upload/audio", "big.mp3", "audio/mpeg"],
  ])("%s: a file streaming far past 50 MB gets the same 400 and the server reads no further than the limit and the allowance", async (path, name, type) => {
    const planned = LEGACY_LIMIT + 20 * REFUSAL_DRAIN_BYTES
    const r = await streamForm(path, formHead(name, type), planned)
    expect(r.status).toBe(400)
    expect(JSON.parse(r.body)).toEqual(legacyTooLarge(path))
    expect(r.written).toBeLessThan(planned)
    expect(sockets[0]!.bytesRead).toBeLessThan(readBound(LEGACY_LIMIT))
    expect(stored.puts).toEqual([])
  }, scaledTimeout(30_000))

  it("/v1/upload: an image streaming past 25 MB gets the same 400 at 25 MB, not at the form's 500 MB cap", async () => {
    const planned = IMAGE_LIMIT + 20 * REFUSAL_DRAIN_BYTES
    const r = await streamForm("/v1/upload", formHead("big.png", "image/png"), planned)
    expect(r.status).toBe(400)
    const body = JSON.parse(r.body) as { error: { code: string; message: string } }
    expect(body.error.code).toBe("validation_error")
    // The figure is what had arrived when reading stopped (the rest is never read).
    expect(body.error.message).toMatch(/^File too large \(25\.\d MB\)\. Maximum for image: 25\.0 MB$/)
    // The machine-readable fields beside the message: a client tells the refusal apart without reading it.
    expect(body.error).toMatchObject({ reason: "file_too_large", limitBytes: IMAGE_LIMIT, kind: "image" })
    expect((body.error as unknown as { sizeBytes: number }).sizeBytes).toBeGreaterThan(IMAGE_LIMIT)
    expect(r.written).toBeLessThan(planned)
    expect(sockets[0]!.bytesRead).toBeLessThan(readBound(IMAGE_LIMIT))
    expect(stored.puts).toEqual([])
  }, scaledTimeout(30_000))
})

describe("the limits themselves are unchanged", () => {
  const form = (name: string, type: string, bytes: number) => Buffer.concat([formHead(name, type), Buffer.alloc(bytes, 7), formTail])

  it.each([
    ["/v1/upload/image", "a.png", "image/png"],
    ["/v1/upload/audio", "a.mp3", "audio/mpeg"],
  ])("%s takes a file of exactly 50 MB and refuses one byte more with the same body", async (path, name, type) => {
    const ok = await app.inject({ method: "POST", url: path, headers: formHeaders, payload: form(name, type, LEGACY_LIMIT) })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().url).toEqual(expect.any(String))
    const over = await app.inject({ method: "POST", url: path, headers: formHeaders, payload: form(name, type, LEGACY_LIMIT + 1) })
    expect(over.statusCode).toBe(400)
    expect(over.json()).toEqual(legacyTooLarge(path))
  }, scaledTimeout(30_000))

  it("/v1/upload/image still takes a 30 MB image (its 50 MB, not the general upload's 25 MB)", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/upload/image", headers: formHeaders, payload: form("a.png", "image/png", 30 * MB) })
    expect(res.statusCode).toBe(200)
  }, scaledTimeout(30_000))

  it("/v1/upload refuses an image one byte over 25 MB, in the same words as before", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/upload", headers: formHeaders, payload: form("a.png", "image/png", IMAGE_LIMIT + 1) })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({ code: "validation_error", message: expect.stringMatching(/^File too large \(25\.0 MB\)\. Maximum for image: 25\.0 MB$/), reason: "file_too_large", limitBytes: IMAGE_LIMIT, sizeBytes: expect.any(Number), kind: "image" })
  }, scaledTimeout(30_000))
})
