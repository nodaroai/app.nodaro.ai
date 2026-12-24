/**
 * Every file uploaded through the MCP upload tools becomes one of the person's
 * Media files (decided 2026-12-15): the tool answers the Media id it will
 * have (`asset_id`), the lane that receives the bytes reserves their size,
 * stores them and records them under that id, and `editor_add_media` then
 * takes the id. Covered end to end, tool → route → record → editor:
 *   - prepare_*_upload → PUT /v1/upload-proxy/:token
 *   - request_*_upload and the widgets → POST /v1/upload-page/send (the token in a header)
 * plus: a link never used leaves nothing; a retried completion neither
 * records nor charges twice; a full storage is refused before any byte (at
 * the tool, and from the declared length), and a refusal at the reservation
 * gives the link back.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const db = vi.hoisted(() => ({
  assets: [] as Array<Record<string, unknown>>,
  puts: [] as string[],
  /** The upload buffer budget's bytes in use when each object was stored. */
  countedAtPut: [] as number[],
  redis: new Map<string, string>(),
  /** Bytes reserved against the person, and the quota. */
  used: 0,
  quota: 1_000_000,
  reserveCalls: 0,
  refunds: [] as number[],
  /** Make the next by-id lookup fail (a read error: the insert's key then decides). */
  failNextLookup: false,
  /** Make the reservation refuse even when the early check passed (a concurrent upload took the room). */
  reserveRefuses: false,
  /** Make the next storage write fail. */
  failNextPut: false,
  /** Make the next record insert fail (not a duplicate). */
  failNextInsert: false,
  /** Keys deleted through the storage-delete funnel. */
  deleted: [] as string[],
  /** The in-flight locks (key → holder, expiry ms) and per-account sets (key → member → expiry ms). */
  locks: new Map<string, { member: string; exp: number }>(),
  inflight: new Map<string, Map<string, number>>(),
  /** Make every in-flight script call fail (Redis unavailable). */
  evalFails: false,
  /** Make the link's single-use claim (`SET NX`) answer an error, everything else still answering. */
  setFails: false,
  /** Make giving a link's claim back answer an error. */
  releaseFails: false,
  /** Make the next claim write its value and then time out (applied, its reply never came). */
  setAppliesThenTimesOut: false,
  /** Make the onRequest check of the link's mark answer an error. */
  existsFails: false,
  /** Make the next in-flight take apply and then time out (its reply never came). */
  takeAppliesThenTimesOut: false,
  /** Delay the in-flight take by this many ms (a slow Redis round trip). */
  takeDelayMs: 0,
}))

vi.mock("../../lib/storage.js", () => ({
  s3: {
    send: vi.fn(async (cmd: { input: { Key: string } }) => {
      if (db.failNextPut) {
        db.failNextPut = false
        throw new Error("storage unavailable")
      }
      db.puts.push(cmd.input.Key)
      const budget = await import("../../lib/upload-buffer-budget.js")
      db.countedAtPut.push(budget.uploadBufferBytesInUse())
    }),
  },
  withObjectAcl: <T>(x: T) => x,
  uploadBufferToR2: vi.fn(),
}))
// The handoff's takeover of a link a large upload holds, replaced for one call where a test says so.
const takeoverOnce = vi.hoisted(() => ({ next: null as null | ((...args: unknown[]) => Promise<string>) }))
vi.mock("../upload-link-takeover.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../upload-link-takeover.js")>()
  return {
    ...real,
    takeOverLinkFromLargeUpload: vi.fn(async (...args: Parameters<typeof real.takeOverLinkFromLargeUpload>) => {
      const once = takeoverOnce.next
      takeoverOnce.next = null
      return once ? once(...args) : real.takeOverLinkFromLargeUpload(...args)
    }),
  }
})
// A one-request upload on a free link asks the large-upload release to remove a reservation an earlier large upload
// left under the link's Media id (spied here; its own behaviour is covered in large-upload.test.ts).
const reopenShutReservation = vi.hoisted(() => vi.fn(async () => "free" as const))
vi.mock("../../lib/large-upload-release.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/large-upload-release.js")>()),
  reopenShutReservation,
}))
vi.mock("../../lib/storage-delete.js", () => ({
  deleteKeyRecordingFailure: vi.fn(async (key: string) => { db.deleted.push(key) }),
}))
vi.mock("../../lib/queue.js", () => ({
  redis: {
    set: vi.fn(async (key: string, value: string) => {
      if (db.setFails) throw new Error("redis unavailable")
      if (db.setAppliesThenTimesOut) {
        db.setAppliesThenTimesOut = false
        db.redis.set(key, value)
        throw new Error("Command timed out")
      }
      if (db.redis.has(key)) return null
      db.redis.set(key, value)
      return "OK"
    }),
    exists: vi.fn(async (key: string) => {
      if (db.existsFails) throw new Error("Command timed out")
      return db.redis.has(key) ? 1 : 0
    }),
    get: vi.fn(async (key: string) => db.redis.get(key) ?? null),
    del: vi.fn(async (key: string) => (db.redis.delete(key) ? 1 : 0)),
    // A twin of the two in-flight scripts (lib/token-upload-inflight.ts), told apart by the
    // module's own exported scripts. The scripts themselves run against a real Redis in
    // lib/__tests__/token-upload-inflight.redis.test.ts.
    eval: vi.fn(async (script: string, _n: number, lockKey: string, setKey: string, ...args: string[]) => {
      if (db.evalFails) throw new Error("redis unavailable")
      // The link's mark given back only while it is still the given value (lib/large-upload-claim.ts).
      const claim = await import("../../lib/large-upload-claim.js")
      if (script === claim.RELEASE_CLAIM_LUA) {
        if (db.releaseFails) throw new Error("redis unavailable")
        if (db.redis.get(lockKey) !== setKey) return 0
        db.redis.delete(lockKey)
        return 1
      }
      const scripts = await import("../../lib/token-upload-inflight.js")
      const set = db.inflight.get(setKey) ?? new Map<string, number>()
      db.inflight.set(setKey, set)
      if (script === scripts.TAKE_INFLIGHT_UPLOAD_LUA) {
        if (db.takeDelayMs > 0) await new Promise((r) => setTimeout(r, db.takeDelayMs))
        const [now, exp, member, max, ttl] = [Number(args[0]), Number(args[1]), args[2]!, Number(args[3]), Number(args[4])]
        const lock = db.locks.get(lockKey)
        if (lock && lock.exp > now) return 1
        for (const [m, e] of set) if (e <= now) set.delete(m)
        if (set.size >= max) return 2
        db.locks.set(lockKey, { member, exp: now + ttl })
        set.set(member, exp)
        if (db.takeAppliesThenTimesOut) {
          db.takeAppliesThenTimesOut = false
          throw new Error("Command timed out")
        }
        return 0
      }
      if (script !== scripts.RELEASE_INFLIGHT_UPLOAD_LUA) throw new Error("unknown script")
      const member = args[0]!
      if (db.locks.get(lockKey)?.member === member) db.locks.delete(lockKey)
      set.delete(member)
      return 0
    }),
  },
}))

/** A small stand-in for the PostgREST chains these paths use, over `db.assets` (and an empty `jobs`). */
vi.mock("../../lib/supabase.js", () => {
  function query(table: string) {
    const filters: Array<(row: Record<string, unknown>) => boolean> = []
    let pendingInsert: Record<string, unknown> | null = null
    const rows = () => (table === "assets" ? db.assets : []).filter((r) => filters.every((f) => f(r)))
    const chain = {
      select: () => chain,
      eq: (col: string, value: unknown) => { filters.push((r) => r[col] === value); return chain },
      in: (col: string, values: unknown[]) => { filters.push((r) => values.includes(r[col])); return chain },
      is: (col: string, value: unknown) => { filters.push((r) => (r[col] ?? null) === value); return chain },
      insert: (row: Record<string, unknown>) => { pendingInsert = row; return chain },
      maybeSingle: async () => {
        if (db.failNextLookup) {
          db.failNextLookup = false
          return { data: null, error: { message: "read failed" } }
        }
        return { data: rows()[0] ?? null, error: null }
      },
      single: async () => {
        if (pendingInsert) {
          if (db.failNextInsert) {
            db.failNextInsert = false
            return { data: null, error: { code: "57014", message: "statement timeout" } }
          }
          // Postgres refuses a NUL in text.
          if (JSON.stringify(pendingInsert).includes("\\u0000")) {
            return { data: null, error: { code: "22P05", message: "unsupported Unicode escape sequence" } }
          }
          const id = (pendingInsert.id as string | undefined) ?? `db-${db.assets.length + 1}`
          if (db.assets.some((r) => r.id === id)) return { data: null, error: { code: "23505", message: "duplicate key" } }
          db.assets.push({ ...pendingInsert, id })
          return { data: { id }, error: null }
        }
        return { data: rows()[0] ?? null, error: null }
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null }),
    }
    return chain
  }
  return { supabase: { from: vi.fn((table: string) => query(table)) } }
})

vi.mock("../../utils/file-validation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/file-validation.js")>()),
  reserveStorageIfWithinLimit: vi.fn(async (_user: string, bytes: number) => {
    db.reserveCalls++
    if (db.reserveRefuses || db.used + bytes > db.quota) return false
    db.used += bytes
    return true
  }),
  refundStorage: vi.fn(async (_user: string, bytes: number) => {
    db.refunds.push(bytes)
    db.used -= bytes
  }),
  checkStorageQuota: vi.fn(async (_user: string, bytes: number) =>
    db.used + bytes > db.quota
      ? { allowed: false, error: "Storage quota exceeded.", usedBytes: db.used, quotaBytes: db.quota, remainingBytes: Math.max(0, db.quota - db.used), tier: "free" }
      : { allowed: true, usedBytes: db.used, quotaBytes: db.quota, remainingBytes: db.quota - db.used - bytes, tier: "free" },
  ),
}))
// The structured-failure telemetry, observed: a refusal written past `onSend` must still be counted.
vi.mock("../../lib/http-errors.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/http-errors.js")>()),
  observeStructuredFailure: vi.fn(),
}))
vi.mock("../../utils/thumbnail.js", () => ({
  processImage: vi.fn(async () => ({ thumbnail: Buffer.from("thumb"), metadata: { width: 4, height: 4 } })),
  processVideo: vi.fn(async () => ({ thumbnail: Buffer.from("thumb"), metadata: {} })),
  processAudio: vi.fn(async () => ({ metadata: {} })),
}))

import { signUploadToken, uploadProxyRoutes } from "../upload-proxy.js"
import { uploadHandoffRoutes } from "../upload-handoff.js"
import { UPLOAD_LINK_HEADER, UPLOAD_PAGE_SEND_PATH } from "../../lib/upload-link-address.js"
import { newSession } from "../../lib/mcp/session.js"
import type { Scope } from "../../lib/scopes.js"
import { buildServer, callTool, listTools } from "../../lib/mcp/tools/__tests__/_helpers.js"
import { buildUploadWidget } from "../../lib/mcp/widgets/upload.js"
import { registerUploadTools } from "../../lib/mcp/tools/upload.js"
import { resolveEditorMedia } from "../../lib/mcp/editor-media.js"
import { config } from "../../lib/config.js"
import { verifyUploadToken } from "../upload-proxy.js"
import { isOwnStorageAddress } from "../../lib/own-storage-address.js"
import { recordUploadedMedia, sanitizeUploadFilename } from "../../lib/upload-media.js"
import { Readable } from "node:stream"
import { connect, type AddressInfo, type Socket } from "node:net"
import { REFUSAL_DRAIN_BYTES, REFUSAL_DRAIN_MS } from "../../lib/upload-refusal.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import {
  INFLIGHT_UPLOAD_TTL_MS,
  MAX_INFLIGHT_TOKEN_UPLOADS,
  inflightLinkKey,
  inflightUploadsKey,
  takeInflightUpload,
} from "../../lib/token-upload-inflight.js"
import { observeStructuredFailure } from "../../lib/http-errors.js"
import { getSizeLimit, tokenUploadAccept, tokenUploadTypes } from "../../utils/file-validation.js"
import { openUploadBufferHold, setUploadBufferBudgetForTests, uploadBufferBytesInUse, uploadBufferOpenHolds } from "../../lib/upload-buffer-budget.js"
import { EventEmitter } from "node:events"
import { Writable } from "node:stream"
import { LOG_REDACT, requestLogSerializer } from "../../lib/log-redaction.js"
import type { FastifyReply, FastifyRequest } from "fastify"

const USER = "00000000-0000-4000-8000-0000000000aa"
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")

function tools() {
  const server = buildServer()
  registerUploadTools({ server, session: newSession({ userId: USER, scopes: ["assets:write"] as Scope[], clientName: "Test Client" }) })
  return server
}

/** The route path of a tool-minted address (the host differs per deployment). */
const pathOf = (url: string) => url.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/^.*?(\/v1\/)/, "$1")

/**
 * A request as the page sends it to a link handed out now (`/v1/upload-page/<kind>#<token>`): the page is fetched
 * without the fragment, and the file is posted to `/v1/upload-page/send` with the token in its header. Any other
 * request is sent as written (a link minted before, the curl link).
 */
function asSent<T extends { method?: string; url?: string; path?: string; headers?: Record<string, string> }>(o: T): T {
  const at = o.url ?? o.path
  if (!at || !at.includes("/v1/upload-page/") || !at.includes("#")) return o
  const [page, token] = at.split("#") as [string, string]
  const where = o.method === "POST" ? UPLOAD_PAGE_SEND_PATH : page
  const headers = o.method === "POST" ? { ...(o.headers ?? {}), [UPLOAD_LINK_HEADER]: token } : o.headers
  return { ...o, ...(o.url !== undefined ? { url: where } : { path: where }), headers }
}
/** The link's token, from either form. */
const tokenOf = (url: string) => (url.includes("#") ? url.slice(url.indexOf("#") + 1) : pathOf(url).split("/").pop()!)

/** The app, answering requests as the page sends them ({@link asSent}). */
function sendsAsPage(app: FastifyInstance): void {
  const inject = app.inject.bind(app) as (o: Record<string, unknown>) => ReturnType<FastifyInstance["inject"]>
  ;(app as unknown as { inject: unknown }).inject = (o: Record<string, unknown>) => inject(asSent(o as never))
}
/** The object key a minted public url names. */
const keyOf = (publicUrl: string) => publicUrl.slice(`${config.R2_PUBLIC_URL}/`.length)

function multipart(file: Buffer, filename: string, mimetype: string) {
  const boundary = "----mcp-media-boundary"
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimetype}\r\n\r\n`)
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return { payload: Buffer.concat([head, file, tail]), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } }
}

describe("MCP uploads become the person's Media files", () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = Fastify({ logger: false, routerOptions: { maxParamLength: 2048 } })
    await app.register(uploadProxyRoutes)
    await app.register(uploadHandoffRoutes)
    await app.ready()
    sendsAsPage(app)
  })
  afterAll(async () => { await app.close() })
  beforeEach(() => {
    reopenShutReservation.mockClear()
    db.assets.length = 0
    db.puts.length = 0
    db.countedAtPut.length = 0
    db.redis.clear()
    db.used = 0
    db.quota = 1_000_000
    db.reserveCalls = 0
    db.refunds.length = 0
    db.failNextLookup = false
    db.reserveRefuses = false
    db.failNextPut = false
    db.failNextInsert = false
    db.deleted.length = 0
    db.locks.clear()
    db.inflight.clear()
    db.evalFails = false
    db.setFails = false
    db.releaseFails = false
    db.setAppliesThenTimesOut = false
    db.existsFails = false
    db.takeAppliesThenTimesOut = false
    takeoverOnce.next = null
    db.takeDelayMs = 0
  })

  async function preparePng() {
    const result = await callTool(tools(), "prepare_image_upload", { mime_type: "image/png" })
    expect(result.isError).toBeUndefined()
    return result.structuredContent as { upload_url: string; public_url: string; asset_id: string }
  }

  const put = (uploadUrl: string, body: Buffer = PNG) =>
    app.inject({ method: "PUT", url: pathOf(uploadUrl), payload: body, headers: { "content-type": "image/png" } })

  it("prepare_*_upload: the PUT records the file under the Media id the tool answered, charged once", async () => {
    const minted = await preparePng()
    expect(minted.asset_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)

    const res = await put(minted.upload_url)
    expect(res.statusCode).toBe(200)
    const body = res.json() as Record<string, unknown>
    expect(body).toMatchObject({ ok: true, url: minted.public_url, bytes: PNG.length, asset_id: minted.asset_id })

    expect(db.assets).toHaveLength(1)
    expect(db.assets[0]).toMatchObject({
      id: minted.asset_id,
      user_id: USER,
      type: "image",
      size_bytes: PNG.length,
      r2_url: minted.public_url,
      upload_source: "manual_upload",
      source: "mcp",
      source_detail: "Test Client",
    })
    expect(db.used).toBe(PNG.length)
  })

  it("request_*_upload: the handoff POST records the file under the announced id, named as picked", async () => {
    const result = await callTool(tools(), "request_image_upload", {})
    const minted = result.structuredContent as { upload_page_url: string; public_url: string; asset_id: string }
    expect(minted.asset_id).toMatch(/^[0-9a-f-]{36}$/)
    const form = multipart(PNG, "headshot.png", "image/png")
    const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...form })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ asset_id: minted.asset_id, url: minted.public_url })
    expect(db.assets).toHaveLength(1)
    expect(db.assets[0]).toMatchObject({ id: minted.asset_id, filename: "headshot.png", source: "mcp" })
    // An image link is never the large lane's: nothing of a large upload can be under its id, so nothing is read.
    expect(reopenShutReservation).not.toHaveBeenCalled()
  })

  it("request_video_upload: before recording, a reservation an earlier large upload left under the id is removed (the request holds the link: any upload's row)", async () => {
    const result = await callTool(tools(), "request_video_upload", {})
    const minted = result.structuredContent as { upload_page_url: string; asset_id: string }
    const mp4 = Buffer.from("0000001866747970697366366d0000000069736f6d6d703432", "hex")
    const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(mp4, "clip.mp4", "video/mp4") })
    expect(res.statusCode).toBe(200)
    expect(reopenShutReservation).toHaveBeenCalledWith(expect.any(String), minted.asset_id, expect.anything(), "any")
  })

  it("the upload page: the same file sent again to a used link (its first answer lost) gets the stored file back; another file is refused", async () => {
    const result = await callTool(tools(), "request_image_upload", {})
    const minted = result.structuredContent as { upload_page_url: string; public_url: string; asset_id: string }
    const first = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
    expect(first.statusCode).toBe(200)
    expect(db.assets[0]).toMatchObject({ metadata: expect.objectContaining({ sent_size_bytes: PNG.length }) })
    // The column the database answers for an unrestricted row (this stand-in writes only what is inserted).
    db.assets[0]!.restricted_at = null

    const again = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
    expect(again.statusCode).toBe(200)
    expect(again.headers["idempotent-replayed"]).toBe("true")
    expect(again.json()).toMatchObject({ ok: true, url: minted.public_url, asset_id: minted.asset_id })
    const bigger = Buffer.concat([PNG, Buffer.alloc(4096)])
    const other = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(bigger, "other.png", "image/png") })
    expect(other.statusCode).toBe(409)
    expect(other.json()).toMatchObject({ error: { code: "token_already_used" } })
    expect(db.assets).toHaveLength(1)
    expect(db.used).toBe(PNG.length)
  })

  it("the upload page, large uploads on: a link whose mark is the one-request upload's with no file recorded (another request's file still arriving) answers upload_in_progress, never 'used'", async () => {
    const savedAuto = config.LARGE_UPLOAD_AUTO
    config.LARGE_UPLOAD_AUTO = "on"
    try {
      const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
      const token = decodeURIComponent(minted.upload_page_url.slice(minted.upload_page_url.indexOf("#") + 1))
      db.redis.set(`upload:jti:${verifyUploadToken(token)!.jti}`, "1")
      const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
      expect(res.statusCode).toBe(409)
      expect(res.json()).toMatchObject({ error: { code: "upload_in_progress" } })
      expect(res.headers["retry-after"]).toBeDefined()
      expect(db.assets).toHaveLength(0)
    } finally {
      config.LARGE_UPLOAD_AUTO = savedAuto
    }
  })

  it("the upload page, large uploads off: a taken link with no file recorded answers as before (token_already_used)", async () => {
    const savedAuto = config.LARGE_UPLOAD_AUTO
    config.LARGE_UPLOAD_AUTO = "off"
    try {
      const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
      const token = decodeURIComponent(minted.upload_page_url.slice(minted.upload_page_url.indexOf("#") + 1))
      db.redis.set(`upload:jti:${verifyUploadToken(token)!.jti}`, "1")
      const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
      expect(res.statusCode).toBe(409)
      expect(res.json()).toEqual({ error: { code: "token_already_used", message: "This upload link has already been used." } })
      expect(db.assets).toHaveLength(0)
    } finally {
      config.LARGE_UPLOAD_AUTO = savedAuto
    }
  })

  it("the upload proxy answers a taken token as the link lane does: in progress while large uploads are on, used when a file is recorded or the lane is off", async () => {
    const savedAuto = config.LARGE_UPLOAD_AUTO
    try {
      for (const auto of ["on", "off"] as const) {
        config.LARGE_UPLOAD_AUTO = auto
        const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
        const token = decodeURIComponent(minted.upload_page_url.slice(minted.upload_page_url.indexOf("#") + 1))
        db.redis.set(`upload:jti:${verifyUploadToken(token)!.jti}`, "1")
        const proxy = signUploadToken({ ...verifyUploadToken(token)!, purpose: "proxy" } as never)
        const res = await app.inject({ method: "PUT", url: `/v1/upload-proxy/${proxy}`, headers: { "content-type": "image/png" }, payload: PNG })
        expect(res.statusCode).toBe(409)
        expect(res.json().error.code).toBe(auto === "on" ? "upload_in_progress" : "token_already_used")
      }
    } finally {
      config.LARGE_UPLOAD_AUTO = savedAuto
    }
  })

  it("the upload page: a different file of the same size sent to a used link is refused (its bytes are compared, not its size)", async () => {
    const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
    expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })).statusCode).toBe(200)
    expect(db.assets[0]).toMatchObject({ metadata: expect.objectContaining({ sent_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }) })
    db.assets[0]!.restricted_at = null
    const twin = Buffer.from(PNG)
    twin[twin.length - 1] = twin[twin.length - 1]! ^ 0xff
    expect(twin.length).toBe(PNG.length)
    const other = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(twin, "headshot.png", "image/png") })
    expect(other.statusCode).toBe(409)
    expect(other.json()).toMatchObject({ error: { code: "token_already_used" } })
    expect(other.headers["idempotent-replayed"]).toBeUndefined()
    expect(db.assets).toHaveLength(1)
  })

  it("the upload page: a used link whose record does not say what was sent answers nothing back, even for the same file", async () => {
    const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
    expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })).statusCode).toBe(200)
    db.assets[0]!.restricted_at = null
    const metadata = { ...(db.assets[0]!.metadata as Record<string, unknown>) }
    delete metadata.sent_sha256
    db.assets[0]!.metadata = metadata
    const again = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
    expect(again.statusCode).toBe(409)
    expect(db.assets).toHaveLength(1)
  })

  it("the link carries its token in the address's fragment only; the page never names it, and sends no referrer", async () => {
    const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
    expect(minted.upload_page_url).toMatch(/\/v1\/upload-page\/image#[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    const token = tokenOf(minted.upload_page_url)
    const page = await app.inject({ method: "GET", url: "/v1/upload-page/image" })
    expect(page.statusCode).toBe(200)
    expect(page.headers["referrer-policy"]).toBe("no-referrer")
    expect(page.body).toContain('<meta name="referrer" content="no-referrer">')
    expect(page.body).not.toContain(token)
    expect(page.body).toContain("var link = up.linkFrom(location.href);")
    // The file goes to the send route with the token in a header (asSent), never in the address.
    const sent = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.png", "image/png") })
    expect(sent.statusCode).toBe(200)
    // The send route with no token, or a forged one, is refused before the form is read.
    const none = await app.inject({ method: "POST", url: "/v1/upload-page/send", ...multipart(PNG, "a.png", "image/png") })
    expect(none.statusCode).toBe(403)
  })

  it("a link minted before the token moved to the fragment (`/v1/upload-page/<token>`) still opens its page and takes its file", async () => {
    const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
    const old = `/v1/upload-page/${tokenOf(minted.upload_page_url)}`
    const page = await app.inject({ method: "GET", url: old })
    expect(page.statusCode).toBe(200)
    expect(page.headers["referrer-policy"]).toBe("no-referrer")
    expect(page.body).not.toContain(tokenOf(minted.upload_page_url))
    const res = await app.inject({ method: "POST", url: old, ...multipart(PNG, "old.png", "image/png") })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ asset_id: minted.asset_id })
    expect(db.assets).toHaveLength(1)
    // One file per link, whichever form sent it.
    db.assets[0]!.restricted_at = null
    const other = Buffer.concat([PNG, Buffer.alloc(16)])
    expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(other, "b.png", "image/png") })).statusCode).toBe(409)
  })

  it("a widget's slots carry the token in the fragment too; a widget page cached from before, posting to the slot as written, is told it is out of date", async () => {
    const widget = (await callTool(tools(), "upload_video_widget", { max_files: 2 })).structuredContent as { uploads: Array<{ upload_url: string }> }
    for (const slot of widget.uploads) expect(slot.upload_url).toMatch(/\/v1\/upload-page\/video#[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    // The browser drops the fragment: the old page's POST reaches the kind's address with no token.
    const raw = app.inject.bind(app) as unknown as (o: Record<string, unknown>) => ReturnType<FastifyInstance["inject"]>
    for (const kind of ["image", "audio", "video"]) {
      const res = await raw({ method: "POST", url: `/v1/upload-page/${kind}`, ...multipart(PNG, "a.png", "image/png") })
      expect(res.statusCode).toBe(410)
      expect(res.json()).toEqual({ error: { code: "widget_outdated", message: "This upload widget is out of date. Ask the assistant to open the upload again." } })
    }
    expect(db.assets).toEqual([])
  })

  it("the upload page states the server's limits for its kind and sends through the shared link upload code", async () => {
    const savedAuto = config.LARGE_UPLOAD_AUTO
    try {
      for (const auto of ["off", "on"] as const) {
        config.LARGE_UPLOAD_AUTO = auto
        const result = await callTool(tools(), "request_video_upload", {})
        const minted = result.structuredContent as { upload_page_url: string }
        const page = await app.inject({ method: "GET", url: pathOf(minted.upload_page_url) })
        expect(page.statusCode).toBe(200)
        expect(page.headers["cache-control"]).toBe("no-store")
        const html = page.body
        expect(html).toContain("window.NodaroLinkUpload")
        const limits = JSON.parse(html.match(/var LIMITS = (.*);\n/)![1]!) as { large: { thresholdBytes: number | null } }
        // Off: no threshold, so the page sends what one request takes and refuses the rest, as before.
        expect(limits.large.thresholdBytes).toBe(auto === "on" ? 64 * 1024 * 1024 : null)
        expect(html).toContain('id="cancel"')
        expect(html).toContain('id="retry"')
        for (const block of html.match(/<script>([\s\S]*?)<\/script>/g) ?? []) {
          expect(() => new Function(block.replace(/^<script>|<\/script>$/g, ""))).not.toThrow()
        }
      }
    } finally {
      config.LARGE_UPLOAD_AUTO = savedAuto
    }
  })

  it("an id an upload answered is accepted by editor_add_media's resolution; the address is still refused", async () => {
    // The file must be on this deployment's storage, read where the editor session route reads it (`ownStorageHosts`).
    const savedConfig = config.R2_PUBLIC_URL
    const savedEnv = process.env.R2_PUBLIC_URL
    config.R2_PUBLIC_URL = "https://media.example.com"
    process.env.R2_PUBLIC_URL = "https://media.example.com"
    try {
      const minted = await preparePng()
      // Before the bytes arrive the id names nothing.
      const early = await resolveEditorMedia(USER, [minted.asset_id])
      expect(early.refused).toEqual([{ assetId: minted.asset_id, reason: "not_found" }])

      await put(minted.upload_url)
      const resolved = await resolveEditorMedia(USER, [minted.asset_id, minted.public_url])
      expect(resolved.items).toHaveLength(1)
      expect(resolved.items[0]).toMatchObject({ assetId: minted.asset_id, url: minted.public_url, mime: "image/png" })
      expect(resolved.refused).toEqual([{ assetId: minted.public_url, reason: "not_found" }])
      // Another person's resolution never finds it.
      expect((await resolveEditorMedia("00000000-0000-4000-8000-0000000000bb", [minted.asset_id])).items).toEqual([])
    } finally {
      config.R2_PUBLIC_URL = savedConfig
      if (savedEnv === undefined) delete process.env.R2_PUBLIC_URL
      else process.env.R2_PUBLIC_URL = savedEnv
    }
  })

  it("a link that is never used leaves no Media record and no storage charge", async () => {
    await preparePng()
    await callTool(tools(), "request_video_upload", {})
    await callTool(tools(), "upload_audio_widget", { max_files: 3 })
    expect(db.assets).toEqual([])
    expect(db.reserveCalls).toBe(0)
    expect(db.used).toBe(0)
  })

  it("a retried completion answers the first record: no second row, no second charge, no second write", async () => {
    const minted = await preparePng()
    expect((await put(minted.upload_url)).statusCode).toBe(200)
    // The single-use claim fails open when Redis does: model it by forgetting the claim.
    db.redis.clear()
    const again = await put(minted.upload_url)
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({ asset_id: minted.asset_id })
    expect(db.assets).toHaveLength(1)
    expect(db.reserveCalls).toBe(1)
    expect(db.puts.filter((k) => k === keyOf(minted.public_url))).toHaveLength(1)
    expect(db.used).toBe(PNG.length)
  })

  it("two completions racing past the lookup meet the id's key: the second refunds what it reserved", async () => {
    const minted = await preparePng()
    expect((await put(minted.upload_url)).statusCode).toBe(200)
    db.redis.clear()
    db.failNextLookup = true
    const again = await put(minted.upload_url)
    expect(again.json()).toMatchObject({ asset_id: minted.asset_id })
    expect(db.assets).toHaveLength(1)
    expect(db.refunds).toEqual([PNG.length])
    expect(db.used).toBe(PNG.length)
  })

  it("a full storage is refused at the tool, before any link is minted, with the web upload's code", async () => {
    db.used = db.quota
    const result = await callTool(tools(), "prepare_image_upload", { mime_type: "image/png" })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain("storage_limit_exceeded")
    const handoff = await callTool(tools(), "request_image_upload", {})
    expect(handoff.isError).toBe(true)
    const widget = await callTool(tools(), "upload_image_widget", {})
    expect(widget.isError).toBe(true)
  })

  it("a file larger than the room left is refused from its declared length, before the body is read, leaving the link usable", async () => {
    const minted = await preparePng()
    db.quota = PNG.length - 1
    const refused = await put(minted.upload_url)
    expect(refused.statusCode).toBe(413)
    expect(refused.json()).toMatchObject({ error: { code: "storage_limit_exceeded", quotaBytes: PNG.length - 1 } })
    expect(db.puts).toEqual([])
    expect(db.reserveCalls).toBe(0)
    expect(db.redis.size).toBe(0)
    // The person frees space; the same link (and its Media id) still works.
    db.quota = 1_000_000
    const ok = await put(minted.upload_url)
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ asset_id: minted.asset_id })
  })

  it("a refusal at the reservation itself gives the link back (both lanes)", async () => {
    const minted = await preparePng()
    db.reserveRefuses = true
    const refused = await put(minted.upload_url)
    expect(refused.statusCode).toBe(413)
    expect(refused.json()).toMatchObject({ error: { code: "storage_limit_exceeded" } })
    expect(db.puts).toEqual([])
    db.reserveRefuses = false
    expect((await put(minted.upload_url)).statusCode).toBe(200)

    const handoff = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
    db.reserveRefuses = true
    const form = multipart(PNG, "a.png", "image/png")
    expect((await app.inject({ method: "POST", url: pathOf(handoff.upload_page_url), ...form })).statusCode).toBe(413)
    db.reserveRefuses = false
    const ok = await app.inject({ method: "POST", url: pathOf(handoff.upload_page_url), ...multipart(PNG, "a.png", "image/png") })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ asset_id: handoff.asset_id })
  })

  it("a link minted before uploads carried a Media id still becomes a Media file", async () => {
    const key = `uploads/image/${USER}/11111111-1111-4111-8111-111111111111.png`
    const token = signUploadToken({ userId: USER, key, mime: "image/png", exp: Date.now() + 60_000 })
    const res = await app.inject({ method: "PUT", url: `/v1/upload-proxy/${token}`, payload: PNG, headers: { "content-type": "image/png" } })
    expect(res.statusCode).toBe(200)
    const id = (res.json() as { asset_id: string }).asset_id
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(db.assets).toHaveLength(1)
    expect(db.assets[0]).toMatchObject({ id, r2_url: `${config.R2_PUBLIC_URL}/${key}`, source: "mcp", source_detail: null })
  })

  it("a link is used once: a second upload to it is refused and records nothing more", async () => {
    const minted = await preparePng()
    expect((await put(minted.upload_url)).statusCode).toBe(200)
    const replay = await put(minted.upload_url)
    expect(replay.statusCode).toBe(409)
    expect(replay.json()).toMatchObject({ error: { code: "token_already_used" } })
    expect(db.assets).toHaveLength(1)
    expect(db.used).toBe(PNG.length)
  })

  it("a claim store that answers an error refuses both lanes retryably (503 with Retry-After): nothing stored, no Media row, the same link uploads once it answers", async () => {
    const savedAuto = config.LARGE_UPLOAD_AUTO
    try {
      for (const auto of ["on", "off"] as const) {
        config.LARGE_UPLOAD_AUTO = auto
        db.assets.length = 0
        db.puts.length = 0
        db.used = 0
        // The PUT minted by prepare_*_upload.
        const proxy = await preparePng()
        db.setFails = true
        const refused = await put(proxy.upload_url)
        expect(refused.statusCode).toBe(503)
        expect(refused.json()).toEqual({ error: { code: "upload_unavailable", message: "Uploads are unavailable for a moment. Please try again." } })
        expect(refused.headers["retry-after"]).toBe("2")
        // The page's POST, from a widget on another origin: its Retry-After is readable there.
        const page = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
        const refusedPage = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
        expect(refusedPage.statusCode).toBe(503)
        expect(refusedPage.json()).toMatchObject({ error: { code: "upload_unavailable" } })
        expect(refusedPage.headers["retry-after"]).toBe("2")
        expect(String(refusedPage.headers["access-control-expose-headers"])).toContain("Retry-After")
        expect(db.puts).toEqual([])
        expect(db.assets).toEqual([])
        expect(db.used).toBe(0)
        expect(db.reserveCalls).toBe(0)

        // The same links, once the store answers (the link was not left busy or spent).
        db.setFails = false
        const ok = await put(proxy.upload_url)
        expect(ok.statusCode).toBe(200)
        expect(ok.json()).toMatchObject({ asset_id: proxy.asset_id })
        const okPage = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
        expect(okPage.statusCode).toBe(200)
        expect(okPage.json()).toMatchObject({ asset_id: page.asset_id })
        expect(db.assets.map((a) => a.id).sort()).toEqual([proxy.asset_id, page.asset_id].sort())
        db.reserveCalls = 0
      }
    } finally {
      config.LARGE_UPLOAD_AUTO = savedAuto
    }
  })

  it("the link's in-flight hold that cannot be read refuses with Retry-After too", async () => {
    const page = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
    db.evalFails = true
    const res = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
    expect(res.statusCode).toBe(503)
    expect(res.json()).toMatchObject({ error: { code: "upload_unavailable" } })
    expect(res.headers["retry-after"]).toBe("2")
    expect(db.assets).toEqual([])
  })

  it("a claim that timed out with its write applied removes its own mark: refused retryably, and the link takes the next upload", async () => {
    const minted = await preparePng()
    db.setAppliesThenTimesOut = true
    const refused = await put(minted.upload_url)
    expect(refused.statusCode).toBe(503)
    expect(refused.headers["retry-after"]).toBe("2")
    expect(db.redis.size).toBe(0)
    expect(db.puts).toEqual([])
    const ok = await put(minted.upload_url)
    expect(ok.statusCode).toBe(200)
    expect(db.assets).toHaveLength(1)
  })

  it("a takeover whose mark move was applied and then timed out: 503, and this attempt's value is deleted again, so the link takes the next upload", async () => {
    const page = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
    const key = `upload:jti:${verifyUploadToken(tokenOf(page.upload_page_url))!.jti}`
    db.redis.set(key, "large:left-open")
    takeoverOnce.next = async (_link, _log, attempt) => {
      // The move landed (the large upload was already aborted and settled), and its reply never came.
      db.redis.set(key, String(attempt))
      return "unavailable"
    }
    const refused = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
    expect(refused.statusCode).toBe(503)
    expect(refused.headers["retry-after"]).toBe("2")
    expect(db.redis.has(key)).toBe(false)
    const ok = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ asset_id: page.asset_id })
  })

  it("an in-flight take that was applied and then timed out: 503, the link's lock and the account's place given back, and the same link uploads", async () => {
    const minted = await preparePng()
    db.takeAppliesThenTimesOut = true
    const refused = await put(minted.upload_url)
    expect(refused.statusCode).toBe(503)
    expect(refused.headers["retry-after"]).toBe("2")
    await new Promise((r) => setTimeout(r, 0))
    expect([...db.locks.keys()]).toEqual([])
    expect([...db.inflight.values()].every((set) => set.size === 0)).toBe(true)
    expect((await put(minted.upload_url)).statusCode).toBe(200)
  })

  it("another attempt's mark on the link is taken (both lanes)", async () => {
    const savedAuto = config.LARGE_UPLOAD_AUTO
    config.LARGE_UPLOAD_AUTO = "off"
    try {
      const minted = await preparePng()
      const proxyJti = verifyUploadToken(minted.upload_url.slice(minted.upload_url.lastIndexOf("/") + 1))!.jti
      db.redis.set(`upload:jti:${proxyJti}`, "1:another")
      expect((await put(minted.upload_url)).json()).toMatchObject({ error: { code: "token_already_used" } })
      const page = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
      db.redis.set(`upload:jti:${verifyUploadToken(tokenOf(page.upload_page_url))!.jti}`, "1:another")
      const res = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") })
      expect(res.json()).toMatchObject({ error: { code: "token_already_used" } })
      expect(db.assets).toEqual([])
    } finally {
      config.LARGE_UPLOAD_AUTO = savedAuto
    }
  })

  it("a link whose mark cannot be read before the body is refused retryably before any byte is stored (both lanes)", async () => {
    const minted = await preparePng()
    const page = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
    db.existsFails = true
    for (const res of [
      await put(minted.upload_url),
      await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "headshot.png", "image/png") }),
    ]) {
      expect(res.statusCode).toBe(503)
      expect(res.json()).toMatchObject({ error: { code: "upload_unavailable" } })
      expect(res.headers["retry-after"]).toBe("2")
      expect(String(res.headers["access-control-expose-headers"])).toContain("Retry-After")
    }
    expect(db.puts).toEqual([])
    db.existsFails = false
    expect((await put(minted.upload_url)).statusCode).toBe(200)
  })

  it("a failed write whose own mark cannot be given back at once still answers the failure, and the mark is deleted on the second try", async () => {
    const minted = await preparePng()
    vi.useFakeTimers({ toFake: ["setTimeout"] })
    try {
      db.failNextPut = true
      db.releaseFails = true
      expect((await put(minted.upload_url)).statusCode).toBe(502)
      expect(db.used).toBe(0)
      db.releaseFails = false
      await vi.advanceTimersByTimeAsync(2_500)
      expect(db.redis.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
    // The same link takes the file now.
    expect((await put(minted.upload_url)).statusCode).toBe(200)
  })

  it("a failed write gives back the reservation and the link", async () => {
    const minted = await preparePng()
    db.failNextPut = true
    expect((await put(minted.upload_url)).statusCode).toBe(502)
    expect(db.used).toBe(0)
    expect(db.assets).toEqual([])
    const ok = await put(minted.upload_url)
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ asset_id: minted.asset_id })
  })

  it("a record that could not be written refunds, refuses and gives the link back (never a 200 with no id)", async () => {
    const minted = await preparePng()
    db.failNextInsert = true
    const failed = await put(minted.upload_url)
    expect(failed.statusCode).toBe(500)
    expect(failed.json()).toMatchObject({ error: { code: "media_record_failed" } })
    expect(db.used).toBe(0)
    // Nothing uncounted stays reachable: the stored file and its thumbnail are taken down.
    const key = keyOf(minted.public_url)
    expect(db.deleted).toEqual([key, `${key.replace(/\.png$/, "")}_thumb.png`])
    const ok = await put(minted.upload_url)
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ asset_id: minted.asset_id })
    expect(db.assets).toHaveLength(1)
    expect(db.used).toBe(PNG.length)
  })

  it("the upload page's early check never refuses a file that fits for the form's own bytes", async () => {
    const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
    db.quota = PNG.length // the file fits exactly; the form around it does not
    const ok = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "fits.png", "image/png") })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ asset_id: minted.asset_id })
  })

  it("the token carries the client's name bounded, so a long app name cannot lengthen the link past the route's limit", async () => {
    const server = buildServer()
    registerUploadTools({ server, session: newSession({ userId: USER, scopes: ["assets:write"] as Scope[], clientName: "x".repeat(2_000) }) })
    const minted = (await callTool(server, "prepare_image_upload", { mime_type: "image/png" })).structuredContent as { upload_url: string }
    const token = pathOf(minted.upload_url).split("/").pop()!
    expect(verifyUploadToken(token)?.client).toHaveLength(80)
    expect(token.length).toBeLessThan(2_048)
  })

  it("a handoff file's extension-less address is one the editor session route takes", () => {
    const hosts = { publicUrl: "https://cdn.example.com", fallbackDomain: "" }
    expect(isOwnStorageAddress(`https://cdn.example.com/uploads/handoff/image/${USER}/11111111-1111-4111-8111-111111111111`, hosts)).toBe(true)
  })

  it("a file name with control characters is kept clean (a NUL would fail the record), on the MCP lane and the shared funnel", async () => {
    const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string; asset_id: string }
    const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "head\u0000shot\t.png", "image/png") })
    expect(res.statusCode).toBe(200)
    expect(db.assets[0]).toMatchObject({ id: minted.asset_id, filename: "head shot .png" })
    expect((db.assets[0]!.metadata as Record<string, unknown>).original_filename).toBe("head shot .png")

    // The web upload's path (no fixed id) goes through the same funnel.
    const web = await recordUploadedMedia({
      userId: USER, category: "image", buffer: PNG, mime: "image/png", r2Key: "uploads/images/x.png", publicUrl: "u",
      filename: "a\u0000b.png", originalFilename: "a\u0000b.png", thumbStem: "uploads/images/x", ext: "png",
      sourceColumns: { source: "web", source_detail: null },
    })
    expect(web.assetId).not.toBeNull()
    expect(sanitizeUploadFilename(`${"n".repeat(300)}\u0000`)).toHaveLength(255)
    expect(sanitizeUploadFilename("\u0000\u0001")).toBe("")
  })

  it("a record with the same id owned by someone else is never answered: the upload fails closed and refunds", async () => {
    const minted = await preparePng()
    db.assets.push({ id: minted.asset_id, user_id: "00000000-0000-4000-8000-0000000000bb", size_bytes: 1, r2_key: "theirs" })
    const res = await put(minted.upload_url)
    expect(res.statusCode).toBe(500)
    expect(res.json()).toMatchObject({ error: { code: "media_record_failed" } })
    expect(JSON.stringify(res.json())).not.toContain(minted.asset_id)
    expect(db.used).toBe(0)
    expect(db.assets).toHaveLength(1)
    expect(db.assets[0]!.user_id).toBe("00000000-0000-4000-8000-0000000000bb")
  })

  describe("the web upload's types and sizes, per kind (decided 2026-12-18)", () => {
    const IMAGE_LIMIT = getSizeLimit("image")
    /**
     * A body no route can parse (proxy: no parser for its type; upload page: no
     * form in it): a lane that refuses before reading answers its own refusal,
     * one that read it would answer a parse error instead.
     */
    const unreadable = () => "x"
    const UNPARSED = "application/x-not-parsed"
    const handoffLink = async (kind: "image" | "audio" | "video" = "image") =>
      (await callTool(tools(), `request_${kind}_upload`, {})).structuredContent as { upload_page_url: string; asset_id: string; public_url: string }

    it("the tools take exactly the shared list: SVG refused, GIF and MKV taken", async () => {
      expect(tokenUploadTypes("image")).not.toContain("image/svg+xml")
      const svg = await callTool(tools(), "prepare_image_upload", { mime_type: "image/svg+xml" })
      expect(svg.isError).toBe(true)
      expect((await callTool(tools(), "prepare_image_upload", { mime_type: "image/gif" })).isError).toBeUndefined()
      const mkv = await callTool(tools(), "prepare_video_upload", { mime_type: "video/x-matroska" })
      expect(mkv.isError).toBeUndefined()
      expect((mkv.structuredContent as { public_url: string }).public_url).toMatch(/\.mkv$/)
    })

    it("proxy: an invalid or spent link is refused before the body is read", async () => {
      const forged = await app.inject({ method: "PUT", url: "/v1/upload-proxy/not.atoken", payload: unreadable(), headers: { "content-type": UNPARSED } })
      expect(forged.statusCode).toBe(403)
      const minted = await preparePng()
      expect((await put(minted.upload_url)).statusCode).toBe(200)
      const replay = await app.inject({ method: "PUT", url: pathOf(minted.upload_url), payload: unreadable(), headers: { "content-type": UNPARSED } })
      expect(replay.statusCode).toBe(409)
      expect(replay.json()).toMatchObject({ error: { code: "token_already_used" } })
    })

    it("proxy: a link minted for a type no upload takes is refused before the body, naming the accepted types", async () => {
      const key = `uploads/image/${USER}/22222222-2222-4222-8222-222222222222.svg`
      const token = signUploadToken({ userId: USER, key, mime: "image/svg+xml", exp: Date.now() + 60_000 })
      const res = await app.inject({ method: "PUT", url: `/v1/upload-proxy/${token}`, payload: unreadable(), headers: { "content-type": "image/svg+xml" } })
      expect(res.statusCode).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "unsupported_type" } })
      expect((res.json() as { error: { message: string } }).error.message).toContain("png, jpg, webp, gif, avif, heic or heif, up to 25 MB")
      expect(db.puts).toEqual([])
    })

    it("proxy: a declared length over the kind's limit is refused before the body; the link stays usable", async () => {
      const minted = await preparePng()
      const res = await app.inject({
        method: "PUT", url: pathOf(minted.upload_url), payload: unreadable(),
        // A declared length the body does not match: a lane that read it would refuse the mismatch (400) instead.
        headers: { "content-type": "image/png", "content-length": String(IMAGE_LIMIT + 1) },
      })
      expect(res.statusCode).toBe(413)
      expect(res.json()).toMatchObject({ error: { code: "file_too_large" } })
      expect(db.redis.size).toBe(0)
      expect((await put(minted.upload_url)).statusCode).toBe(200)
    })

    it("proxy: the bytes themselves are held to the kind's limit (no declared length); the link stays usable", async () => {
      const minted = await preparePng()
      const big = Buffer.alloc(IMAGE_LIMIT + 1, 1)
      const res = await app.inject({ method: "PUT", url: pathOf(minted.upload_url), payload: Readable.from([big]), headers: { "content-type": "image/png" } })
      expect(res.statusCode).toBe(413)
      expect(res.json()).toMatchObject({ error: { code: "file_too_large" } })
      expect(db.puts).toEqual([])
      expect(db.redis.size).toBe(0)
      expect((await put(minted.upload_url)).statusCode).toBe(200)
    })

    /**
     * A real server and a raw socket (inject cannot show what the server reads
     * or when it cuts a connection). The server records each request's socket,
     * so the test reads how many bytes it actually took in.
     */
    async function withServer(run: (port: number, sockets: Socket[]) => Promise<void>, opts: { pauseBeforeBodyMs?: number; preHandlerAnswers?: number; pauseBeforeHandlerMs?: number } = {}) {
      const served = Fastify({ logger: false, routerOptions: { maxParamLength: 2048 } })
      const sockets: Socket[] = []
      served.addHook("onRequest", async (req) => { sockets.push(req.raw.socket) })
      // A pause after the route's own onRequest (where the upload's hold opens) and before its body is read.
      const pause = opts.pauseBeforeBodyMs
      if (pause) served.addHook("preParsing", async () => { await new Promise((r) => setTimeout(r, pause)) })
      // A global hook that answers in the route's place after the body is read (an auth refusal).
      const answers = opts.preHandlerAnswers
      if (answers) served.addHook("preHandler", async (_req, reply) => reply.status(answers).send({ error: { code: "refused", message: "refused" } }))
      // A pause after the body is read whole and before the route's handler runs.
      const beforeHandler = opts.pauseBeforeHandlerMs
      if (beforeHandler) served.addHook("preHandler", async () => { await new Promise((r) => setTimeout(r, beforeHandler)) })
      await served.register(uploadProxyRoutes)
      await served.register(uploadHandoffRoutes)
      await served.listen({ port: 0, host: "127.0.0.1" })
      try {
        await run((served.server.address() as AddressInfo).port, sockets)
      } finally {
        await served.close()
      }
    }

    interface RawSend {
      method: "PUT" | "POST"
      path: string
      headers: Record<string, string>
      /** Bytes to send, chunked unless `contentLength` is set (then raw). */
      total: number
      contentLength?: number
      /** The body's first bytes (a form's head); the rest is filler. */
      head?: Buffer
      /** Stop sending once an answer arrives (a well-behaved sender), or keep on. */
      stopOnAnswer: boolean
      /** Between chunks, for a slow sender. */
      pauseMs?: number
      chunkBytes?: number
    }

    /** Send as told; resolve with what came back, how much was sent, how long it took and whether the server cut the connection. */
    function rawSend(port: number, sent: RawSend): Promise<{ status: number; headers: string; body: string; written: number; ms: number; cut: boolean }> {
      const o = asSent(sent)
      const started = Date.now()
      return new Promise((resolve) => {
        const socket = connect(port, "127.0.0.1")
        const chunked = o.contentLength === undefined
        const chunk = Buffer.alloc(o.chunkBytes ?? 256 * 1024, 1)
        let received = ""
        let written = 0
        let done = false
        let cut = false
        let ended = false
        const finish = () => {
          if (done) return
          done = true
          socket.destroy()
          const split = received.indexOf("\r\n\r\n")
          resolve({
            status: Number(received.slice(9, 12)) || 0,
            headers: split >= 0 ? received.slice(0, split).toLowerCase() : "",
            body: split >= 0 ? received.slice(split + 4) : "",
            written,
            ms: Date.now() - started,
            cut,
          })
        }
        socket.on("data", (d: Buffer) => { received += d.toString("latin1") })
        socket.on("error", () => { cut = true })
        socket.on("close", () => setTimeout(finish, 20))
        const head = [`${o.method} ${o.path} HTTP/1.1`, "Host: 127.0.0.1", ...Object.entries(o.headers).map(([k, v]) => `${k}: ${v}`)]
        head.push(chunked ? "Transfer-Encoding: chunked" : `Content-Length: ${o.contentLength}`)
        socket.write(`${head.join("\r\n")}\r\n\r\n`)
        const frame = (b: Buffer) => (chunked ? Buffer.concat([Buffer.from(`${b.length.toString(16)}\r\n`), b, Buffer.from("\r\n")]) : b)
        let headSent = !o.head
        const pump = () => {
          while (!done && !socket.destroyed && written < o.total && !(o.stopOnAnswer && received !== "")) {
            const piece = headSent ? chunk.subarray(0, Math.min(chunk.length, o.total - written)) : o.head!
            headSent = true
            written += piece.length
            const more = socket.write(frame(piece))
            if (o.pauseMs) { setTimeout(pump, o.pauseMs); return }
            if (!more) { socket.once("drain", pump); return }
          }
          if (!ended && written >= o.total) {
            ended = true
            if (chunked) socket.write("0\r\n\r\n")
          }
        }
        socket.on("connect", pump)
        // A sender that stopped on the answer waits here for the server to close.
        setTimeout(finish, REFUSAL_DRAIN_MS + 4_000)
      })
    }

    /** What the server may read in all: the kind's limit, the allowance, one read's worth beyond it and the request's own head. */
    const READ_BOUND = IMAGE_LIMIT + REFUSAL_DRAIN_BYTES + 512 * 1024

    it("proxy: a body slightly over the limit (no declared length) gets the 413 on a cleanly closed connection", async () => {
      const minted = await preparePng()
      await withServer(async (port, sockets) => {
        const total = IMAGE_LIMIT + 200 * 1024
        const r = await rawSend(port, { method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" }, total, stopOnAnswer: false })
        expect(r.status).toBe(413)
        expect(r.headers).toContain("connection: close")
        expect(JSON.parse(r.body)).toMatchObject({ error: { code: "file_too_large" } })
        expect(r.written).toBe(total)
        // Within the allowance: the rest was read and the connection closed cleanly, not reset.
        expect(sockets[0]!.bytesRead).toBeGreaterThanOrEqual(total)
        expect(r.cut).toBe(false)
      })
      expect(db.puts).toEqual([])
      expect(db.reserveCalls).toBe(0)
      expect(db.redis.size).toBe(0)
    }, scaledTimeout(20_000))

    it("proxy: a declared length over the limit is answered at once; a sender that stops on it receives the 413", async () => {
      const minted = await preparePng()
      await withServer(async (port) => {
        const r = await rawSend(port, {
          method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" },
          contentLength: 3 * IMAGE_LIMIT, total: 3 * IMAGE_LIMIT, stopOnAnswer: true,
        })
        expect(r.status).toBe(413)
        expect(r.headers).toContain("connection: close")
        expect(JSON.parse(r.body)).toMatchObject({ error: { code: "file_too_large" } })
        expect(r.written).toBeLessThan(3 * IMAGE_LIMIT)
      })
    }, scaledTimeout(20_000))

    it("proxy: a sender that keeps streaming past the limit is cut once the allowance is read; the server stops reading", async () => {
      const minted = await preparePng()
      await withServer(async (port, sockets) => {
        const planned = IMAGE_LIMIT + 10 * REFUSAL_DRAIN_BYTES
        const r = await rawSend(port, { method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" }, total: planned, stopOnAnswer: false })
        expect(r.written).toBeLessThan(planned)
        expect(r.ms).toBeLessThan(REFUSAL_DRAIN_MS)
        expect(sockets[0]!.bytesRead).toBeLessThan(READ_BOUND)
      })
    }, scaledTimeout(20_000))

    it("proxy: a sender trickling under the byte allowance after a refusal is cut when the allowance's time runs out", async () => {
      const minted = await preparePng()
      await withServer(async (port, sockets) => {
        const r = await rawSend(port, {
          method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" },
          contentLength: 3 * IMAGE_LIMIT, total: 3 * IMAGE_LIMIT, stopOnAnswer: false, pauseMs: 100, chunkBytes: 1024,
        })
        expect(r.status).toBe(413)
        expect(r.ms).toBeGreaterThanOrEqual(REFUSAL_DRAIN_MS - 500)
        expect(r.ms).toBeLessThan(REFUSAL_DRAIN_MS + 2_000)
        expect(sockets[0]!.bytesRead).toBeLessThan(REFUSAL_DRAIN_BYTES)
      })
    }, scaledTimeout(30_000))

    it("upload page: a form that keeps streaming past its file's limit is cut once the allowance is read", async () => {
      const minted = await handoffLink()
      const boundary = "----bounded"
      const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`)
      await withServer(async (port, sockets) => {
        const planned = IMAGE_LIMIT + 10 * REFUSAL_DRAIN_BYTES
        const r = await rawSend(port, {
          method: "POST", path: pathOf(minted.upload_page_url), headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
          head, total: planned, stopOnAnswer: false,
        })
        expect(r.status).toBe(413)
        expect(r.written).toBeLessThan(planned)
        expect(sockets[0]!.bytesRead).toBeLessThan(READ_BOUND)
      })
      expect(db.puts).toEqual([])
      expect(db.reserveCalls).toBe(0)
    }, scaledTimeout(20_000))

    it("upload page: an invalid or spent link is refused before the form is read", async () => {
      const forged = await app.inject({ method: "POST", url: "/v1/upload-page/not.atoken", payload: unreadable(), headers: { "content-type": "multipart/form-data; boundary=x" } })
      expect(forged.statusCode).toBe(403)
      const minted = await handoffLink()
      expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.png", "image/png") })).statusCode).toBe(200)
      const replay = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), payload: unreadable(), headers: { "content-type": "multipart/form-data; boundary=x" } })
      expect(replay.statusCode).toBe(409)
      expect(replay.json()).toMatchObject({ error: { code: "token_already_used" } })
    })

    it("upload page: an SVG is refused with the accepted types, and the link stays usable", async () => {
      const minted = await handoffLink()
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')
      const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(svg, "logo.svg", "image/svg+xml") })
      expect(res.statusCode).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "unsupported_type" } })
      expect((res.json() as { error: { message: string } }).error.message).toContain("An image upload takes png")
      expect(db.puts).toEqual([])
      const ok = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.png", "image/png") })
      expect(ok.statusCode).toBe(200)
    })

    it("upload page: another kind's file is wrong_kind", async () => {
      const minted = await handoffLink()
      const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.mp3", "audio/mpeg") })
      expect(res.statusCode).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "wrong_kind" } })
    })

    it("upload page: a form over the kind's limit is refused from its length, before it is read", async () => {
      const minted = await handoffLink()
      const res = await app.inject({
        method: "POST", url: pathOf(minted.upload_page_url), payload: unreadable(),
        headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(IMAGE_LIMIT + 2048) },
      })
      expect(res.statusCode).toBe(413)
      expect(res.json()).toMatchObject({ error: { code: "file_too_large" } })
    })

    it("upload page: the file is read only up to its kind's limit (no declared length); the link stays usable", async () => {
      const minted = await handoffLink()
      const form = multipart(Buffer.alloc(IMAGE_LIMIT + 1, 1), "big.png", "image/png")
      const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), payload: Readable.from([form.payload]), headers: form.headers })
      expect(res.statusCode).toBe(413)
      expect(res.json()).toMatchObject({ error: { code: "file_too_large" } })
      expect(db.puts).toEqual([])
      const ok = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.png", "image/png") })
      expect(ok.statusCode).toBe(200)
    })

    it("upload page: an MKV is taken for video, by its type or by its name, and stored under the canonical type", async () => {
      const mkv = Buffer.from("1a45dfa39f4286810142f7810142f2810442f381084282886d6174726f736b61", "hex")
      for (const [mime, name] of [["video/x-matroska", "clip.mkv"], ["application/octet-stream", "clip.mkv"]] as const) {
        const minted = await handoffLink("video")
        const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(mkv, name, mime) })
        expect(res.statusCode).toBe(200)
        expect(res.json()).toMatchObject({ mime: "video/x-matroska", asset_id: minted.asset_id })
      }
    })

    it("upload page: a video sent again to its used link is answered back by its bytes, as sent (the digest is taken before any rewrite)", async () => {
      const mkv = Buffer.from("1a45dfa39f4286810142f7810142f2810442f381084282886d6174726f736b61", "hex")
      const minted = await handoffLink("video")
      expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(mkv, "clip.mkv", "video/x-matroska") })).statusCode).toBe(200)
      db.assets[0]!.restricted_at = null
      const again = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(mkv, "clip.mkv", "video/x-matroska") })
      expect(again.statusCode).toBe(200)
      expect(again.headers["idempotent-replayed"]).toBe("true")
      const twin = Buffer.from(mkv)
      twin[twin.length - 1] = twin[twin.length - 1]! ^ 0xff
      expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(twin, "clip.mkv", "video/x-matroska") })).statusCode).toBe(409)
      expect(db.assets).toHaveLength(1)
    })

    it("upload page: an alias is stored under the canonical type (image/jpg is image/jpeg)", async () => {
      const minted = await handoffLink()
      const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.jpg", "image/jpg") })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ mime: "image/jpeg" })
    })

    it("the upload page offers only the accepted types and checks the limit before sending", async () => {
      const minted = await handoffLink("video")
      const page = await app.inject({ method: "GET", url: pathOf(minted.upload_page_url) })
      expect(page.body).toContain(`accept="${tokenUploadAccept("video")}"`)
      expect(page.body).toContain(`var MAX_BYTES = ${getSizeLimit("video")};`)
      expect(page.body).toContain("A video upload takes mp4, webm, mov, avi or mkv, up to 500 MB.")
      const image = await app.inject({ method: "GET", url: pathOf((await handoffLink()).upload_page_url) })
      expect(image.body).not.toContain("svg")
      expect(image.body).toContain("up to 25 MB")
    })
    describe("one request per link, a bounded number per account, media bodies only, a one-file form", () => {
      const settled = () => new Promise((r) => setTimeout(r, 30))
      const linkOf = (url: string) => verifyUploadToken(tokenOf(url))!.jti!
      const noHolds = () => db.locks.size === 0 && [...db.inflight.values()].every((set) => set.size === 0)

      it("a successful upload gives its hold back", async () => {
        const minted = await preparePng()
        expect((await put(minted.upload_url)).statusCode).toBe(200)
        await settled()
        expect(noHolds()).toBe(true)
      })

      it("a refusal after the hold was taken gives it back", async () => {
        const minted = await preparePng()
        const big = Buffer.alloc(getSizeLimit("image") + 1, 1)
        const res = await app.inject({ method: "PUT", url: pathOf(minted.upload_url), payload: Readable.from([big]), headers: { "content-type": "image/png" } })
        expect(res.statusCode).toBe(413)
        await settled()
        expect(noHolds()).toBe(true)
      })

      it("a request aborted mid-body gives its hold back", async () => {
        const minted = await preparePng()
        await withServer(async (port) => {
          const socket = connect(port, "127.0.0.1")
          await new Promise<void>((resolve) => socket.on("connect", () => resolve()))
          socket.write(`PUT ${pathOf(minted.upload_url)} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: image/png\r\nContent-Length: 1000000\r\n\r\n`)
          socket.write(Buffer.alloc(1000, 1))
          await settled()
          expect(db.locks.size).toBe(1)
          socket.destroy()
          await settled()
          expect(noHolds()).toBe(true)
        })
        // The link was never used: the same link uploads.
        expect((await put(minted.upload_url)).statusCode).toBe(200)
      }, scaledTimeout(20_000))

      it("a request whose connection closes while its hold is being taken gives the hold back at once", async () => {
        const minted = await preparePng()
        db.takeDelayMs = 300
        await withServer(async (port) => {
          const socket = connect(port, "127.0.0.1")
          await new Promise<void>((resolve) => socket.on("connect", () => resolve()))
          socket.write(`PUT ${pathOf(minted.upload_url)} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: image/png\r\nContent-Length: 1000000\r\n\r\n`)
          await new Promise((r) => setTimeout(r, 50))
          socket.destroy()
          await new Promise((r) => setTimeout(r, 600))
        })
        expect(noHolds()).toBe(true)
        db.takeDelayMs = 0
        expect((await put(minted.upload_url)).statusCode).toBe(200)
      }, scaledTimeout(20_000))

      it("a second request while the first is still running is refused, and the first still completes", async () => {
        const minted = await preparePng()
        await withServer(async (port) => {
          const first = connect(port, "127.0.0.1")
          let firstAnswer = ""
          first.on("data", (d: Buffer) => { firstAnswer += d.toString("latin1") })
          await new Promise<void>((resolve) => first.on("connect", () => resolve()))
          first.write(`PUT ${pathOf(minted.upload_url)} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: image/png\r\nContent-Length: ${PNG.length}\r\n\r\n`)
          first.write(PNG.subarray(0, 4))
          await settled()
          const second = await rawSend(port, { method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" }, contentLength: PNG.length, total: PNG.length, stopOnAnswer: true })
          expect(second.status).toBe(409)
          expect(JSON.parse(second.body)).toMatchObject({ error: { code: "upload_in_progress" } })
          first.write(PNG.subarray(4))
          await new Promise((r) => setTimeout(r, 300))
          first.destroy()
          expect(firstAnswer).toMatch(/^HTTP\/1\.1 200/)
        })
        expect(db.assets).toHaveLength(1)
      }, scaledTimeout(20_000))

      it("a link being uploaded to refuses another request on both lanes, without using the link up", async () => {
        const minted = await preparePng()
        db.locks.set(inflightLinkKey(linkOf(minted.upload_url)), { member: "other", exp: Date.now() + 60_000 })
        const refused = await put(minted.upload_url)
        expect(refused.statusCode).toBe(409)
        expect(refused.json()).toMatchObject({ error: { code: "upload_in_progress" } })
        expect(db.redis.size).toBe(0)
        db.locks.clear()
        expect((await put(minted.upload_url)).statusCode).toBe(200)

        const page = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
        db.locks.set(inflightLinkKey(linkOf(page.upload_page_url)), { member: "other", exp: Date.now() + 60_000 })
        const pageRefused = await app.inject({ method: "POST", url: pathOf(page.upload_page_url), ...multipart(PNG, "a.png", "image/png") })
        expect(pageRefused.statusCode).toBe(409)
        expect(pageRefused.json()).toMatchObject({ error: { code: "upload_in_progress" } })
      })

      it(`an account with ${MAX_INFLIGHT_TOKEN_UPLOADS} uploads running is refused another; the link stays usable`, async () => {
        const minted = await preparePng()
        const running = new Map<string, number>()
        for (let i = 0; i < MAX_INFLIGHT_TOKEN_UPLOADS; i++) running.set(`running-${i}`, Date.now() + 60_000)
        db.inflight.set(inflightUploadsKey(USER), running)
        const refused = await put(minted.upload_url)
        expect(refused.statusCode).toBe(429)
        expect(refused.json()).toMatchObject({ error: { code: "too_many_uploads" } })
        running.delete("running-0")
        expect((await put(minted.upload_url)).statusCode).toBe(200)
      })

      it("an unavailable count refuses the upload (fails closed)", async () => {
        const minted = await preparePng()
        db.evalFails = true
        const res = await put(minted.upload_url)
        expect(res.statusCode).toBe(503)
        expect(res.json()).toMatchObject({ error: { code: "upload_unavailable" } })
        expect(db.puts).toEqual([])
      })

      it("a hold never given back expires on its own after the link's lifetime", async () => {
        const now = Date.now()
        const held = await takeInflightUpload(USER, "link-x", now)
        expect(held.taken).toBe(true)
        expect(await takeInflightUpload(USER, "link-x", now + INFLIGHT_UPLOAD_TTL_MS - 1)).toMatchObject({ taken: false, reason: "link_busy" })
        expect((await takeInflightUpload(USER, "link-x", now + INFLIGHT_UPLOAD_TTL_MS + 1)).taken).toBe(true)
      })

      it("proxy: a body that is not a media type is refused before any parser reads it", async () => {
        const minted = (await callTool(tools(), "prepare_video_upload", { mime_type: "video/mp4" })).structuredContent as { upload_url: string }
        db.quota = 10 * 1024 * 1024 * 1024
        await withServer(async (port, sockets) => {
          const r = await rawSend(port, { method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "application/json" }, total: 40 * 1024 * 1024, stopOnAnswer: false })
          expect(r.status).toBe(415)
          expect(JSON.parse(r.body)).toMatchObject({ error: { code: "unsupported_content_type" } })
          expect(sockets[0]!.bytesRead).toBeLessThan(REFUSAL_DRAIN_BYTES + 512 * 1024)
        })
        // Bytes with no type are taken.
        const ok = await app.inject({ method: "PUT", url: pathOf(minted.upload_url), payload: Buffer.from("not-really-a-video"), headers: { "content-type": "application/octet-stream" } })
        expect(ok.statusCode).toBe(200)
      }, scaledTimeout(20_000))

      it("upload page: a field before the file is refused at once, however large; the link stays usable", async () => {
        const minted = await handoffLink()
        const boundary = "----fields"
        const field = (name: string, value: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
        const many = Buffer.from(Array.from({ length: 50 }, (_, i) => field(`f${i}`, "x")).join("") + `--${boundary}--\r\n`)
        const res = await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), payload: many, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } })
        expect(res.statusCode).toBe(400)
        expect(res.json()).toMatchObject({ error: { code: "invalid_form" } })
        await withServer(async (port, sockets) => {
          const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="huge"\r\n\r\n`)
          const r = await rawSend(port, {
            method: "POST", path: pathOf(minted.upload_page_url), headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
            head, total: 40 * 1024 * 1024, stopOnAnswer: false,
          })
          expect(r.status).toBe(400)
          expect(sockets[0]!.bytesRead).toBeLessThan(REFUSAL_DRAIN_BYTES + 512 * 1024)
        })
        expect(db.redis.size).toBe(0)
        expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.png", "image/png") })).statusCode).toBe(200)
      }, scaledTimeout(20_000))

      it("a refusal written past onSend is still counted by the structured-failure telemetry", async () => {
        vi.mocked(observeStructuredFailure).mockClear()
        const minted = await preparePng()
        db.locks.set(inflightLinkKey(linkOf(minted.upload_url)), { member: "other", exp: Date.now() + 60_000 })
        await withServer(async (port) => {
          const r = await rawSend(port, { method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" }, contentLength: 1_000_000, total: 1_000_000, stopOnAnswer: true })
          expect(r.status).toBe(409)
        })
        expect(observeStructuredFailure).toHaveBeenCalledWith(expect.anything(), 409, { error: expect.objectContaining({ code: "upload_in_progress" }) })
      }, scaledTimeout(20_000))
    })

    describe("the upload buffer budget (lib/upload-buffer-budget.ts)", () => {
      const BUDGET = 4 * 1024 * 1024
      const settled = () => new Promise((r) => setTimeout(r, 30))
      const noHolds = () => db.locks.size === 0 && [...db.inflight.values()].every((set) => set.size === 0)
      /** Uploads of `caller` holding `bytes` of the budget; `release()` ends them. */
      function othersHold(bytes: number, caller = "someone-else") {
        const res = Object.assign(new EventEmitter(), { destroyed: false, closed: false })
        const req = { headers: {}, raw: Object.assign(new EventEmitter(), { destroyed: false }) } as unknown as FastifyRequest
        const opened = openUploadBufferHold("other", caller, req, { raw: res } as unknown as FastifyReply)
        if (!opened.ok || opened.hold.ensure(bytes)) throw new Error("could not hold")
        return { release: () => res.emit("close") }
      }
      beforeEach(() => setUploadBufferBudgetForTests(BUDGET))
      afterEach(() => {
        setUploadBufferBudgetForTests(undefined)
        expect(uploadBufferBytesInUse()).toBe(0)
      })

      it.each([
        ["proxy", "PUT"],
        ["upload page", "POST"],
      ] as const)("%s: spent budget is 503 with Retry-After mid-body, read no further; the link stays unused and its in-flight place is given back", async (lane, method) => {
        const minted = lane === "proxy" ? await preparePng() : await handoffLink()
        const path = pathOf(lane === "proxy" ? (minted as { upload_url: string }).upload_url : (minted as { upload_page_url: string }).upload_page_url)
        const boundary = "----budget"
        // Two other people hold all but 1.25 MB (one person's share is half the budget).
        const others = [othersHold(1.4 * 1024 * 1024, "x"), othersHold(BUDGET - 1.4 * 1024 * 1024 - 1.25 * 1024 * 1024, "y")]
        await withServer(async (port, sockets) => {
          const r = await rawSend(port, {
            method, path,
            headers: { "Content-Type": lane === "proxy" ? "image/png" : `multipart/form-data; boundary=${boundary}` },
            ...(lane === "proxy" ? {} : { head: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`) }),
            total: 20 * 1024 * 1024, stopOnAnswer: false,
          })
          expect(r.status).toBe(503)
          expect(r.headers).toContain("retry-after: 10")
          expect(JSON.parse(r.body)).toEqual({ error: { code: "uploads_busy", message: "The server is handling many uploads. Try again in a moment." } })
          expect(r.written).toBeLessThan(20 * 1024 * 1024)
          expect(sockets[0]!.bytesRead).toBeLessThan(1024 * 1024 + 256 * 1024 + REFUSAL_DRAIN_BYTES + 512 * 1024)
        })
        await settled()
        expect(noHolds()).toBe(true)
        expect(db.redis.size).toBe(0)
        expect(db.reserveCalls).toBe(0)
        expect(db.puts).toEqual([])
        for (const o of others) o.release()
        // The same link uploads once there is room.
        const retried = lane === "proxy"
          ? await put(path)
          : await app.inject({ method: "POST", url: path, ...multipart(PNG, "a.png", "image/png") })
        expect(retried.statusCode).toBe(200)
      }, scaledTimeout(20_000))

      it.each([
        ["proxy", "PUT"],
        ["upload page", "POST"],
      ] as const)("%s: the link's person past their share (other uploads of theirs running) gets 429; the link stays usable", async (lane, method) => {
        const minted = lane === "proxy" ? await preparePng() : await handoffLink()
        const path = pathOf(lane === "proxy" ? (minted as { upload_url: string }).upload_url : (minted as { upload_page_url: string }).upload_page_url)
        const boundary = "----budget"
        const theirs = othersHold(1.5 * 1024 * 1024, USER)
        await withServer(async (port) => {
          const r = await rawSend(port, {
            method, path,
            headers: { "Content-Type": lane === "proxy" ? "image/png" : `multipart/form-data; boundary=${boundary}` },
            ...(lane === "proxy" ? {} : { head: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`) }),
            total: 20 * 1024 * 1024, stopOnAnswer: false,
          })
          expect(r.status).toBe(429)
          expect(r.headers).toContain("retry-after: 10")
          expect(JSON.parse(r.body)).toEqual({ error: { code: "too_many_uploads_in_progress", message: "You have too many uploads in progress. Wait for one to finish and try again." } })
        })
        await settled()
        expect(noHolds()).toBe(true)
        expect(db.redis.size).toBe(0)
        theirs.release()
        const retried = lane === "proxy"
          ? await put(path)
          : await app.inject({ method: "POST", url: path, ...multipart(PNG, "a.png", "image/png") })
        expect(retried.statusCode).toBe(200)
      }, scaledTimeout(20_000))

      it.each([
        ["proxy", "PUT", 0],
        ["upload page", "POST", 0],
        ["proxy", "PUT", 1_500],
        ["upload page", "POST", 1_500],
      ] as const)("%s: a request that closes after its hold is opened, before its body is read, gives the hold back (paused %d ms before the body)", async (lane, method, pauseMs) => {
        const minted = lane === "proxy" ? await preparePng() : await handoffLink()
        const path = pathOf(lane === "proxy" ? (minted as { upload_url: string }).upload_url : (minted as { upload_page_url: string }).upload_page_url)
        const before = uploadBufferOpenHolds()
        await withServer(async (port) => {
          const socket = connect(port, "127.0.0.1")
          socket.on("error", () => undefined)
          await new Promise<void>((resolve) => socket.on("connect", () => resolve()))
          const type = lane === "proxy" ? "image/png" : "multipart/form-data; boundary=----never"
          const req = asSent({ method, path, headers: { "Content-Type": type } as Record<string, string> })
          const lines = Object.entries(req.headers ?? {}).map(([k, v]) => `${k}: ${v}\r\n`).join("")
          socket.write(`${method} ${req.path} HTTP/1.1\r\nHost: 127.0.0.1\r\n${lines}Content-Length: 1000000\r\n\r\n`)
          const opened = Date.now()
          while (uploadBufferOpenHolds() === before) {
            if (Date.now() - opened > 3_000) throw new Error("the hold was never opened")
            await new Promise((r) => setTimeout(r, 10))
          }
          socket.destroy()
          // Paused: given back by the close itself, well before the request would read (or fail to read) its body.
          // Not paused: given back when the route's failed read of the body ends its work.
          const closed = Date.now()
          while (uploadBufferOpenHolds() !== before) {
            if (Date.now() - closed > (pauseMs ? 500 : 3_000)) throw new Error("the hold was not given back when the request closed")
            await new Promise((r) => setTimeout(r, 10))
          }
          await new Promise((r) => setTimeout(r, pauseMs + 100))
          expect(uploadBufferOpenHolds()).toBe(before)
        }, { pauseBeforeBodyMs: pauseMs })
        await settled()
        expect(noHolds()).toBe(true)
        expect(db.redis.size).toBe(0)
      }, scaledTimeout(20_000))

      it.each([
        ["proxy", "PUT", 403],
        ["proxy", "PUT", 401],
        ["upload page", "POST", 403],
        ["upload page", "POST", 401],
      ] as const)("%s (%s): a hook that answers %i after the body was counted gives the hold and its bytes back", async (lane, method, status) => {
        const minted = lane === "proxy" ? await preparePng() : await handoffLink()
        const path = pathOf(lane === "proxy" ? (minted as { upload_url: string }).upload_url : (minted as { upload_page_url: string }).upload_page_url)
        const before = uploadBufferOpenHolds()
        const boundary = "----hook"
        const body = 300 * 1024
        await withServer(async (port) => {
          const r = await rawSend(port, {
            method, path,
            headers: { "Content-Type": lane === "proxy" ? "image/png" : `multipart/form-data; boundary=${boundary}` },
            ...(lane === "proxy" ? {} : { head: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`) }),
            contentLength: body, total: body, stopOnAnswer: false,
          })
          expect(r.status).toBe(status)
        }, { preHandlerAnswers: status })
        await settled()
        expect(uploadBufferBytesInUse()).toBe(0)
        expect(uploadBufferOpenHolds()).toBe(before)
        expect(db.redis.size).toBe(0)
      }, scaledTimeout(20_000))

      it.each([
        ["proxy", "PUT"],
        ["upload page", "POST"],
      ] as const)("%s: a request closed after its body was read whole and before the handler ran stores nothing and gives everything back", async (lane, method) => {
        const minted = lane === "proxy" ? await preparePng() : await handoffLink()
        const path = pathOf(lane === "proxy" ? (minted as { upload_url: string }).upload_url : (minted as { upload_page_url: string }).upload_page_url)
        const before = uploadBufferOpenHolds()
        const boundary = "----whole"
        const file = Buffer.concat([PNG, Buffer.alloc(200 * 1024, 1)])
        const body = lane === "proxy"
          ? file
          : Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), file, Buffer.from(`\r\n--${boundary}--\r\n`)])
        await withServer(async (port) => {
          const socket = connect(port, "127.0.0.1")
          socket.on("error", () => undefined)
          await new Promise<void>((resolve) => socket.on("connect", () => resolve()))
          const type = lane === "proxy" ? "image/png" : `multipart/form-data; boundary=${boundary}`
          socket.write(`${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${type}\r\nContent-Length: ${body.length}\r\n\r\n`)
          socket.write(body)
          // The whole body is in (the proxy route counts it as it is parsed) while the handler is held back.
          await new Promise((r) => setTimeout(r, 300))
          socket.destroy()
          // Past the pause: the handler has had its chance to run.
          await new Promise((r) => setTimeout(r, 1_200))
        }, { pauseBeforeHandlerMs: 600 })
        await settled()
        expect(uploadBufferBytesInUse()).toBe(0)
        expect(uploadBufferOpenHolds()).toBe(before)
        expect(noHolds()).toBe(true)
        if (lane === "proxy") {
          // Read eagerly, so the close is seen before the handler: nothing is processed or stored, the link stays unused.
          expect(db.puts).toEqual([])
          expect(db.reserveCalls).toBe(0)
          expect(db.assets).toEqual([])
          expect(db.redis.size).toBe(0)
        } else {
          // The page's form is read by the handler, so a close the server has not yet read is not seen before it:
          // the whole file did arrive and is stored, but only while its bytes are counted (no uncounted window).
          expect(db.countedAtPut.length).toBe(db.puts.length)
          for (const counted of db.countedAtPut) expect(counted).toBeGreaterThanOrEqual(file.length)
        }
      }, scaledTimeout(20_000))

      it("MCP uploads closed at random points (some with whole bodies) leave nothing counted and no hold open", async () => {
        setUploadBufferBudgetForTests(1024 * 1024 * 1024)
        db.quota = 10 * 1024 * 1024 * 1024
        const before = uploadBufferOpenHolds()
        const links = await Promise.all(Array.from({ length: 30 }, () => preparePng()))
        const pages = await Promise.all(Array.from({ length: 30 }, () => handoffLink()))
        const boundary = "----rand"
        let seed = 11
        const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
        await withServer(async (port) => {
          const sockets = Array.from({ length: 60 }, (_, i) => {
            const proxy = i % 2 === 0
            const path = pathOf(proxy ? links[i >> 1]!.upload_url : pages[i >> 1]!.upload_page_url)
            const file = Buffer.concat([PNG, Buffer.alloc(Math.floor(random() * 96 * 1024), 1)])
            const body = proxy
              ? file
              : Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), file, Buffer.from(`\r\n--${boundary}--\r\n`)])
            const sent = random() < 0.4 ? body : body.subarray(0, Math.floor(random() * body.length))
            const socket = connect(port, "127.0.0.1")
            socket.on("error", () => undefined)
            socket.on("connect", () => {
              const type = proxy ? "image/png" : `multipart/form-data; boundary=${boundary}`
              socket.write(`${proxy ? "PUT" : "POST"} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${type}\r\nContent-Length: ${body.length}\r\n\r\n`)
              socket.write(sent)
            })
            setTimeout(() => socket.destroy(), Math.floor(random() * 400))
            return socket
          })
          await new Promise((r) => setTimeout(r, 600))
          for (const socket of sockets) socket.destroy()
          const start = Date.now()
          while (uploadBufferBytesInUse() !== 0 || uploadBufferOpenHolds() !== before) {
            if (Date.now() - start > 10_000) throw new Error(`still counted: ${uploadBufferBytesInUse()} bytes, ${uploadBufferOpenHolds() - before} holds`)
            await new Promise((r) => setTimeout(r, 20))
          }
        })
        expect(db.countedAtPut.every((counted) => counted > 0)).toBe(true)
      }, scaledTimeout(40_000))

      it("200 MCP uploads (100 cut off mid-body, 100 answered by a hook) leave nothing counted and no hold open", async () => {
        setUploadBufferBudgetForTests(1024 * 1024 * 1024)
        db.quota = 10 * 1024 * 1024 * 1024
        const before = uploadBufferOpenHolds()
        const links = await Promise.all(Array.from({ length: 50 }, () => preparePng()))
        const pages = await Promise.all(Array.from({ length: 50 }, () => handoffLink()))
        const boundary = "----soak"
        const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`)
        for (const answers of [undefined, 403] as const) {
          await withServer(async (port) => {
            const sockets = Array.from({ length: 100 }, (_, i) => {
              const proxy = i % 2 === 0
              // One request per link (a link takes one upload at a time).
              const path = pathOf(proxy ? links[i >> 1]!.upload_url : pages[i >> 1]!.upload_page_url)
              const socket = connect(port, "127.0.0.1")
              socket.on("error", () => undefined)
              socket.on("connect", () => {
                const type = proxy ? "image/png" : `multipart/form-data; boundary=${boundary}`
                socket.write(`${proxy ? "PUT" : "POST"} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: ${type}\r\nContent-Length: 1000000\r\n\r\n`)
                if (!proxy) socket.write(head)
                socket.write(Buffer.alloc(48 * 1024 + (i % 4) * 8 * 1024, 1))
              })
              return socket
            })
            const opening = Date.now()
            // One account may have MAX_INFLIGHT_TOKEN_UPLOADS uploads arriving at once; the rest are refused before any hold.
            while (uploadBufferOpenHolds() - before < MAX_INFLIGHT_TOKEN_UPLOADS) {
              if (Date.now() - opening > 10_000) {
                for (const socket of sockets) socket.destroy()
                throw new Error(`only ${uploadBufferOpenHolds() - before} holds open`)
              }
              await new Promise((r) => setTimeout(r, 20))
            }
            await new Promise((r) => setTimeout(r, 300))
            for (const socket of sockets) socket.destroy()
            const start = Date.now()
            while (uploadBufferBytesInUse() !== 0 || uploadBufferOpenHolds() !== before) {
              if (Date.now() - start > 10_000) throw new Error(`still counted: ${uploadBufferBytesInUse()} bytes, ${uploadBufferOpenHolds() - before} holds`)
              await new Promise((r) => setTimeout(r, 20))
            }
          }, answers ? { preHandlerAnswers: answers } : {})
        }
        expect(uploadBufferBytesInUse()).toBe(0)
        expect(uploadBufferOpenHolds()).toBe(before)
      }, scaledTimeout(60_000))

      it("proxy: a declared length over one upload's share of the budget is refused 413 before the body, without taking an in-flight place", async () => {
        const minted = await preparePng()
        db.quota = 100 * BUDGET
        await withServer(async (port) => {
          const r = await rawSend(port, { method: "PUT", path: pathOf(minted.upload_url), headers: { "Content-Type": "image/png" }, contentLength: BUDGET / 2 + 1, total: BUDGET / 2 + 1, stopOnAnswer: true })
          expect(r.status).toBe(413)
          expect(r.headers).not.toContain("retry-after")
          expect(JSON.parse(r.body)).toMatchObject({ error: { code: "upload_exceeds_server_budget" } })
        })
        await settled()
        expect(noHolds()).toBe(true)
        expect(db.redis.size).toBe(0)
        expect((await put(pathOf(minted.upload_url))).statusCode).toBe(200)
      }, scaledTimeout(20_000))
    })
  })
})

/**
 * The deployment's direct upload limit (`UPLOAD_DIRECT_MAX_MB`, lib/upload-limits.ts)
 * lowers every MCP upload: the tool descriptions, the upload page and the
 * widget state the lowered figure and check it before sending, and both lanes
 * refuse a file over it, from its declared length before the body where one
 * is declared. Set to 1 MiB here, under every kind's own limit.
 */
describe("the upload page's link in the request log", () => {
  it("never logs the link's token: not from the send route's header (even at trace level), not from a link minted in the path form", async () => {
    const lines: string[] = []
    const stream = new Writable({ write(chunk, _enc, done) { lines.push(chunk.toString()); done() } })
    const app = Fastify({ logger: { level: "trace", stream, serializers: { req: requestLogSerializer }, redact: LOG_REDACT }, routerOptions: { maxParamLength: 2048 } })
    await app.register(uploadProxyRoutes)
    await app.register(uploadHandoffRoutes)
    await app.ready()
    sendsAsPage(app)
    try {
      const minted = (await callTool(tools(), "request_image_upload", {})).structuredContent as { upload_page_url: string }
      const token = tokenOf(minted.upload_page_url)
      expect((await app.inject({ method: "GET", url: pathOf(minted.upload_page_url) })).statusCode).toBe(200)
      expect((await app.inject({ method: "POST", url: pathOf(minted.upload_page_url), ...multipart(PNG, "a.png", "image/png") })).statusCode).toBe(200)
      await app.inject({ method: "GET", url: `/v1/upload-page/${token}` })
      await app.inject({ method: "POST", url: `/v1/upload-page/${token}`, ...multipart(PNG, "a.png", "image/png") })
      const text = lines.join("")
      expect(text).toContain("/v1/upload-page/send")
      // The multipart parser's trace line names the request's headers: the link's is censored there.
      expect(text).toContain('"x-upload-link":"[redacted]"')
      expect(text).not.toContain(token)
      expect(text).not.toContain(token.split(".")[1]!)
    } finally {
      await app.close()
    }
  })
})

describe("UPLOAD_DIRECT_MAX_MB lowers every MCP upload and what states it", () => {
  const CAP = 1024 * 1024
  let app: FastifyInstance
  let saved: number

  beforeAll(async () => {
    saved = config.UPLOAD_DIRECT_MAX_MB
    config.UPLOAD_DIRECT_MAX_MB = 1
    app = Fastify({ logger: false, routerOptions: { maxParamLength: 2048 } })
    await app.register(uploadProxyRoutes)
    await app.register(uploadHandoffRoutes)
    await app.ready()
    sendsAsPage(app)
  })
  afterAll(async () => {
    config.UPLOAD_DIRECT_MAX_MB = saved
    await app.close()
  })
  beforeEach(() => {
    db.assets.length = 0
    db.puts.length = 0
    db.redis.clear()
    db.used = 0
    db.quota = 100 * CAP
    db.locks.clear()
    db.inflight.clear()
  })

  const webm = (bytes: number) => Buffer.alloc(bytes, 3)

  it("every upload tool's description states the lowered limit, never the kind's own", async () => {
    const listed = await listTools(tools())
    const uploadTools = listed.filter((t) => /^(prepare|request)_(image|audio|video)_upload$|^upload_(image|audio|video)_widget$/.test(t.name))
    expect(uploadTools.length).toBe(9)
    for (const tool of uploadTools) {
      expect(tool.description, tool.name).toContain("up to 1 MB.")
      expect(tool.description, tool.name).not.toMatch(/up to (25|50|500) MB/)
    }
  })

  it("the widget and the upload page check and state the lowered limit before sending", async () => {
    const widget = buildUploadWidget("video")
    expect(widget).toContain(`var MAX_BYTES = ${CAP};`)
    expect(widget).toContain(`var LIMIT_TEXT = "1 MB";`)
    const minted = (await callTool(tools(), "request_video_upload", {})).structuredContent as { upload_page_url: string }
    const page = await app.inject({ method: "GET", url: pathOf(minted.upload_page_url) })
    expect(page.body).toContain(`var MAX_BYTES = ${CAP};`)
    expect(page.body).toContain("A video upload takes mp4, webm, mov, avi or mkv, up to 1 MB.")
  })

  it("proxy: a video of exactly the limit is taken; one byte more is refused 413 file_too_large naming it", async () => {
    const prepare = async () =>
      (await callTool(tools(), "prepare_video_upload", { mime_type: "video/webm" })).structuredContent as { upload_url: string }
    const over = await app.inject({ method: "PUT", url: pathOf((await prepare()).upload_url), payload: webm(CAP + 1), headers: { "content-type": "video/webm" } })
    expect(over.statusCode).toBe(413)
    expect(over.json()).toMatchObject({ error: { code: "file_too_large", message: expect.stringContaining("up to 1 MB.") } })
    expect(db.puts).toEqual([])
    const ok = await app.inject({ method: "PUT", url: pathOf((await prepare()).upload_url), payload: webm(CAP), headers: { "content-type": "video/webm" } })
    expect(ok.statusCode).toBe(200)
    expect(db.assets).toHaveLength(1)
  })

  it("upload page: a video of exactly the limit is taken; a form declaring more is refused before its body", async () => {
    const link = async () => ((await callTool(tools(), "request_video_upload", {})).structuredContent as { upload_page_url: string }).upload_page_url
    const form = multipart(webm(CAP), "clip.webm", "video/webm")
    const declaredOver = await app.inject({
      method: "POST", url: pathOf(await link()), payload: "x",
      // A declared length the body does not match: a lane that read it would answer a parse error instead.
      headers: { ...form.headers, "content-length": String(CAP + 64 * 1024) },
    })
    expect(declaredOver.statusCode).toBe(413)
    expect(declaredOver.json()).toMatchObject({ error: { code: "file_too_large", message: expect.stringContaining("up to 1 MB.") } })
    expect(db.puts).toEqual([])
    const ok = await app.inject({ method: "POST", url: pathOf(await link()), ...form })
    expect(ok.statusCode).toBe(200)
    expect(db.assets).toHaveLength(1)
  })
})
