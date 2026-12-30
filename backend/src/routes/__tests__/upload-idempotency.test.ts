/**
 * `POST /v1/upload` with an `Idempotency-Key` (lib/upload-idempotency.ts): a
 * retry returns the first file, stores and charges nothing, and holds no
 * upload memory; `GET /v1/uploads/by-key/:key` says what became of a key. A
 * real server and raw sockets where it matters what the server read before it
 * answered; an in-memory `assets` table whose primary key refuses a second row
 * (23505), as Postgres does; an in-memory Redis, or one that never answers.
 */
import sharp from "sharp"
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { connect, type AddressInfo } from "node:net"

const h = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string; user_id: string }
  const state = {
    rows: new Map<string, Row>(),
    inserts: 0,
    puts: [] as string[],
    deletes: [] as string[],
    reserved: 0,
    refunded: 0,
    reserveAnswers: [] as boolean[],
    /** When set, every put waits for it. */
    putGate: undefined as Promise<void> | undefined,
    putStarted: 0,
    /** When set, inserts wait until this many are waiting, then run in arrival order. */
    insertBarrier: 0,
    waitingInserts: [] as Array<() => void>,
    /** The next insert fails with an error other than the primary key's. */
    failNextInsert: false,
    /** Selects of exactly these columns fail. */
    failSelectOf: null as string | null,
    /** The next insert is saved, then answered with an error that carries no code (its answer lost on the way). */
    saveThenErrorNext: false,
    /** An insert whose id is taken is answered with an error that carries no code, not the primary key's. */
    conflictWithoutCode: false,
    /** The next put fails. */
    failNextPut: false,
  }
  return { state }
})

vi.mock("../../lib/queue.js", () => ({ redis: {} }))
vi.mock("../../lib/storage.js", () => ({
  s3: {
    send: vi.fn(async (cmd: { input: { Key: string } }) => {
      h.state.putStarted++
      if (h.state.putGate) await h.state.putGate
      if (h.state.failNextPut) {
        h.state.failNextPut = false
        throw new Error("storage unavailable")
      }
      h.state.puts.push(cmd.input.Key)
    }),
  },
  withObjectAcl: <T>(x: T) => x,
}))
vi.mock("../../lib/storage-delete.js", () => ({
  deleteKeyRecordingFailure: vi.fn(async (key: string) => {
    h.state.deletes.push(key)
  }),
}))
vi.mock("../../utils/thumbnail.js", () => ({
  processImage: vi.fn(async () => ({ thumbnail: Buffer.from("thumb"), metadata: { width: 64, height: 48, format: "png" } })),
  processVideo: vi.fn(async () => ({ thumbnail: Buffer.from("thumb"), metadata: {} })),
  processAudio: vi.fn(async () => ({ metadata: {} })),
}))
vi.mock("../../utils/heif-decode.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/heif-decode.js")>()),
  // A HEIC photo stored as a smaller JPEG.
  transcodeHeifForStorage: vi.fn(async (buffer: Buffer) => {
    // A file whose first byte is 0xEE cannot be decoded.
    if (buffer[0] === 0xee) throw new Error("not a HEIF image")
    return { buffer: buffer.subarray(0, Math.floor(buffer.length / 2)), mime: "image/jpeg" }
  }),
}))
vi.mock("../../utils/file-validation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/file-validation.js")>()),
  reserveStorageIfWithinLimit: vi.fn(async () => {
    const answer = h.state.reserveAnswers.length > 0 ? h.state.reserveAnswers.shift()! : true
    if (answer) h.state.reserved++
    return answer
  }),
  checkStorageQuota: vi.fn(async () => ({ allowed: false, error: "Storage full", usedBytes: 10, quotaBytes: 10, remainingBytes: 0, tier: "free" })),
  refundStorage: vi.fn(async () => {
    h.state.refunded++
  }),
}))
vi.mock("../../lib/upload-buffer-budget.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/upload-buffer-budget.js")>()
  return { ...actual, openUploadBufferHold: vi.fn(actual.openUploadBufferHold) }
})
vi.mock("../../lib/supabase.js", () => {
  type Row = Record<string, unknown> & { id: string; user_id: string }
  const select = (cols: string) => {
    const filters: Array<[string, unknown]> = []
    const chain = {
      eq(col: string, value: unknown) {
        filters.push([col, value])
        return chain
      },
      async maybeSingle() {
        if (h.state.failSelectOf === cols) return { data: null, error: { code: "57014", message: "statement timeout" } }
        const row = [...h.state.rows.values()].find((r) => filters.every(([c, v]) => r[c] === v))
        return { data: row ? { restricted_at: null, ...row } : null, error: null }
      },
    }
    return chain
  }
  const insert = (row: Row) => ({
    select: () => ({
      async single() {
        h.state.inserts++
        if (h.state.insertBarrier > 0) {
          await new Promise<void>((resolve) => {
            h.state.waitingInserts.push(resolve)
            if (h.state.waitingInserts.length >= h.state.insertBarrier) {
              h.state.insertBarrier = 0
              const all = h.state.waitingInserts.splice(0)
              all.forEach((go, i) => setTimeout(go, i * 20))
            }
          })
        }
        if (h.state.failNextInsert) {
          h.state.failNextInsert = false
          return { data: null, error: { code: "08006", message: "connection failure" } }
        }
        const id = row.id ?? `random-${h.state.inserts}`
        if (h.state.rows.has(id)) {
          return { data: null, error: h.state.conflictWithoutCode ? { message: "fetch failed" } : { code: "23505", message: "duplicate key value" } }
        }
        h.state.rows.set(id, { ...row, id })
        if (h.state.saveThenErrorNext) {
          h.state.saveThenErrorNext = false
          return { data: null, error: { message: "fetch failed" } }
        }
        return { data: { id }, error: null }
      },
    }),
  })
  return { supabase: { from: vi.fn(() => ({ select, insert })) } }
})

import { uploadRoutes } from "../upload.js"
import { uploadByKeyRoutes } from "../upload-by-key.js"
import { RELEASE_CLAIM_LUA, RENEW_CLAIM_LUA, SETTLE_CLAIM_LUA } from "../../lib/large-upload-claim.js"
import { openUploadBufferHold } from "../../lib/upload-buffer-budget.js"
import { clearUploadPolicies, registerUploadPolicy } from "../../lib/upload-policy.js"
import {
  IDEMPOTENCY_TIMING,
  declaredLengthFits,
  idempotencyRedisKey,
  keyReusedBody,
  keyedUploadOf,
  readIdempotencyKey,
  setIdempotencyClientForTests,
  uploadAssetIdForKey,
  uuidV5,
  type IdempotencyClient,
} from "../../lib/upload-idempotency.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const USER = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"
const KEY = "retry-key-0001"
const BOUNDARY = "----idem"
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40_000, 3)])

/** An in-memory Redis with the lock's scripts. */
function memoryRedis() {
  const map = new Map<string, string>()
  const calls: string[] = []
  const client: IdempotencyClient = {
    async set(key, value, ...args) {
      calls.push("set")
      if (args.includes("NX") && map.has(key)) return null
      map.set(key, value)
      return "OK"
    },
    async get(key) {
      calls.push("get")
      return map.get(key) ?? null
    },
    async eval(script, _n, key, owner, value) {
      calls.push("eval")
      const holds = map.get(String(key)) === owner
      if (script === RENEW_CLAIM_LUA) return holds ? 1 : 0
      if (script === RELEASE_CLAIM_LUA) return holds && map.delete(String(key)) ? 1 : 0
      if (script === SETTLE_CLAIM_LUA) {
        if (!holds) return 0
        map.set(String(key), String(value))
        return 1
      }
      throw new Error("unknown script")
    },
  }
  return { map, calls, client }
}

/** A Redis whose server is down: every call waits forever (what ioredis does with its offline queue). */
const deadRedis: IdempotencyClient = {
  set: () => new Promise(() => undefined),
  get: () => new Promise(() => undefined),
  eval: () => new Promise(() => undefined),
}

let redis = memoryRedis()
let app: FastifyInstance
let port: number
let signedInAs = USER

beforeAll(async () => {
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = signedInAs
  })
  await app.register(uploadRoutes)
  await app.register(uploadByKeyRoutes)
  await app.listen({ port: 0, host: "127.0.0.1" })
  port = (app.server.address() as AddressInfo).port
})
afterAll(async () => {
  setIdempotencyClientForTests(null)
  await app.close()
})
beforeEach(() => {
  h.state.rows.clear()
  h.state.inserts = 0
  h.state.puts.length = 0
  h.state.deletes.length = 0
  h.state.reserved = 0
  h.state.refunded = 0
  h.state.reserveAnswers.length = 0
  h.state.putGate = undefined
  h.state.putStarted = 0
  h.state.insertBarrier = 0
  h.state.failNextInsert = false
  h.state.failSelectOf = null
  h.state.saveThenErrorNext = false
  h.state.conflictWithoutCode = false
  h.state.failNextPut = false
  signedInAs = USER
  redis = memoryRedis()
  setIdempotencyClientForTests(redis.client)
  vi.mocked(openUploadBufferHold).mockClear()
})

function form(file: Buffer, name = "photo.png", type = "image/png"): Buffer {
  return Buffer.concat([
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    file,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ])
}
const formType = `multipart/form-data; boundary=${BOUNDARY}`

function upload(key: string | undefined, file = PNG, name?: string, type?: string) {
  return app.inject({
    method: "POST",
    url: "/v1/upload",
    headers: { "content-type": formType, ...(key !== undefined ? { "idempotency-key": key } : {}) },
    payload: form(file, name, type),
  })
}

/** Net storage charges: reserved minus given back. */
const charges = () => h.state.reserved - h.state.refunded
/** Stored objects that are files (thumbnails left out), minus those deleted. */
const files = () => h.state.puts.filter((k) => !k.includes("_thumb")).length - h.state.deletes.filter((k) => !k.includes("_thumb")).length

/**
 * A raw request whose head declares `contentLength` (or is chunked) and that
 * sends only `bodyPart` of its body, then waits for an answer. Resolves with
 * the status, headers and body, and how many body bytes went out before it.
 */
function rawRequest(opts: { key: string; contentLength?: number; bodyPart: Buffer; chunkedEnd?: boolean; path?: string }): Promise<{ status: number; headers: string; body: string; sentBody: number }> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1")
    let received = ""
    let done = false
    const finish = () => {
      if (done) return
      done = true
      socket.destroy()
      const split = received.indexOf("\r\n\r\n")
      resolve({
        status: Number(received.slice(9, 12)) || 0,
        headers: split >= 0 ? received.slice(0, split).toLowerCase() : "",
        body: split >= 0 ? received.slice(split + 4) : "",
        sentBody: opts.bodyPart.length,
      })
    }
    socket.on("data", (d: Buffer) => {
      received += d.toString("latin1")
      const split = received.indexOf("\r\n\r\n")
      const len = /content-length: (\d+)/i.exec(received.slice(0, split))
      if (split >= 0 && len && received.length - split - 4 >= Number(len[1])) finish()
    })
    socket.on("error", () => undefined)
    socket.on("close", () => setTimeout(finish, 20))
    const lengthHeader = opts.contentLength !== undefined ? `Content-Length: ${opts.contentLength}` : "Transfer-Encoding: chunked"
    socket.write(`POST ${opts.path ?? "/v1/upload"} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${formType}\r\nIdempotency-Key: ${opts.key}\r\n${lengthHeader}\r\n\r\n`)
    if (opts.contentLength !== undefined) socket.write(opts.bodyPart)
    else {
      socket.write(`${opts.bodyPart.length.toString(16)}\r\n`)
      socket.write(opts.bodyPart)
      socket.write("\r\n")
      if (opts.chunkedEnd) socket.write("0\r\n\r\n")
    }
    setTimeout(finish, 8_000)
  })
}

describe("the key, the id and the size rule", () => {
  it("derives a version-5 UUID per RFC 4122 (the DNS namespace's www.example.com vector)", () => {
    expect(uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", "www.example.com")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2")
  })

  it("names one Media id per caller and key", () => {
    const id = uploadAssetIdForKey(USER, KEY)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(uploadAssetIdForKey(USER, KEY)).toBe(id)
    expect(uploadAssetIdForKey(OTHER, KEY)).not.toBe(id)
    expect(uploadAssetIdForKey(USER, `${KEY}x`)).not.toBe(id)
  })

  it("takes 8–200 characters of [A-Za-z0-9_.:-]; an empty header is no key", () => {
    expect(readIdempotencyKey({})).toEqual({ kind: "absent" })
    expect(readIdempotencyKey({ "idempotency-key": "" })).toEqual({ kind: "absent" })
    expect(readIdempotencyKey({ "idempotency-key": "abc-1234" })).toEqual({ kind: "key", key: "abc-1234" })
    expect(readIdempotencyKey({ "idempotency-key": "a".repeat(200) })).toEqual({ kind: "key", key: "a".repeat(200) })
    for (const bad of ["short", "a".repeat(201), "has space ok", "slash/inside", "ü-umlaut-key"]) {
      expect(readIdempotencyKey({ "idempotency-key": bad })).toEqual({ kind: "invalid" })
    }
    expect(readIdempotencyKey({ "idempotency-key": ["abc-1234", "abc-1234"] })).toEqual({ kind: "invalid" })
  })

  it("compares a declared length with what the first request SENT, never the stored size", () => {
    const sent = { sizeBytes: 1000, sha256: "x", requestBytes: 1300 }
    expect(declaredLengthFits(1300, sent)).toBe("fits")
    expect(declaredLengthFits(1300 + 2048, sent)).toBe("fits")
    expect(declaredLengthFits(1300 + 2049, sent)).toBe("differs")
    expect(declaredLengthFits(999, sent)).toBe("differs")
    expect(declaredLengthFits(undefined, sent)).toBe("unknown")
    // The first request declared no length: its file plus a form's own parts.
    expect(declaredLengthFits(1000 + 600, { sizeBytes: 1000 })).toBe("fits")
    expect(declaredLengthFits(1000 + 4096, { sizeBytes: 1000 })).toBe("differs")
    expect(declaredLengthFits(1000, {})).toBe("differs")
  })

  it("rebuilds the answer from a row: the record's own keys and companions left out; a converted file's stored size kept", () => {
    const row = {
      id: "a1", type: "image", filename: "photo.png", mime_type: "image/jpeg", size_bytes: 800, r2_key: "uploads/images/x.jpg", r2_url: "https://m/x.jpg", restricted_at: null,
      // A HEIC sent as 1000 bytes, stored as an 800-byte JPEG.
      metadata: { width: 4, height: 3, thumbnail_url: "https://m/x_thumb.jpg", original_filename: "photo.heic", companions: [{ key: "k" }], sent_size_bytes: 1000, sent_sha256: "s", sent_request_bytes: 1200 },
    }
    expect(keyedUploadOf(row)).toEqual({
      kind: "stored",
      data: { url: "https://m/x.jpg", thumbnailUrl: "https://m/x_thumb.jpg", assetId: "a1", category: "image", filename: "photo.png", mimeType: "image/jpeg", sizeBytes: 800, metadata: { width: 4, height: 3 }, r2Key: "uploads/images/x.jpg" },
      sent: { sizeBytes: 1000, sha256: "s", requestBytes: 1200 },
    })
    expect(declaredLengthFits(1200, (keyedUploadOf(row) as { sent: { sizeBytes: number } }).sent)).toBe("fits")
    // The row's record of its stored picture is answered beside the metadata, as the first answer had it,
    // and only while it is whole and names the row's own file.
    const measured = { url: "https://m/x.jpg", width: 3840, height: 2160 }
    const withRecord = keyedUploadOf({ ...row, metadata: { ...row.metadata, storedImage: measured } }) as unknown as { data: Record<string, unknown> }
    expect(withRecord.data.storedImage).toEqual(measured)
    expect(withRecord.data.metadata).toEqual({ width: 4, height: 3 })
    expect(Object.keys(withRecord.data).at(-1)).toBe("storedImage")
    for (const storedImage of [{ ...measured, url: "https://m/other.jpg" }, { url: "https://m/x.jpg", width: 3840 }, "3840x2160"]) {
      const answered = keyedUploadOf({ ...row, metadata: { ...row.metadata, storedImage } }) as unknown as { data: Record<string, unknown> }
      expect("storedImage" in answered.data, JSON.stringify(storedImage)).toBe(false)
      expect(answered.data.metadata).toEqual({ width: 4, height: 3 })
    }
    // No metadata of the file's own (it could not be read): null, as the first answer had it.
    expect((keyedUploadOf({ ...row, metadata: { thumbnail_url: null, original_filename: "p", sent_size_bytes: 1, sent_sha256: "s" } }) as { data: { metadata: unknown } }).data.metadata).toBeNull()
    // A gone row keeps what says POST /v1/upload wrote it (the digest it was sent); a lane row has none.
    expect(keyedUploadOf({ ...row, restricted_at: "2026-01-01" })).toEqual({ kind: "gone", r2Key: "uploads/images/x.jpg", sentSha256: "s" })
    expect(keyedUploadOf({ ...row, r2_url: null })).toEqual({ kind: "gone", r2Key: "uploads/images/x.jpg", sentSha256: "s" })
    expect(keyedUploadOf({ ...row, r2_url: null, metadata: { sent_size_bytes: 1000 } })).toEqual({ kind: "gone", r2Key: "uploads/images/x.jpg" })
  })
})

describe("POST /v1/upload without the header is unchanged", () => {
  it("records under the database's own id, keeps nothing of the key, asks Redis nothing, and answers the same fields", async () => {
    const res = await upload(undefined)
    expect(res.statusCode).toBe(200)
    expect(res.headers["idempotent-replayed"]).toBeUndefined()
    expect(res.headers.connection).not.toBe("close")
    const data = res.json().data
    expect(Object.keys(data)).toEqual(["url", "thumbnailUrl", "assetId", "category", "filename", "mimeType", "sizeBytes", "metadata", "r2Key"])
    expect(data.assetId).toBe("random-1")
    const row = h.state.rows.get("random-1")!
    expect(Object.keys(row.metadata as object).sort()).toEqual(["format", "height", "original_filename", "thumbnail_url", "width"])
    expect(redis.calls).toEqual([])
    expect(charges()).toBe(1)
  })
})

// A picture whose bytes can be read: the upload records the stored file's own size with its address
// (`storedImage`), and every later answer for that upload carries the same record.
describe("POST /v1/upload of a picture whose size can be read", () => {
  const picture = () => sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 30, g: 90, b: 200 } } }).png().toBuffer().then((bytes) => Buffer.from(bytes))

  it("answers storedImage after the other fields and keeps it on the record; a file that cannot be read has neither", async () => {
    const res = await upload(undefined, await picture())
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(Object.keys(data)).toEqual(["url", "thumbnailUrl", "assetId", "category", "filename", "mimeType", "sizeBytes", "metadata", "r2Key", "storedImage"])
    // The stored file's size, not the size the thumbnail step reports (64 x 48 here).
    expect(data.storedImage).toEqual({ url: data.url, width: 300, height: 200 })
    const row = h.state.rows.get(data.assetId)!
    expect(Object.keys(row.metadata as object).sort()).toEqual(["format", "height", "original_filename", "storedImage", "thumbnail_url", "width"])
    expect((row.metadata as Record<string, unknown>).storedImage).toEqual(data.storedImage)
  })

  it("a retry with the same key, and a lookup by the key, answer the first answer's storedImage", async () => {
    const file = await picture()
    const first = await upload(KEY, file)
    expect(first.statusCode).toBe(200)
    expect(first.json().data.storedImage).toEqual({ url: first.json().data.url, width: 300, height: 200 })
    const putsBefore = h.state.puts.length
    const again = await upload(KEY, file)
    expect(again.statusCode).toBe(200)
    expect(again.headers["idempotent-replayed"]).toBe("true")
    expect(again.json()).toEqual(first.json())
    expect(Object.keys(again.json().data)).toEqual(Object.keys(first.json().data))
    expect(h.state.puts.length).toBe(putsBefore)
    const asked = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
    expect(asked.json()).toEqual(first.json())
  })

  it("a retry of a file that could not be read leaves storedImage out, as its first answer did", async () => {
    const first = await upload(KEY)
    const again = await upload(KEY)
    expect("storedImage" in first.json().data).toBe(false)
    expect(again.json()).toEqual(first.json())
    expect("storedImage" in again.json().data).toBe(false)
  })
})

describe("POST /v1/upload with an Idempotency-Key", () => {
  it("a malformed key is refused with 400 before any byte is read or stored", async () => {
    for (const key of ["short", "has space here", "x".repeat(201)]) {
      const res = await upload(key)
      expect(res.statusCode).toBe(400)
      expect(res.json()).toEqual({ error: { code: "validation_error", message: expect.stringContaining("Idempotency-Key") } })
    }
    expect(h.state.puts).toEqual([])
    expect(openUploadBufferHold).not.toHaveBeenCalled()
  })

  it("the first request records the file under the key's id with what it sent, and frees the key", async () => {
    const res = await upload(KEY)
    expect(res.statusCode).toBe(200)
    const id = uploadAssetIdForKey(USER, KEY)
    expect(res.json().data.assetId).toBe(id)
    const metadata = h.state.rows.get(id)!.metadata as Record<string, unknown>
    expect(metadata.sent_size_bytes).toBe(PNG.length)
    expect(metadata.sent_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(metadata.sent_request_bytes).toBe(form(PNG).length)
    expect(redis.map.size).toBe(0)
  })

  it("a retry after success answers the first file before its body is read: nothing stored, reserved or held", async () => {
    const first = await upload(KEY)
    const putsBefore = h.state.puts.length
    vi.mocked(openUploadBufferHold).mockClear()
    const body = form(PNG)
    // Only the form's head goes out: the answer must not wait for the file.
    const r = await rawRequest({ key: KEY, contentLength: body.length, bodyPart: body.subarray(0, 200) })
    expect(r.status).toBe(200)
    expect(r.headers).toContain("idempotent-replayed: true")
    expect(r.headers).toContain("connection: close")
    expect(r.headers).toMatch(/access-control-expose-headers: retry-after, idempotent-replayed/)
    expect(JSON.parse(r.body)).toEqual(first.json())
    expect(r.sentBody).toBeLessThan(PNG.length)
    expect(h.state.puts.length).toBe(putsBefore)
    expect(charges()).toBe(1)
    expect(h.state.rows.size).toBe(1)
    expect(openUploadBufferHold).not.toHaveBeenCalled()
  }, scaledTimeout(15_000))

  it("a key whose file the large-upload lane recorded is 422 here in both body forms: nothing proves it is the same file", async () => {
    // The lane records what it sent (its size), never a digest of the bytes. Here the size matches this body exactly.
    const id = uploadAssetIdForKey(USER, KEY)
    h.state.rows.set(id, {
      id,
      user_id: USER,
      type: "video",
      filename: "talk.mp4",
      mime_type: "video/mp4",
      size_bytes: form(PNG).length,
      r2_key: `uploads/video/${USER}/${id}.mp4`,
      r2_url: `https://cdn.test/uploads/video/${USER}/${id}.mp4`,
      metadata: { sent_size_bytes: form(PNG).length },
    })
    const body = form(PNG)
    const declared = await rawRequest({ key: KEY, contentLength: body.length, bodyPart: body.subarray(0, 200) })
    expect(declared.status).toBe(422)
    expect(JSON.parse(declared.body).error.code).toBe("idempotency_key_reused")
    const chunked = await rawRequest({ key: KEY, bodyPart: body, chunkedEnd: true })
    expect(chunked.status).toBe(422)
    expect(JSON.parse(chunked.body).error.code).toBe("idempotency_key_reused")
    expect(h.state.puts).toEqual([])
    expect(h.state.rows.size).toBe(1)
  }, scaledTimeout(15_000))

  it("the same key with a body of another size is refused 422 before the body is read", async () => {
    await upload(KEY)
    const r = await rawRequest({ key: KEY, contentLength: form(PNG).length + 10_000, bodyPart: Buffer.from("--") })
    expect(r.status).toBe(422)
    expect(JSON.parse(r.body)).toEqual({ error: { code: "idempotency_key_reused", message: expect.any(String) } })
    expect(h.state.rows.size).toBe(1)
    expect(charges()).toBe(1)
    expect(openUploadBufferHold).toHaveBeenCalledTimes(1)
  }, scaledTimeout(15_000))

  it("with no declared length the bytes decide: the same file is answered, another of the same size is 422; neither is stored", async () => {
    const first = await upload(KEY)
    const same = await rawRequest({ key: KEY, bodyPart: form(PNG), chunkedEnd: true })
    expect(same.status).toBe(200)
    expect(JSON.parse(same.body)).toEqual(first.json())
    const other = Buffer.from(PNG)
    other[other.length - 1] ^= 0xff
    const differs = await rawRequest({ key: KEY, bodyPart: form(other), chunkedEnd: true })
    expect(differs.status).toBe(422)
    expect(JSON.parse(differs.body).error.code).toBe("idempotency_key_reused")
    expect(files()).toBe(1)
    expect(charges()).toBe(1)
    expect(h.state.rows.size).toBe(1)
  }, scaledTimeout(15_000))

  it("a retry while the first request runs is answered 409 upload_in_progress with Retry-After, before its body is read", async () => {
    let open!: () => void
    h.state.putGate = new Promise<void>((resolve) => { open = resolve })
    const first = upload(KEY)
    await vi.waitFor(() => expect(h.state.putStarted).toBeGreaterThan(0))
    const body = form(PNG)
    const r = await rawRequest({ key: KEY, contentLength: body.length, bodyPart: body.subarray(0, 100) })
    expect(r.status).toBe(409)
    expect(r.headers).toContain(`retry-after: ${IDEMPOTENCY_TIMING.retryAfterSec}`)
    expect(JSON.parse(r.body)).toEqual({ error: { code: "upload_in_progress", message: expect.any(String), retryAfterSeconds: 3 } })
    // by-key says the same while it runs.
    const asked = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
    expect(asked.statusCode).toBe(409)
    expect(asked.headers["retry-after"]).toBe("3")
    open()
    expect((await first).statusCode).toBe(200)
    h.state.putGate = undefined
    const after = await upload(KEY)
    expect(after.statusCode).toBe(200)
    expect(after.headers["idempotent-replayed"]).toBe("true")
    expect(files()).toBe(1)
    expect(charges()).toBe(1)
  }, scaledTimeout(15_000))

  it("two first requests at once with one key: one row, one charge, one file (Redis up: the second waits its turn)", async () => {
    let open!: () => void
    h.state.putGate = new Promise<void>((resolve) => { open = resolve })
    const a = upload(KEY)
    await vi.waitFor(() => expect(h.state.putStarted).toBeGreaterThan(0))
    const b = await upload(KEY)
    expect(b.statusCode).toBe(409)
    open()
    expect((await a).statusCode).toBe(200)
    expect(h.state.rows.size).toBe(1)
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
  })

  it("Redis down: two racing first requests meet the primary key — one row, one charge, one file, the same answer", async () => {
    setIdempotencyClientForTests(deadRedis)
    h.state.insertBarrier = 2
    const [a, b] = await Promise.all([upload(KEY), upload(KEY)])
    expect(a.statusCode).toBe(200)
    expect(b.statusCode).toBe(200)
    expect(a.json().data).toEqual(b.json().data)
    expect(h.state.inserts).toBe(2)
    expect(h.state.rows.size).toBe(1)
    // Both reserved; the loser gave its own reservation back and deleted what it stored (file and thumbnail).
    expect(h.state.reserved).toBe(2)
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
    expect(h.state.deletes).toHaveLength(2)
    // And a later retry, still without Redis, is answered from the row.
    const again = await upload(KEY)
    expect(again.headers["idempotent-replayed"]).toBe("true")
    expect(charges()).toBe(1)
  }, scaledTimeout(15_000))

  it("Redis down: a racing request with the same key and other bytes is refused 422 and keeps nothing", async () => {
    setIdempotencyClientForTests(deadRedis)
    h.state.insertBarrier = 2
    const other = Buffer.from(PNG)
    other[other.length - 1] ^= 0xff
    const [a, b] = await Promise.all([upload(KEY), upload(KEY, other)])
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 422])
    expect(h.state.rows.size).toBe(1)
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
  }, scaledTimeout(15_000))

  it("a HEIC retry is matched to the size SENT, not the smaller JPEG stored, and answered before its body", async () => {
    const heic = Buffer.alloc(30_000, 5)
    const first = await upload(KEY, heic, "photo.heic", "image/heic")
    expect(first.statusCode).toBe(200)
    const row = h.state.rows.get(uploadAssetIdForKey(USER, KEY))!
    expect(row.size_bytes).toBe(15_000)
    expect((row.metadata as Record<string, unknown>).sent_size_bytes).toBe(30_000)
    const body = form(heic, "photo.heic", "image/heic")
    const r = await rawRequest({ key: KEY, contentLength: body.length, bodyPart: body.subarray(0, 150) })
    expect(r.status).toBe(200)
    expect(JSON.parse(r.body)).toEqual(first.json())
    expect(charges()).toBe(1)
  }, scaledTimeout(15_000))

  it("a first request whose connection is cut after its body still stores the file once; the retry is answered with it", async () => {
    let open!: () => void
    h.state.putGate = new Promise<void>((resolve) => { open = resolve })
    const body = form(PNG)
    const socket = connect(port, "127.0.0.1")
    socket.on("error", () => undefined)
    socket.write(`POST /v1/upload HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${formType}\r\nIdempotency-Key: ${KEY}\r\nContent-Length: ${body.length}\r\n\r\n`)
    socket.write(body)
    await vi.waitFor(() => expect(h.state.putStarted).toBeGreaterThan(0))
    // The answer never reaches the sender.
    socket.destroy()
    open()
    await vi.waitFor(() => expect(h.state.rows.size).toBe(1))
    await vi.waitFor(() => expect(redis.map.size).toBe(0))
    h.state.putGate = undefined
    const retry = await rawRequest({ key: KEY, contentLength: body.length, bodyPart: body.subarray(0, 100) })
    expect(retry.status).toBe(200)
    expect(JSON.parse(retry.body).data.assetId).toBe(uploadAssetIdForKey(USER, KEY))
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
  }, scaledTimeout(15_000))

  it("a record that cannot be written keeps nothing (500 media_record_failed) and frees the key for a retry", async () => {
    h.state.failNextInsert = true
    const failed = await upload(KEY)
    expect(failed.statusCode).toBe(500)
    expect(failed.json().error.code).toBe("media_record_failed")
    expect(charges()).toBe(0)
    expect(files()).toBe(0)
    expect(redis.map.size).toBe(0)
    const retried = await upload(KEY)
    expect(retried.statusCode).toBe(200)
    expect(retried.json().data.assetId).toBe(uploadAssetIdForKey(USER, KEY))
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
  })

  it("Redis down: a loser whose lookup of the first row fails still gives back its own charge and answers the first file", async () => {
    setIdempotencyClientForTests(deadRedis)
    h.state.insertBarrier = 2
    h.state.failSelectOf = "id, size_bytes"
    const [a, b] = await Promise.all([upload(KEY), upload(KEY)])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(a.json().data.assetId).toBe(b.json().data.assetId)
    expect(h.state.rows.size).toBe(1)
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
  }, scaledTimeout(15_000))

  it("another account's same key is its own: a separate file, and nothing of the first is answered", async () => {
    const mine = await upload(KEY)
    signedInAs = OTHER
    const asked = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
    expect(asked.statusCode).toBe(404)
    const theirs = await upload(KEY)
    expect(theirs.statusCode).toBe(200)
    expect(theirs.headers["idempotent-replayed"]).toBeUndefined()
    expect(theirs.json().data.assetId).toBe(uploadAssetIdForKey(OTHER, KEY))
    expect(theirs.json().data.assetId).not.toBe(mine.json().data.assetId)
    expect(h.state.rows.size).toBe(2)
    expect(charges()).toBe(2)
  })

  it("a refusal that depends on the declared type, a limit or the policy frees the key at once: a corrected resend goes through", async () => {
    const svg = await upload(KEY, Buffer.from("<svg/>"), "x.svg", "image/svg+xml")
    expect(svg.statusCode).toBe(400)
    expect(redis.map.size).toBe(0)
    const fixed = await upload(KEY)
    expect(fixed.statusCode).toBe(200)
    expect(fixed.headers["idempotent-replayed"]).toBeUndefined()

    h.state.reserveAnswers.push(false)
    const full = await upload("another-key-01")
    expect(full.statusCode).toBe(413)
    expect(full.json().error.code).toBe("storage_limit_exceeded")
    expect(redis.map.size).toBe(0)
    // Space freed: the same key goes through.
    const retried = await upload("another-key-01")
    expect(retried.statusCode).toBe(200)
    expect(retried.headers["idempotent-replayed"]).toBeUndefined()
  })

  it("a refusal by the declared length, by size after the read or by an upload policy frees the key: a corrected resend goes through", async () => {
    // Declared over the image limit (25 MiB), well inside any memory budget: refused before the body is read.
    const big = await rawRequest({ key: KEY, contentLength: 40_000_000, bodyPart: form(PNG).subarray(0, 400) })
    expect(big.status).toBe(400)
    expect(redis.map.size).toBe(0)
    expect((await upload(KEY)).statusCode).toBe(200)

    // A .mid file over its own limit, refused once its bytes are read.
    const midi = await upload("midi-key-0001", Buffer.alloc(300_000, 7), "song.mid", "audio/midi")
    expect(midi.statusCode).toBe(400)
    expect(midi.json().error.message).toMatch(/File too large/)
    expect(redis.map.size).toBe(0)
    expect((await upload("midi-key-0001")).statusCode).toBe(200)

    // An upload policy's refusal.
    registerUploadPolicy({ id: "test-deny", check: () => ({ allow: false, reason: "Not here." }) })
    try {
      const blocked = await upload("policy-key-01")
      expect(blocked.statusCode).toBe(422)
      expect(blocked.json().error.code).toBe("upload_blocked")
    } finally {
      clearUploadPolicies()
    }
    expect(redis.map.size).toBe(0)
    expect((await upload("policy-key-01")).statusCode).toBe(200)
  }, scaledTimeout(15_000))

  it("a refusal of bytes that cannot be decoded is answered again to the same bytes only; other bytes are a reuse (422)", async () => {
    const bad = Buffer.alloc(20_000, 1)
    bad[0] = 0xee
    const first = await upload(KEY, bad, "photo.heic", "image/heic")
    expect(first.statusCode).toBe(400)
    expect(first.json().error.message).toMatch(/Failed to decode/)
    expect(redis.map.get(idempotencyRedisKey(USER, KEY))).toContain('"status":400')
    // The same bytes, declared length: the kept refusal, before the body is read.
    const body = form(bad, "photo.heic", "image/heic")
    const again = await rawRequest({ key: KEY, contentLength: body.length, bodyPart: body.subarray(0, 100) })
    expect(again.status).toBe(400)
    expect(JSON.parse(again.body)).toEqual(first.json())
    // Another file (another size) with the key: a reuse, never the old refusal.
    const other = await upload(KEY, PNG)
    expect(other.statusCode).toBe(422)
    expect(other.json().error.code).toBe("idempotency_key_reused")
    // No declared length: the bytes decide.
    const sameChunked = await rawRequest({ key: KEY, bodyPart: body, chunkedEnd: true })
    expect(sameChunked.status).toBe(400)
    expect(JSON.parse(sameChunked.body)).toEqual(first.json())
    const twin = Buffer.from(bad)
    twin[twin.length - 1] ^= 0xff
    const otherChunked = await rawRequest({ key: KEY, bodyPart: form(twin, "photo.heic", "image/heic"), chunkedEnd: true })
    expect(otherChunked.status).toBe(422)
    expect(JSON.parse(otherChunked.body).error.code).toBe("idempotency_key_reused")
    expect(h.state.puts).toEqual([])
    expect(charges()).toBe(0)
  }, scaledTimeout(15_000))

  it("an insert saved although its answer was lost is this request's own row: a normal answer, nothing refunded or deleted", async () => {
    h.state.saveThenErrorNext = true
    const res = await upload(KEY)
    expect(res.statusCode).toBe(200)
    expect(res.headers["idempotent-replayed"]).toBeUndefined()
    expect(res.json().data.assetId).toBe(uploadAssetIdForKey(USER, KEY))
    expect(h.state.deletes).toEqual([])
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
    const row = h.state.rows.get(uploadAssetIdForKey(USER, KEY))!
    expect(h.state.puts).toContain(row.r2_key)
    // Its retry is answered with the same file.
    const retry = await upload(KEY)
    expect(retry.headers["idempotent-replayed"]).toBe("true")
    expect(retry.json().data.url).toBe(res.json().data.url)
  })

  it("Redis down: a loser whose insert error carries no code finds the OTHER request's row: it gives back its own and answers that file", async () => {
    setIdempotencyClientForTests(deadRedis)
    h.state.insertBarrier = 2
    h.state.conflictWithoutCode = true
    const [a, b] = await Promise.all([upload(KEY), upload(KEY)])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(a.json().data).toEqual(b.json().data)
    expect(h.state.rows.size).toBe(1)
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
    const row = h.state.rows.get(uploadAssetIdForKey(USER, KEY))!
    expect(h.state.deletes).not.toContain(row.r2_key)
  }, scaledTimeout(15_000))

  it("when the key's row cannot be read after an uncertain insert, nothing is deleted or refunded; the answer says ask again", async () => {
    h.state.failSelectOf = "id, type, filename, mime_type, size_bytes, r2_key, r2_url, metadata, restricted_at"
    h.state.saveThenErrorNext = true
    const res = await upload(KEY)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_in_progress")
    expect(h.state.deletes).toEqual([])
    expect(charges()).toBe(1)
    expect(redis.map.size).toBe(0)
    // Readable again: the retry is answered with the row this request did write.
    h.state.failSelectOf = null
    const retry = await upload(KEY)
    expect(retry.statusCode).toBe(200)
    expect(retry.headers["idempotent-replayed"]).toBe("true")
    expect(charges()).toBe(1)
    expect(files()).toBe(1)
  })

  it("the lock's renewal timer is cleared on every way an upload ends", async () => {
    const started: unknown[] = []
    const cleared = new Set<unknown>()
    const realSet = globalThis.setInterval
    const realClear = globalThis.clearInterval
    const setSpy = vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => {
      const handle = realSet(fn, ms)
      if (ms === IDEMPOTENCY_TIMING.heartbeatMs) started.push(handle)
      return handle
    }) as typeof setInterval)
    const clearSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(((handle?: Parameters<typeof clearInterval>[0]) => {
      cleared.add(handle)
      realClear(handle)
    }) as typeof clearInterval)
    try {
      expect((await upload("ends-ok-0001")).statusCode).toBe(200)
      h.state.reserveAnswers.push(false)
      expect((await upload("ends-413-0001")).statusCode).toBe(413)
      expect((await upload("ends-svg-0001", Buffer.from("<svg/>"), "x.svg", "image/svg+xml")).statusCode).toBe(400)
      h.state.failNextPut = true
      expect((await upload("ends-throw-001")).statusCode).toBe(500)
      expect(started).toHaveLength(4)
      for (const handle of started) expect(cleared.has(handle)).toBe(true)
    } finally {
      setSpy.mockRestore()
      clearSpy.mockRestore()
    }
  })

  it("a key whose file is no longer available is used up: 422, nothing stored", async () => {
    await upload(KEY)
    const id = uploadAssetIdForKey(USER, KEY)
    h.state.rows.set(id, { ...h.state.rows.get(id)!, r2_url: null, r2_key: null })
    const res = await upload(KEY)
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe("idempotency_key_reused")
    expect(files()).toBe(1)
    expect((await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })).statusCode).toBe(404)
  })
})

describe("GET /v1/uploads/by-key/:key", () => {
  it("answers the stored file as the upload answered it, 404 for a key never sent, 400 for a malformed key", async () => {
    const first = await upload(KEY)
    const asked = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
    expect(asked.statusCode).toBe(200)
    expect(asked.json()).toEqual(first.json())
    expect(asked.headers["cache-control"]).toBe("no-store")
    const never = await app.inject({ method: "GET", url: "/v1/uploads/by-key/never-sent-01" })
    expect(never.statusCode).toBe(404)
    expect(never.json()).toEqual({ error: { code: "not_found", message: expect.any(String) } })
    expect((await app.inject({ method: "GET", url: "/v1/uploads/by-key/short" })).statusCode).toBe(400)
    expect((await app.inject({ method: "GET", url: "/v1/uploads/by-key/bad%20key%20here" })).statusCode).toBe(400)
  })

  it("with sentBytes: the stored file when it is the size sent, 422 idempotency_key_reused (never the file) when it is not", async () => {
    const first = await upload(KEY)
    const same = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}?sentBytes=${PNG.length}` })
    expect(same.statusCode).toBe(200)
    expect(same.json()).toEqual(first.json())
    const other = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}?sentBytes=${PNG.length + 1}` })
    expect(other.statusCode).toBe(422)
    expect(other.json()).toEqual(keyReusedBody())
    expect(other.body).not.toContain(first.json().data.url)
    // A key never sent is still 404, whatever the size.
    expect((await app.inject({ method: "GET", url: "/v1/uploads/by-key/never-sent-01?sentBytes=5" })).statusCode).toBe(404)
    for (const bad of ["0", "-3", "1.5", "abc"]) {
      expect((await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}?sentBytes=${bad}` })).statusCode).toBe(400)
    }
  })

  it("with sentBytes, a row that did not record what was sent is answered as before", async () => {
    await upload(KEY)
    const id = uploadAssetIdForKey(USER, KEY)
    const row = h.state.rows.get(id)!
    const { sent_size_bytes: _dropped, ...rest } = row.metadata as Record<string, unknown>
    h.state.rows.set(id, { ...row, metadata: rest })
    const asked = await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}?sentBytes=7` })
    expect(asked.statusCode).toBe(200)
  })

  it("Redis down: a stored file is still answered, and an unknown key is 404", async () => {
    await upload(KEY)
    setIdempotencyClientForTests(deadRedis)
    expect((await app.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })).statusCode).toBe(200)
    expect((await app.inject({ method: "GET", url: "/v1/uploads/by-key/never-sent-01" })).statusCode).toBe(404)
  }, scaledTimeout(10_000))
})
