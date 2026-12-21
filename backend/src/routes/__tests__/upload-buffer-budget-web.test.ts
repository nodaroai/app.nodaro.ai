/**
 * The upload buffer budget on the web upload routes (lib/upload-buffer-budget.ts),
 * over a real server and raw sockets so the test reads what the server took in:
 *   - spent budget: 503 `uploads_busy` with Retry-After while the body is still
 *     arriving, the server reading no further than the refusal's allowance;
 *     a chunked body (no declared length) counted as it arrives;
 *   - uploads together over the budget: those already arriving go on, the next
 *     is refused, and the same upload is taken once one has ended;
 *   - one caller past its share: 429 `too_many_uploads_in_progress`, while
 *     another caller goes on;
 *   - one upload that could never fit: 413 `upload_exceeds_server_budget`,
 *     early from its declared length, or as it arrives;
 *   - nothing reserved before the caller is signed in and the first file bytes arrive;
 *   - every hold given back: success, refusal, client abort, a handler error,
 *     a request-timeout cut, a stalled sender; and not before the route's work
 *     with the bytes is over, even when the client has gone;
 *   - 0 turns it off;
 * and the unsupported-type refusals read no further than the allowance.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { connect, type AddressInfo, type Socket } from "node:net"

const stored = vi.hoisted(() => ({ puts: [] as string[], failNextPut: false, gate: undefined as Promise<void> | undefined, putStarted: false, countedAtPut: [] as number[] }))
vi.mock("../../lib/storage.js", () => ({
  s3: {
    send: vi.fn(async (cmd: { input: { Key: string } }) => {
      stored.putStarted = true
      if (stored.gate) await stored.gate
      if (stored.failNextPut) {
        stored.failNextPut = false
        throw new Error("storage unavailable")
      }
      stored.puts.push(cmd.input.Key)
      const budget = await import("../../lib/upload-buffer-budget.js")
      stored.countedAtPut.push(budget.uploadBufferBytesInUse())
    }),
  },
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
import { REFUSAL_DRAIN_BYTES, REFUSAL_DRAIN_MS } from "../../lib/upload-refusal.js"
import { requestTimeoutServerOptions } from "../../lib/request-timeout.js"
import {
  TOO_MANY_UPLOADS_IN_PROGRESS_MESSAGE,
  UPLOADS_BUSY_MESSAGE,
  setUploadBufferBudgetForTests,
  setUploadStallForTests,
  uploadBufferBytesInUse,
  uploadBufferOpenHolds,
} from "../../lib/upload-buffer-budget.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const USER = "00000000-0000-4000-8000-000000000001"
const MB = 1024 * 1024
/** One caller's share of it is half: 4 MB. */
const BUDGET = 8 * MB
const BOUNDARY = "----budget"

function formHead(filename: string, type: string): Buffer {
  return Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`)
}
const formTail = Buffer.from(`\r\n--${BOUNDARY}--\r\n`)

async function startApp(options: Record<string, unknown> = {}, signedIn = true, preHandlerAnswers?: number, pauseBeforeHandlerMs?: number): Promise<{ app: FastifyInstance; port: number; sockets: Socket[] }> {
  const sockets: Socket[] = []
  const app = Fastify({ logger: false, ...options })
  app.addHook("onRequest", async (req) => { sockets.push(req.raw.socket) })
  // Every error a route raises (what error telemetry would count).
  app.addHook("onError", async (_req, _reply, err) => { routeErrors.push(err) })
  // The caller: the user named by the test's header, else USER.
  if (signedIn) app.addHook("preHandler", async (req) => { req.userId = (req.headers["x-test-user"] as string | undefined) ?? USER })
  // A global hook that answers in the route's place (an auth refusal).
  if (preHandlerAnswers) app.addHook("preHandler", async (_req, reply) => reply.status(preHandlerAnswers).send({ error: { code: "refused", message: "refused" } }))
  // A pause after the request arrives and before the route's handler runs.
  if (pauseBeforeHandlerMs) app.addHook("preHandler", async () => { await new Promise((r) => setTimeout(r, pauseBeforeHandlerMs)) })
  await app.register(uploadRoutes)
  await app.listen({ port: 0, host: "127.0.0.1" })
  return { app, port: (app.server.address() as AddressInfo).port, sockets }
}

interface Answer {
  readonly status: number
  readonly headers: string
  readonly body: string
}

/**
 * One upload over a raw socket: a form (`head`, then file bytes on demand,
 * then the closing boundary), chunked unless `declare` gives a Content-Length.
 * The sender never stops on an answer by itself.
 */
function sender(port: number, path: string, head: Buffer, opts: { declare?: number; user?: string } = {}) {
  const socket = connect(port, "127.0.0.1")
  const chunk = Buffer.alloc(64 * 1024, 7)
  const chunked = opts.declare === undefined
  let received = ""
  let written = 0
  let answerResolve!: (a: Answer) => void
  const answer = new Promise<Answer>((r) => { answerResolve = r })
  let answered = false
  const parse = (): Answer => {
    const split = received.indexOf("\r\n\r\n")
    return { status: Number(received.slice(9, 12)) || 0, headers: split >= 0 ? received.slice(0, split) : received, body: split >= 0 ? received.slice(split + 4) : "" }
  }
  const settle = () => {
    if (answered) return
    answered = true
    answerResolve(parse())
  }
  socket.on("data", (d: Buffer) => {
    received += d.toString("latin1")
    const a = parse()
    // A whole JSON body arrived (content-length known).
    const len = /content-length: (\d+)/i.exec(a.headers)?.[1]
    if (len !== undefined && Buffer.byteLength(a.body, "latin1") >= Number(len)) settle()
  })
  socket.on("error", () => undefined)
  socket.on("close", () => setTimeout(settle, 20))
  const frame = (b: Buffer) => (chunked ? Buffer.concat([Buffer.from(`${b.length.toString(16)}\r\n`), b, Buffer.from("\r\n")]) : b)
  socket.write(
    `POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: multipart/form-data; boundary=${BOUNDARY}\r\n` +
      (opts.user ? `x-test-user: ${opts.user}\r\n` : "") +
      (chunked ? "Transfer-Encoding: chunked\r\n" : `Content-Length: ${opts.declare}\r\n`) +
      "\r\n",
  )
  socket.write(frame(head))
  /** Send `bytes` more of the file; resolves once written (or the socket is gone). */
  const send = (bytes: number) =>
    new Promise<void>((resolve) => {
      let left = bytes
      const pump = () => {
        while (left > 0 && !socket.destroyed) {
          const piece = chunk.subarray(0, Math.min(chunk.length, left))
          left -= piece.length
          written += piece.length
          if (!socket.write(frame(piece))) { socket.once("drain", pump); return }
        }
        resolve()
      }
      pump()
    })
  /** Close the form (and the chunked body). */
  const finish = () => {
    if (socket.destroyed) return
    socket.write(frame(formTail))
    if (chunked) socket.write("0\r\n\r\n")
  }
  return { socket, answer, send, finish, written: () => written }
}

/** Wait until `fn` holds (the hold is given back on the response's `close`, a tick after the answer). */
async function until(fn: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out waiting")
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** What a refused upload's server may read in all: what it held, the refusal's allowance, a read's worth beyond, and the headers. */
const readBound = (held: number) => held + REFUSAL_DRAIN_BYTES + 512 * 1024 + 4096

const routeErrors: Error[] = []
let app: FastifyInstance
let port: number
let sockets: Socket[]

beforeAll(async () => {
  ;({ app, port, sockets } = await startApp())
})
afterAll(async () => { await app.close() })
beforeEach(() => {
  stored.puts.length = 0
  stored.failNextPut = false
  stored.gate = undefined
  stored.putStarted = false
  sockets.length = 0
  setUploadBufferBudgetForTests(BUDGET)
})
afterEach(async () => {
  await until(() => uploadBufferBytesInUse() === 0)
  setUploadBufferBudgetForTests(undefined)
  setUploadStallForTests(undefined)
})

const png = (name = "a.png") => formHead(name, "image/png")

describe("the upload buffer budget on the web upload routes", () => {
  it("uploads over the budget together: those arriving go on, the next gets 503 with Retry-After mid-body and is read no further; once one ends the same upload is taken", async () => {
    const a = sender(port, "/v1/upload", png(), { user: "a" })
    await a.send(3.5 * MB)
    const b = sender(port, "/v1/upload", png(), { user: "b" })
    await b.send(3.5 * MB)
    await until(() => uploadBufferBytesInUse() >= 7 * MB)

    // Chunked, no declared length: refused only by what arrives.
    const c = sender(port, "/v1/upload", png(), { user: "c" })
    const planned = 40 * MB
    void c.send(planned)
    const refused = await c.answer
    expect(refused.status).toBe(503)
    expect(refused.headers).toMatch(/\r\nretry-after: 10\r\n/i)
    expect(JSON.parse(refused.body)).toEqual({ error: { code: "uploads_busy", message: UPLOADS_BUSY_MESSAGE } })
    await until(() => c.socket.destroyed || c.socket.closed)
    expect(c.written()).toBeLessThan(planned)
    expect(sockets[2]!.bytesRead).toBeLessThan(readBound(BUDGET - 7 * MB))
    c.socket.destroy()
    // The refused upload's hold is given back at once; the others stand.
    await until(() => uploadBufferBytesInUse("c") === 0)
    expect(uploadBufferBytesInUse()).toBeGreaterThanOrEqual(7 * MB)

    a.finish()
    expect((await a.answer).status).toBe(200)
    a.socket.destroy()
    await until(() => uploadBufferBytesInUse("a") === 0)

    const again = sender(port, "/v1/upload", png(), { user: "c" })
    await again.send(3 * MB)
    again.finish()
    expect((await again.answer).status).toBe(200)
    again.socket.destroy()
    b.socket.destroy()
  }, scaledTimeout(30_000))

  it("one caller past its share gets 429 with Retry-After mid-body, while another caller goes on", async () => {
    const a = sender(port, "/v1/upload", png(), { user: "a" })
    await a.send(3 * MB)
    await until(() => uploadBufferBytesInUse("a") >= 3 * MB)
    const a2 = sender(port, "/v1/upload", png(), { user: "a" })
    void a2.send(20 * MB)
    const refused = await a2.answer
    expect(refused.status).toBe(429)
    expect(refused.headers).toMatch(/retry-after: 10/i)
    expect(JSON.parse(refused.body)).toEqual({ error: { code: "too_many_uploads_in_progress", message: TOO_MANY_UPLOADS_IN_PROGRESS_MESSAGE } })
    expect(sockets[1]!.bytesRead).toBeLessThan(readBound(MB))
    a2.socket.destroy()

    const b = sender(port, "/v1/upload", png(), { user: "b" })
    await b.send(3 * MB)
    b.finish()
    expect((await b.answer).status).toBe(200)
    b.socket.destroy()
    a.socket.destroy()
  }, scaledTimeout(30_000))

  it("an upload whose declared length is over one upload's share is refused at once with 413, no Retry-After, before its body", async () => {
    const up = sender(port, "/v1/upload", png(), { declare: BUDGET / 2 + MB })
    const a = await up.answer
    expect(a.status).toBe(413)
    expect(a.headers).not.toMatch(/retry-after/i)
    expect(JSON.parse(a.body).error.code).toBe("upload_exceeds_server_budget")
    expect(JSON.parse(a.body).error.message).toBe("This file is too large for this server to accept.")
    up.socket.destroy()
    expect(stored.puts).toEqual([])
  })

  it("a declared length the room left cannot take is refused at once with 503", async () => {
    const a = sender(port, "/v1/upload", png(), { user: "a" })
    await a.send(3.5 * MB)
    const b = sender(port, "/v1/upload", png(), { user: "b" })
    await b.send(3.5 * MB)
    await until(() => uploadBufferBytesInUse() >= 7 * MB)
    const up = sender(port, "/v1/upload", png(), { declare: 2 * MB, user: "c" })
    const r = await up.answer
    expect(r.status).toBe(503)
    expect(r.headers).toMatch(/retry-after: 10/i)
    for (const s of [up, a, b]) s.socket.destroy()
  })

  it("a chunked upload larger than one upload's share is refused 413 as it arrives, not left hanging", async () => {
    const up = sender(port, "/v1/upload", png())
    void up.send(30 * MB)
    const a = await up.answer
    expect(a.status).toBe(413)
    expect(JSON.parse(a.body).error.code).toBe("upload_exceeds_server_budget")
    expect(sockets[0]!.bytesRead).toBeLessThan(readBound(BUDGET / 2))
    up.socket.destroy()
  }, scaledTimeout(30_000))

  it("reserves nothing before the first bytes of the file arrive", async () => {
    const up = sender(port, "/v1/upload", png())
    await new Promise((r) => setTimeout(r, 200))
    expect(uploadBufferBytesInUse()).toBe(0)
    await up.send(MB)
    await until(() => uploadBufferBytesInUse() >= MB)
    up.socket.destroy()
  })

  it.each(["/v1/upload", "/v1/upload/image"])("%s: gives the hold back when the client aborts mid-body, quietly (no route error)", async (path) => {
    routeErrors.length = 0
    const up = sender(port, path, png())
    await up.send(2 * MB)
    await until(() => uploadBufferBytesInUse() >= 2 * MB)
    up.socket.destroy()
    await until(() => uploadBufferBytesInUse() === 0)
    await new Promise((r) => setTimeout(r, 100))
    expect(routeErrors).toEqual([])
  })

  it("keeps counting a file whose client has gone until the route is done with it", async () => {
    let open!: () => void
    stored.gate = new Promise<void>((r) => { open = r })
    const up = sender(port, "/v1/upload", png())
    await up.send(2 * MB)
    up.finish()
    await until(() => stored.putStarted)
    up.socket.destroy()
    await new Promise((r) => setTimeout(r, 150))
    expect(uploadBufferBytesInUse()).toBeGreaterThanOrEqual(2 * MB)
    open()
    await until(() => uploadBufferBytesInUse() === 0)
  })

  it("gives the hold back when the handler fails after the body is in", async () => {
    stored.failNextPut = true
    const up = sender(port, "/v1/upload", png())
    await up.send(2 * MB)
    up.finish()
    expect((await up.answer).status).toBe(500)
    up.socket.destroy()
    await until(() => uploadBufferBytesInUse() === 0)
  })

  it("gives the hold back on an ordinary refusal (a size refusal answered by the route)", async () => {
    setUploadBufferBudgetForTests(128 * MB)
    const up = sender(port, "/v1/upload", png())
    void up.send(30 * MB)
    const a = await up.answer
    expect(a.status).toBe(400)
    expect(JSON.parse(a.body).error.message).toMatch(/File too large .* Maximum for image: 25/)
    up.socket.destroy()
    await until(() => uploadBufferBytesInUse() === 0)
  }, scaledTimeout(30_000))

  it("counts nothing and refuses nothing when set to 0", async () => {
    setUploadBufferBudgetForTests(0)
    const up = sender(port, "/v1/upload", png())
    await up.send(BUDGET + 2 * MB)
    expect(uploadBufferBytesInUse()).toBe(0)
    up.finish()
    expect((await up.answer).status).toBe(200)
    up.socket.destroy()
  })

  it("cuts a sender that stops sending while it holds part of the budget (the stall bound, when the request timeout is off)", async () => {
    setUploadStallForTests(300)
    const up = sender(port, "/v1/upload", png())
    await up.send(MB)
    await until(() => uploadBufferBytesInUse() >= MB)
    await until(() => uploadBufferBytesInUse() === 0, 3_000)
    await until(() => up.socket.destroyed || up.socket.closed)
  })
})

describe("200 uploads cut off mid-body", () => {
  it("leave nothing counted and no hold open", async () => {
    setUploadBufferBudgetForTests(1024 * MB)
    const paths = ["/v1/upload", "/v1/upload/image", "/v1/upload/audio"]
    // Two waves of 100 (a local listen backlog is 128 connections).
    for (const wave of [0, 1]) {
      const ups = Array.from({ length: 100 }, (_, i) => {
        const path = paths[(i + wave) % 3]!
        return sender(port, path, path.endsWith("audio") ? formHead("a.mp3", "audio/mpeg") : png(), { user: `soak-${i % 7}` })
      })
      for (const [i, up] of ups.entries()) void up.send(32 * 1024 + (i % 5) * 16 * 1024)
      await until(() => uploadBufferOpenHolds() === 100, 10_000).catch(() => {
        for (const up of ups) up.socket.destroy()
        throw new Error(`only ${uploadBufferOpenHolds()} holds open`)
      })
      await new Promise((r) => setTimeout(r, 300))
      // Every one of them is counted while it is cut off.
      expect(uploadBufferBytesInUse()).toBeGreaterThan(100 * 32 * 1024 * 0.5)
      for (const up of ups) up.socket.destroy()
      await until(() => uploadBufferBytesInUse() === 0 && uploadBufferOpenHolds() === 0, 10_000).catch(() => {
        throw new Error(`still counted: ${uploadBufferBytesInUse()} bytes, ${uploadBufferOpenHolds()} holds`)
      })
    }
    expect(uploadBufferBytesInUse()).toBe(0)
  }, scaledTimeout(40_000))
})

describe("a request closed before the handler ran", () => {
  it("never stores it uncounted, and leaves nothing counted", async () => {
    stored.countedAtPut.length = 0
    const paused = await startApp({}, true, undefined, 600)
    try {
      const up = sender(paused.port, "/v1/upload", png(), { declare: 200 * 1024 + 200 })
      await up.send(200 * 1024)
      up.finish()
      await new Promise((r) => setTimeout(r, 300))
      up.socket.destroy()
      await new Promise((r) => setTimeout(r, 1_200))
      // The form is read by the handler, so a close the server has not yet read is not seen before it: a file that
      // arrived whole may be stored, but only while its bytes are counted (no uncounted window).
      expect(stored.countedAtPut.length).toBe(stored.puts.length)
      for (const counted of stored.countedAtPut) expect(counted).toBeGreaterThanOrEqual(200 * 1024)
      expect(uploadBufferBytesInUse()).toBe(0)
      expect(uploadBufferOpenHolds()).toBe(0)
    } finally {
      await paused.app.close()
    }
  }, scaledTimeout(20_000))
})

describe("100 uploads closed at random points", () => {
  it("leave nothing counted, no hold open, and store only what was counted", async () => {
    setUploadBufferBudgetForTests(1024 * MB)
    stored.countedAtPut.length = 0
    const paths = ["/v1/upload", "/v1/upload/image", "/v1/upload/audio"]
    // A fixed sequence, so a failure reproduces.
    let seed = 7
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const ups = Array.from({ length: 100 }, (_, i) => {
      const path = paths[i % 3]!
      const up = sender(port, path, path.endsWith("audio") ? formHead("a.mp3", "audio/mpeg") : png(), { user: `rand-${i % 5}` })
      const bytes = 16 * 1024 + Math.floor(random() * 96 * 1024)
      const finishes = random() < 0.4
      const closeAfterMs = Math.floor(random() * 400)
      void up.send(bytes).then(() => { if (finishes) up.finish() })
      setTimeout(() => up.socket.destroy(), closeAfterMs)
      return up
    })
    await new Promise((r) => setTimeout(r, 600))
    for (const up of ups) up.socket.destroy()
    await until(() => uploadBufferBytesInUse() === 0 && uploadBufferOpenHolds() === 0, 10_000).catch(() => {
      throw new Error(`still counted: ${uploadBufferBytesInUse()} bytes, ${uploadBufferOpenHolds()} holds`)
    })
    expect(stored.countedAtPut.every((counted) => counted > 0)).toBe(true)
  }, scaledTimeout(30_000))
})

describe("a hook that answers in the route's place", () => {
  it.each([403, 401])("%d: nothing stays counted", async (status) => {
    const refusing = await startApp({}, true, status)
    try {
      const up = sender(refusing.port, "/v1/upload", png(), { declare: 300 * 1024 + 200 })
      void up.send(300 * 1024)
      expect((await up.answer).status).toBe(status)
      up.socket.destroy()
      await until(() => uploadBufferBytesInUse() === 0 && uploadBufferOpenHolds() === 0)
    } finally {
      await refusing.app.close()
    }
  }, scaledTimeout(20_000))
})

describe("before the caller is signed in", () => {
  it("nothing is reserved and the body is not read: 401 at once", async () => {
    const anonymous = await startApp({}, false)
    try {
      const up = sender(anonymous.port, "/v1/upload", png())
      let peak = 0
      const watch = setInterval(() => { peak = Math.max(peak, uploadBufferBytesInUse()) }, 5)
      void up.send(20 * MB)
      const a = await up.answer
      clearInterval(watch)
      expect(a.status).toBe(401)
      expect(peak).toBe(0)
      expect(anonymous.sockets[0]!.bytesRead).toBeLessThan(readBound(0))
      up.socket.destroy()
    } finally {
      await anonymous.app.close()
    }
  }, scaledTimeout(30_000))
})

describe("an unsupported type is refused at once and read only within the allowance", () => {
  it.each([
    ["/v1/upload", "x.exe", "application/x-msdownload", /Unsupported file type/],
    ["/v1/upload/audio", "x.ogg", "audio/ogg", /Unsupported audio type/],
    ["/v1/upload/image", "x.gif", "image/gif", /Unsupported image type/],
  ])("%s", async (path, name, type, message) => {
    setUploadBufferBudgetForTests(0)
    const up = sender(port, path, formHead(name, type))
    const planned = 20 * REFUSAL_DRAIN_BYTES
    void up.send(planned)
    const a = await up.answer
    expect(a.status).toBe(400)
    expect(JSON.parse(a.body)).toEqual({ error: { code: "validation_error", message: expect.stringMatching(message) } })
    await until(() => up.socket.destroyed || up.socket.closed, REFUSAL_DRAIN_MS + 4_000)
    expect(up.written()).toBeLessThan(planned)
    expect(sockets[0]!.bytesRead).toBeLessThan(readBound(0))
    up.socket.destroy()
  }, scaledTimeout(30_000))
})

describe("a request-timeout cut", () => {
  it("gives the hold back", async () => {
    const timed = await startApp(requestTimeoutServerOptions(1_000, { checkIntervalMs: 200 }))
    try {
      const up = sender(timed.port, "/v1/upload", formHead("a.png", "image/png"))
      await up.send(2 * MB)
      await until(() => uploadBufferBytesInUse() >= 2 * MB)
      await until(() => uploadBufferBytesInUse() === 0, 5_000)
      up.socket.destroy()
    } finally {
      await timed.app.close()
    }
  }, scaledTimeout(15_000))
})
