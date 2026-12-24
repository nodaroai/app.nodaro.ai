/**
 * The large-upload lane (/v1/uploads/large/*): what each route answers and in
 * what order it checks, with storage, the probe, Redis and the database
 * replaced. The presigning itself is real in lib/__tests__/large-upload-storage.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { Writable } from "node:stream"

const store = vi.hoisted(() => ({
  parts: [] as Array<{ partNumber: number; etag: string; sizeBytes: number }>,
  objectSize: 0 as number | undefined,
  /** The stored object's first bytes, for the index read. */
  head: Buffer.alloc(0) as Buffer,
  redis: new Map<string, string>(),
  /** The open-upload slots, by object key (the slots module has its own tests). */
  slots: new Set<string>(),
  slotAnswer: "taken" as "taken" | "too_many_open" | "rate_limited" | "down",
  /** Multipart uploads opened (each gets its own id). */
  uploads: 0,
  /** Upload ids whose parts were joined: storage no longer knows them as multipart uploads. */
  joined: new Set<string>(),
  /** No object at the key (HEAD answers NotFound). */
  objectGone: false,
  /** Redis expiries (ms epoch) by key. */
  expiry: new Map<string, number>(),
  /** Objects written through the upload funnel's put. */
  puts: [] as string[],
  /** The object tag each opened upload was created with, by upload id (written into the joined object's metadata). */
  tags: new Map<string, string | undefined>(),
  /** The tag of the object at the key: the last upload joined; `objectTag` set by a test overrides it (null: none). */
  joinedTag: undefined as string | undefined,
  objectTag: undefined as string | null | undefined,
  /** Upload ids aborted: storage no longer knows them, and a part sent or a join asked after fails. */
  aborted: new Set<string>(),
  /** Objects a test places at their own keys (null: deleted), apart from the one modelled above. */
  objects: new Map<string, { sizeBytes: number; tag: string | null } | null>(),
}))

/** The claim's scripts, filled in from lib/large-upload-claim.ts once it is imported. */
const claimScripts = vi.hoisted(() => ({ renew: "", settle: "", release: "", shorten: "", adopt: "", take: "" }))

/** The `assets` table, as the funnel reads and writes it. */
const db = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  /** The next insert answers this error (and, with `writesAnyway`, still writes the row: a lost answer). */
  insertError: null as null | { code?: string; message: string },
  writesAnyway: false,
  /** The next insert throws (an unexpected failure), or never answers (a process that died there). */
  insertThrows: false,
  insertHangs: false,
  /** The next update answers an error (it may still have landed). */
  updateError: false,
  /** The next insert waits for this before it answers (a run stalled at its record). */
  insertGate: null as Promise<void> | null,
  /** The storage ledger (migration 983), as the database keeps it. */
  ledger: new Map<string, { user: string; bytes: number; state: "reserved" | "recorded" | "refunded" | "releasing"; upload?: string; key?: string; tag?: string | null; at?: number }>(),
  /** Migration 988's functions are not in the database yet (983's are). */
  releaseMissing: false,
  /** The release's begin answers an error. */
  releaseError: false,
  /** The daily cleanup's claim hands out every unfinished file with a key (age is the database's to judge). */
  claimAll: false,
  /** The next reserve is counted, then its answer is lost (an error). */
  reserveLosesAnswer: false,
  /** The next by-id read answers an error (a number: that many reads in a row). */
  lookupError: false as boolean | number,
  updates: [] as Array<Record<string, unknown>>,
}))

vi.mock("../../lib/large-upload-slots.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/large-upload-slots.js")>()),
  claimLargeUploadSlot: vi.fn(async (_user: string, key: string) => {
    if (store.slotAnswer === "down") throw new Error("redis down")
    if (store.slotAnswer === "taken") store.slots.add(key)
    return store.slotAnswer
  }),
  releaseLargeUploadSlot: vi.fn(async (_user: string, key: string) => {
    store.slots.delete(key)
  }),
}))

vi.mock("../../lib/large-upload-storage.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/large-upload-storage.js")>()
  return {
    ...actual,
    createLargeUpload: vi.fn(async (_key: string, _mime: string, tag?: string) => {
      actual.assertLargeUploadLaneOpen()
      store.uploads += 1
      store.tags.set(`upload-${store.uploads}`, tag)
      return `upload-${store.uploads}`
    }),
    presignLargeUploadParts: vi.fn(async (_key: string, _id: string, size: number, partSize: number, only?: readonly number[]) => {
      actual.assertLargeUploadLaneOpen()
      const numbers = only ?? Array.from({ length: actual.largeUploadPartCount(size, partSize) }, (_, i) => i + 1)
      return numbers.map((n) => `https://store.test/part/${n}`)
    }),
    listLargeUploadParts: vi.fn(async (_key: string, uploadId: string) => {
      if (store.joined.has(uploadId) || store.aborted.has(uploadId)) throw Object.assign(new Error("gone"), { name: "NoSuchUpload" })
      return store.parts
    }),
    completeLargeUpload: vi.fn(async (_key: string, uploadId: string) => {
      actual.assertLargeUploadLaneOpen()
      // As storage answers: an aborted upload cannot be joined.
      if (store.aborted.has(uploadId)) throw Object.assign(new Error("gone"), { name: "NoSuchUpload" })
      store.joined.add(uploadId)
      store.joinedTag = store.tags.get(uploadId)
      store.objectGone = false
    }),
    largeUploadObjectSize: vi.fn(async () => {
      if (store.objectGone) throw Object.assign(new Error("not found"), { name: "NotFound" })
      return store.objectSize
    }),
    largeUploadObjectFacts: vi.fn(async (key: string) => {
      if (store.objects.has(key)) {
        const own = store.objects.get(key)
        if (!own) throw Object.assign(new Error("not found"), { name: "NotFound" })
        return own
      }
      if (store.objectGone) throw Object.assign(new Error("not found"), { name: "NotFound" })
      // A test that marks an upload joined by hand: the object carries that upload's tag.
      const handJoined = [...store.joined].reverse().find((id) => store.tags.has(id))
      const tag = store.objectTag !== undefined ? store.objectTag : (store.joinedTag ?? (handJoined ? store.tags.get(handJoined) : undefined) ?? null)
      return { sizeBytes: store.objectSize, tag }
    }),
    presignLargeUploadRead: vi.fn(async () => "https://store.test/read"),
    readLargeUploadRange: vi.fn(async (_key: string, start: number, length: number) => store.head.subarray(start, start + length)),
    // As storage answers: an upload whose parts were joined is no longer a multipart upload.
    abortLargeUpload: vi.fn(async (_key: string, uploadId: string) => {
      if (store.joined.has(uploadId)) throw Object.assign(new Error("gone"), { name: "NoSuchUpload" })
      store.aborted.add(uploadId)
    }),
  }
})
vi.mock("../../lib/large-upload-media.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/large-upload-media.js")>()),
  readStoredMedia: vi.fn(),
  storedVideoPoster: vi.fn(async () => Buffer.from("png")),
}))
vi.mock("../../lib/storage.js", () => ({
  r2Url: (key: string) => `https://cdn.test/${key}`,
  s3: { send: vi.fn() },
  withObjectAcl: <T>(x: T) => x,
}))
vi.mock("../../lib/upload-media.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/upload-media.js")>()),
  putUploadObject: vi.fn(async (_b: Buffer, key: string) => {
    store.puts.push(key)
    return `https://cdn.test/${key}`
  }),
}))
// As storage does: the deleted object is gone (posters are separate objects the store does not model).
vi.mock("../../lib/storage-delete.js", () => ({
  deleteKeyRecordingFailure: vi.fn(async (key: string) => {
    if (store.objects.has(key)) store.objects.set(key, null)
    else if (!key.endsWith("_thumb.png") && !key.endsWith(".png")) store.objectGone = true
  }),
}))
vi.mock("../../lib/queue.js", () => {
  /** The value at `key`, dropping it once its expiry has passed. */
  const read = (key: string) => {
    const exp = store.expiry.get(key)
    if (exp !== undefined && exp <= Date.now()) {
      store.redis.delete(key)
      store.expiry.delete(key)
    }
    return store.redis.get(key) ?? null
  }
  const write = (key: string, value: string, ttlMs?: number) => {
    store.redis.set(key, value)
    if (ttlMs !== undefined) store.expiry.set(key, Date.now() + ttlMs)
    else store.expiry.delete(key)
  }
  return {
    redis: {
      set: vi.fn(async (key: string, value: string, ...args: unknown[]) => {
        if (args.includes("NX") && read(key) !== null) return null
        const px = args.indexOf("PX")
        const ex = args.indexOf("EX")
        write(key, value, px >= 0 ? Number(args[px + 1]) : ex >= 0 ? Number(args[ex + 1]) * 1000 : undefined)
        return "OK"
      }),
      get: vi.fn(async (key: string) => read(key)),
      pttl: vi.fn(async (key: string) => {
        if (read(key) === null) return -2
        const exp = store.expiry.get(key)
        return exp === undefined ? -1 : exp - Date.now()
      }),
      del: vi.fn(async (key: string) => (store.redis.delete(key) ? 1 : 0)),
      // The claim's compare-then-act scripts (lib/large-upload-claim.ts), told apart by the module's own constants.
      eval: vi.fn(async (script: string, _n: number, key: string, owner: string, ...argv: string[]) => {
        const held = read(key)
        if (script === claimScripts.shorten) {
          const exp = store.expiry.get(key)
          const ttl = exp === undefined ? -1 : exp - Date.now()
          if (held !== owner || !(ttl === -1 || ttl > Number(argv[0]))) return 0
          store.expiry.set(key, Date.now() + Number(argv[0]))
          return 1
        }
        if (script === claimScripts.adopt) {
          if (held === null) return 0
          write(key, owner, Number(argv[0]))
          return 1
        }
        if (held !== owner) return 0
        if (script === claimScripts.take) store.redis.delete(key)
        else if (script === claimScripts.renew) store.expiry.set(key, Date.now() + Number(argv[0]))
        else if (script === claimScripts.settle) write(key, argv[0]!, Number(argv[1]))
        else if (script === claimScripts.release) store.redis.delete(key)
        else throw new Error("unknown script")
        return 1
      }),
    },
  }
})
const insertSpy = vi.hoisted(() => vi.fn())
vi.mock("../../lib/supabase.js", () => {
  const matches = (filters: Record<string, unknown>) =>
    [...db.rows.values()].find((r) => Object.entries(filters).every(([c, v]) => r[c] === v))
  return {
    supabase: {
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        const fv = await import("../../utils/file-validation.js")
        const id = String(args.p_asset_id)
        const user = String(args.p_user_id)
        const row = db.ledger.get(id)
        if (name === "reserve_upload_storage_for") {
          if (db.releaseMissing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
          // Migration 988: a row another upload left, with no Media row, is taken over.
          const upload = String(args.p_upload_id)
          const bytes = Number(args.p_bytes)
          if (row) {
            // A recorded row whose Media row was since deleted is taken over like a returned one (below).
            if ((row.state === "recorded" && db.rows.has(id)) || row.state === "releasing") return { data: row.state, error: null }
            // Recorded, its Media row gone, and another Media row still names its object or the key this upload
            // would join at: never taken over (a join would write over that file).
            const joinKey = String(args.p_object_key)
            if (row.state === "recorded" && [...db.rows.values()].some((r) => r.r2_key === joinKey || (row.key !== undefined && r.r2_key === row.key))) {
              return { data: "taken", error: null }
            }
            if (row.state !== "recorded" && (row.upload === undefined || row.upload === upload || db.rows.has(id))) return { data: row.state === "reserved" ? "held" : row.state, error: null }
            // Another upload's reservation that still holds its bytes is never taken over.
            if (row.state === "reserved") return { data: "busy", error: null }
            // Taken over only while no other Media row names the object this upload would join at.
            if ([...db.rows.values()].some((r) => r.r2_key === joinKey)) return { data: "taken", error: null }
            if (!(await fv.reserveStorageIfWithinLimit(user, bytes))) return { data: "refused", error: null }
            db.ledger.set(id, { user, bytes, state: "reserved", upload, key: String(args.p_object_key), tag: (args.p_object_tag as string | null) ?? null, at: Date.now() })
            return { data: "reserved", error: null }
          }
          if (db.rows.has(id)) return { data: "recorded", error: null }
          // No row (none yet, or one the stale cleanup removed): another Media row naming the join key is never
          // written over.
          if ([...db.rows.values()].some((r) => r.r2_key === String(args.p_object_key))) return { data: "taken", error: null }
          if (!(await fv.reserveStorageIfWithinLimit(user, bytes))) return { data: "refused", error: null }
          db.ledger.set(id, { user, bytes, state: "reserved", upload, key: String(args.p_object_key), tag: (args.p_object_tag as string | null) ?? null, at: Date.now() })
          if (db.reserveLosesAnswer) {
            db.reserveLosesAnswer = false
            return { data: null, error: { code: "40P01", message: "deadlock detected" } }
          }
          return { data: "reserved", error: null }
        }
        if (name === "begin_upload_storage_release") {
          if (db.releaseMissing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
          if (db.releaseError) return { data: null, error: { message: "begin failed" } }
          const key = String(args.p_object_key)
          if (db.rows.has(id) || [...db.rows.values()].some((r) => r.r2_key === key)) return { data: "recorded", error: null }
          if (!row) return { data: "none", error: null }
          // Bound to the upload that left the file: another upload's row is never touched.
          if (row.upload !== undefined && row.upload !== String(args.p_upload_id)) return { data: "other", error: null }
          if (row.state === "reserved") {
            row.state = "releasing"
            row.upload ??= String(args.p_upload_id)
            row.key ??= key
          }
          return { data: row.state, error: null }
        }
        if (name === "finish_upload_storage_release") {
          if (db.releaseMissing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
          if (!row || row.state !== "releasing" || db.rows.has(id)) return { data: false, error: null }
          if ((row.upload ?? null) !== (args.p_upload_id ?? null)) return { data: false, error: null }
          row.state = "refunded"
          await fv.refundStorage(user, row.bytes)
          return { data: true, error: null }
        }
        if (name === "reopen_upload_reservation") {
          if (db.releaseMissing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
          if (db.rows.has(id)) return { data: "recorded", error: null }
          if (!row) return { data: "none", error: null }
          if (row.state === "refunded" && row.upload !== undefined && row.upload === String(args.p_upload_id)) {
            db.ledger.delete(id)
            return { data: "reopened", error: null }
          }
          return { data: row.state, error: null }
        }
        if (name === "claim_unfinished_upload_reservations") {
          if (db.releaseMissing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
          const out = [...db.ledger.entries()].filter(([, r]) => r.key !== undefined && (r.state === "releasing" || r.state === "reserved") && db.claimAll)
          for (const [, r] of out) r.state = "releasing"
          return {
            data: out.map(([assetId, r]) => ({ asset_id: assetId, user_id: r.user, object_key: r.key, upload_id: r.upload ?? null, bytes: r.bytes, object_tag: r.tag ?? null })),
            error: null,
          }
        }
        if (name === "reserve_upload_storage") {
          // Migration 988: a named row still holding its bytes, or any row being released, answers busy.
          if (row) {
            if (!db.releaseMissing && (row.state === "releasing" || (row.state === "reserved" && row.upload !== undefined))) return { data: "busy", error: null }
            return { data: row.state === "reserved" ? "held" : row.state === "releasing" ? "refunded" : row.state, error: null }
          }
          if (db.rows.has(id)) return { data: "recorded", error: null }
          const bytes = Number(args.p_bytes)
          if (!(await fv.reserveStorageIfWithinLimit(user, bytes))) return { data: "refused", error: null }
          db.ledger.set(id, { user, bytes, state: "reserved" })
          if (db.reserveLosesAnswer) {
            db.reserveLosesAnswer = false
            return { data: null, error: { code: "40P01", message: "deadlock detected" } }
          }
          return { data: "reserved", error: null }
        }
        if (name === "refund_upload_storage_for") {
          if (db.releaseMissing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
          // Bound to the upload giving its bytes back: another upload's reservation under the id is never returned.
          if (!row || row.user !== user || row.state !== "reserved" || db.rows.has(id)) return { data: false, error: null }
          if (row.upload !== undefined && row.upload !== String(args.p_upload_id)) return { data: false, error: null }
          row.state = "refunded"
          row.upload ??= String(args.p_upload_id)
          await fv.refundStorage(user, row.bytes)
          return { data: true, error: null }
        }
        if (name === "refund_upload_storage") {
          // Migration 988: 983's refund gives back only a row no upload named.
          if (!row || row.user !== user || row.state !== "reserved" || db.rows.has(id) || (row.upload !== undefined && !db.releaseMissing)) return { data: false, error: null }
          row.state = "refunded"
          await fv.refundStorage(user, row.bytes)
          return { data: true, error: null }
        }
        if (name === "return_stale_upload_reservations") return { data: 7, error: null }
        return { data: null, error: { message: `no such function ${name}` } }
      }),
      from: vi.fn((table: string) => table === "upload_storage_reservations" ? {
        // Migration 988's ledger rows, as the release reads them.
        select: () => {
          const filters: Record<string, unknown> = {}
          const chain = {
            eq: (c: string, v: unknown) => {
              filters[c] = v
              return chain
            },
            maybeSingle: async () => {
              const row = db.ledger.get(String(filters.asset_id))
              if (!row || row.user !== filters.user_id) return { data: null, error: null }
              if (db.releaseMissing) return { data: null, error: { code: "42703", message: "column upload_storage_reservations.upload_id does not exist" } }
              // A row a test wrote by hand is long-standing (reserved before any upload the test starts).
              const createdAt = new Date(row.at ?? 0).toISOString()
              return { data: { state: row.state, upload_id: row.upload ?? null, object_key: row.key ?? null, bytes: row.bytes, object_tag: row.tag ?? null, created_at: createdAt }, error: null }
            },
          }
          return chain
        },
      } : {
        insert: (row: Record<string, unknown>) => {
          insertSpy(row)
          if (db.insertThrows) {
            db.insertThrows = false
            throw new Error("client exploded")
          }
          return {
            select: () => ({
              single: async () => {
                if (db.insertHangs) {
                  db.insertHangs = false
                  return new Promise(() => undefined)
                }
                const gate = db.insertGate
                if (gate) {
                  db.insertGate = null
                  await gate
                }
                // The insert trigger (migration 988): an insert that names its upload is recorded only under that
                // upload's own reservation; the name is taken off the stored row.
                const meta = (row.metadata ?? null) as Record<string, unknown> | null
                const named = meta && typeof meta.upload_reservation === "string" ? meta.upload_reservation : undefined
                if (named !== undefined) {
                  const { upload_reservation: _named, ...kept } = meta!
                  row = { ...row, metadata: kept }
                  const own = db.ledger.get(String(row.id))
                  const notReserved = { data: null, error: { code: "P0001", message: "no upload storage is reserved under this id for this upload" } }
                  if (!own) return notReserved
                  // A row written by 983's reserve names no upload: decided as before.
                  if (own.state === "recorded" && own.upload !== undefined && (own.upload !== named || !db.rows.has(String(row.id)))) return notReserved
                  if (own.state === "reserved" && own.upload !== undefined && own.upload !== named) return { data: null, error: { code: "P0001", message: "the upload storage reserved under this id is another upload's" } }
                } else {
                  // An insert that names no upload is refused under a named upload's reservation.
                  const own = db.ledger.get(String(row.id))
                  if (own?.state === "reserved" && own.upload !== undefined) return { data: null, error: { code: "P0001", message: "the upload storage reserved under this id is another upload's" } }
                }
                if (db.rows.has(String(row.id))) return { data: null, error: { code: "23505", message: "duplicate key" } }
                // The insert trigger (migration 983): a returned reservation refuses the row; a written row takes it over.
                const held = db.ledger.get(String(row.id))
                if (held?.state === "refunded" || held?.state === "releasing") return { data: null, error: { code: "P0001", message: "upload storage was given back" } }
                // Migration 988: a reservation an upload made under its name holds only that upload's file.
                if (held?.state === "reserved" && held.upload !== undefined && ((held.key !== undefined && row.r2_key !== held.key) || (row.size_bytes != null && row.size_bytes !== held.bytes))) {
                  return { data: null, error: { code: "P0001", message: "the upload storage reserved under this id is for another file" } }
                }
                const taken = () => {
                  if (held?.state === "reserved") held.state = "recorded"
                }
                const error = db.insertError
                if (error) {
                  db.insertError = null
                  if (db.writesAnyway) {
                    db.rows.set(String(row.id), { restricted_at: null, ...row })
                    taken()
                  }
                  return { data: null, error }
                }
                db.rows.set(String(row.id), { restricted_at: null, ...row })
                taken()
                return { data: { id: row.id }, error: null }
              },
            }),
          }
        },
        select: () => {
          const filters: Record<string, unknown> = {}
          const chain = {
            eq: (c: string, v: unknown) => {
              filters[c] = v
              return chain
            },
            limit: () => chain,
            maybeSingle: async () => {
              if (db.lookupError) {
                db.lookupError = typeof db.lookupError === "number" && db.lookupError > 1 ? db.lookupError - 1 : false
                return { data: null, error: { message: "read failed" } }
              }
              return { data: matches(filters) ?? null, error: null }
            },
          }
          return chain
        },
        update: (patch: Record<string, unknown>) => {
          const filters: Record<string, unknown> = {}
          const chain = {
            eq: (c: string, v: unknown) => {
              filters[c] = v
              return chain
            },
            then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
              const row = matches(filters)
              if (row) Object.assign(row, patch)
              db.updates.push(patch)
              const error = db.updateError ? { message: "connection reset" } : null
              db.updateError = false
              return Promise.resolve({ error }).then(resolve, reject)
            },
          }
          return chain
        },
      }),
    },
  }
})
vi.mock("../../utils/file-validation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/file-validation.js")>()),
  reserveStorageIfWithinLimit: vi.fn(async () => true),
  checkStorageQuota: vi.fn(async () => ({ allowed: true })),
  refundStorage: vi.fn(async () => undefined),
}))

import { largeUploadRoutes } from "../large-upload.js"
import { uploadLinkLargeRoutes } from "../upload-link-large.js"
import { takeOverLinkFromLargeUpload } from "../upload-link-takeover.js"
import { releaseUploadToken, signUploadToken, verifyUploadToken as verifyLinkToken } from "../upload-proxy.js"
import { config } from "../../lib/config.js"
/** Where storage is not counted per file (Community, Business): the owner-tagged marker keeps the reservation. */
const useMarker = () => {
  config.EDITION = "community"
}
import { uploadByKeyRoutes } from "../upload-by-key.js"
import { uploadAssetIdForKey } from "../../lib/upload-idempotency.js"
import { redis as appRedis } from "../../lib/queue.js"

/** The Redis stand-in's calls, typed as the stand-in takes them. */
const redisGet = appRedis.get as unknown as Mock<(key: string) => Promise<string | null>>
const redisSet = appRedis.set as unknown as Mock<(...args: unknown[]) => Promise<unknown>>
const redisEval = appRedis.eval as unknown as Mock<(script: string, n: number, ...args: unknown[]) => Promise<unknown>>
import { startKeyRedisKey } from "../../lib/large-upload-start-key.js"
import { LARGE_UPLOAD_TOKEN_TTL_MS } from "../../lib/large-upload-start.js"
import { claimLargeUploadSlot, releaseLargeUploadSlot } from "../../lib/large-upload-slots.js"
import {
  abortLargeUpload,
  completeLargeUpload,
  createLargeUpload,
  largeUploadPartSize,
  listLargeUploadParts,
  presignLargeUploadParts,
  presignLargeUploadRead,
} from "../../lib/large-upload-storage.js"
import { readStoredMedia, storedVideoPoster } from "../../lib/large-upload-media.js"
import {
  ADOPT_RESERVATION_LUA,
  TAKE_RESERVATION_LUA,
  RELEASE_CLAIM_LUA,
  RENEW_CLAIM_LUA,
  SETTLE_CLAIM_LUA,
  SHORTEN_LEGACY_CLAIM_LUA,
} from "../../lib/large-upload-claim.js"
import { verifyLargeUploadToken as verifyToken, signLargeUploadToken } from "../../lib/large-upload-token.js"
import { _resetUploadStorageLedgerForTests } from "../../lib/upload-storage-ledger.js"
import { CLAIM_TIMING, legacyLargeUploadAssetId, settleLargeUploadBackgroundWork, type ClaimTiming, type CompleteBudgets } from "../../lib/large-upload-complete.js"
import { verifyLargeUploadToken } from "../../lib/large-upload-token.js"
import { uploadedMediaRow } from "../../lib/upload-media.js"
import { deleteKeyRecordingFailure } from "../../lib/storage-delete.js"
import { checkStorageQuota, refundStorage, reserveStorageIfWithinLimit } from "../../utils/file-validation.js"
import { clearUploadPolicies, registerUploadPolicy } from "../../lib/upload-policy.js"
import {
  MEDIA_IMPORT_MAX_BYTES,
  MEDIA_IMPORT_MAX_SEC,
  MEDIA_TOO_LONG_AUDIO_MESSAGE,
  MEDIA_TOO_LONG_MESSAGE,
} from "../../lib/media-import-length.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

Object.assign(claimScripts, {
  renew: RENEW_CLAIM_LUA,
  settle: SETTLE_CLAIM_LUA,
  release: RELEASE_CLAIM_LUA,
  shorten: SHORTEN_LEGACY_CLAIM_LUA,
  adopt: ADOPT_RESERVATION_LUA,
  take: TAKE_RESERVATION_LUA,
})

const USER = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"
const MIB = 1024 * 1024
const SIZE = 40 * MIB // three 16 MiB parts

/** An MP4's first boxes: `ftyp`, then `moov` (index first) or `mdat` (index at the end). */
function mp4Head(first: "moov" | "mdat"): Buffer {
  const ftyp = Buffer.alloc(24)
  ftyp.writeUInt32BE(24, 0)
  ftyp.write("ftypisom", 4, "latin1")
  const next = Buffer.alloc(16)
  next.writeUInt32BE(4096, 0)
  next.write(first, 4, "latin1")
  return Buffer.concat([ftyp, next])
}

let app: FastifyInstance
/** Every line the app logged, parsed. */
let logs: Array<Record<string, unknown>> = []

async function buildApp(budgets?: CompleteBudgets, claimTiming?: ClaimTiming): Promise<FastifyInstance> {
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      for (const line of chunk.toString().split("\n").filter(Boolean)) logs.push(JSON.parse(line) as Record<string, unknown>)
      done()
    },
  })
  const built = Fastify({ logger: { level: "info", stream } })
  built.addHook("preHandler", async (req) => {
    const user = req.headers["x-user"]
    if (typeof user === "string") req.userId = user
  })
  await built.register(largeUploadRoutes, { ...(budgets ? { budgets } : {}), ...(claimTiming ? { claimTiming } : {}) })
  await built.register(uploadLinkLargeRoutes, { ...(budgets ? { budgets } : {}), ...(claimTiming ? { claimTiming } : {}) })
  await built.ready()
  return built
}

beforeEach(async () => {
  vi.clearAllMocks()
  logs = []
  store.redis.clear()
  store.slots.clear()
  store.puts = []
  store.uploads = 0
  store.head = mp4Head("moov")
  store.slotAnswer = "taken"
  store.parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `"e${n}"`, sizeBytes: n < 3 ? 16 * MIB : 8 * MIB }))
  store.objectSize = SIZE
  db.rows.clear()
  db.insertError = null
  db.writesAnyway = false
  db.lookupError = false
  db.insertThrows = false
  db.insertHangs = false
  db.updateError = false
  db.insertGate = null
  db.ledger.clear()
  config.EDITION = "cloud"
  db.releaseMissing = false
  db.releaseError = false
  db.claimAll = false
  db.reserveLosesAnswer = false
  _resetUploadStorageLedgerForTests()
  store.joined.clear()
  store.tags.clear()
  store.objects.clear()
  store.joinedTag = undefined
  store.objectTag = undefined
  store.aborted.clear()
  store.objectGone = false
  store.expiry.clear()
  db.updates = []
  vi.mocked(reserveStorageIfWithinLimit).mockReset()
  vi.mocked(reserveStorageIfWithinLimit).mockResolvedValue(true)
  vi.mocked(readStoredMedia).mockReset()
  vi.mocked(storedVideoPoster).mockReset()
  vi.mocked(storedVideoPoster).mockResolvedValue(Buffer.from("png"))
  vi.mocked(readStoredMedia).mockResolvedValue({
    durationSec: 600,
    metadata: { width: 1920, height: 1080, durationSeconds: 600, codec: "h264" },
  })
  app = await buildApp()
})

afterEach(async () => {
  clearUploadPolicies()
  await settleLargeUploadBackgroundWork()
  await app.close()
})

const post = (url: string, payload: Record<string, unknown>, user: string | null = USER) =>
  app.inject({ method: "POST", url, payload, headers: user ? { "x-user": user } : {} })

async function start(body: Record<string, unknown> = {}) {
  const res = await post("/v1/uploads/large/start", { filename: "talk.mp4", mimeType: "video/mp4", sizeBytes: SIZE, ...body })
  return res
}

describe("POST /v1/uploads/large/start", () => {
  it("opens a multipart upload in the uploader's own folder and signs one part URL per part", async () => {
    const res = await start()
    expect(res.statusCode).toBe(200)
    const body = res.json() as { token: string; partSize: number; partUrls: string[] }
    expect(body.partSize).toBe(largeUploadPartSize(SIZE))
    expect(body.partUrls).toHaveLength(3)
    expect(typeof body.token).toBe("string")
    const [key, mime] = vi.mocked(createLargeUpload).mock.calls[0]!
    expect(key).toMatch(new RegExp(`^uploads/video/${USER}/[0-9a-f-]{36}\\.mp4$`))
    expect(mime).toBe("video/mp4")
    // The token carries the Media id the file will be recorded under: the uuid in its key.
    const payload = verifyLargeUploadToken(body.token)!
    expect(key).toBe(`uploads/video/${USER}/${payload.assetId}.mp4`)
    // Checked, never reserved.
    expect(checkStorageQuota).toHaveBeenCalledWith(USER, SIZE)
    expect(reserveStorageIfWithinLimit).not.toHaveBeenCalled()
  })

  it("files audio under uploads/audio/<userId>", async () => {
    const res = await start({ filename: "show.mp3", mimeType: "audio/mpeg" })
    expect(res.statusCode).toBe(200)
    expect(vi.mocked(createLargeUpload).mock.calls[0]![0]).toMatch(new RegExp(`^uploads/audio/${USER}/[0-9a-f-]{36}\\.mp3$`))
  })

  it("takes video and audio only", async () => {
    const res = await start({ filename: "a.png", mimeType: "image/png" })
    expect(res.statusCode).toBe(400)
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("a file over 500 MB is fine, up to the 10 GiB import ceiling; over it is 422 media_too_large", async () => {
    expect((await start({ sizeBytes: MEDIA_IMPORT_MAX_BYTES })).statusCode).toBe(200)
    const over = await start({ sizeBytes: MEDIA_IMPORT_MAX_BYTES + 1 })
    expect(over.statusCode).toBe(422)
    expect(over.json().error.code).toBe("media_too_large")
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
  })

  it("takes an open-upload slot under the object's key", async () => {
    await start()
    const key = vi.mocked(createLargeUpload).mock.calls[0]![0]
    expect([...store.slots]).toEqual([key])
  })

  it("429 too_many_open_uploads past 12 open uploads, and nothing is opened", async () => {
    store.slotAnswer = "too_many_open"
    const res = await start()
    expect(res.statusCode).toBe(429)
    expect(res.json().error.code).toBe("too_many_open_uploads")
    expect(res.json().error.message).toContain("Up to 12 large uploads")
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("429 rate_limited past 60 starts an hour", async () => {
    store.slotAnswer = "rate_limited"
    const res = await start()
    expect(res.statusCode).toBe(429)
    expect(res.json().error.code).toBe("rate_limited")
    expect(res.json().error.message).toContain("Up to 60 large uploads")
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("fails closed when the count cannot be read: 503, nothing opened", async () => {
    store.slotAnswer = "down"
    const res = await start()
    expect(res.statusCode).toBe(503)
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("gives the slot back when the upload could not be opened", async () => {
    vi.mocked(createLargeUpload).mockRejectedValueOnce(new Error("storage down"))
    const res = await start()
    expect(res.statusCode).toBe(500)
    expect(store.slots.size).toBe(0)
  })

  it("401 without an account", async () => {
    const res = await post("/v1/uploads/large/start", { filename: "a.mp4", mimeType: "video/mp4", sizeBytes: SIZE }, null)
    expect(res.statusCode).toBe(401)
  })

  it("413 storage_limit_exceeded in /v1/upload's shape when the file would not fit", async () => {
    vi.mocked(checkStorageQuota).mockResolvedValueOnce({
      allowed: false, error: "Storage quota exceeded", usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "free",
    })
    const res = await start()
    expect(res.statusCode).toBe(413)
    expect(res.json()).toEqual({
      error: { code: "storage_limit_exceeded", message: "Storage quota exceeded", usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "free" },
    })
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("409 large_upload_unavailable while an upload policy is registered — the bytes would never pass it", async () => {
    registerUploadPolicy({ id: "moderation", check: () => ({ allow: true }) })
    const res = await start()
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("large_upload_unavailable")
    expect(createLargeUpload).not.toHaveBeenCalled()
  })
})

async function tokenFor(user = USER): Promise<string> {
  const res = await post("/v1/uploads/large/start", { filename: "talk.mp4", mimeType: "video/mp4", sizeBytes: SIZE }, user)
  return (res.json() as { token: string }).token
}

describe("POST /v1/uploads/large/complete", () => {
  it("joins the parts with the store's own ETags, reserves the quota, records the asset and answers /v1/upload's data", async () => {
    const token = await tokenFor()
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    const { data } = res.json() as { data: Record<string, unknown> }
    expect(data).toMatchObject({
      assetId: verifyLargeUploadToken(token)!.assetId,
      category: "video",
      filename: "talk.mp4",
      mimeType: "video/mp4",
      sizeBytes: SIZE,
      metadata: { width: 1920, height: 1080, durationSeconds: 600, codec: "h264" },
    })
    expect(data.url).toBe(`https://cdn.test/${data.r2Key as string}`)
    expect(data.thumbnailUrl).toBe(`https://cdn.test/${(data.r2Key as string).replace(".mp4", "_thumb.png")}`)
    expect(vi.mocked(completeLargeUpload).mock.calls[0]![2]).toEqual(store.parts)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledWith(USER, SIZE)
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      user_id: USER, type: "video", size_bytes: SIZE, r2_key: data.r2Key, upload_source: "manual_upload",
      metadata: expect.objectContaining({ thumbnail_url: data.thumbnailUrl, original_filename: "talk.mp4" }),
    }))
  })

  it("a second call answers the first one's result, and never reserves or records twice", async () => {
    const token = await tokenFor()
    const first = await post("/v1/uploads/large/complete", { token })
    const second = await post("/v1/uploads/large/complete", { token })
    expect(second.statusCode).toBe(200)
    expect(second.json()).toEqual(first.json())
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(insertSpy).toHaveBeenCalledTimes(1)
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
  })

  it("a call while another is completing the same upload is 409, and does nothing", async () => {
    const token = await tokenFor()
    let release!: () => void
    vi.mocked(readStoredMedia).mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ durationSec: 60, metadata: { width: 1, height: 1, durationSeconds: 60, codec: "h264" } })
    }))
    const first = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(readStoredMedia).toHaveBeenCalled())
    const second = await post("/v1/uploads/large/complete", { token })
    expect(second.statusCode).toBe(409)
    expect(second.json().error.code).toBe("upload_completing")
    release()
    expect((await first).statusCode).toBe(200)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })

  it("over 30 minutes: the object is deleted, what was reserved before the join is given back once, nothing is recorded (422 media_too_long)", async () => {
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC + 1, metadata: { width: 1, height: 1, durationSeconds: 0, codec: "h264" } })
    const token = await tokenFor()
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toEqual({ code: "media_too_long", message: MEDIA_TOO_LONG_MESSAGE })
    expect(deleteKeyRecordingFailure).toHaveBeenCalledWith(expect.stringMatching(/^uploads\/video\//), "media")
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(db.ledger.get(verifyToken(token)!.assetId!)!.state).toBe("refunded")
    expect(insertSpy).not.toHaveBeenCalled()
  })

  it("exactly 30 minutes is accepted", async () => {
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC, metadata: { width: 1, height: 1, durationSeconds: MEDIA_IMPORT_MAX_SEC, codec: "h264" } })
    const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
    expect(res.statusCode).toBe(200)
  })

  it("a file whose length cannot be read is refused and deleted (422 media_unreadable)", async () => {
    vi.mocked(readStoredMedia).mockRejectedValueOnce(new Error("moov atom not found"))
    const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe("media_unreadable")
    expect(deleteKeyRecordingFailure).toHaveBeenCalled()
  })

  it("a stored size that differs from the declared one is deleted (400 size_mismatch), through the bound release: given back exactly once", async () => {
    store.objectSize = SIZE - 1
    const token = await tokenFor()
    const payload = verifyToken(token)!
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("size_mismatch")
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(payload.key)
    expect(readStoredMedia).not.toHaveBeenCalled()
    expect(db.ledger.get(payload.assetId!)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("an object at the key with another upload's tag after the join (even of the declared size) is never recorded nor deleted; only this upload's reservation is given back, and the upload ends", async () => {
    for (const size of [SIZE, SIZE - 1]) {
      store.objectSize = size
      store.objectTag = "a-later-uploads-tag"
      vi.mocked(deleteKeyRecordingFailure).mockClear()
      vi.mocked(refundStorage).mockClear()
      insertSpy.mockClear()
      const token = await tokenFor()
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(409)
      expect(res.json().error.code).toBe("upload_ended")
      expect(insertSpy).not.toHaveBeenCalled()
      expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
      expect(refundStorage).toHaveBeenCalledTimes(1)
      // Asked again: the same answer.
      expect((await post("/v1/uploads/large/complete", { token })).json().error.code).toBe("upload_ended")
    }
  })

  it("missing parts reserve nothing: the upload stays open with no reservation row", async () => {
    store.parts = store.parts.slice(0, 2)
    const token = await tokenFor()
    expect((await post("/v1/uploads/large/complete", { token })).json().error.code).toBe("upload_incomplete")
    expect(db.ledger.has(verifyToken(token)!.assetId!)).toBe(false)
    expect(reserveStorageIfWithinLimit).not.toHaveBeenCalled()
  })

  it("missing parts: 400 upload_incomplete, nothing joined, and the call can be made again", async () => {
    store.parts = store.parts.slice(0, 2)
    const token = await tokenFor()
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("upload_incomplete")
    expect(completeLargeUpload).not.toHaveBeenCalled()
    store.parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `"e${n}"`, sizeBytes: 1 }))
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(200)
  })

  it("over quota at completion: nothing is joined (no object is left), the parts are dropped, and the answer is /v1/upload's 413", async () => {
    vi.mocked(reserveStorageIfWithinLimit).mockResolvedValueOnce(false)
    vi.mocked(checkStorageQuota).mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({
      allowed: false, error: "Storage quota exceeded", usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "free",
    })
    const token = await tokenFor()
    const payload = verifyToken(token)!
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(413)
    expect(res.json().error).toMatchObject({ code: "storage_limit_exceeded", quotaBytes: 10 })
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(abortLargeUpload).toHaveBeenCalledWith(payload.key, payload.uploadId)
    expect(store.joined.has(payload.uploadId)).toBe(false)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.has(payload.assetId!)).toBe(false)
    expect(refundStorage).not.toHaveBeenCalled()
    expect(insertSpy).not.toHaveBeenCalled()
  })

  it("before migration 988 the old order stays: joined, checked, then reserved (an over-quota file is joined, then deleted)", async () => {
    db.releaseMissing = true
    vi.mocked(reserveStorageIfWithinLimit).mockResolvedValueOnce(false)
    const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
    expect(res.statusCode).toBe(413)
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).toHaveBeenCalled()
  })

  it("a poster that cannot be made does not fail the upload", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      vi.mocked(storedVideoPoster).mockRejectedValueOnce(new Error("ffmpeg"))
      const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
      expect(res.statusCode).toBe(200)
      expect(res.json().data.thumbnailUrl).toBeNull()
    } finally {
      err.mockRestore()
    }
  })

  it("another account's token is refused (403), a bad one is 400", async () => {
    const token = await tokenFor(OTHER)
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(403)
    expect((await post("/v1/uploads/large/complete", { token: "nope" })).json().error.code).toBe("invalid_token")
    expect(completeLargeUpload).not.toHaveBeenCalled()
  })

  it("a policy registered after the upload started closes it at completion: aborted, 409", async () => {
    const token = await tokenFor()
    registerUploadPolicy({ id: "moderation", check: () => ({ allow: true }) })
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(409)
    expect(abortLargeUpload).toHaveBeenCalled()
    expect(insertSpy).not.toHaveBeenCalled()
  })
})

describe("POST /v1/uploads/large/abort", () => {
  it("aborts the caller's upload", async () => {
    const res = await post("/v1/uploads/large/abort", { token: await tokenFor() })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { aborted: true } })
    expect(abortLargeUpload).toHaveBeenCalledWith(expect.stringMatching(/^uploads\/video\//), "upload-1")
  })

  it("is best-effort: a store error answers aborted: false", async () => {
    vi.mocked(abortLargeUpload).mockRejectedValueOnce(Object.assign(new Error("gone"), { name: "NoSuchUpload" }))
    const res = await post("/v1/uploads/large/abort", { token: await tokenFor() })
    expect(res.json()).toEqual({ data: { aborted: false } })
  })

  it("refuses another account's token", async () => {
    const res = await post("/v1/uploads/large/abort", { token: await tokenFor(OTHER) })
    expect(res.statusCode).toBe(403)
    expect(abortLargeUpload).not.toHaveBeenCalled()
  })
})

describe("large uploads — bitrate sanity and open-upload slots", () => {
  it("a big file that claims a short length is refused for its bitrate (422 media_bitrate_implausible), and deleted", async () => {
    // 40 MiB claiming 0.05 s: ~4,000 Mbit/s once the 16 MiB slack is taken off — past the 2,500 Mbit/s video ceiling.
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: 0.05, metadata: { width: 1, height: 1, durationSeconds: 0.05, codec: "h264" } })
    const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe("media_bitrate_implausible")
    expect(deleteKeyRecordingFailure).toHaveBeenCalled()
    // Reserved before the join, given back once with the file.
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a completed upload gives its slot back", async () => {
    const token = await tokenFor()
    expect(store.slots.size).toBe(1)
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(200)
    expect(store.slots.size).toBe(0)
  })

  it("missing parts keep the slot (the upload is still open); a refusal that deleted the object frees it", async () => {
    store.parts = store.parts.slice(0, 1)
    const token = await tokenFor()
    expect((await post("/v1/uploads/large/complete", { token })).json().error.code).toBe("upload_incomplete")
    expect(store.slots.size).toBe(1)

    store.parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `"e${n}"`, sizeBytes: 1 }))
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC + 1, metadata: { width: 1, height: 1, durationSeconds: 0, codec: "h264" } })
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(422)
    expect(store.slots.size).toBe(0)
  })

  it("an abort gives its slot back", async () => {
    const token = await tokenFor()
    await post("/v1/uploads/large/abort", { token })
    expect(store.slots.size).toBe(0)
  })
})

describe("the Media record: written through the upload funnel", () => {
  it("records the row the funnel writes: the start's id, the name sanitized, the uploader's source columns", async () => {
    const res = await post("/v1/uploads/large/start", { filename: "talk\u0007\u0000 one.mp4", mimeType: "video/mp4", sizeBytes: SIZE })
    const { token } = res.json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const done = await post("/v1/uploads/large/complete", { token })
    expect(done.statusCode).toBe(200)
    const { data } = done.json() as { data: Record<string, unknown> }
    expect(data.assetId).toBe(payload.assetId)
    expect(data.filename).toBe("talk one.mp4")
    const row = insertSpy.mock.calls[0]![0] as Record<string, unknown>
    expect(row).toEqual(uploadedMediaRow(
      {
        userId: USER,
        assetId: payload.assetId,
        category: "video",
        mime: "video/mp4",
        r2Key: payload.key,
        publicUrl: `https://cdn.test/${payload.key}`,
        filename: "talk one.mp4",
        originalFilename: "talk\u0007\u0000 one.mp4",
        sourceColumns: { source: "api", source_detail: null },
        // Reserved before the join: the insert names its upload (migration 988's trigger takes it off the stored row).
        recordMetadata: { upload_reservation: payload.uploadId },
      },
      { sizeBytes: SIZE, metadata: { width: 1920, height: 1080, durationSeconds: 600, codec: "h264" }, thumbnailUrl: data.thumbnailUrl as string },
    ))
    expect(db.rows.get(payload.assetId!)!.metadata).not.toHaveProperty("upload_reservation")
    expect(row).toMatchObject({ id: payload.assetId, filename: "talk one.mp4", upload_source: "manual_upload", r2_key: payload.key })
    expect((row.metadata as Record<string, unknown>).original_filename).toBe("talk one.mp4")
    // The poster is stored through the funnel's put, beside the file.
    expect(store.puts).toEqual([payload.key.replace(/\.mp4$/, "_thumb.png")])
  })

  it("a record that cannot be written refunds the reservation, removes the file and its poster, and answers 500 media_record_failed — a repeat answers the same", async () => {
    db.insertError = { code: "XX000", message: "db down" }
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const token = await tokenFor()
      const payload = verifyLargeUploadToken(token)!
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(500)
      expect(res.json().error.code).toBe("media_record_failed")
      expect(refundStorage).toHaveBeenCalledWith(USER, SIZE)
      const deleted = vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])
      expect(deleted).toEqual(expect.arrayContaining([payload.key, payload.key.replace(/\.mp4$/, "_thumb.png")]))
      expect(store.slots.size).toBe(0)
      const again = await post("/v1/uploads/large/complete", { token })
      expect(again.statusCode).toBe(500)
      expect(again.json()).toEqual(res.json())
      expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    } finally {
      err.mockRestore()
    }
  })

  it("on the marker, with no release to ask the database through, a failed record whose check cannot be read keeps the file and its storage (a written row would otherwise name a deleted file), and answers 500", async () => {
    useMarker()
    db.releaseMissing = true
    db.insertError = { code: "XX000", message: "db down" }
    db.lookupError = true
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
      expect(res.statusCode).toBe(500)
      expect(res.json().error.code).toBe("media_record_failed")
      expect(refundStorage).not.toHaveBeenCalled()
      expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })

  it("on the marker, a failed record whose check cannot be read is decided by the database's release: a row written after all keeps the file", async () => {
    useMarker()
    db.insertError = { message: "connection reset" }
    db.writesAnyway = true
    db.lookupError = true
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const token = await tokenFor()
      await post("/v1/uploads/large/complete", { token })
      expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
      expect(db.rows.size).toBe(1)
    } finally {
      err.mockRestore()
    }
  })

  it("on the marker, a failed record whose check cannot be read and that the database's release finds unrecorded removes the file, and answers 500", async () => {
    useMarker()
    db.insertError = { code: "XX000", message: "db down" }
    db.lookupError = true
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const token = await tokenFor()
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(500)
      expect(db.rows.size).toBe(0)
      expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(verifyLargeUploadToken(token)!.key)
    } finally {
      err.mockRestore()
    }
  })

  it("an insert whose answer was lost after the row was written is a success, and nothing is refunded or removed", async () => {
    db.insertError = { message: "connection reset" }
    db.writesAnyway = true
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const token = await tokenFor()
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(200)
      expect(res.json().data.assetId).toBe(verifyLargeUploadToken(token)!.assetId)
      expect(refundStorage).not.toHaveBeenCalled()
      expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })
})

describe("/complete within its time budgets", () => {
  /** A deferred value the test releases. */
  function deferred<T>() {
    let resolve!: (v: T) => void
    const promise = new Promise<T>((r) => { resolve = r })
    return { promise, resolve }
  }

  it("a poster that misses its 20 s is made after the answer and written onto the Media record; a repeat answers it", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 30 })
    const poster = deferred<Buffer>()
    vi.mocked(storedVideoPoster).mockReturnValueOnce(poster.promise)
    const token = await tokenFor()
    const payload = verifyLargeUploadToken(token)!
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.thumbnailUrl).toBeNull()
    expect((db.rows.get(payload.assetId!)!.metadata as Record<string, unknown>).thumbnail_url).toBeNull()

    poster.resolve(Buffer.from("png"))
    await settleLargeUploadBackgroundWork()
    const thumb = `https://cdn.test/${payload.key.replace(/\.mp4$/, "_thumb.png")}`
    const metadata = db.rows.get(payload.assetId!)!.metadata as Record<string, unknown>
    // Merged into what the row holds: the rest of the metadata is kept.
    expect(metadata).toMatchObject({ thumbnail_url: thumb, original_filename: "talk.mp4", durationSeconds: 600 })
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.json().data.thumbnailUrl).toBe(thumb)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })

  it("join + probe past their 45 s is never a refusal: the answer comes without waiting for the poster", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 20, posterMs: 60_000 })
    vi.mocked(readStoredMedia).mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 60))
      return { durationSec: 600, metadata: { width: 1, height: 1, durationSeconds: 600, codec: "h264" } }
    })
    const poster = deferred<Buffer>()
    vi.mocked(storedVideoPoster).mockReturnValueOnce(poster.promise)
    const token = await tokenFor()
    const t = Date.now()
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.assetId).toBe(verifyLargeUploadToken(token)!.assetId)
    expect(res.json().data.thumbnailUrl).toBeNull()
    // It did not wait the poster's 60 s.
    expect(Date.now() - t).toBeLessThan(scaledTimeout(5_000))
    const line = logs.find((l) => String(l.msg).startsWith("[large-upload] complete ms"))!
    expect(String(line.msg)).toContain("overrun=true")
    expect(String(line.msg)).toContain("poster=skipped")
    poster.resolve(Buffer.from("png"))
    await settleLargeUploadBackgroundWork()
    expect(db.updates).toHaveLength(1)
  })

  it("a poster within its budget is waited for", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 10_000 })
    vi.mocked(storedVideoPoster).mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 40))
      return Buffer.from("png")
    })
    const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
    expect(res.json().data.thumbnailUrl).toMatch(/_thumb\.png$/)
    expect(db.updates).toHaveLength(0)
  })

  it("a late poster for an upload that kept no Media file is removed again", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 20 })
    const poster = deferred<Buffer>()
    vi.mocked(storedVideoPoster).mockReturnValueOnce(poster.promise)
    db.insertError = { code: "XX000", message: "db down" }
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const token = await tokenFor()
      const payload = verifyLargeUploadToken(token)!
      expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(500)
      poster.resolve(Buffer.from("png"))
      await settleLargeUploadBackgroundWork()
      expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(payload.key.replace(/\.mp4$/, "_thumb.png"))
      expect(db.updates).toHaveLength(0)
    } finally {
      err.mockRestore()
    }
  })

  it("logs one line of step timings with where the index sits, and no name, key or account", async () => {
    store.head = mp4Head("mdat")
    const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
    expect(res.statusCode).toBe(200)
    const lines = logs.filter((l) => String(l.msg).startsWith("[large-upload] complete ms"))
    expect(lines).toHaveLength(1)
    const msg = String(lines[0]!.msg)
    expect(msg).toMatch(/list=\d+ join=\d+ size=\d+ probe=\d+ reserve=\d+ poster=\d+ record=\d+ total=\d+ parts=3 overrun=false index=end outcome=done/)
    expect(msg).not.toContain(USER)
    expect(msg).not.toContain("talk")
    expect(msg).not.toContain("uploads/")
  })

  it("an MP4 with its index in front logs index=start; audio that is not MP4 logs n/a", async () => {
    await post("/v1/uploads/large/complete", { token: await tokenFor() })
    const audio = await post("/v1/uploads/large/start", { filename: "show.mp3", mimeType: "audio/mpeg", sizeBytes: SIZE })
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: 600, metadata: { durationSeconds: 600, codec: "mp3", sampleRate: 44100 } })
    await post("/v1/uploads/large/complete", { token: (audio.json() as { token: string }).token })
    const msgs = logs.filter((l) => String(l.msg).startsWith("[large-upload] complete ms")).map((l) => String(l.msg))
    expect(msgs[0]).toContain("index=start")
    expect(msgs[1]).toContain("index=n/a")
    expect(msgs[1]).toContain("poster=none")
  })
})

describe("/complete is idempotent", () => {
  it("a refusal that ended the upload is answered again by a repeat, never re-run", async () => {
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC + 1, metadata: { width: 1, height: 1, durationSeconds: 0, codec: "h264" } })
    const token = await tokenFor()
    const first = await post("/v1/uploads/large/complete", { token })
    expect(first.statusCode).toBe(422)
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.statusCode).toBe(422)
    expect(again.json()).toEqual(first.json())
    expect(listLargeUploadParts).toHaveBeenCalledTimes(1)
  })

  it("an answer recorded in the older bare shape is still answered", async () => {
    const token = await tokenFor()
    const payload = verifyLargeUploadToken(token)!
    store.redis.set(`upload:large:complete:${payload.uploadId}`, JSON.stringify({ url: "u", assetId: "a" }))
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.json()).toEqual({ data: { url: "u", assetId: "a" } })
  })

  it("a repeat while the first is running is 409 upload_completing with Retry-After", async () => {
    const token = await tokenFor()
    const payload = verifyLargeUploadToken(token)!
    store.redis.set(`upload:large:complete:${payload.uploadId}`, "pending")
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(409)
    expect(res.headers["retry-after"]).toBe("3")
    expect(listLargeUploadParts).not.toHaveBeenCalled()
  })
})

describe("audio on the lane", () => {
  it("audio well over 50 MB is taken, up to 30 minutes", async () => {
    const size = 200 * MIB
    const res = await post("/v1/uploads/large/start", { filename: "podcast.wav", mimeType: "audio/wav", sizeBytes: size })
    expect(res.statusCode).toBe(200)
    const { token } = res.json() as { token: string }
    store.parts = Array.from({ length: 13 }, (_, i) => ({ partNumber: i + 1, etag: `"e${i}"`, sizeBytes: 1 }))
    store.objectSize = size
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC, metadata: { durationSeconds: MEDIA_IMPORT_MAX_SEC, codec: "pcm_s16le", sampleRate: 48000 } })
    const done = await post("/v1/uploads/large/complete", { token })
    expect(done.statusCode).toBe(200)
    expect(done.json().data).toMatchObject({ category: "audio", sizeBytes: size, thumbnailUrl: null })
    expect(storedVideoPoster).not.toHaveBeenCalled()
  })

  it("audio over 30 minutes is refused with an audio file's message", async () => {
    const res = await post("/v1/uploads/large/start", { filename: "podcast.mp3", mimeType: "audio/mpeg", sizeBytes: SIZE })
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC + 60, metadata: { durationSeconds: 0, codec: "mp3", sampleRate: 44100 } })
    const done = await post("/v1/uploads/large/complete", { token: (res.json() as { token: string }).token })
    expect(done.statusCode).toBe(422)
    expect(done.json().error).toEqual({ code: "media_too_long", message: MEDIA_TOO_LONG_AUDIO_MESSAGE })
    expect(MEDIA_TOO_LONG_AUDIO_MESSAGE).not.toBe(MEDIA_TOO_LONG_MESSAGE)
  })

  it("audio whose length cannot be read is refused", async () => {
    const res = await post("/v1/uploads/large/start", { filename: "podcast.mp3", mimeType: "audio/mpeg", sizeBytes: SIZE })
    vi.mocked(readStoredMedia).mockRejectedValueOnce(new Error("no duration"))
    const done = await post("/v1/uploads/large/complete", { token: (res.json() as { token: string }).token })
    expect(done.json().error.code).toBe("media_unreadable")
  })
})

describe("POST /v1/uploads/large/parts", () => {
  it("lists the parts storage holds and signs fresh URLs for the missing ones only", async () => {
    const token = await tokenFor()
    // Part 2 never arrived; part 3 arrived at the wrong size, so it counts as missing.
    store.parts = [{ partNumber: 1, etag: '"e1"', sizeBytes: 16 * MIB }, { partNumber: 3, etag: '"e3"', sizeBytes: 1 }]
    vi.mocked(presignLargeUploadParts).mockClear()
    const res = await post("/v1/uploads/large/parts", { token })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      data: {
        state: "open",
        partSize: largeUploadPartSize(SIZE),
        partCount: 3,
        receivedBytes: 16 * MIB,
        received: [{ partNumber: 1, sizeBytes: 16 * MIB }],
        missing: [
          { partNumber: 2, sizeBytes: 16 * MIB, url: "https://store.test/part/2" },
          { partNumber: 3, sizeBytes: 8 * MIB, url: "https://store.test/part/3" },
        ],
      },
    })
    expect(vi.mocked(presignLargeUploadParts).mock.calls[0]![4]).toEqual([2, 3])
    // No ETag leaves the server.
    expect(res.body).not.toContain("e1")
  })

  it("a fully sent upload has nothing missing", async () => {
    const res = await post("/v1/uploads/large/parts", { token: await tokenFor() })
    expect(res.json().data).toMatchObject({ state: "open", receivedBytes: SIZE, missing: [] })
  })

  it("only the token's own account may ask: another's is 403, a bad token 400, none 401 — and storage is never asked", async () => {
    const theirs = await tokenFor(OTHER)
    vi.mocked(listLargeUploadParts).mockClear()
    expect((await post("/v1/uploads/large/parts", { token: theirs })).statusCode).toBe(403)
    expect((await post("/v1/uploads/large/parts", { token: "nope" })).json().error.code).toBe("invalid_token")
    expect((await post("/v1/uploads/large/parts", { token: theirs }, null)).statusCode).toBe(401)
    expect((await post("/v1/uploads/large/parts", {})).statusCode).toBe(400)
    expect(listLargeUploadParts).not.toHaveBeenCalled()
  })

  it("a completed upload answers its file; one being completed says so", async () => {
    const token = await tokenFor()
    const done = await post("/v1/uploads/large/complete", { token })
    expect((await post("/v1/uploads/large/parts", { token })).json()).toEqual({ data: { state: "completed", upload: done.json().data } })
    const other = await tokenFor()
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(other)!.uploadId}`, "pending")
    expect((await post("/v1/uploads/large/parts", { token: other })).json()).toEqual({ data: { state: "completing" } })
  })

  it("an upload storage no longer holds is 400 upload_not_found; a closed lane is 409", async () => {
    const token = await tokenFor()
    vi.mocked(listLargeUploadParts).mockRejectedValueOnce(Object.assign(new Error("gone"), { name: "NoSuchUpload" }))
    expect((await post("/v1/uploads/large/parts", { token })).json().error.code).toBe("upload_not_found")
    store.parts = store.parts.slice(0, 1)
    registerUploadPolicy({ id: "moderation", check: () => ({ allow: true }) })
    const closed = await post("/v1/uploads/large/parts", { token })
    expect(closed.statusCode).toBe(409)
    expect(closed.json().error.code).toBe("large_upload_unavailable")
  })
})

describe("/abort never undoes a completion", () => {
  it("while /complete is running: nothing is aborted and the slot stays the completion's", async () => {
    const token = await tokenFor()
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`, "pending")
    const res = await post("/v1/uploads/large/abort", { token })
    expect(res.json()).toEqual({ data: { aborted: false, state: "completing" } })
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(store.slots.size).toBe(1)
  })

  it("while the completion state cannot be read: 503 with Retry-After, nothing aborted, the slot kept", async () => {
    const token = await tokenFor()
    const get = redisGet
    const real = get.getMockImplementation()!
    get.mockImplementation(async (key: string) => {
      if (key.startsWith("upload:large:complete:")) throw new Error("connection lost")
      return real(key)
    })
    try {
      const res = await post("/v1/uploads/large/abort", { token })
      expect(res.statusCode).toBe(503)
      expect(res.json().error.code).toBe("large_upload_busy")
      expect(res.headers["retry-after"]).toBe("3")
      expect(String(res.headers["access-control-expose-headers"])).toContain("Retry-After")
      expect(abortLargeUpload).not.toHaveBeenCalled()
      expect(store.slots.size).toBe(1)
    } finally {
      get.mockImplementation(real)
    }
  })

  it("after it completed: nothing is aborted, the file stays", async () => {
    const token = await tokenFor()
    await post("/v1/uploads/large/complete", { token })
    const res = await post("/v1/uploads/large/abort", { token })
    expect(res.json()).toEqual({ data: { aborted: false, state: "completed" } })
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })
})

describe("a process that dies during /complete: a repeat takes the work over, once", () => {
  const claimOf = (token: string) => `upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`
  /** The dead process's claim lapsing (no heartbeat renews it any more). */
  const lapse = (token: string) => {
    store.redis.delete(claimOf(token))
    store.expiry.delete(claimOf(token))
  }
  const reservedOk = async () => {
    let n = 0
    for (const r of vi.mocked(reserveStorageIfWithinLimit).mock.results) if (r.type === "return" && (await Promise.race([r.value, Promise.resolve("pending")])) === true) n++
    return n
  }

  it("died after the join, before the reservation: the repeat finds the joined file, reserves once and records it", async () => {
    vi.mocked(reserveStorageIfWithinLimit).mockImplementationOnce(() => new Promise(() => undefined))
    const token = await tokenFor()
    void post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1))
    lapse(token)

    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.assetId).toBe(verifyLargeUploadToken(token)!.assetId)
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    expect(await reservedOk()).toBe(1)
    expect(insertSpy).toHaveBeenCalledTimes(1)
    expect(db.rows.size).toBe(1)
    expect(refundStorage).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("died after the reservation, before the record: the repeat does not reserve again, and records the file once", async () => {
    db.insertHangs = true
    const token = await tokenFor()
    void post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    lapse(token)

    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(db.rows.size).toBe(1)
    expect(refundStorage).not.toHaveBeenCalled()
  })

  it("died after the record, before its answer was kept: the repeat answers the recorded file, nothing reserved or refunded again", async () => {
    const token = await tokenFor()
    const first = await post("/v1/uploads/large/complete", { token })
    lapse(token)
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.statusCode).toBe(200)
    expect(again.json().data.assetId).toBe(first.json().data.assetId)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(refundStorage).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.rows.size).toBe(1)
  })

  it("a file already recorded is never refused or removed by the repeat, even when its storage would not fit now", async () => {
    const token = await tokenFor()
    const first = await post("/v1/uploads/large/complete", { token })
    lapse(token)
    // The reservation's marker was not kept, and the storage is full now.
    store.redis.delete(`upload:large:reserved:${verifyLargeUploadToken(token)!.uploadId}`)
    vi.mocked(reserveStorageIfWithinLimit).mockResolvedValueOnce(false)
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.statusCode).toBe(200)
    expect(again.json().data.assetId).toBe(first.json().data.assetId)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("the running claim lives 3 minutes and is renewed every 30 seconds", () => {
    expect(CLAIM_TIMING).toEqual({ pendingTtlMs: 180_000, heartbeatMs: 30_000 })
  })

  it("an upload storage no longer knows and holds no object for is upload_not_found", async () => {
    const token = await tokenFor()
    store.joined.add(verifyLargeUploadToken(token)!.uploadId)
    store.objectGone = true
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("upload_not_found")
    expect(reserveStorageIfWithinLimit).not.toHaveBeenCalled()
  })

  it("a long legitimate run keeps its claim alive: a second /complete is 409, and only one reserves", async () => {
    await app.close()
    // The run outlasts the claim's life 2.5 times over; only the renewals keep it.
    app = await buildApp(undefined, { pendingTtlMs: 1_000, heartbeatMs: 100 })
    vi.mocked(readStoredMedia).mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 2_500))
      return { durationSec: 600, metadata: { width: 1, height: 1, durationSeconds: 600, codec: "h264" } }
    })
    const token = await tokenFor()
    const first = post("/v1/uploads/large/complete", { token })
    await new Promise((r) => setTimeout(r, 1_800))
    const second = await post("/v1/uploads/large/complete", { token })
    expect(second.statusCode).toBe(409)
    expect(second.json().error.code).toBe("upload_completing")
    expect((await first).statusCode).toBe(200)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(db.rows.size).toBe(1)
  }, scaledTimeout(10_000))

  it("a run whose claim lapsed stops before it reserves: the run that took over reserves once", async () => {
    vi.mocked(readStoredMedia).mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 100))
      return { durationSec: 600, metadata: { width: 1, height: 1, durationSeconds: 600, codec: "h264" } }
    })
    const token = await tokenFor()
    const first = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(readStoredMedia).toHaveBeenCalledTimes(1))
    lapse(token)
    const second = await post("/v1/uploads/large/complete", { token })
    expect(second.statusCode).toBe(200)
    const late = await first
    expect(late.statusCode).toBe(409)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(db.rows.size).toBe(1)
    // The answer the taker recorded is the one kept.
    expect((await post("/v1/uploads/large/complete", { token })).json()).toEqual(second.json())
  })
})

describe("nothing is left behind when the record fails", () => {
  it("a record that throws after the reservation refunds it and removes the file and the poster stored in time (500 upload_failed)", async () => {
    db.insertThrows = true
    const token = await tokenFor()
    const payload = verifyLargeUploadToken(token)!
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("upload_failed")
    expect(refundStorage).toHaveBeenCalledWith(USER, SIZE)
    const deleted = vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])
    expect(deleted).toEqual(expect.arrayContaining([payload.key, payload.key.replace(/\.mp4$/, "_thumb.png")]))
  })

  it("a late poster whose Media record is gone by then is removed", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 20 })
    let release!: (b: Buffer) => void
    vi.mocked(storedVideoPoster).mockReturnValueOnce(new Promise((r) => { release = r }))
    const token = await tokenFor()
    const payload = verifyLargeUploadToken(token)!
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(200)
    db.rows.clear()
    release(Buffer.from("png"))
    await settleLargeUploadBackgroundWork()
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toEqual([payload.key.replace(/\.mp4$/, "_thumb.png")])
  })
})

describe("/parts URLs never outlive the token", () => {
  it("are signed for the token's remaining life when that is under 6 hours", async () => {
    const token = await tokenFor()
    store.parts = store.parts.slice(0, 1)
    const exp = verifyLargeUploadToken(token)!.exp
    const now = Date.now()
    const later = vi.spyOn(Date, "now").mockReturnValue(now + 2 * 60 * 60 * 1000)
    try {
      vi.mocked(presignLargeUploadParts).mockClear()
      expect((await post("/v1/uploads/large/parts", { token })).statusCode).toBe(200)
      const expiresIn = vi.mocked(presignLargeUploadParts).mock.calls[0]![5]!
      expect(expiresIn).toBe(Math.floor((exp - (now + 2 * 60 * 60 * 1000)) / 1000))
      expect(expiresIn).toBeLessThan(6 * 60 * 60)
    } finally {
      later.mockRestore()
    }
  })
})

describe("take-over edges", () => {
  const claimOf = (token: string) => `upload:large:complete:${verifyToken(token)!.uploadId}`
  const lapse = (token: string) => {
    store.redis.delete(claimOf(token))
    store.expiry.delete(claimOf(token))
  }

  it("a join that finds the upload already joined by another run carries on from the joined file, recorded once", async () => {
    const token = await tokenFor()
    vi.mocked(completeLargeUpload).mockImplementationOnce(async (_key: string, uploadId: string) => {
      // The other run's join: the object at the key is this upload's (its tag).
      store.joined.add(uploadId)
      store.joinedTag = store.tags.get(uploadId)
      throw Object.assign(new Error("gone"), { name: "NoSuchUpload" })
    })
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(db.rows.size).toBe(1)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("a join that finds no upload and no file is upload_not_found: what was reserved before it is given back exactly once", async () => {
    const token = await tokenFor()
    store.objectGone = true
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw Object.assign(new Error("gone"), { name: "NoSuchUpload" })
    })
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.json().error.code).toBe("upload_not_found")
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(db.ledger.get(verifyToken(token)!.assetId!)!.state).toBe("refunded")
  })

  it("a join the lane refuses (closed meanwhile) gives back what was reserved before it, exactly once, and drops the parts", async () => {
    const { LargeUploadUnavailableError } = await import("../../lib/large-upload-storage.js")
    const token = await tokenFor()
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new LargeUploadUnavailableError()
    })
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(409)
    expect(abortLargeUpload).toHaveBeenCalled()
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(db.ledger.get(verifyToken(token)!.assetId!)!.state).toBe("refunded")
  })

  /** A token signed by the build before Media ids rode it: the same payload without `assetId`. */
  async function legacyToken(): Promise<string> {
    const { assetId: _id, ...rest } = verifyToken(await tokenFor())!
    return signLargeUploadToken(rest)
  }

  it("a token without a Media id records under one derived from its upload, so a take-over finds the record: one row", async () => {
    const token = await legacyToken()
    const uploadId = verifyToken(token)!.uploadId
    const first = await post("/v1/uploads/large/complete", { token })
    expect(first.json().data.assetId).toBe(legacyLargeUploadAssetId(uploadId))
    lapse(token)
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.statusCode).toBe(200)
    expect(again.json().data.assetId).toBe(first.json().data.assetId)
    expect(db.rows.size).toBe(1)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })

  it("a file the build before fixed ids recorded (under the database's id) is found by its key: no second row, nothing reserved", async () => {
    const token = await legacyToken()
    const payload = verifyToken(token)!
    store.joined.add(payload.uploadId)
    db.rows.set("db-minted-id", { id: "db-minted-id", user_id: USER, r2_key: payload.key, size_bytes: SIZE, metadata: {} })
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.assetId).toBe("db-minted-id")
    expect(db.rows.size).toBe(1)
    expect(reserveStorageIfWithinLimit).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
  })

  it("a bare running claim left by the build before owners is cut to the running claim's life, then taken over", async () => {
    await app.close()
    app = await buildApp(undefined, { pendingTtlMs: 100, heartbeatMs: 30 })
    const token = await tokenFor()
    store.redis.set(claimOf(token), "pending")
    store.expiry.set(claimOf(token), Date.now() + 24 * 60 * 60 * 1000)
    const busy = await post("/v1/uploads/large/complete", { token })
    expect(busy.statusCode).toBe(409)
    expect(store.expiry.get(claimOf(token))! - Date.now()).toBeLessThanOrEqual(100)
    await new Promise((r) => setTimeout(r, 150))
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
  })

  it("a late poster whose metadata write answered an error is kept: the write may have landed", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 20 })
    let release!: (b: Buffer) => void
    vi.mocked(storedVideoPoster).mockReturnValueOnce(new Promise((r) => { release = r }))
    const token = await tokenFor()
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(200)
    db.updateError = true
    release(Buffer.from("png"))
    await settleLargeUploadBackgroundWork()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("a late poster whose record could not be read is kept (the record may name it)", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 20 })
    let release!: (b: Buffer) => void
    vi.mocked(storedVideoPoster).mockReturnValueOnce(new Promise((r) => { release = r }))
    const token = await tokenFor()
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(200)
    db.lookupError = true
    release(Buffer.from("png"))
    await settleLargeUploadBackgroundWork()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.updates).toHaveLength(0)
  })
})

for (const path of ["ledger", "marker"] as const) {
  describe(`a file's storage is reserved and returned once across runs (${path === "ledger" ? "the database ledger" : "where storage is not counted per file: the owner-tagged marker"})`, () => {
    const claimOf = (token: string) => `upload:large:complete:${verifyToken(token)!.uploadId}`
    const lapse = (token: string) => {
      store.redis.delete(claimOf(token))
      store.expiry.delete(claimOf(token))
    }
    /** Bytes the account holds now: reservations that succeeded minus refunds. */
    const net = async () => {
      let n = 0
      for (const r of vi.mocked(reserveStorageIfWithinLimit).mock.results) if (r.type === "return" && (await r.value) === true) n += SIZE
      for (const c of vi.mocked(refundStorage).mock.calls) n -= Number(c[1])
      return n
    }
    beforeEach(() => {
      if (path === "marker") useMarker()
    })

    it("R1 reserves and stalls at its record; R2 takes over and records; R1 wakes: one row, one reservation, nothing removed", async () => {
      let wake!: () => void
      db.insertGate = new Promise((r) => { wake = r })
      const token = await tokenFor()
      const r1 = post("/v1/uploads/large/complete", { token })
      await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
      lapse(token)
      const r2 = await post("/v1/uploads/large/complete", { token })
      expect(r2.statusCode).toBe(200)
      wake()
      await r1
      expect(db.rows.size).toBe(1)
      expect(await net()).toBe(SIZE)
      expect(refundStorage).not.toHaveBeenCalled()
      expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
      expect((await post("/v1/uploads/large/complete", { token })).json()).toEqual(r2.json())
    })

    // The ledger refuses R1's record even from inside its insert (the insert trigger). The marker cannot see
    // an insert already under way, so there R1 stalls just before it (at its poster) and stops on waking.
    it("R2's record throws while R1 is stalled: the storage comes back once, and R1 never records the removed file", async () => {
      let wake!: () => void
      const gate = new Promise<void>((r) => { wake = r })
      if (path === "ledger") db.insertGate = gate
      else vi.mocked(storedVideoPoster).mockImplementationOnce(async () => { await gate; return Buffer.from("png") })
      const token = await tokenFor()
      const payload = verifyToken(token)!
      const r1 = post("/v1/uploads/large/complete", { token })
      if (path === "ledger") await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
      else await vi.waitFor(() => expect(storedVideoPoster).toHaveBeenCalledTimes(1))
      lapse(token)
      db.insertThrows = true
      const r2 = await post("/v1/uploads/large/complete", { token })
      expect(r2.statusCode).toBe(500)
      expect(r2.json().error.code).toBe("upload_failed")
      wake()
      const late = await r1
      expect(late.statusCode).not.toBe(200)
      expect(db.rows.size).toBe(0)
      expect(await net()).toBe(0)
      expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.filter((c) => c[0] === payload.key)).toHaveLength(1)
    })

    it("a run that died right after its reservation is taken over: counted once, recorded once", async () => {
      db.insertHangs = true
      const token = await tokenFor()
      void post("/v1/uploads/large/complete", { token })
      await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
      lapse(token)
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(200)
      expect(db.rows.size).toBe(1)
      expect(await net()).toBe(SIZE)
      // One charge: the run that took over adopts the stopped run's reservation, never reserves again.
      expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
      expect(refundStorage).not.toHaveBeenCalled()
      expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    })
  })
}

describe("give-backs decided by who holds the reservation", () => {
  const claimOf = (token: string) => `upload:large:complete:${verifyToken(token)!.uploadId}`
  const lapse = (token: string) => {
    store.redis.delete(claimOf(token))
    store.expiry.delete(claimOf(token))
  }

  it("marker: R1's record fails after R2 took the reservation over: R1 gives nothing back, removes nothing and is told the upload is being completed; R2 records", async () => {
    useMarker()
    let wakeR1!: () => void
    db.insertGate = new Promise((r) => { wakeR1 = r })
    let wakeR2!: () => void
    const r2Gate = new Promise<void>((r) => { wakeR2 = r })
    const token = await tokenFor()
    const r1 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    lapse(token)
    vi.mocked(storedVideoPoster).mockImplementationOnce(async () => { await r2Gate; return Buffer.from("png") })
    const r2 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(storedVideoPoster).toHaveBeenCalledTimes(2))
    db.insertError = { code: "XX000", message: "db down" }
    wakeR1()
    // R1's refusal is not the upload's: it no longer holds the work, so it records nothing and frees nothing.
    const lost = await r1
    expect(lost.statusCode).toBe(409)
    expect(lost.json().error.code).toBe("upload_completing")
    expect(refundStorage).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    wakeR2()
    expect((await r2).statusCode).toBe(200)
    expect(db.rows.size).toBe(1)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })

  it("a completion whose outcome could not be settled on its claim (Redis did not answer) leaves the open-upload slot alone", async () => {
    const token = await tokenFor()
    const real = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, ...rest: unknown[]) => {
      if (script === claimScripts.settle) throw new Error("connection lost")
      return (real as (...a: unknown[]) => Promise<unknown>)(script, ...rest)
    })
    try {
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(200)
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
  })

  it("a storage refusal after the claim lapsed (another run holds the work) removes nothing", async () => {
    const token = await tokenFor()
    const { supabase } = await import("../../lib/supabase.js")
    const real = vi.mocked(supabase.rpc).getMockImplementation()!
    vi.mocked(supabase.rpc).mockImplementation((async (name: string, args: Record<string, unknown>) => {
      if (name === "reserve_upload_storage_for") {
        store.redis.set(`upload:large:complete:${verifyToken(token)!.uploadId}`, "pending:another-run")
        return { data: "refused", error: null }
      }
      return real(name, args)
    }) as never)
    try {
      // That run's outcome is the upload's: this caller is told it is being completed.
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(409)
      expect(res.json().error.code).toBe("upload_completing")
    } finally {
      vi.mocked(supabase.rpc).mockImplementation(real as never)
    }
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("ledger: a run that finds the file's storage already given back records nothing, and drops only what it finds at the key", async () => {
    db.insertThrows = true
    const token = await tokenFor()
    expect((await post("/v1/uploads/large/complete", { token })).json().error.code).toBe("upload_failed")
    lapse(token)
    vi.mocked(deleteKeyRecordingFailure).mockClear()
    store.objectGone = false // the first run's delete did not land
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.statusCode).toBe(500)
    expect(again.json().error.code).toBe("upload_failed")
    expect(db.rows.size).toBe(0)
    expect(insertSpy).toHaveBeenCalledTimes(1)
    // Storage still holds the object the first run removed (its own join, by its tag): named by nothing, it is dropped
    // again, with its poster.
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toEqual([verifyToken(token)!.key, verifyToken(token)!.key.replace(/\.mp4$/, "_thumb.png")])
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })
})

describe("ledger: removals decided by the database", () => {
  const claimOf = (token: string) => `upload:large:complete:${verifyToken(token)!.uploadId}`
  const lapse = (token: string) => {
    store.redis.delete(claimOf(token))
    store.expiry.delete(claimOf(token))
  }

  it("a reserve whose answer was lost before the join: nothing is joined, the upload stays open, and the complete asked again finds the storage held (counted once)", async () => {
    db.reserveLosesAnswer = true
    const token = await tokenFor()
    const payload = verifyToken(token)!
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(500)
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(db.ledger.get(payload.assetId!)?.state).toBe("reserved")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.statusCode).toBe(200)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(refundStorage).not.toHaveBeenCalled()
    expect(db.ledger.get(payload.assetId!)?.state).toBe("recorded")
  })

  /** Run `body` with the named database function throwing (a network error) on its first call. */
  async function withFirstCallThrowing(fn: string, body: () => Promise<void>): Promise<void> {
    const { supabase } = await import("../../lib/supabase.js")
    const real = vi.mocked(supabase.rpc).getMockImplementation()!
    let thrown = false
    vi.mocked(supabase.rpc).mockImplementation((async (name: string, args: Record<string, unknown>) => {
      if (name === fn && !thrown) {
        thrown = true
        throw new Error("network")
      }
      return real(name, args)
    }) as never)
    try {
      await body()
    } finally {
      vi.mocked(supabase.rpc).mockImplementation(real as never)
    }
  }

  it("before migration 988, an unexpected error at the reserve after the join keeps the file: nothing says nobody else holds it", async () => {
    db.releaseMissing = true
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: 600, metadata: { width: 1, height: 1, durationSeconds: 600, codec: "h264" } })
    await withFirstCallThrowing("reserve_upload_storage", async () => {
      const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
      expect(res.json().error.code).toBe("upload_failed")
    })
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("an unexpected error at the reserve before the join: nothing is joined and nothing counted, the upload stays open", async () => {
    const token = await tokenFor()
    const payload = verifyToken(token)!
    await withFirstCallThrowing("reserve_upload_storage_for", async () => {
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(500)
      expect(res.json().error.code).not.toBe("upload_failed")
    })
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.has(payload.assetId!)).toBe(false)
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(200)
  })

  it("an unexpected error after the join (reserved before it): the file is released through the bound release, the reservation given back exactly once", async () => {
    const token = await tokenFor()
    const payload = verifyToken(token)!
    vi.mocked(presignLargeUploadRead).mockRejectedValueOnce(new Error("storage hiccup"))
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.json().error.code).toBe("upload_failed")
    expect(db.ledger.get(payload.assetId!)?.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(payload.key)
    expect(db.rows.size).toBe(0)
  })

  it("a process that stops between the reserve and the join: the daily cleanup finds the reserved row with nothing stored, deletes nothing, and gives the storage back once", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    const log = { warn: vi.fn() }
    const token = await tokenFor()
    const payload = verifyToken(token)!
    // The join never runs (the process went away right after the reserve): the run ends with no object at the key.
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("process stopped")
    })
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(500)
    expect(db.ledger.get(payload.assetId!)).toMatchObject({ state: "reserved", upload: payload.uploadId, key: payload.key })
    expect(store.joined.has(payload.uploadId)).toBe(false)
    store.objectGone = true // nothing stored at the key
    db.claimAll = true
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 1, failed: 0 })
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).not.toContain(payload.key)
    expect(db.ledger.get(payload.assetId!)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    // A second pass finds nothing left: given back once.
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 0, failed: 0 })
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a process that stops between the join and the record: the daily cleanup deletes the joined file (by its tag) and gives the storage back once", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    const log = { warn: vi.fn() }
    const token = await tokenFor()
    const payload = verifyToken(token)!
    // After the join the run loses its work (as a process that went away does) and touches nothing.
    vi.mocked(presignLargeUploadRead).mockImplementationOnce(async () => {
      store.redis.delete(`upload:large:complete:${payload.uploadId}`)
      throw new Error("process stopped")
    })
    await post("/v1/uploads/large/complete", { token })
    expect(db.ledger.get(payload.assetId!)).toMatchObject({ state: "reserved", upload: payload.uploadId, key: payload.key })
    expect(store.joined.has(payload.uploadId)).toBe(true)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    db.claimAll = true
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 1, failed: 0 })
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(payload.key)
    expect(db.ledger.get(payload.assetId!)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(db.rows.size).toBe(0)
  })

  it("a token from before object tags keeps the old order (joined, checked, then reserved): its refused file is deleted as before", async () => {
    const { objectTag: _tag, ...rest } = verifyToken(await tokenFor())!
    const token = signLargeUploadToken(rest)
    store.objectSize = SIZE - 1
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.json().error.code).toBe("size_mismatch")
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    expect(reserveStorageIfWithinLimit).not.toHaveBeenCalled()
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(rest.key)
  })

  it("a join that failed after the reserve, then an abort: the upload never joined, so its reservation is given back at once, exactly once", async () => {
    const token = await tokenFor()
    const payload = verifyToken(token)!
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("network")
    })
    expect((await post("/v1/uploads/large/complete", { token })).statusCode).toBe(500)
    expect(db.ledger.get(payload.assetId!)!.state).toBe("reserved")
    expect((await post("/v1/uploads/large/abort", { token })).json()).toEqual({ data: { aborted: true } })
    expect(db.ledger.get(payload.assetId!)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("a completion carried on from a join an earlier run left (reserved before it) releases the file with its reservation when refused: deleted, given back once, at once", async () => {
    const token = await tokenFor()
    const payload = verifyToken(token)!
    vi.mocked(presignLargeUploadRead).mockImplementationOnce(async () => {
      store.redis.delete(`upload:large:complete:${payload.uploadId}`)
      throw new Error("process stopped")
    })
    await post("/v1/uploads/large/complete", { token })
    expect(db.ledger.get(payload.assetId!)).toMatchObject({ state: "reserved", upload: payload.uploadId })
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC + 1, metadata: { width: 1, height: 1, durationSeconds: 0, codec: "h264" } })
    const again = await post("/v1/uploads/large/complete", { token })
    expect(again.json().error.code).toBe("media_too_long")
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(payload.key)
    expect(db.ledger.get(payload.assetId!)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })

  it("a stalled run's failed record while another run holds the work: it gives nothing back and removes nothing; the holder records", async () => {
    let wakeR1!: () => void
    db.insertGate = new Promise((r) => { wakeR1 = r })
    let wakeR2!: () => void
    const r2Gate = new Promise<void>((r) => { wakeR2 = r })
    const token = await tokenFor()
    const r1 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    lapse(token)
    vi.mocked(storedVideoPoster).mockImplementationOnce(async () => { await r2Gate; return Buffer.from("png") })
    const r2 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(storedVideoPoster).toHaveBeenCalledTimes(2))
    db.insertError = { code: "XX000", message: "db down" }
    wakeR1()
    expect((await r1).statusCode).not.toBe(200)
    expect(refundStorage).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    wakeR2()
    expect((await r2).statusCode).toBe(200)
    expect(db.rows.size).toBe(1)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
  })

  it("a stalled run whose record throws while another run holds the work gives nothing back and removes nothing", async () => {
    let failR1!: (e: Error) => void
    db.insertGate = new Promise<void>((_resolve, reject) => { failR1 = reject })
    let wakeR2!: () => void
    const r2Gate = new Promise<void>((r) => { wakeR2 = r })
    const token = await tokenFor()
    const r1 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    lapse(token)
    vi.mocked(storedVideoPoster).mockImplementationOnce(async () => { await r2Gate; return Buffer.from("png") })
    const r2 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(storedVideoPoster).toHaveBeenCalledTimes(2))
    failR1(new Error("connection lost"))
    expect((await r1).json().error.code).toBe("upload_completing")
    expect(refundStorage).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    wakeR2()
    expect((await r2).statusCode).toBe(200)
    expect(db.rows.size).toBe(1)
  })

  it("the daily cleanup asks the database for a bounded batch", async () => {
    const { returnStaleUploadReservations } = await import("../../lib/upload-storage-ledger.js")
    const { supabase } = await import("../../lib/supabase.js")
    expect(await returnStaleUploadReservations(500)).toBe(7)
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith("return_stale_upload_reservations", { p_limit: 500 })
  })
})

describe("unfinished files released by the hourly cleanup (migration 988)", () => {
  const log = { warn: vi.fn() }
  /** A file an upload joined and never recorded: its row (naming its upload, key and tag) and its object at the key. */
  const leftover = (assetId: string, key: string) => {
    db.ledger.set(assetId, { user: USER, bytes: SIZE, state: "reserved", upload: `up-${assetId}`, key, tag: `tag-${assetId}` })
    store.objects.set(key, { sizeBytes: SIZE, tag: `tag-${assetId}` })
  }

  it("deletes each file the database hands out, then gives its storage back exactly once", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    leftover("a-1", `uploads/video/${USER}/a-1.mp4`)
    leftover("a-2", `uploads/video/${USER}/a-2.mp4`)
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 2, failed: 0 })
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining([`uploads/video/${USER}/a-1.mp4`, `uploads/video/${USER}/a-2.mp4`]),
    )
    expect(refundStorage).toHaveBeenCalledTimes(2)
    expect(db.ledger.get("a-1")!.state).toBe("refunded")
    // A second run finds nothing more to give back.
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 0, failed: 0 })
    expect(refundStorage).toHaveBeenCalledTimes(2)
  })

  it("asks only for rows whose upload can no longer complete: older than an upload token lives, plus an hour", async () => {
    const { releaseUnfinishedUploads, UNFINISHED_RESERVATION_AGE_SEC } = await import("../../lib/large-upload-release.js")
    const { supabase } = await import("../../lib/supabase.js")
    expect(UNFINISHED_RESERVATION_AGE_SEC * 1000).toBeGreaterThanOrEqual(LARGE_UPLOAD_TOKEN_TTL_MS + 60 * 60 * 1000)
    // Well under the day the cleanup used to wait.
    expect(UNFINISHED_RESERVATION_AGE_SEC).toBeLessThanOrEqual(9 * 60 * 60)
    vi.mocked(supabase.rpc).mockClear()
    await releaseUnfinishedUploads(log)
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith("claim_unfinished_upload_reservations", { p_limit: 100, p_reserved_age_seconds: UNFINISHED_RESERVATION_AGE_SEC })
  })

  it("a row whose object this deployment's bucket does not have (gone, or another bucket's): finished and given back once, nothing deleted at its key", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    const key = `uploads/video/${USER}/m-1.mp4`
    leftover("m-1", key)
    store.objects.set(key, undefined as never)
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 1, failed: 0 })
    const deleted = vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])
    expect(deleted).not.toContain(key)
    expect(deleted).toEqual([key.replace(/\.mp4$/, "_thumb.png")])
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a row whose upload's completion claim is held right then is left for a later run: nothing deleted, nothing given back", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    leftover("h-1", `uploads/video/${USER}/h-1.mp4`)
    store.redis.set("upload:large:complete:up-h-1", "pending:a-live-claim")
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 0, failed: 1 })
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
    store.redis.delete("upload:large:complete:up-h-1")
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 1, failed: 0 })
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a file whose delete fails stays counted (releasing) for the next run; nothing is given back for it", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    leftover("b-1", `uploads/video/${USER}/b-1.mp4`)
    vi.mocked(deleteKeyRecordingFailure).mockRejectedValueOnce(new Error("storage down"))
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 0, failed: 1 })
    expect(db.ledger.get("b-1")!.state).toBe("releasing")
    expect(refundStorage).not.toHaveBeenCalled()
    // No Media row can take the id while it is being released (the insert trigger refuses it).
    const { supabase } = await import("../../lib/supabase.js")
    expect((await supabase.rpc("reserve_upload_storage", { p_user_id: USER, p_asset_id: "b-1", p_bytes: SIZE, p_enforce: true })).data).toBe("busy")
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 1, failed: 0 })
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a crash between the delete and the finish leaves a release the next run finishes once", async () => {
    const { releaseUnrecordedUpload, releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    leftover("c-1", `uploads/video/${USER}/c-1.mp4`)
    const { supabase } = await import("../../lib/supabase.js")
    const real = vi.mocked(supabase.rpc).getMockImplementation()!
    vi.mocked(supabase.rpc).mockImplementation((async (name: string, args: Record<string, unknown>) => {
      if (name === "finish_upload_storage_release") throw new Error("connection lost")
      return real(name, args)
    }) as never)
    try {
      const result = await releaseUnrecordedUpload({ userId: USER, assetId: "c-1", key: `uploads/video/${USER}/c-1.mp4`, uploadId: "up-c-1" }, log as never)
      expect(result).toBe("failed")
    } finally {
      vi.mocked(supabase.rpc).mockImplementation(real as never)
    }
    expect(db.ledger.get("c-1")!.state).toBe("releasing")
    expect(refundStorage).not.toHaveBeenCalled()
    db.claimAll = true
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 1, failed: 0 })
    expect(refundStorage).toHaveBeenCalledTimes(1)
    // A second release of the same file gives nothing back again.
    expect(await releaseUnrecordedUpload({ userId: USER, assetId: "c-1", key: `uploads/video/${USER}/c-1.mp4`, uploadId: "up-c-1" }, log as never)).toBe("released")
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("an object at the key that is no longer the row's file (another upload's tag, or no tag) is kept; its own tag is released whatever its size; storage given back once each", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    leftover("g-1", `uploads/video/${USER}/g-1.mp4`)
    store.objects.set(`uploads/video/${USER}/g-1.mp4`, { sizeBytes: SIZE, tag: "a-later-uploads-tag" })
    leftover("g-2", `uploads/video/${USER}/g-2.mp4`)
    store.objects.set(`uploads/video/${USER}/g-2.mp4`, { sizeBytes: SIZE + MIB, tag: "tag-g-2" })
    leftover("g-3", `uploads/video/${USER}/g-3.mp4`)
    db.ledger.get("g-3")!.tag = null // a row with no tag: nothing can show the object is its file
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 3, failed: 0 })
    // g-2 carries its row's tag (a join refused for its size has another size): deleted. The others are kept.
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toEqual([`uploads/video/${USER}/g-2.mp4`, `uploads/video/${USER}/g-2_thumb.png`])
    for (const id of ["g-1", "g-2", "g-3"]) expect(db.ledger.get(id)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(3)
  })

  it("a release asked for one upload never touches another upload's reservation under the same id", async () => {
    const { releaseUnrecordedUpload } = await import("../../lib/large-upload-release.js")
    leftover("h-1", `uploads/video/${USER}/h-1.mp4`)
    const result = await releaseUnrecordedUpload({ userId: USER, assetId: "h-1", key: `uploads/video/${USER}/h-1.mp4`, uploadId: "another-upload" }, log as never)
    expect(result).toBe("other")
    expect(db.ledger.get("h-1")).toMatchObject({ state: "reserved", upload: "up-h-1" })
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
  })

  it("when it cannot be told whether this upload is the newest (Redis cannot say), a start is still opening another, or it is not, nothing of the other upload is touched", async () => {
    const { releaseStoppedReservation } = await import("../../lib/large-upload-release.js")
    const { keyedUploadIsCurrent } = await import("../../lib/large-upload-start-key.js")
    const failing = { get: async () => { throw new Error("redis down") }, set: async () => "OK", eval: async () => 0 }
    const keyed = { v: 1 as const, userId: USER, key: "k", uploadId: "u", sizeBytes: 1, partSize: 1, mimeType: "video/mp4", filename: "f.mp4", category: "video" as const, keyed: true as const, startKeyDigest: "a".repeat(64), exp: Date.now() + 1000 }
    expect(await keyedUploadIsCurrent(keyed, failing)).toBe("unknown")
    expect(await keyedUploadIsCurrent({ ...keyed, startKeyDigest: undefined })).toBeNull()
    // No entry at all (one that could not be named, or lost): cannot be told.
    expect(await keyedUploadIsCurrent(keyed, { ...failing, get: async () => null })).toBeNull()
    expect(await keyedUploadIsCurrent({ ...keyed, keyed: undefined })).toBe("current")
    // A start still opening another upload (it may fail): not yet decided.
    expect(await keyedUploadIsCurrent(keyed, { ...failing, get: async () => "starting:owner" })).toBe("starting")
    // An entry that holds no valid token: cannot be told.
    expect(await keyedUploadIsCurrent(keyed, { ...failing, get: async () => "not-a-token" })).toBeNull()
    leftover("k-1", `uploads/video/${USER}/k-1.mp4`)
    for (const [verdict, answer] of [["unknown", "busy"], ["starting", "busy"], ["not", "ended"]] as const) {
      const input = { userId: USER, assetId: "k-1", uploadId: "this-upload", key: `uploads/video/${USER}/k-1.mp4`, exp: Date.now() + LARGE_UPLOAD_TOKEN_TTL_MS, isCurrent: async () => verdict }
      expect(await releaseStoppedReservation(input, log as never)).toBe(answer)
    }
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.has("upload:large:complete:up-k-1")).toBe(false)
    expect(db.ledger.get("k-1")!.state).toBe("reserved")
  })

  it("a reservation that was not provably made before this upload started is never shut from an empty claim (it may be a newer upload's, open for a retry)", async () => {
    const { releaseStoppedReservation, LARGE_UPLOAD_TOKEN_LIFE_MS } = await import("../../lib/large-upload-release.js")
    expect(LARGE_UPLOAD_TOKEN_LIFE_MS).toBe(LARGE_UPLOAD_TOKEN_TTL_MS)
    leftover("j-1", `uploads/video/${USER}/j-1.mp4`)
    db.ledger.get("j-1")!.at = Date.now()
    // A late completion of an upload that started an hour ago (its token's exp less the token's life).
    const input = { userId: USER, assetId: "j-1", uploadId: "older-upload", key: `uploads/video/${USER}/j-1.mp4`, exp: Date.now() - 60 * 60 * 1000 + LARGE_UPLOAD_TOKEN_TTL_MS, isCurrent: async () => null }
    expect(await releaseStoppedReservation(input, log as never)).toBe("busy")
    expect(store.redis.has("upload:large:complete:up-j-1")).toBe(false)
    expect(db.ledger.get("j-1")!.state).toBe("reserved")
    expect(abortLargeUpload).not.toHaveBeenCalled()
    // Once that upload's completion has ended on its own (settled), it is released.
    store.redis.set("upload:large:complete:up-j-1", JSON.stringify({ kind: "refused", status: 409, body: { error: { code: "upload_ended", message: "ended" } } }))
    expect(await releaseStoppedReservation(input, log as never)).toBe("released")
    expect(db.ledger.get("j-1")!.state).toBe("refunded")
  })

  it("an earlier upload's reservation is released only once its completion is settled as ended: a settle that does not land touches nothing", async () => {
    const { releaseStoppedReservation } = await import("../../lib/large-upload-release.js")
    leftover("i-1", `uploads/video/${USER}/i-1.mp4`)
    redisEval.mockResolvedValueOnce(0) // the settle: another run took the claim meanwhile
    const input = { userId: USER, assetId: "i-1", uploadId: "newer-upload", key: `uploads/video/${USER}/i-1.mp4`, exp: Date.now() + LARGE_UPLOAD_TOKEN_TTL_MS, isCurrent: async () => null }
    expect(await releaseStoppedReservation(input, log as never)).toBe("busy")
    expect(db.ledger.get("i-1")!.state).toBe("reserved")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
    // That run's claim lapses; asked again: settled as ended first, then released (its own file deleted, by its tag).
    store.redis.delete("upload:large:complete:up-i-1")
    expect(await releaseStoppedReservation(input, log as never)).toBe("released")
    expect(store.redis.get("upload:large:complete:up-i-1")).toContain("upload_ended")
    expect(db.ledger.get("i-1")!.state).toBe("refunded")
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(`uploads/video/${USER}/i-1.mp4`)
  })

  it("a key outside the account's own upload folder is never deleted, and stays counted", async () => {
    const { releaseUnfinishedUploads, releaseUnrecordedUpload } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    leftover("f-1", "uploads/video/00000000-0000-4000-8000-0000000000ff/f-1.mp4")
    expect(await releaseUnfinishedUploads(log)).toEqual({ released: 0, failed: 1 })
    expect(await releaseUnrecordedUpload({ userId: USER, assetId: "f-1", key: "uploads/video/00000000-0000-4000-8000-0000000000ff/f-1.mp4", uploadId: "up-f-1" }, log as never)).toBe("failed")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
  })

  it("a file a Media row has is never released", async () => {
    const { releaseUnrecordedUpload } = await import("../../lib/large-upload-release.js")
    leftover("d-1", `uploads/video/${USER}/d-1.mp4`)
    db.rows.set("d-1", { id: "d-1", user_id: USER, r2_key: `uploads/video/${USER}/d-1.mp4` } as never)
    expect(await releaseUnrecordedUpload({ userId: USER, assetId: "d-1", key: `uploads/video/${USER}/d-1.mp4`, uploadId: "up-d-1" }, log as never)).toBe("recorded")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
  })

  it("before the migration: the cleanup does nothing, and a release keeps the file", async () => {
    const { releaseUnfinishedUploads, releaseUnrecordedUpload } = await import("../../lib/large-upload-release.js")
    db.releaseMissing = true
    leftover("e-1", `uploads/video/${USER}/e-1.mp4`)
    expect(await releaseUnfinishedUploads(log)).toBeNull()
    expect(await releaseUnrecordedUpload({ userId: USER, assetId: "e-1", key: `uploads/video/${USER}/e-1.mp4`, uploadId: "up-e-1" }, log as never)).toBe("unavailable")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.get("e-1")!.state).toBe("reserved")
  })

  it("before the migration a reserve falls back to the ledger's first call, and a file is still charged once", async () => {
    db.releaseMissing = true
    const { supabase } = await import("../../lib/supabase.js")
    const real = vi.mocked(supabase.rpc).getMockImplementation()!
    vi.mocked(supabase.rpc).mockImplementation((async (name: string, args: Record<string, unknown>) => {
      if (name === "reserve_upload_storage_for") return { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
      return real(name, args)
    }) as never)
    try {
      const res = await post("/v1/uploads/large/complete", { token: await tokenFor() })
      expect(res.statusCode).toBe(200)
    } finally {
      vi.mocked(supabase.rpc).mockImplementation(real as never)
    }
    expect(vi.mocked(supabase.rpc).mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(["reserve_upload_storage_for", "reserve_upload_storage"]))
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(db.rows.size).toBe(1)
  })
})

describe("where the reservation is kept", () => {
  it("where storage is not counted per file, the account-total calls with the marker: the database's ledger is never asked", async () => {
    useMarker()
    const { supabase } = await import("../../lib/supabase.js")
    expect((await post("/v1/uploads/large/complete", { token: await tokenFor() })).statusCode).toBe(200)
    expect((await post("/v1/uploads/large/complete", { token: await tokenFor() })).statusCode).toBe(200)
    expect(vi.mocked(supabase.rpc).mock.calls.filter((c) => String(c[0]).includes("upload_storage"))).toHaveLength(0)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(2)
    expect([...store.redis.keys()].filter((k) => k.startsWith("upload:large:reserved:"))).toHaveLength(2)
  })

  it("where the ledger's function does not answer, the complete answers 500 upload_failed: never the marker", async () => {
    const { supabase } = await import("../../lib/supabase.js")
    const rpc = vi.mocked(supabase.rpc)
    const real = rpc.getMockImplementation()!
    rpc.mockImplementation(((name: string, args: Record<string, unknown>) =>
      name.startsWith("reserve_upload_storage") ? Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }) : real(name, args)) as never)
    try {
      const token = await tokenFor()
      const res = await post("/v1/uploads/large/complete", { token })
      expect(res.statusCode).toBe(500)
      expect(res.json().error.code).toBe("upload_failed")
      expect([...store.redis.keys()].filter((k) => k.startsWith("upload:large:reserved:"))).toHaveLength(0)
      expect(db.rows.size).toBe(0)
    } finally {
      rpc.mockImplementation(real)
    }
  })

  it("where storage is not counted per file, a link's or key's id is free without asking the database for a reservation row", async () => {
    useMarker()
    const { reopenShutReservation } = await import("../../lib/large-upload-release.js")
    const { supabase } = await import("../../lib/supabase.js")
    vi.mocked(supabase.from).mockClear()
    // A row as only the ledger writes it: never read where no ledger is kept.
    db.ledger.set("id-x", { user: USER, bytes: SIZE, state: "reserved", upload: "up-other", key: `uploads/video/${USER}/id-x.mp4`, tag: "t" })
    expect(await reopenShutReservation(USER, "id-x", { warn: vi.fn() }, "any")).toBe("free")
    expect(vi.mocked(supabase.from).mock.calls.filter((c) => c[0] === "upload_storage_reservations")).toHaveLength(0)
  })

  it("with the ledger, the reservation is the database's: no marker is written", async () => {
    expect((await post("/v1/uploads/large/complete", { token: await tokenFor() })).statusCode).toBe(200)
    expect([...store.redis.keys()].filter((k) => k.startsWith("upload:large:reserved:"))).toHaveLength(0)
    expect([...db.ledger.values()].map((r) => r.state)).toEqual(["recorded"])
  })
})

describe("POST /v1/uploads/large/start with an Idempotency-Key", () => {
  const KEY = "lane-key-0001"
  const keyedStart = (body: Record<string, unknown> = {}, key = KEY) =>
    app.inject({
      method: "POST",
      url: "/v1/uploads/large/start",
      payload: { filename: "talk.mp4", mimeType: "video/mp4", sizeBytes: SIZE, ...body },
      headers: { "x-user": USER, "idempotency-key": key },
    })
  type Opened = { state: string; token: string; partSize: number; partUrls: string[]; received: Array<{ partNumber: number; sizeBytes: number }> }

  it("opens the upload under the Media id derived from the key, in a token that says so", async () => {
    const res = await keyedStart()
    expect(res.statusCode).toBe(200)
    const body = res.json() as Opened
    expect(body).toMatchObject({ state: "open", partSize: largeUploadPartSize(SIZE), received: [] })
    const payload = verifyLargeUploadToken(body.token)!
    expect(payload.assetId).toBe(uploadAssetIdForKey(USER, KEY))
    expect(payload.keyed).toBe(true)
    expect(payload.key).toBe(`uploads/video/${USER}/${uploadAssetIdForKey(USER, KEY)}.mp4`)
    // The key itself is never written to Redis.
    expect([...store.redis.keys()].some((k) => k.includes(KEY))).toBe(false)
    expect(store.redis.get(startKeyRedisKey(USER, KEY))).toBe(body.token)
  })

  it("a malformed key is 400 before anything is opened", async () => {
    const res = await keyedStart({}, "short")
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("sent again while open: the same upload, the parts storage holds and fresh URLs — no second upload, no new slot or start", async () => {
    const first = (await keyedStart()).json() as Opened
    store.parts = [{ partNumber: 2, etag: '"e2"', sizeBytes: 16 * MIB }]
    const again = await keyedStart()
    expect(again.statusCode).toBe(200)
    expect(again.headers["idempotent-replayed"]).toBe("true")
    const body = again.json() as Opened
    expect(body.state).toBe("open")
    expect(body.token).toBe(first.token)
    expect(body.received).toEqual([{ partNumber: 2, sizeBytes: 16 * MIB }])
    expect(body.partUrls).toHaveLength(3)
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
    expect(claimLargeUploadSlot).toHaveBeenCalledTimes(1)
    expect(checkStorageQuota).toHaveBeenCalledTimes(1)
    // The fresh URLs never outlive the token.
    const [, , , , only, expiresIn] = vi.mocked(presignLargeUploadParts).mock.calls[1]!
    expect(only).toBeUndefined()
    expect(expiresIn).toBeLessThanOrEqual(6 * 60 * 60)
  })

  it("another size or type with the key is 422 idempotency_key_reused, and the open upload is untouched", async () => {
    await keyedStart()
    for (const body of [{ sizeBytes: SIZE + 1 }, { filename: "talk.mov", mimeType: "video/quicktime" }]) {
      const res = await keyedStart(body)
      expect(res.statusCode).toBe(422)
      expect(res.json().error.code).toBe("idempotency_key_reused")
    }
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
  })

  it("a second start while the first is still opening is 409 upload_in_progress", async () => {
    store.redis.set(startKeyRedisKey(USER, KEY), "starting:someone")
    const res = await keyedStart()
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_in_progress")
    expect(res.headers["retry-after"]).toBe("3")
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("a start refused for the account (no slot) frees the key, so the next start with it opens the upload", async () => {
    store.slotAnswer = "too_many_open"
    expect((await keyedStart()).statusCode).toBe(429)
    expect(store.redis.get(startKeyRedisKey(USER, KEY))).toBeUndefined()
    store.slotAnswer = "taken"
    expect((await keyedStart()).json().state).toBe("open")
  })

  it("after completion: the recorded file, as complete answered it — and GET /v1/uploads/by-key/:key answers it too", async () => {
    const { token } = (await keyedStart()).json() as Opened
    const done = await post("/v1/uploads/large/complete", { token })
    expect(done.statusCode).toBe(200)
    const data = done.json().data as Record<string, unknown>
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ sent_size_bytes: SIZE }) }))

    const again = await keyedStart()
    expect(again.statusCode).toBe(200)
    expect(again.headers["idempotent-replayed"]).toBe("true")
    const replay = again.json() as { state: string; data: Record<string, unknown> }
    expect(replay.state).toBe("completed")
    expect(replay.data).toMatchObject({ assetId: data.assetId, url: data.url, r2Key: data.r2Key, sizeBytes: SIZE, category: "video" })
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
    // Another size with the key is another file.
    expect((await keyedStart({ sizeBytes: SIZE - 1 })).statusCode).toBe(422)

    const byKey = Fastify({ logger: false })
    byKey.addHook("preHandler", async (req) => {
      req.userId = USER
    })
    await byKey.register(uploadByKeyRoutes)
    try {
      const read = await byKey.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}?sentBytes=${SIZE}` })
      expect(read.statusCode).toBe(200)
      expect(read.json().data).toMatchObject({ assetId: data.assetId, url: data.url })
      expect((await byKey.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}?sentBytes=${SIZE + 1}` })).statusCode).toBe(422)
    } finally {
      await byKey.close()
    }
  })

  it("while it is being completed: start is 409 upload_completing, and by-key is 409 upload_in_progress", async () => {
    const { token } = (await keyedStart()).json() as Opened
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`, "pending:other")
    const res = await keyedStart()
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_completing")

    const byKey = Fastify({ logger: false })
    byKey.addHook("preHandler", async (req) => {
      req.userId = USER
    })
    await byKey.register(uploadByKeyRoutes)
    try {
      const read = await byKey.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
      expect(read.statusCode).toBe(409)
      expect(read.json().error.code).toBe("upload_in_progress")
    } finally {
      await byKey.close()
    }
  })

  it("a refusal the same bytes can never pass is answered again; any other ending opens a new upload", async () => {
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: 3600, metadata: { durationSeconds: 3600 } as never })
    const { token } = (await keyedStart()).json() as Opened
    expect((await post("/v1/uploads/large/complete", { token })).json().error.code).toBe("media_too_long")
    const again = await keyedStart()
    expect(again.statusCode).toBe(422)
    expect(again.json().error.code).toBe("media_too_long")
    expect(createLargeUpload).toHaveBeenCalledTimes(1)

    // Storage full at completion can change: the same key opens anew.
    vi.mocked(reserveStorageIfWithinLimit).mockResolvedValueOnce(false)
    const other = "lane-key-0002"
    const opened = (await keyedStart({}, other)).json() as Opened
    store.joined.clear()
    expect((await post("/v1/uploads/large/complete", { token: opened.token })).statusCode).toBe(413)
    const retried = (await keyedStart({}, other)).json() as Opened
    expect(retried.state).toBe("open")
    expect(retried.token).not.toBe(opened.token)
    expect(createLargeUpload).toHaveBeenCalledTimes(3)
  })

  it("an upload storage no longer holds is replaced by a new one; one already joined is answered with every part received", async () => {
    const first = (await keyedStart()).json() as Opened
    const { uploadId } = verifyLargeUploadToken(first.token)!
    store.joined.add(uploadId)
    const joined = (await keyedStart()).json() as Opened
    expect(joined.token).toBe(first.token)
    expect(joined.received.map((p) => p.partNumber)).toEqual([1, 2, 3])
    expect(createLargeUpload).toHaveBeenCalledTimes(1)

    store.objectGone = true
    const replaced = (await keyedStart()).json() as Opened
    expect(replaced.state).toBe("open")
    expect(replaced.token).not.toBe(first.token)
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
  })

  it("an upload whose token is about to expire is dropped and a new one opened", async () => {
    const first = (await keyedStart()).json() as Opened
    const payload = verifyLargeUploadToken(first.token)!
    const soon = signLargeUploadToken({ ...payload, exp: Date.now() + 10 * 60 * 1000 })
    store.redis.set(startKeyRedisKey(USER, KEY), soon)
    const res = (await keyedStart()).json() as Opened
    expect(res.token).not.toBe(soon)
    expect(abortLargeUpload).toHaveBeenCalledWith(payload.key, payload.uploadId)
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, payload.key)
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
  })

  it("two uploads opened with one key (its entry lost): the second's complete answers the first's file and never joins over it", async () => {
    const a = (await keyedStart()).json() as Opened
    store.redis.delete(startKeyRedisKey(USER, KEY))
    const b = (await keyedStart()).json() as Opened
    expect(b.token).not.toBe(a.token)
    const first = await post("/v1/uploads/large/complete", { token: a.token })
    expect(first.statusCode).toBe(200)
    const second = await post("/v1/uploads/large/complete", { token: b.token })
    expect(second.statusCode).toBe(200)
    expect(second.json().data).toMatchObject({ assetId: first.json().data.assetId, url: first.json().data.url })
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(insertSpy).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(abortLargeUpload).toHaveBeenCalledWith(verifyLargeUploadToken(b.token)!.key, verifyLargeUploadToken(b.token)!.uploadId)
  })

  /** A by-key app for USER. */
  async function byKeyApp(user = USER) {
    const built = Fastify({ logger: false })
    built.addHook("preHandler", async (req) => {
      req.userId = user
    })
    await built.register(uploadByKeyRoutes)
    return built
  }

  /** The same key's file recorded by POST /v1/upload: the key's id, another object, a digest of what it sent. */
  function directRow(sentBytes: number) {
    const id = uploadAssetIdForKey(USER, KEY)
    const r2Key = `uploads/video/${USER}/direct-object.mp4`
    return {
      id,
      user_id: USER,
      type: "video",
      filename: "talk.mp4",
      mime_type: "video/mp4",
      size_bytes: sentBytes,
      r2_key: r2Key,
      r2_url: `https://cdn.test/${r2Key}`,
      metadata: { sent_size_bytes: sentBytes, sent_sha256: "a".repeat(64) },
      restricted_at: null,
    }
  }

  for (const ledger of [true, false]) for (const [label, sent, status] of [
    ["the same size: complete answers that record", SIZE, 200],
    ["another size: 422 idempotency_key_reused", SIZE - 1, 422],
  ] as const) {
    it(`POST /v1/upload records the key's file while complete runs (${label}); this upload's own object and storage are given back (${ledger ? "ledger" : "marker"})`, async () => {
      if (!ledger) useMarker()
      const { token } = (await keyedStart()).json() as Opened
      const ownKey = verifyLargeUploadToken(token)!.key
      let open!: () => void
      db.insertGate = new Promise<void>((resolve) => {
        open = resolve
      })
      const completing = post("/v1/uploads/large/complete", { token })
      // The direct route's record lands while this run waits at its own insert.
      await vi.waitFor(() => expect(insertSpy).toHaveBeenCalled())
      const row = directRow(sent)
      db.rows.set(row.id, row)
      const ledgerRow = db.ledger.get(row.id)
      if (ledgerRow?.state === "reserved") ledgerRow.state = "recorded" // the insert trigger, for the direct route's row
      open()
      const res = await completing
      expect(res.statusCode).toBe(status)
      if (status === 200) expect(res.json().data).toMatchObject({ assetId: row.id, r2Key: row.r2_key, url: row.r2_url })
      else expect(res.json().error.code).toBe("idempotency_key_reused")
      expect(deleteKeyRecordingFailure).toHaveBeenCalledWith(ownKey, "media")
      expect(refundStorage).toHaveBeenCalledTimes(1)
      // The lane counted nothing that stays: the direct route's record counted its own bytes.
      expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.length - vi.mocked(refundStorage).mock.calls.length).toBe(0)
      // The record is the direct route's, untouched.
      expect(db.rows.get(row.id)!.r2_key).toBe(row.r2_key)
      expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.some(([k]) => k === row.r2_key)).toBe(false)
    })
  }

  /** Complete `token` while `row` lands at the key's id during this run's own insert (the insert trigger included). */
  async function completeWhileRecorded(token: string, row: Omit<ReturnType<typeof directRow>, "metadata"> & { metadata: Record<string, unknown> }) {
    let open!: () => void
    db.insertGate = new Promise<void>((resolve) => {
      open = resolve
    })
    const completing = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalled())
    db.rows.set(row.id, row)
    const ledgerRow = db.ledger.get(row.id)
    if (ledgerRow?.state === "reserved") ledgerRow.state = "recorded"
    open()
    return completing
  }

  it("a poster that comes after the answer of a run that lost to POST /v1/upload is never written onto that record, and is removed", async () => {
    await app.close()
    app = await buildApp({ joinProbeMs: 10_000, posterMs: 20 })
    let finish!: (b: Buffer) => void
    vi.mocked(storedVideoPoster).mockReturnValueOnce(new Promise<Buffer>((r) => { finish = r }))
    const { token } = (await keyedStart()).json() as Opened
    const posterKey = verifyLargeUploadToken(token)!.key.replace(/\.mp4$/, "_thumb.png")
    const row = directRow(SIZE)
    const res = await completeWhileRecorded(token, row)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toMatchObject({ assetId: row.id, r2Key: row.r2_key })
    vi.mocked(deleteKeyRecordingFailure).mockClear()
    finish(Buffer.from("png"))
    await settleLargeUploadBackgroundWork()
    expect(db.updates).toHaveLength(0)
    expect((db.rows.get(row.id)!.metadata as Record<string, unknown>).thumbnail_url).toBeUndefined()
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(posterKey)
  })

  for (const ledger of [true, false]) it(`a record the lane wrote under the key's id that names another object owns the ledger's reservation: nothing is refunded on the ledger, this run's marker reservation is (${ledger ? "ledger" : "marker"})`, async () => {
    if (!ledger) useMarker()
    const { token } = (await keyedStart()).json() as Opened
    const laneRow = { ...directRow(SIZE), metadata: { sent_size_bytes: SIZE } }
    const res = await completeWhileRecorded(token, laneRow)
    expect(res.statusCode).toBe(200)
    expect(refundStorage).toHaveBeenCalledTimes(ledger ? 0 : 1)
  })

  it("marker: a run that took a stopped run's reservation over gives it back once when POST /v1/upload records the key's file", async () => {
    useMarker()
    const { token } = (await keyedStart()).json() as Opened
    const claim = `upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`
    let open!: () => void
    db.insertGate = new Promise<void>((resolve) => {
      open = resolve
    })
    const r1 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    // R1 stops renewing its claim: R2 takes the work, and the reservation, over.
    store.redis.delete(claim)
    store.expiry.delete(claim)
    let openR2!: () => void
    db.insertGate = new Promise<void>((resolve) => {
      openR2 = resolve
    })
    const r2 = post("/v1/uploads/large/complete", { token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(2))
    const row = directRow(SIZE)
    db.rows.set(row.id, row)
    open()
    openR2()
    expect((await r2).statusCode).toBe(200)
    await r1
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(1)
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a record that names another object, found before the join, removes the object and poster an earlier run of this upload joined", async () => {
    const { token } = (await keyedStart()).json() as Opened
    const ownKey = verifyLargeUploadToken(token)!.key
    store.joined.add(verifyLargeUploadToken(token)!.uploadId) // an earlier run of this upload joined its parts
    const row = directRow(SIZE)
    db.rows.set(row.id, row)
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toMatchObject({ assetId: row.id, r2Key: row.r2_key })
    const removed = vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])
    expect(removed).toEqual(expect.arrayContaining([ownKey, ownKey.replace(/\.mp4$/, "_thumb.png")]))
    expect(removed).not.toContain(row.r2_key)
  })

  it("a record that names another object, found before the join, never removes another upload's file at the key (its tag)", async () => {
    const { token } = (await keyedStart()).json() as Opened
    const ownKey = verifyLargeUploadToken(token)!.key
    store.objectTag = "another-uploads-tag" // the object at the shared key is another upload's join
    const row = directRow(SIZE)
    db.rows.set(row.id, row)
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).not.toContain(ownKey)
  })

  it("a record found before the join that names this upload's own object removes nothing", async () => {
    const { token } = (await keyedStart()).json() as Opened
    const ownKey = verifyLargeUploadToken(token)!.key
    const row = { ...directRow(SIZE), r2_key: ownKey, r2_url: `https://cdn.test/${ownKey}`, metadata: { sent_size_bytes: SIZE } }
    db.rows.set(row.id, row)
    const res = await post("/v1/uploads/large/complete", { token })
    expect(res.statusCode).toBe(200)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  for (const ledger of [true, false]) it(`two completes at once for two uploads one key opened (its entry lost): one record, one charge, and neither deletes the object it names (${ledger ? "ledger" : "marker"})`, async () => {
    if (!ledger) useMarker()
    const a = (await keyedStart()).json() as Opened
    store.redis.delete(startKeyRedisKey(USER, KEY))
    const b = (await keyedStart()).json() as Opened
    expect(verifyLargeUploadToken(a.token)!.key).toBe(verifyLargeUploadToken(b.token)!.key)
    let open!: () => void
    db.insertGate = new Promise<void>((resolve) => {
      open = resolve
    })
    const first = post("/v1/uploads/large/complete", { token: a.token })
    let rb: Awaited<ReturnType<typeof post>>
    if (ledger) {
      // The ledger binds the id's reservation to the upload that made it: while A completes, B is asked to wait,
      // never recording its file under A's reservation, and deletes nothing.
      await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
      const waiting = await post("/v1/uploads/large/complete", { token: b.token })
      expect(waiting.statusCode).toBe(503)
      expect(waiting.json().error.code).toBe("large_upload_busy")
      open()
      expect((await first).statusCode).toBe(200)
      rb = await post("/v1/uploads/large/complete", { token: b.token })
    } else {
      const second = post("/v1/uploads/large/complete", { token: b.token })
      await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(2))
      open()
      rb = await second
    }
    const ra = await first
    expect(ra.statusCode).toBe(200)
    expect(rb.statusCode).toBe(200)
    expect(rb.json().data.assetId).toBe(ra.json().data.assetId)
    expect(db.rows.size).toBe(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    // Whatever each run counted, the file is counted once.
    expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.length - vi.mocked(refundStorage).mock.calls.length).toBe(1)
  })

  it("a reservation another upload still holds is never taken over while that upload can complete; once that upload stopped, it is shut and released first, then the new file is charged once", async () => {
    const a = (await keyedStart()).json() as Opened
    const pa = verifyLargeUploadToken(a.token)!
    // A's completion reserved and stopped before recording (its claim gone with its process).
    db.ledger.set(pa.assetId!, { user: USER, bytes: SIZE, state: "reserved", upload: pa.uploadId, key: pa.key })
    store.redis.delete(`upload:large:complete:${pa.uploadId}`)
    store.redis.delete(startKeyRedisKey(USER, KEY))
    const b = (await keyedStart({ sizeBytes: SIZE + MIB })).json() as Opened
    const pb = verifyLargeUploadToken(b.token)!
    store.objectSize = SIZE + MIB
    const res = await post("/v1/uploads/large/complete", { token: b.token })
    expect(res.statusCode).toBe(200)
    // A's storage given back once, B's counted once; A's file deleted unless B's join replaced it at the same key.
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(refundStorage).toHaveBeenCalledWith(USER, SIZE)
    expect(db.ledger.get(pa.assetId!)).toMatchObject({ state: "recorded", upload: pb.uploadId, bytes: SIZE + MIB })
    // A can never complete now.
    const late = await post("/v1/uploads/large/complete", { token: a.token })
    expect(late.statusCode).toBe(409)
    expect(late.json().error.code).toBe("upload_ended")
  })

  it("a reservation another upload holds while its completion runs: the new upload is asked to wait, and nothing of the earlier one is touched", async () => {
    const a = (await keyedStart()).json() as Opened
    const pa = verifyLargeUploadToken(a.token)!
    db.ledger.set(pa.assetId!, { user: USER, bytes: SIZE, state: "reserved", upload: pa.uploadId, key: pa.key })
    store.redis.set(`upload:large:complete:${pa.uploadId}`, "pending:running")
    store.redis.delete(startKeyRedisKey(USER, KEY))
    const b = (await keyedStart({ sizeBytes: SIZE + MIB })).json() as Opened
    store.objectSize = SIZE + MIB
    const res = await post("/v1/uploads/large/complete", { token: b.token })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("large_upload_busy")
    // Asked again: the answer says when.
    expect(res.headers["retry-after"]).toBe("3")
    expect(db.ledger.get(pa.assetId!)).toMatchObject({ state: "reserved", upload: pa.uploadId, bytes: SIZE })
    expect(refundStorage).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(store.redis.get(`upload:large:complete:${pa.uploadId}`)).toBe("pending:running")
  })

  it("a second upload under the same key waits while the first holds the id: it joins nothing over the first's file and returns nothing of its reservation", async () => {
    const a = (await keyedStart()).json() as Opened
    store.redis.delete(startKeyRedisKey(USER, KEY))
    const b = (await keyedStart()).json() as Opened
    const pa = verifyLargeUploadToken(a.token)!
    let open!: () => void
    db.insertGate = new Promise<void>((resolve) => {
      open = resolve
    })
    // A reserved and waits at its insert.
    const first = post("/v1/uploads/large/complete", { token: a.token })
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    expect(db.ledger.get(pa.assetId!)).toMatchObject({ state: "reserved", upload: pa.uploadId })
    // B reserves before its join: A's reservation answers busy (A's completion still runs), so B joins nothing.
    const rb = await post("/v1/uploads/large/complete", { token: b.token })
    expect(rb.statusCode).toBe(503)
    expect(rb.json().error.code).toBe("large_upload_busy")
    expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    expect(db.ledger.get(pa.assetId!)).toMatchObject({ state: "reserved", upload: pa.uploadId })
    expect(refundStorage).not.toHaveBeenCalled()
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).not.toContain(pa.key)
    open()
    expect((await first).statusCode).toBe(200)
    expect(db.ledger.get(pa.assetId!)!.state).toBe("recorded")
  })

  it("a Media row for another file than the reservation names (another object or size) is refused by the database", async () => {
    const a = (await keyedStart()).json() as Opened
    const pa = verifyLargeUploadToken(a.token)!
    db.ledger.set(pa.assetId!, { user: USER, bytes: SIZE, state: "reserved", upload: pa.uploadId, key: pa.key })
    const { supabase } = await import("../../lib/supabase.js")
    const named = { upload_reservation: pa.uploadId }
    const bigger = await supabase.from("assets").insert({ id: pa.assetId, user_id: USER, r2_key: pa.key, size_bytes: SIZE + MIB, metadata: named }).select("id").single()
    expect(bigger.error).not.toBeNull()
    const elsewhere = await supabase.from("assets").insert({ id: pa.assetId, user_id: USER, r2_key: `${pa.key}-other`, size_bytes: SIZE, metadata: named }).select("id").single()
    expect(elsewhere.error).not.toBeNull()
    // Its own file, by an insert that names no upload: refused too (the reservation names its upload).
    const unnamed = await supabase.from("assets").insert({ id: pa.assetId, user_id: USER, r2_key: pa.key, size_bytes: SIZE }).select("id").single()
    expect(unnamed.error).not.toBeNull()
    expect(db.ledger.get(pa.assetId!)!.state).toBe("reserved")
    const own = await supabase.from("assets").insert({ id: pa.assetId, user_id: USER, r2_key: pa.key, size_bytes: SIZE, metadata: named }).select("id").single()
    expect(own.error).toBeNull()
    expect(db.ledger.get(pa.assetId!)!.state).toBe("recorded")
  })

  it("by-key answers as before the lane when Redis does not answer: never waits for it", async () => {
    const get = redisGet
    const real = get.getMockImplementation()!
    get.mockImplementation(() => new Promise<string | null>(() => undefined))
    const byKey = await byKeyApp()
    try {
      const t = Date.now()
      const read = await byKey.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
      expect(read.statusCode).toBe(404)
      expect(Date.now() - t).toBeLessThan(3_500)
    } finally {
      get.mockImplementation(real)
      await byKey.close()
    }
  }, scaledTimeout(10_000))

  it("by-key does not wait for the completion state of the key's open upload when Redis does not answer it", async () => {
    await keyedStart()
    const get = redisGet
    const real = get.getMockImplementation()!
    get.mockImplementation((key: string) => (key.startsWith("upload:large:complete:") ? new Promise<string | null>(() => undefined) : real(key)))
    const byKey = await byKeyApp()
    try {
      const t = Date.now()
      const read = await byKey.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })
      expect(read.statusCode).toBe(404)
      expect(Date.now() - t).toBeLessThan(3_500)
    } finally {
      get.mockImplementation(real)
      await byKey.close()
    }
  }, scaledTimeout(10_000))

  it("a keyed start is 503 when Redis does not answer, never waiting for it, and opens nothing", async () => {
    const set = redisSet
    const real = set.getMockImplementation()!
    set.mockImplementation(() => new Promise<string>(() => undefined))
    try {
      const t = Date.now()
      const res = await keyedStart()
      expect(res.statusCode).toBe(503)
      expect(res.json().error.code).toBe("large_upload_busy")
      expect(Date.now() - t).toBeLessThan(3_500)
      expect(createLargeUpload).not.toHaveBeenCalled()
    } finally {
      set.mockImplementation(real)
    }
  }, scaledTimeout(10_000))

  it("a start that must replace the key's upload is 503 when Redis does not answer the replace, and drops nothing", async () => {
    const first = (await keyedStart()).json() as Opened
    const payload = verifyLargeUploadToken(first.token)!
    store.redis.set(startKeyRedisKey(USER, KEY), signLargeUploadToken({ ...payload, exp: Date.now() + 10 * 60 * 1000 }))
    redisEval.mockImplementationOnce(() => new Promise<unknown>(() => undefined))
    const t = Date.now()
    const res = await keyedStart()
    expect(res.statusCode).toBe(503)
    expect(Date.now() - t).toBeLessThan(3_500)
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
  }, scaledTimeout(10_000))

  it("while the upload's completion state cannot be read, a start counts it as being completed: 409, nothing opened or dropped", async () => {
    await keyedStart()
    const get = redisGet
    const real = get.getMockImplementation()!
    get.mockImplementation(async (key: string) => {
      if (key.startsWith("upload:large:complete:")) throw new Error("connection lost")
      return real(key)
    })
    try {
      const res = await keyedStart()
      expect(res.statusCode).toBe(409)
      expect(res.json().error.code).toBe("upload_completing")
      expect(createLargeUpload).toHaveBeenCalledTimes(1)
      expect(abortLargeUpload).not.toHaveBeenCalled()
    } finally {
      get.mockImplementation(real)
    }
  })

  it("409 upload_completing lets a browser page read its Retry-After", async () => {
    const { token } = (await keyedStart()).json() as Opened
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`, "pending:other")
    for (const res of [await keyedStart(), await post("/v1/uploads/large/complete", { token })]) {
      expect(res.statusCode).toBe(409)
      expect(res.json().error.code).toBe("upload_completing")
      expect(res.headers["retry-after"]).toBe("3")
      expect(String(res.headers["access-control-expose-headers"])).toContain("Retry-After")
    }
  })

  it("an upload about to expire is dropped only by the start that took its key: one that lost answers 409 and drops nothing", async () => {
    const first = (await keyedStart()).json() as Opened
    const payload = verifyLargeUploadToken(first.token)!
    store.redis.set(startKeyRedisKey(USER, KEY), signLargeUploadToken({ ...payload, exp: Date.now() + 10 * 60 * 1000 }))
    // Another start replaced the key first.
    redisEval.mockResolvedValueOnce(0)
    const res = await keyedStart()
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_in_progress")
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
  })

  it("an upload about to expire whose slot cannot be freed is still replaced: the key names the new upload, never left being opened", async () => {
    const first = (await keyedStart()).json() as Opened
    const payload = verifyLargeUploadToken(first.token)!
    store.redis.set(startKeyRedisKey(USER, KEY), signLargeUploadToken({ ...payload, exp: Date.now() + 10 * 60 * 1000 }))
    vi.mocked(releaseLargeUploadSlot).mockRejectedValueOnce(new Error("connection lost"))
    const res = await keyedStart()
    expect(res.statusCode).toBe(200)
    const replaced = res.json() as Opened
    expect(replaced.state).toBe("open")
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
    // The next start resumes the new upload (not 409 upload_in_progress).
    const again = await keyedStart()
    expect(again.statusCode).toBe(200)
    expect((again.json() as Opened).token).toBe(replaced.token)
  })

  describe("a key's newest upload and an earlier upload's reservation under the same Media id", () => {
    let clock: ReturnType<typeof vi.spyOn>
    const T0 = 1_900_000_000_000
    const at = (ms: number) => clock.mockReturnValue(T0 + ms)
    beforeEach(() => {
      clock = vi.spyOn(Date, "now")
      at(0)
    })
    afterEach(() => clock.mockRestore())
    const failJoinOnce = () => vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("network")
    })
    // Near the end of A's token, so a start with the key opens a new upload in A's place.
    const LATE = LARGE_UPLOAD_TOKEN_TTL_MS - 20 * 60 * 1000

    it("A reserved and its join failed; seconds later the key's next start opens B in its place: B's complete ends A, releases its reservation and records", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      failJoinOnce()
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBeGreaterThanOrEqual(500)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "reserved", upload: a.uploadId })
      at(LATE + 10_000)
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      expect(b.uploadId).not.toBe(a.uploadId)
      expect(b.startKeyDigest).toMatch(/^[0-9a-f]{64}$/)
      expect(store.aborted.has(a.uploadId)).toBe(true)
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(200)
      expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toContain("upload_ended")
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: b.uploadId })
    })

    it("A reserved only after B started (B's start found A free and dropped it) and stopped before giving it back: B's complete ends A and records", async () => {
      const a = verifyLargeUploadToken(((await keyedStart()).json() as Opened).token)!
      at(LATE)
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      at(LATE + 5_000)
      // A's completion reserved after B started, then its process went away.
      db.ledger.set(a.assetId!, { user: USER, bytes: SIZE, state: "reserved", upload: a.uploadId, key: a.key, tag: a.objectTag ?? null, at: Date.now() })
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(200)
      expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toContain("upload_ended")
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: b.uploadId })
    })

    it("the key's entry was lost (a start whose entry could not be named still answers): the clock decides, and B ends an A that reserved well before it started", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(60 * 60 * 1000)
      failJoinOnce()
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBeGreaterThanOrEqual(500)
      at(LATE)
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      store.redis.delete(startKeyRedisKey(USER, KEY))
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(200)
      expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toContain("upload_ended")
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: b.uploadId })
    })

    it("a release of A that stopped, once A's completion has ended: B's complete finishes it (given back once) and records", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      db.ledger.set(a.assetId!, { user: USER, bytes: SIZE, state: "releasing", upload: a.uploadId, key: a.key, tag: a.objectTag ?? null, at: Date.now() })
      store.redis.set(`upload:large:complete:${a.uploadId}`, JSON.stringify({ kind: "refused", status: 409, body: { error: { code: "upload_ended", message: "ended" } } }))
      vi.mocked(refundStorage).mockClear()
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(200)
      expect(refundStorage).toHaveBeenCalledTimes(1)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: b.uploadId })
    })

    it("an upload that is no longer the key's newest never ends the newest one, and itself ends: B left open by a failed join stays B's", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      // B's start could not drop A in storage: A's parts are still there to complete.
      vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      expect(store.aborted.has(a.uploadId)).toBe(false)
      failJoinOnce()
      expect((await post("/v1/uploads/large/complete", { token: second.token })).statusCode).toBeGreaterThanOrEqual(500)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "reserved", upload: b.uploadId })
      vi.mocked(abortLargeUpload).mockClear()
      // A late complete with A's token (still valid): its reserve meets B's row, and A is not the key's newest.
      const late = await post("/v1/uploads/large/complete", { token: first.token })
      // A can never record (B holds the key for good): it ends, terminal, and its own parts go.
      expect(late.statusCode).toBe(409)
      expect(late.json().error.code).toBe("upload_ended")
      expect(abortLargeUpload).toHaveBeenCalledWith(a.key, a.uploadId)
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBe(409)
      expect(store.redis.has(`upload:large:complete:${b.uploadId}`)).toBe(false)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "reserved", upload: b.uploadId })
      expect(abortLargeUpload).not.toHaveBeenCalledWith(expect.anything(), b.uploadId)
      expect((await post("/v1/uploads/large/complete", { token: second.token })).statusCode).toBe(200)
    })
    it("a record that lands between the key's check and the reserve is the answer: the later upload never joins over the recorded file at the shared key", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBe(200)
      const recorded = db.rows.get(a.assetId!)!
      // A's insert has not landed yet when B checks the key: it lands while B lists its parts, before B reserves.
      db.rows.delete(a.assetId!)
      vi.mocked(listLargeUploadParts).mockImplementationOnce(async () => {
        db.rows.set(a.assetId!, recorded)
        return store.parts
      })
      vi.mocked(completeLargeUpload).mockClear()
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(200)
      expect(done.json().data.assetId).toBe(a.assetId)
      expect(completeLargeUpload).not.toHaveBeenCalled()
      expect(store.aborted.has(b.uploadId)).toBe(true)
      expect(db.rows.get(a.assetId!)).toBe(recorded)
    })

    it("an upload still open when the key's recorded file is deleted for good records its own file: the row is taken over, counted once, never an endless wait", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBe(200)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: a.uploadId })
      // A's file is deleted for good (its bytes leave with it); its ledger row stays recorded.
      db.rows.delete(a.assetId!)
      vi.mocked(reserveStorageIfWithinLimit).mockClear()
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(200)
      expect(db.rows.has(a.assetId!)).toBe(true)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: b.uploadId })
      expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.filter((c) => c[0] === USER)).toHaveLength(1)
    })

    it("the key's recorded file deleted while another Media row still names the key's object: never joined over, the key answered 422, nothing counted", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBe(200)
      // A's Media row is deleted, but another row (another id) still names the object at the key.
      const kept = { ...db.rows.get(a.assetId!)!, id: "other-row-naming-the-key" }
      db.rows.delete(a.assetId!)
      db.rows.set(kept.id, kept)
      vi.mocked(reserveStorageIfWithinLimit).mockClear()
      vi.mocked(completeLargeUpload).mockClear()
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(422)
      expect(done.json().error.code).toBe("idempotency_key_reused")
      expect(completeLargeUpload).not.toHaveBeenCalled()
      expect(store.aborted.has(b.uploadId)).toBe(true)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "recorded", upload: a.uploadId })
      expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.filter((c) => c[0] === USER)).toHaveLength(0)
      expect(db.rows.get(kept.id)).toBe(kept)
      // Asked again: the same end, never a wait.
      expect((await post("/v1/uploads/large/complete", { token: second.token })).statusCode).toBe(422)
    })

    it("with the key's reservation row gone (the stale cleanup) while another Media row names the key's object: never joined over, 422, nothing counted", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBe(200)
      const kept = { ...db.rows.get(a.assetId!)!, id: "other-row-naming-the-key" }
      db.rows.delete(a.assetId!)
      db.rows.set(kept.id, kept)
      db.ledger.delete(a.assetId!)
      vi.mocked(reserveStorageIfWithinLimit).mockClear()
      vi.mocked(completeLargeUpload).mockClear()
      const done = await post("/v1/uploads/large/complete", { token: second.token })
      expect(done.statusCode).toBe(422)
      expect(done.json().error.code).toBe("idempotency_key_reused")
      expect(completeLargeUpload).not.toHaveBeenCalled()
      expect(store.aborted.has(b.uploadId)).toBe(true)
      expect(db.ledger.has(a.assetId!)).toBe(false)
      expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.filter((c) => c[0] === USER)).toHaveLength(0)
      expect(db.rows.get(kept.id)).toBe(kept)
    })

    it("a key read that fails at the first check (before anything is reserved or joined) answers 503 large_upload_busy with Retry-After; asked again, it records the file", async () => {
      const opened = (await keyedStart()).json() as Opened
      vi.mocked(completeLargeUpload).mockClear()
      vi.mocked(reserveStorageIfWithinLimit).mockClear()
      db.lookupError = true
      const busy = await post("/v1/uploads/large/complete", { token: opened.token })
      expect(busy.statusCode).toBe(503)
      expect(busy.json().error.code).toBe("large_upload_busy")
      expect(busy.headers["retry-after"]).toBeDefined()
      expect(completeLargeUpload).not.toHaveBeenCalled()
      expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.filter((c) => c[0] === USER)).toHaveLength(0)
      const done = await post("/v1/uploads/large/complete", { token: opened.token })
      expect(done.statusCode).toBe(200)
      expect(db.rows.size).toBe(1)
    })

    it("a key read that fails at the check right before the join keeps the reservation held: answered 503 large_upload_busy with Retry-After, nothing joined or given back, and the next complete records the file, counted once", async () => {
      const opened = (await keyedStart()).json() as Opened
      const t = verifyLargeUploadToken(opened.token)!
      vi.mocked(listLargeUploadParts).mockImplementationOnce(async () => {
        // The reserve comes next, then the key's read before the join: that read fails once.
        db.lookupError = true
        return store.parts
      })
      vi.mocked(completeLargeUpload).mockClear()
      vi.mocked(refundStorage).mockClear()
      const failed = await post("/v1/uploads/large/complete", { token: opened.token })
      // Retryable: the SDK lane and the upload page ask the same complete again by themselves.
      expect(failed.statusCode).toBe(503)
      expect(failed.json().error.code).toBe("large_upload_busy")
      expect(Number(failed.headers["retry-after"])).toBeGreaterThan(0)
      expect(completeLargeUpload).not.toHaveBeenCalled()
      expect(refundStorage).not.toHaveBeenCalled()
      expect(db.ledger.get(t.assetId!)).toMatchObject({ state: "reserved", upload: t.uploadId })
      const done = await post("/v1/uploads/large/complete", { token: opened.token })
      expect(done.statusCode).toBe(200)
      expect(db.ledger.get(t.assetId!)).toMatchObject({ state: "recorded", upload: t.uploadId })
      expect(vi.mocked(reserveStorageIfWithinLimit).mock.calls.filter((c) => c[0] === USER)).toHaveLength(1)
      expect(refundStorage).not.toHaveBeenCalled()
    })

    it("where storage is not counted per file (no reservation before the join), the key's record is asked again right before the join: a record that landed meanwhile is the answer, nothing joined over it", async () => {
      const savedEdition = config.EDITION
      config.EDITION = "community"
      try {
        const first = (await keyedStart()).json() as Opened
        const a = verifyLargeUploadToken(first.token)!
        at(LATE)
        vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
        const second = (await keyedStart()).json() as Opened
        const b = verifyLargeUploadToken(second.token)!
        expect((await post("/v1/uploads/large/complete", { token: first.token })).statusCode).toBe(200)
        const recorded = db.rows.get(a.assetId!)!
        db.rows.delete(a.assetId!)
        vi.mocked(listLargeUploadParts).mockImplementationOnce(async () => {
          db.rows.set(a.assetId!, recorded)
          return store.parts
        })
        vi.mocked(completeLargeUpload).mockClear()
        const done = await post("/v1/uploads/large/complete", { token: second.token })
        expect(done.statusCode).toBe(200)
        expect(done.json().data.assetId).toBe(a.assetId)
        expect(completeLargeUpload).not.toHaveBeenCalled()
        expect(store.aborted.has(b.uploadId)).toBe(true)
        expect(db.rows.get(a.assetId!)).toBe(recorded)
        expect(db.ledger.has(a.assetId!)).toBe(false)
      } finally {
        config.EDITION = savedEdition
      }
    })

    it("an upload whose join is already made, but which is no longer the key's newest, ends: only its own join goes, and the newest upload's reservation stays", async () => {
      const first = (await keyedStart()).json() as Opened
      const a = verifyLargeUploadToken(first.token)!
      at(LATE)
      vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
      const second = (await keyedStart()).json() as Opened
      const b = verifyLargeUploadToken(second.token)!
      // B reserved the id (its join then failed); A's parts were joined by a run of A that then went away.
      db.ledger.set(a.assetId!, { user: USER, bytes: SIZE, state: "reserved", upload: b.uploadId, key: b.key, tag: b.objectTag ?? null, at: Date.now() })
      store.joined.add(a.uploadId)
      store.joinedTag = a.objectTag
      vi.mocked(deleteKeyRecordingFailure).mockClear()
      const late = await post("/v1/uploads/large/complete", { token: first.token })
      expect(late.statusCode).toBe(409)
      expect(late.json().error.code).toBe("upload_ended")
      // A's own join (the object still carries A's tag) goes; B's reservation and completion are untouched.
      expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(a.key)
      expect(db.ledger.get(a.assetId!)).toMatchObject({ state: "reserved", upload: b.uploadId })
      expect(store.redis.has(`upload:large:complete:${b.uploadId}`)).toBe(false)
      expect(insertSpy).not.toHaveBeenCalled()
    })
  })

  it("an upload whose key could not be named still answers; the Redis error is logged without its arguments (the token)", async () => {
    const evalFn = redisEval
    const real = evalFn.getMockImplementation()!
    evalFn.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && String(args[0]).startsWith("upload:large:key:")) {
        throw Object.assign(new Error("connection lost"), { command: { name: "eval", args: [script, n, ...args] } })
      }
      return real(script, n, ...args)
    })
    try {
      const res = await keyedStart()
      expect(res.statusCode).toBe(200)
      const { token } = res.json() as Opened
      expect(verifyLargeUploadToken(token)).not.toBeNull()
      expect(JSON.stringify(logs)).not.toContain(token)
      expect(JSON.stringify(logs)).toContain("connection lost")
    } finally {
      evalFn.mockImplementation(real)
    }
  })

  it("the hold on the key lapsed before the upload was named: the start still answers its upload, and the next start opens its own", async () => {
    const evalFn = redisEval
    const real = evalFn.getMockImplementation()!
    evalFn.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && String(args[0]).startsWith("upload:large:key:")) {
        store.redis.delete(String(args[0])) // lapsed
        return 0
      }
      return real(script, n, ...args)
    })
    let first: Opened
    try {
      const res = await keyedStart()
      expect(res.statusCode).toBe(200)
      first = res.json() as Opened
    } finally {
      evalFn.mockImplementation(real)
    }
    const next = (await keyedStart()).json() as Opened
    expect(next.state).toBe("open")
    expect(next.token).not.toBe(first.token)
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
  })

  it("one key string used by two accounts names two uploads: neither resumes, reads or completes the other's", async () => {
    const mine = (await keyedStart()).json() as Opened
    const theirs = await app.inject({
      method: "POST",
      url: "/v1/uploads/large/start",
      payload: { filename: "talk.mp4", mimeType: "video/mp4", sizeBytes: SIZE },
      headers: { "x-user": OTHER, "idempotency-key": KEY },
    })
    expect(theirs.statusCode).toBe(200)
    const other = theirs.json() as Opened
    expect(other.token).not.toBe(mine.token)
    expect(theirs.headers["idempotent-replayed"]).toBeUndefined()
    expect(verifyLargeUploadToken(other.token)!.assetId).toBe(uploadAssetIdForKey(OTHER, KEY))
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
    expect((await post("/v1/uploads/large/complete", { token: mine.token })).statusCode).toBe(200)
    const byKey = await byKeyApp(OTHER)
    try {
      expect((await byKey.inject({ method: "GET", url: `/v1/uploads/by-key/${KEY}` })).statusCode).toBe(404)
    } finally {
      await byKey.close()
    }
  })

  it("is in the OpenAPI document with its Idempotency-Key header", async () => {
    const { generateOpenApiDoc } = await import("../../lib/openapi-registry.js")
    const doc = generateOpenApiDoc() as unknown as { paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string }> }>> }
    const op = doc.paths["/v1/uploads/large/start"]?.post
    expect(op?.parameters?.some((p) => p.in === "header" && p.name === "idempotency-key")).toBe(true)
    for (const path of ["/v1/uploads/large/parts", "/v1/uploads/large/complete", "/v1/uploads/large/abort"]) expect(doc.paths[path]?.post).toBeDefined()
  })
})

describe("an MCP upload link's large uploads (/v1/upload-page/large/*)", () => {
  const LINK_ASSET = "11111111-2222-4333-8444-555555555555"
  const LINK_KEY = `uploads/handoff/video/${USER}/99999999-8888-4777-8666-555555555555`
  const savedAuto = config.LARGE_UPLOAD_AUTO

  beforeEach(() => {
    config.LARGE_UPLOAD_AUTO = "on"
  })
  afterEach(() => {
    config.LARGE_UPLOAD_AUTO = savedAuto
  })

  function link(over: Record<string, unknown> = {}): string {
    return signUploadToken({
      userId: USER,
      key: LINK_KEY,
      mime: "",
      exp: Date.now() + 60 * 60 * 1000,
      purpose: "handoff",
      kind: "video",
      assetId: LINK_ASSET,
      client: "Test Client",
      jti: "link-jti-1",
      ...over,
    } as Parameters<typeof signUploadToken>[0])
  }
  const linkStart = (body: Record<string, unknown> = {}, l = link()) =>
    post("/v1/upload-page/large/start", { link: l, filename: "long.mp4", mimeType: "video/mp4", sizeBytes: SIZE, ...body }, null)
  const claimed = () => store.redis.has("upload:jti:link-jti-1")

  it("opens the upload at the link's own address, under the link's Media id, and marks the link used", async () => {
    const res = await linkStart()
    expect(res.statusCode).toBe(200)
    const body = res.json() as { token: string; partUrls: string[] }
    expect(body.partUrls).toHaveLength(3)
    expect(vi.mocked(createLargeUpload).mock.calls[0]![0]).toBe(LINK_KEY)
    const payload = verifyLargeUploadToken(body.token)!
    expect(payload).toMatchObject({ userId: USER, key: LINK_KEY, assetId: LINK_ASSET, via: "upload-link", keyed: true, client: "Test Client", linkId: "link-jti-1" })
    expect(claimed()).toBe(true)
    // The same checks as the signed-in lane: storage checked (never reserved), a slot taken.
    expect(checkStorageQuota).toHaveBeenCalledWith(USER, SIZE)
    expect(claimLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY, expect.any(Number))
  })

  it("is not offered while the deployment's automatic lane use is off: 409, the link untouched", async () => {
    config.LARGE_UPLOAD_AUTO = "off"
    const res = await linkStart()
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("large_upload_unavailable")
    expect(createLargeUpload).not.toHaveBeenCalled()
    expect(claimed()).toBe(false)
  })

  it("refuses a link that is not an upload-page link, an image link, and a file of another kind", async () => {
    expect((await linkStart({}, "not-a-link")).statusCode).toBe(403)
    expect((await linkStart({}, link({ purpose: "proxy" }))).statusCode).toBe(403)
    expect((await linkStart({}, link({ kind: "image" }))).statusCode).toBe(400)
    const audio = await linkStart({ filename: "show.mp3", mimeType: "audio/mpeg" })
    expect(audio.statusCode).toBe(400)
    expect(audio.json().error.code).toBe("wrong_kind")
    expect(createLargeUpload).not.toHaveBeenCalled()
    expect(claimed()).toBe(false)
  })

  it("a start sent again with the same file (a reloaded page) answers the same upload and the parts storage holds", async () => {
    store.parts = []
    const first = (await linkStart()).json() as { token: string }
    store.parts = [{ partNumber: 1, etag: '"e1"', sizeBytes: 16 * MIB }]
    const again = await linkStart()
    expect(again.statusCode).toBe(200)
    expect(again.headers["idempotent-replayed"]).toBe("true")
    const body = again.json() as { token: string; received: Array<{ partNumber: number }> }
    expect(body.token).toBe(first.token)
    expect(body.received.map((p) => p.partNumber)).toEqual([1])
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
  })

  it("a start with another file replaces the link's open upload", async () => {
    const first = (await linkStart()).json() as { token: string }
    const other = await linkStart({ sizeBytes: SIZE + MIB })
    expect(other.statusCode).toBe(200)
    const token = (other.json() as { token: string }).token
    expect(token).not.toBe(first.token)
    expect(verifyLargeUploadToken(token)!.key).toBe(LINK_KEY)
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, verifyLargeUploadToken(first.token)!.uploadId)
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
  })

  it("a file recorded under the link's id between this upload's start and its reserve is never joined over: that record is the answer, and this upload's parts go", async () => {
    const opened = (await linkStart()).json() as { token: string }
    const mine = verifyLargeUploadToken(opened.token)!
    const theirs = {
      id: LINK_ASSET, user_id: USER, type: "video", filename: "other.mp4", mime_type: "video/mp4", size_bytes: SIZE,
      r2_key: LINK_KEY, r2_url: `https://cdn.test/${LINK_KEY}`, metadata: { sent_size_bytes: SIZE }, restricted_at: null,
    }
    vi.mocked(listLargeUploadParts).mockImplementationOnce(async () => {
      db.rows.set(LINK_ASSET, theirs)
      return store.parts
    })
    vi.mocked(completeLargeUpload).mockClear()
    const res = await post("/v1/upload-page/large/complete", { token: opened.token }, null)
    expect(res.statusCode).toBe(200)
    expect(res.json().asset_id).toBe(LINK_ASSET)
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, mine.uploadId)
    expect(db.rows.get(LINK_ASSET)).toBe(theirs)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalledWith(LINK_KEY, expect.anything())
  })

  it("a link its one-request upload used: 409 token_already_used once its file is recorded, whatever file the start names (a start carries no bytes to compare); upload_in_progress before", async () => {
    store.redis.set("upload:jti:link-jti-1", "1")
    const arriving = await linkStart()
    expect(arriving.statusCode).toBe(409)
    expect(arriving.json().error.code).toBe("upload_in_progress")
    expect(arriving.headers["retry-after"]).toBeDefined()
    db.rows.set(LINK_ASSET, {
      id: LINK_ASSET, user_id: USER, type: "video", filename: "long.mp4", mime_type: "video/mp4", size_bytes: SIZE,
      r2_key: LINK_KEY, r2_url: `https://cdn.test/${LINK_KEY}`, metadata: { sent_size_bytes: SIZE }, restricted_at: null,
    })
    const same = await linkStart()
    expect(same.statusCode).toBe(409)
    expect(same.json().error.code).toBe("token_already_used")
    expect(same.headers["idempotent-replayed"]).toBeUndefined()
    expect((await linkStart({ sizeBytes: SIZE + MIB })).statusCode).toBe(409)
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("is refused while a one-request upload's body is arriving on the link (asked again after Retry-After), the link untouched", async () => {
    store.redis.set("upload:token:busy:link-jti-1", "holder")
    const busy = await linkStart()
    expect(busy.statusCode).toBe(409)
    expect(busy.json().error.code).toBe("upload_in_progress")
    expect(busy.headers["retry-after"]).toBeDefined()
    expect(claimed()).toBe(false)
    expect(createLargeUpload).not.toHaveBeenCalled()
  })

  it("takes a file whose browser reports no type: the type is read from its name, as the one-request upload does", async () => {
    const res = await linkStart({ filename: "long.mkv", mimeType: "" })
    expect(res.statusCode).toBe(200)
    expect(verifyLargeUploadToken((res.json() as { token: string }).token)!.mimeType).toBe("video/x-matroska")
    const unknown = await linkStart({ filename: "long.bin", mimeType: "" }, link({ jti: "link-jti-2" }))
    expect(unknown.statusCode).toBe(400)
  })

  it("an abort or complete sent again for an upload given up never frees the link from the upload that took it after", async () => {
    const { token: first } = (await linkStart()).json() as { token: string }
    expect((await post("/v1/upload-page/large/abort", { token: first }, null)).statusCode).toBe(200)
    expect(claimed()).toBe(false)
    const { token: second } = (await linkStart({ sizeBytes: SIZE + MIB })).json() as { token: string }
    const held = store.redis.get("upload:jti:link-jti-1")
    expect(held).toBe(verifyLargeUploadToken(second)!.linkClaim)
    expect(verifyLargeUploadToken(first)!.linkClaim).not.toBe(held)

    // The first upload's abort, again: the second keeps the link.
    await post("/v1/upload-page/large/abort", { token: first }, null)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(held)
    // The first upload's complete: refused before anything is joined (its abort settled its completion as refused);
    // the second keeps the link.
    const late = await post("/v1/upload-page/large/complete", { token: first }, null)
    expect(late.statusCode).toBe(409)
    expect(late.json().error.code).toBe("upload_ended")
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(insertSpy).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(held)
    expect(store.redis.get(`upload:large:complete:${verifyLargeUploadToken(first)!.uploadId}`)).toContain("upload_ended")
  })

  it("the link's mark lives as long as the upload's token: a complete after the link's hour finishes", async () => {
    const { token } = (await linkStart({}, link({ exp: Date.now() + 2_000 }))).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    expect(store.expiry.get("upload:jti:link-jti-1")).toBeGreaterThanOrEqual(payload.exp)
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 60_000)
      const late = await post("/v1/upload-page/large/complete", { token }, null)
      expect(late.statusCode).toBe(200)
      expect(completeLargeUpload).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a complete whose link's mark is gone (given back, or no longer there for any reason) is refused, nothing joined", async () => {
    const { token } = (await linkStart({}, link({ exp: Date.now() + 2_000 }))).json() as { token: string }
    store.redis.delete("upload:jti:link-jti-1")
    const early = await post("/v1/upload-page/large/complete", { token }, null)
    expect(early.statusCode).toBe(409)
    // After the link's hour too: a missing mark is never this upload's.
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 60_000)
      expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBe(409)
    } finally {
      vi.useRealTimers()
    }
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(insertSpy).not.toHaveBeenCalled()
  })

  it("a start whose move of the link's mark loses (another upload took it meanwhile) opens nothing and answers no token", async () => {
    const first = (await linkStart()).json() as { token: string }
    const real = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && args[0] === "upload:jti:link-jti-1") store.redis.set("upload:jti:link-jti-1", "large:intruder")
      return real(script, n, ...args)
    })
    try {
      const other = await linkStart({ sizeBytes: SIZE + MIB })
      expect(other.statusCode).toBe(409)
      // Another start moved it first: asked again, never "used".
      expect(other.json()).toEqual({ error: { code: "upload_in_progress", message: expect.any(String) } })
      expect(other.headers["retry-after"]).toBeDefined()
      expect(JSON.stringify(other.json())).not.toContain("partUrls")
      expect(createLargeUpload).toHaveBeenCalledTimes(1)
      expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:intruder")
      // The upload it would have replaced is untouched: not aborted, its slot kept, its completion claim given back.
      expect(abortLargeUpload).not.toHaveBeenCalled()
      expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
      expect(store.redis.has(`upload:large:complete:${verifyLargeUploadToken(first.token)!.uploadId}`)).toBe(false)
      // Its key entry still names it.
      expect(store.redis.get(startKeyRedisKey(USER, "upload-link/link-jti-1"))).toBe(first.token)
    } finally {
      redisEval.mockImplementation(real)
    }
  })

  it("abort clears the link's entry in the start-key store", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const entry = startKeyRedisKey(USER, "upload-link/link-jti-1")
    expect(store.redis.has(entry)).toBe(true)
    await post("/v1/upload-page/large/abort", { token }, null)
    expect(store.redis.has(entry)).toBe(false)
  })

  it("a link's key never meets a signed-in Idempotency-Key: its own key space", async () => {
    await linkStart()
    expect(store.redis.has(startKeyRedisKey(USER, "upload-link/link-jti-1"))).toBe(true)
    expect(store.redis.has(startKeyRedisKey(USER, "upload-link:link-jti-1"))).toBe(false)
  })

  it("the one-request upload takes over a link whose only claim is a large upload left open: aborted, its slot and entry freed, the mark the one-request upload's", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const linkPayload = verifyLinkToken(link())!
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(linkPayload, log)).toBe("taken")
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, payload.uploadId)
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
    expect(store.redis.has(startKeyRedisKey(USER, "upload-link/link-jti-1"))).toBe(false)
    // Never a link the one-request upload used, nor one with a recorded file.
    expect(await takeOverLinkFromLargeUpload(linkPayload, log)).toBe("refused")
  })

  it("never takes over a large upload whose completion claim is set as pending (Redis state set by the test)", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`, "pending")
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(verifyLargeUploadToken(token)!.linkClaim)
  })

  it("a takeover and a complete exclude each other: after a takeover, the complete joins and records nothing", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    const late = await post("/v1/upload-page/large/complete", { token }, null)
    expect(late.statusCode).toBe(409)
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(insertSpy).not.toHaveBeenCalled()
    // The link stays the one-request upload's.
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
  })

  it("a completion claim held by a running complete (Redis state set by the test) keeps the takeover out", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`, "pending:running")
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    expect(abortLargeUpload).not.toHaveBeenCalled()
  })

  it("a takeover whose abort fails while storage still knows the upload gives up: the claim back, the link the large upload's", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    vi.mocked(abortLargeUpload).mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "TimeoutError" }))
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(store.redis.has(`upload:large:complete:${payload.uploadId}`)).toBe(false)
    // The large upload can still complete.
    expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBe(200)
  })

  it("never takes over a large mark with no open upload named under the link's key", async () => {
    store.redis.set("upload:jti:link-jti-1", "large:orphan")
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:orphan")
  })

  it("a start replacing an upload whose completion claim is held (Redis state set by the test) is refused (upload_completing), nothing touched", async () => {
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    store.redis.set(`upload:large:complete:${a.uploadId}`, "pending:running")
    const other = await linkStart({ sizeBytes: SIZE + MIB })
    expect(other.statusCode).toBe(409)
    expect(other.json().error.code).toBe("upload_completing")
    expect(other.headers["retry-after"]).toBeDefined()
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(a.linkClaim)
    expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toBe("pending:running")
  })

  it("a start replacing an upload shuts its completion first: the replaced upload's complete then joins and records nothing", async () => {
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    const other = await linkStart({ sizeBytes: SIZE + MIB })
    expect(other.statusCode).toBe(200)
    const b = verifyLargeUploadToken((other.json() as { token: string }).token)!
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(b.linkClaim)
    // The mark is the new upload's, living as long as its token.
    expect(store.expiry.get("upload:jti:link-jti-1")).toBeGreaterThanOrEqual(b.exp)
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, a.uploadId)
    const late = await post("/v1/upload-page/large/complete", { token: first.token }, null)
    expect(late.statusCode).toBe(409)
    expect(late.json().error.code).toBe("upload_ended")
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(b.linkClaim)
  })

  it("a start whose read or write of the link's mark cannot reach Redis is 503 with Retry-After: nothing opened, nothing aborted", async () => {
    // The in-flight check.
    redisGet.mockRejectedValueOnce(new Error("connection lost"))
    const inflight = await linkStart()
    expect(inflight.statusCode).toBe(503)
    expect(inflight.headers["retry-after"]).toBeDefined()
    // The claim of the mark.
    redisSet.mockRejectedValueOnce(new Error("connection lost"))
    const claim = await linkStart()
    expect(claim.statusCode).toBe(503)
    expect(createLargeUpload).not.toHaveBeenCalled()
    expect(claimed()).toBe(false)

    // The read of a held mark, and the move of it to a replacing start.
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    const realGet = redisGet.getMockImplementation()!
    redisGet.mockImplementation(async (key: string) => {
      if (key === "upload:jti:link-jti-1") throw new Error("connection lost")
      return realGet(key)
    })
    try {
      const read = await linkStart({ sizeBytes: SIZE + MIB })
      expect(read.statusCode).toBe(503)
    } finally {
      redisGet.mockImplementation(realGet)
    }
    const realEval = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && args[0] === "upload:jti:link-jti-1") throw new Error("connection lost")
      return realEval(script, n, ...args)
    })
    try {
      const move = await linkStart({ sizeBytes: SIZE + MIB })
      expect(move.statusCode).toBe(503)
      expect(move.headers["retry-after"]).toBeDefined()
    } finally {
      redisEval.mockImplementation(realEval)
    }
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(a.linkClaim)
    // The replaced upload's completion claim was given back: it can still complete.
    expect(store.redis.has(`upload:large:complete:${a.uploadId}`)).toBe(false)
    expect((await post("/v1/upload-page/large/complete", { token: first.token }, null)).statusCode).toBe(200)
  })

  it("a complete whose read of the link's mark cannot reach Redis is 503 with Retry-After: nothing joined, its completion claim given back", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const realGet = redisGet.getMockImplementation()!
    redisGet.mockImplementation(async (key: string) => {
      if (key === "upload:jti:link-jti-1") throw new Error("connection lost")
      return realGet(key)
    })
    try {
      const res = await post("/v1/upload-page/large/complete", { token }, null)
      expect(res.statusCode).toBe(503)
      expect(res.headers["retry-after"]).toBeDefined()
    } finally {
      redisGet.mockImplementation(realGet)
    }
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.has(`upload:large:complete:${payload.uploadId}`)).toBe(false)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    // Asked again once Redis answers: it completes.
    expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBe(200)
  })

  it("a takeover that cannot reach Redis is unavailable, and changes nothing", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    redisGet.mockRejectedValueOnce(new Error("connection lost"))
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
  })

  it("a takeover whose move of the mark loses (another start took it after the abort) is refused, the mark left to that start; the aborted upload's slot is given back", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const real = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && args[0] === "upload:jti:link-jti-1") store.redis.set("upload:jti:link-jti-1", "large:intruder")
      return real(script, n, ...args)
    })
    try {
      const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
      expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    } finally {
      redisEval.mockImplementation(real)
    }
    // The open upload was given up first (nothing can join it), and its slot with it.
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, payload.uploadId)
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect(store.redis.get(`upload:large:complete:${payload.uploadId}`)).toMatch(/refused|409/)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:intruder")
  })

  it("a takeover whose completion claim is lost during the abort (set into Redis by the test) stops: unavailable, the mark unchanged, the aborted upload's slot and entry freed", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const claimKey = `upload:large:complete:${payload.uploadId}`
    vi.mocked(abortLargeUpload).mockImplementationOnce(async () => {
      store.redis.set(claimKey, "pending:someone-else")
    })
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    // A completion may hold the claim: nothing is written over the key, and the mark stays the aborted upload's.
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(store.redis.get(claimKey)).toBe("pending:someone-else")
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect(store.redis.has(startKeyRedisKey(USER, "upload-link/link-jti-1"))).toBe(false)
  })

  it("a takeover whose settle of the completion claim throws (Redis down after the abort) answers unavailable with the mark unchanged; slot and entry freed", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const real = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && args[0] === `upload:large:complete:${payload.uploadId}`) throw new Error("redis down")
      return real(script, n, ...args)
    })
    try {
      const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
      expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect(store.redis.has(startKeyRedisKey(USER, "upload-link/link-jti-1"))).toBe(false)
  })

  it("a takeover whose move of the mark throws (Redis down after the abort) answers unavailable; the next start replaces the aborted upload", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const real = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && args[0] === "upload:jti:link-jti-1") throw new Error("redis down")
      return real(script, n, ...args)
    })
    try {
      const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
      expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    store.joined.add(payload.uploadId)
    store.objectGone = true
    const next = await linkStart()
    expect(next.statusCode).toBe(200)
    expect(verifyLargeUploadToken((next.json() as { token: string }).token)!.uploadId).not.toBe(payload.uploadId)
  })

  it("a fresh link whose start claimed the mark and then could not read the database (twice) is usable on the next try: the mark is released without asking", async () => {
    db.lookupError = 2
    const failed = await linkStart()
    expect(failed.statusCode).toBe(500)
    expect(claimed()).toBe(false)
    // The database was not asked again (the second failure is still pending): its answer could not change anything.
    expect(db.lookupError).toBe(1)
    db.lookupError = false
    const next = await linkStart()
    expect(next.statusCode).toBe(200)
  })

  it("a mark moved from another upload is left as it is when the database cannot say whether a file is recorded (neither freed nor used)", async () => {
    await linkStart()
    vi.mocked(claimLargeUploadSlot).mockImplementationOnce(async () => {
      db.lookupError = true
      return "too_many_open"
    })
    const res = await linkStart({ sizeBytes: SIZE + MIB })
    expect(res.statusCode).toBe(429)
    const mark = store.redis.get("upload:jti:link-jti-1")
    expect(mark).toMatch(/^large:/)
    // Not given back, and never turned into the one-request upload's (used).
    expect(mark).not.toBe("1")
  })

  it("a start whose move of the link's mark throws (Redis down) answers 503 with Retry-After, never 'used', and opens nothing", async () => {
    store.redis.set("upload:jti:link-jti-1", "large:left")
    const real = redisEval.getMockImplementation()!
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      if (script === SETTLE_CLAIM_LUA && args[0] === "upload:jti:link-jti-1") throw new Error("redis down")
      return real(script, n, ...args)
    })
    try {
      const res = await linkStart()
      expect(res.statusCode).toBe(503)
      expect(res.headers["retry-after"]).toBeDefined()
      expect(res.json().error.code).not.toBe("token_already_used")
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(createLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:left")
  })

  it("the same file is not resumed when its upload no longer holds the link's mark: it goes through a replace", async () => {
    const first = (await linkStart()).json() as { token: string }
    store.redis.set("upload:jti:link-jti-1", "large:other")
    const again = await linkStart()
    expect(again.statusCode).toBe(200)
    expect(again.headers["idempotent-replayed"]).toBeUndefined()
    const token = (again.json() as { token: string }).token
    expect(token).not.toBe(first.token)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(verifyLargeUploadToken(token)!.linkClaim)
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, verifyLargeUploadToken(first.token)!.uploadId)
  })

  it("an abort of an upload that no longer holds the link's mark frees neither the link's slot nor the link", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    store.redis.set("upload:jti:link-jti-1", "large:other")
    const res = await post("/v1/upload-page/large/abort", { token }, null)
    expect(res.statusCode).toBe(200)
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:other")
  })

  /** The one-request upload's own Media insert under the link's id (its storage counted by its own lane). */
  async function oneRequestRecord(sizeBytes = MIB) {
    const { supabase } = await import("../../lib/supabase.js")
    return supabase.from("assets").insert({ id: LINK_ASSET, user_id: USER, r2_key: LINK_KEY, size_bytes: sizeBytes }).select("id").single()
  }

  /** An upload whose completion reserved its storage, joined its parts and stopped before recording them. */
  function crashedCompletion(uploadId: string) {
    store.joined.add(uploadId)
    store.objectSize = SIZE
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "reserved" })
  }

  it("a replace by another file after a completion that joined the parts and stopped releases them: the reservation given back once, the file deleted, the new upload opened", async () => {
    const first = (await linkStart()).json() as { token: string }
    const old = verifyLargeUploadToken(first.token)!
    crashedCompletion(old.uploadId)
    const other = await linkStart({ sizeBytes: SIZE + MIB })
    expect(other.statusCode).toBe(200)
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(refundStorage).toHaveBeenCalledWith(USER, SIZE)
    // Given back, then (the old upload's completion settled as ended) the returned row is removed: the link's next file
    // records under its id however it is sent.
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(LINK_KEY)
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
    // The new file records under the link's id, charged once.
    const opened = (other.json() as { token: string }).token
    store.objectSize = SIZE + MIB
    const done = await post("/v1/upload-page/large/complete", { token: opened }, null)
    expect(done.statusCode).toBe(200)
    expect(db.rows.has(LINK_ASSET)).toBe(true)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("recorded")
  })

  it("a replace after a crashed completion, before the release is in the database, leaves the parts (object and reservation) and says so; the same file then finishes them", async () => {
    db.releaseMissing = true
    const first = (await linkStart()).json() as { token: string }
    const old = verifyLargeUploadToken(first.token)!
    crashedCompletion(old.uploadId)
    const other = await linkStart({ sizeBytes: SIZE + MIB })
    expect(other.statusCode).toBe(409)
    expect(other.json().error.code).toBe("upload_unfinished")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("reserved")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(old.linkClaim)
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
    const again = await linkStart()
    expect(again.statusCode).toBe(200)
    expect((again.json() as { token: string }).token).toBe(first.token)
    const done = await post("/v1/upload-page/large/complete", { token: first.token }, null)
    expect(done.statusCode).toBe(200)
    expect(db.rows.has(LINK_ASSET)).toBe(true)
  })

  it("a replace whose release fails to delete the file keeps the reservation and the link, and says unfinished", async () => {
    const first = (await linkStart()).json() as { token: string }
    const old = verifyLargeUploadToken(first.token)!
    crashedCompletion(old.uploadId)
    vi.mocked(deleteKeyRecordingFailure).mockRejectedValueOnce(new Error("storage down"))
    const other = await linkStart({ sizeBytes: SIZE + MIB })
    expect(other.json().error.code).toBe("upload_unfinished")
    // Begun, not finished: the row is the daily cleanup's (never refunded here, and no Media row can take it).
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("releasing")
    expect(refundStorage).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(old.linkClaim)
  })

  it("an abort after a completion that joined the parts and stopped releases them and gives the link back", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    crashedCompletion(verifyLargeUploadToken(token)!.uploadId)
    const res = await post("/v1/upload-page/large/abort", { token }, null)
    expect(res.json()).toEqual({ data: { aborted: true } })
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(LINK_KEY)
    expect(claimed()).toBe(false)
    // The returned reservation removed once the cancelled upload's completion is settled: a one-request file records.
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  /** The next reopen of a returned reservation does not get an answer (the database errs). */
  async function reopenFailsOnce() {
    const { supabase } = await import("../../lib/supabase.js")
    const real = vi.mocked(supabase.rpc).getMockImplementation()!
    let failed = false
    vi.mocked(supabase.rpc).mockImplementation((async (name: string, args: Record<string, unknown>) => {
      if (name === "reopen_upload_reservation" && !failed) {
        failed = true
        return { data: null, error: { message: "connection reset" } }
      }
      return real(name, args)
    }) as never)
  }

  it("a replace after a crashed completion, then a cancel of the new upload: a one-request file records under the link's id", async () => {
    const first = (await linkStart()).json() as { token: string }
    crashedCompletion(verifyLargeUploadToken(first.token)!.uploadId)
    // The replace's own removal of the returned row does not land: the cancel removes it.
    await reopenFailsOnce()
    const replaced = await linkStart({ sizeBytes: SIZE + MIB })
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    expect(replaced.statusCode).toBe(200)
    const { token } = replaced.json() as { token: string }
    expect((await post("/v1/upload-page/large/abort", { token }, null)).json()).toEqual({ data: { aborted: true } })
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a replace after a crashed completion, then a one-request takeover: the one-request file records under the link's id", async () => {
    const first = (await linkStart()).json() as { token: string }
    crashedCompletion(verifyLargeUploadToken(first.token)!.uploadId)
    // The replace's own removal of the returned row does not land: the takeover removes it.
    await reopenFailsOnce()
    expect((await linkStart({ sizeBytes: SIZE + MIB })).statusCode).toBe(200)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  /** A returned reservation an earlier upload left under the link's id; `settled`: that upload's completion is shut. */
  function earlierReturned(settled: boolean) {
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "refunded", upload: "earlier-upload", key: LINK_KEY })
    if (settled) {
      store.redis.set("upload:large:complete:earlier-upload", JSON.stringify({ kind: "refused", status: 409, body: { error: { code: "upload_ended", message: "ended" } } }))
    }
  }

  it("a cancel removes a returned reservation an earlier, shut upload left under the link's id (not only its own)", async () => {
    earlierReturned(true)
    const { token } = (await linkStart()).json() as { token: string }
    expect((await post("/v1/upload-page/large/abort", { token }, null)).json()).toEqual({ data: { aborted: true } })
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a one-request takeover removes a returned reservation an earlier, shut upload left under the link's id", async () => {
    earlierReturned(true)
    expect((await linkStart()).statusCode).toBe(200)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a link upload whose record fails is released (reserved before its join): answered as spent, given back once; the next start reopens the link", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    db.insertError = { code: "XX000", message: "insert failed" }
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_link_spent")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(LINK_KEY)
    db.insertError = null
    expect((await linkStart()).statusCode).toBe(200)
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
  })

  it("a link upload whose record fails and whose release cannot finish keeps its file counted for the daily cleanup, which finishes it once", async () => {
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    const { token } = (await linkStart()).json() as { token: string }
    const { supabase } = await import("../../lib/supabase.js")
    const real = vi.mocked(supabase.rpc).getMockImplementation()!
    vi.mocked(supabase.rpc).mockImplementation((async (name: string, args: Record<string, unknown>) => {
      if (name === "finish_upload_storage_release") return { data: null, error: { message: "connection reset" } }
      return real(name, args)
    }) as never)
    db.insertError = { code: "XX000", message: "insert failed" }
    try {
      const res = await post("/v1/upload-page/large/complete", { token }, null)
      expect(res.statusCode).toBe(500)
      expect(res.json().error.code).toBe("media_record_failed")
    } finally {
      vi.mocked(supabase.rpc).mockImplementation(real as never)
    }
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("releasing")
    expect(refundStorage).not.toHaveBeenCalled()
    db.claimAll = true
    expect(await releaseUnfinishedUploads({ warn: vi.fn() })).toEqual({ released: 1, failed: 0 })
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a returned reservation whose upload's completion is still held (a run or a claim not lapsed) is kept: a cancel leaves it, and a takeover answers unavailable with the mark unchanged", async () => {
    earlierReturned(false)
    store.redis.set("upload:large:complete:earlier-upload", "pending:a-run-still-going")
    const { token } = (await linkStart()).json() as { token: string }
    expect((await post("/v1/upload-page/large/abort", { token }, null)).json()).toEqual({ data: { aborted: true } })
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    const again = (await linkStart()).json() as { token: string }
    const mark = store.redis.get("upload:jti:link-jti-1")
    expect(mark).toBe(verifyLargeUploadToken(again.token)!.linkClaim)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(mark)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    expect(store.redis.get("upload:large:complete:earlier-upload")).toBe("pending:a-run-still-going")
  })

  it("a returned reservation of another upload whose claim nothing holds: a cancel leaves that upload alone; the one-request upload that then holds the link shuts it as ended first, removes the row and records", async () => {
    earlierReturned(false)
    const { token } = (await linkStart()).json() as { token: string }
    expect((await post("/v1/upload-page/large/abort", { token }, null)).json()).toEqual({ data: { aborted: true } })
    // An empty claim of another upload does not mean it is over: the cancel never shuts it.
    expect(store.redis.has("upload:large:complete:earlier-upload")).toBe(false)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    // The one-request upload's handoff (it holds the link's mark: no newer upload can exist).
    const { reopenShutReservation } = await import("../../lib/large-upload-release.js")
    expect(await reopenShutReservation(USER, LINK_ASSET, { warn: vi.fn() }, "any")).toBe("free")
    expect(store.redis.get("upload:large:complete:earlier-upload")).toContain("upload_ended")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a replace whose own settle did not land keeps the earlier upload's returned reservation only while its claim lives: once it lapses, the next takeover shuts that upload and reopens the link", async () => {
    const { reopenShutReservation } = await import("../../lib/large-upload-release.js")
    const { token } = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(token)!
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "refunded", upload: a.uploadId, key: LINK_KEY })
    const real = redisEval.getMockImplementation()!
    let failed = false
    redisEval.mockImplementation(async (script: string, ...rest: unknown[]) => {
      // The replace's settle of the earlier upload's completion.
      if (script === claimScripts.settle && rest[1] === `upload:large:complete:${a.uploadId}` && !failed) {
        failed = true
        throw new Error("connection lost")
      }
      return (real as (...x: unknown[]) => Promise<unknown>)(script, ...rest)
    })
    try {
      expect((await linkStart({ sizeBytes: SIZE + MIB })).statusCode).toBe(200)
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(failed).toBe(true)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    // The replace's claim on the earlier upload still lives: nothing is removed, and the claim is left as it is.
    expect(await reopenShutReservation(USER, LINK_ASSET, log, "any")).toBe("taken")
    expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toMatch(/^pending:/)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    // It lapses (nothing holds it): settled as ended, the row removed, the link taken.
    store.redis.delete(`upload:large:complete:${a.uploadId}`)
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toContain("upload_ended")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a takeover that found the earlier reservation still held leaves a mark the next takeover moves once it is old: the reservation removed first", async () => {
    earlierReturned(false)
    store.redis.set("upload:large:complete:earlier-upload", "pending:a-claim-not-lapsed")
    expect((await linkStart()).statusCode).toBe(200)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    // The earlier claim lapses, and the mark (its upload's entry gone) is old.
    store.redis.delete("upload:large:complete:earlier-upload")
    store.expiry.set("upload:jti:link-jti-1", Date.now() + 1000)
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(store.redis.get("upload:large:complete:earlier-upload")).toContain("upload_ended")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a completion that lost its claim and stalled at its record, while a replace released its upload and reopened the link: its record is refused, nothing is recorded uncounted", async () => {
    let wake!: () => void
    db.insertGate = new Promise((r) => { wake = r })
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    const c1 = post("/v1/upload-page/large/complete", { token: first.token }, null)
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    // The insert names A's upload.
    expect((insertSpy.mock.calls[0]![0] as { metadata: Record<string, unknown> }).metadata.upload_reservation).toBe(a.uploadId)
    // The claim is lost; a replace shuts A, releases its reservation (its file deleted) and the link is reopened.
    store.redis.delete(`upload:large:complete:${a.uploadId}`)
    expect((await linkStart({ sizeBytes: SIZE + MIB })).statusCode).toBe(200)
    expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toContain("upload_ended")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    wake()
    const late = await c1
    expect(late.statusCode).not.toBe(200)
    expect(db.rows.has(LINK_ASSET)).toBe(false)
    // The next upload under the id still reserves and records its own file.
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a reservation written before uploads were named (983's reserve), then a retried complete: the insert names its upload and is still recorded", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "reserved" })
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(200)
    expect((insertSpy.mock.calls.at(-1)![0] as { metadata: Record<string, unknown> }).metadata.upload_reservation).toBe(verifyLargeUploadToken(token)!.uploadId)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("recorded")
    expect(db.rows.has(LINK_ASSET)).toBe(true)
  })

  it("an earlier upload's reservation is released only after its multipart upload is aborted: storage that cannot say keeps it", async () => {
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    // A reserved before a join that never happened; its claim is free.
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "reserved", upload: a.uploadId, key: LINK_KEY, tag: store.tags.get(a.uploadId) })
    const { reopenShutReservation } = await import("../../lib/large-upload-release.js")
    const log = { warn: vi.fn() }
    vi.mocked(abortLargeUpload).mockRejectedValueOnce(new Error("storage unavailable"))
    expect(await reopenShutReservation(USER, LINK_ASSET, log, "any")).toBe("taken")
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("reserved")
    expect(refundStorage).not.toHaveBeenCalled()
    vi.mocked(abortLargeUpload).mockClear()
    expect(await reopenShutReservation(USER, LINK_ASSET, log, "any")).toBe("free")
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, a.uploadId)
    expect(store.aborted.has(a.uploadId)).toBe(true)
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a release that stopped, once that upload's completion has ended: the takeover finishes it (given back once) and the link is free", async () => {
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "releasing", upload: "earlier-upload", key: LINK_KEY, tag: "earlier-tag" })
    store.objects.set(LINK_KEY, { sizeBytes: SIZE, tag: "earlier-tag" })
    store.redis.set("upload:large:complete:earlier-upload", JSON.stringify({ kind: "refused", status: 409, body: { error: { code: "upload_ended", message: "ended" } } }))
    const { reopenShutReservation } = await import("../../lib/large-upload-release.js")
    expect(await reopenShutReservation(USER, LINK_ASSET, { warn: vi.fn() }, "any")).toBe("free")
    expect(vi.mocked(deleteKeyRecordingFailure).mock.calls.map((c) => c[0])).toContain(LINK_KEY)
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
  })

  it("a release that stopped, while that upload's completion has not ended: left to the cleanup, never released again here", async () => {
    earlierReturned(false)
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "releasing", upload: "earlier-upload", key: LINK_KEY, tag: "earlier-tag" })
    const { reopenShutReservation } = await import("../../lib/large-upload-release.js")
    expect(await reopenShutReservation(USER, LINK_ASSET, { warn: vi.fn() }, "any")).toBe("taken")
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("releasing")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(store.redis.has("upload:large:complete:earlier-upload")).toBe(false)
  })

  it("a replace whose settle of the earlier upload did not land, seconds after that upload reserved: the new upload's complete waits while the claim lives, then ends it and records", async () => {
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("network")
    })
    expect((await post("/v1/upload-page/large/complete", { token: first.token }, null)).statusCode).toBeGreaterThanOrEqual(500)
    expect(db.ledger.get(LINK_ASSET)).toMatchObject({ state: "reserved", upload: a.uploadId })
    const real = redisEval.getMockImplementation()!
    let failed = false
    redisEval.mockImplementation(async (script: string, ...rest: unknown[]) => {
      if (script === claimScripts.settle && rest[1] === `upload:large:complete:${a.uploadId}` && !failed) {
        failed = true
        throw new Error("connection lost")
      }
      return (real as (...x: unknown[]) => Promise<unknown>)(script, ...rest)
    })
    let second: { token: string }
    try {
      second = (await linkStart({ sizeBytes: SIZE + MIB })).json() as { token: string }
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(failed).toBe(true)
    store.objectSize = SIZE + MIB
    // The replace's claim on A still lives: B waits (nothing joined), told why.
    const waiting = await post("/v1/upload-page/large/complete", { token: second.token }, null)
    expect(waiting.statusCode).toBe(503)
    expect(waiting.json().error.code).toBe("large_upload_busy")
    expect(waiting.json().error.message).toMatch(/another upload of this file/i)
    expect(db.ledger.get(LINK_ASSET)).toMatchObject({ state: "reserved", upload: a.uploadId })
    // That claim lapses: B's complete ends A, releases its reservation and records.
    store.redis.delete(`upload:large:complete:${a.uploadId}`)
    const done = await post("/v1/upload-page/large/complete", { token: second.token }, null)
    expect(done.statusCode).toBe(200)
    expect(store.redis.get(`upload:large:complete:${a.uploadId}`)).toContain("upload_ended")
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("recorded")
  })

  it("a late, repeated complete of an upload refused for good, after the link moved on, changes nothing of the newer upload left open by a failed join", async () => {
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    // A was refused for good (its completion settled with a refusal).
    store.redis.set(`upload:large:complete:${a.uploadId}`, JSON.stringify({ kind: "refused", status: 413, body: { error: { code: "storage_limit_exceeded", message: "full" } } }))
    const second = (await linkStart({ sizeBytes: SIZE + MIB })).json() as { token: string }
    const b = verifyLargeUploadToken(second.token)!
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("network")
    })
    expect((await post("/v1/upload-page/large/complete", { token: second.token }, null)).statusCode).toBeGreaterThanOrEqual(500)
    // B reserved, its claim freed, open for a retry.
    expect(db.ledger.get(LINK_ASSET)).toMatchObject({ state: "reserved", upload: b.uploadId })
    expect(store.redis.has(`upload:large:complete:${b.uploadId}`)).toBe(false)
    // A tab with A's token posts complete again.
    const late = await post("/v1/upload-page/large/complete", { token: first.token }, null)
    expect(late.statusCode).toBeGreaterThanOrEqual(400)
    expect(store.redis.has(`upload:large:complete:${b.uploadId}`)).toBe(false)
    expect(db.ledger.get(LINK_ASSET)).toMatchObject({ state: "reserved", upload: b.uploadId })
    expect(abortLargeUpload).not.toHaveBeenCalledWith(expect.anything(), b.uploadId)
    // B's retry records.
    store.objectSize = SIZE + MIB
    const retried = await post("/v1/upload-page/large/complete", { token: second.token }, null)
    expect(retried.statusCode).toBe(200)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("recorded")
  })

  it("a join that failed after the reserve, then a cancel: the reservation is released with nothing to delete, given back once, and a one-request file records", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("network")
    })
    expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBeGreaterThanOrEqual(500)
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("reserved")
    expect((await post("/v1/upload-page/large/abort", { token }, null)).json()).toEqual({ data: { aborted: true } })
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect(refundStorage).toHaveBeenCalledTimes(1)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect((await oneRequestRecord()).error).toBeNull()
  })

  it("a join that failed after the reserve, then a replace and a takeover: released once, and a one-request file records", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    vi.mocked(completeLargeUpload).mockImplementationOnce(async () => {
      throw new Error("network")
    })
    expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBeGreaterThanOrEqual(500)
    expect((await linkStart({ sizeBytes: SIZE + MIB })).statusCode).toBe(200)
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect(refundStorage).toHaveBeenCalledTimes(1)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect((await oneRequestRecord()).error).toBeNull()
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("an abort after a crashed completion, before the release is in the database, leaves them and answers unfinished; the link stays the upload's", async () => {
    db.releaseMissing = true
    const { token } = (await linkStart()).json() as { token: string }
    crashedCompletion(verifyLargeUploadToken(token)!.uploadId)
    const res = await post("/v1/upload-page/large/abort", { token }, null)
    expect(res.json()).toEqual({ data: { aborted: false, state: "unfinished" } })
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("reserved")
    expect(claimed()).toBe(true)
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBe(200)
  })

  it("an abort with a replaced upload's token never touches the link's object, reservation, slot or mark (the newer upload's)", async () => {
    const first = (await linkStart()).json() as { token: string }
    const a = verifyLargeUploadToken(first.token)!
    const second = (await linkStart({ sizeBytes: SIZE + MIB })).json() as { token: string }
    const b = verifyLargeUploadToken(second.token)!
    crashedCompletion(b.uploadId)
    // The first upload's completion claim gone (as after its keep time): the abort takes it.
    store.redis.delete(`upload:large:complete:${a.uploadId}`)
    vi.mocked(releaseLargeUploadSlot).mockClear()
    const res = await post("/v1/upload-page/large/abort", { token: first.token }, null)
    expect(res.statusCode).toBe(200)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("reserved")
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(b.linkClaim)
  })

  it("a complete under a Media id whose storage was given up earlier joins nothing (nothing can record it) and says the link is spent; the link stays used", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const mark = store.redis.get("upload:jti:link-jti-1")
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "refunded" })
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_link_spent")
    // Found before the join: nothing joined, the parts dropped, nothing deleted.
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(abortLargeUpload).toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.rows.has(LINK_ASSET)).toBe(false)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(mark)
  })

  it("a link whose recorded file was deleted while another Media row still names the link's object joins nothing over it and says the link is spent", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    db.ledger.set(LINK_ASSET, { user: USER, bytes: SIZE, state: "recorded", upload: "an-earlier-upload", key: LINK_KEY })
    db.rows.set("another-row", { id: "another-row", user_id: USER, r2_key: LINK_KEY, restricted_at: null })
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_link_spent")
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(abortLargeUpload).toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.get(LINK_ASSET)).toMatchObject({ state: "recorded", upload: "an-earlier-upload" })
    expect(reserveStorageIfWithinLimit).not.toHaveBeenCalled()
  })

  it("a link whose completion gave its storage back (its record failed) takes a file again: the next start reopens it, and the new file is charged once", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    db.insertThrows = true
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_link_spent")
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("refunded")
    expect(claimed()).toBe(true)
    db.insertThrows = false
    const again = await linkStart()
    expect(again.statusCode).toBe(200)
    expect(createLargeUpload).toHaveBeenCalledTimes(2)
    const reopened = (again.json() as { token: string }).token
    expect(reopened).not.toBe(token)
    expect((await post("/v1/upload-page/large/complete", { token: reopened }, null)).statusCode).toBe(200)
    expect(db.rows.has(LINK_ASSET)).toBe(true)
    // Charged for the first file, given back once, charged for the second: one charge held.
    expect(reserveStorageIfWithinLimit).toHaveBeenCalledTimes(2)
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a spent link reopens for a one-request takeover too", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    db.insertThrows = true
    expect((await post("/v1/upload-page/large/complete", { token }, null)).json().error.code).toBe("upload_link_spent")
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
  })

  it("before the reopen is in the database a spent link stays used: a later start or one-request takeover is told so, never looping", async () => {
    db.releaseMissing = true
    const { token } = (await linkStart()).json() as { token: string }
    db.insertThrows = true
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.json().error.code).toBe("upload_link_spent")
    for (const body of [{}, { sizeBytes: SIZE + MIB }]) {
      const again = await linkStart(body)
      expect(again.statusCode).toBe(409)
      expect(again.json().error.code).toBe("upload_link_spent")
    }
    expect(createLargeUpload).toHaveBeenCalledTimes(1)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("spent")
  })

  it("a one-request takeover over parts a completion joined but did not record releases them, then takes the link", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    crashedCompletion(payload.uploadId)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
    expect(refundStorage).toHaveBeenCalledTimes(1)
    // Released, then (its completion settled) the returned reservation removed: the one-request file records.
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect((await oneRequestRecord()).error).toBeNull()
    expect(db.rows.has(LINK_ASSET)).toBe(true)
  })

  it("an orphan the daily cleanup released while the link's mark is still the upload's: the one-request takeover clears the id and its file records", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    crashedCompletion(payload.uploadId)
    db.ledger.get(LINK_ASSET)!.upload = payload.uploadId
    db.ledger.get(LINK_ASSET)!.key = LINK_KEY
    const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
    db.claimAll = true
    expect(await releaseUnfinishedUploads({ warn: vi.fn() })).toEqual({ released: 1, failed: 0 })
    db.claimAll = false
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(db.ledger.has(LINK_ASSET)).toBe(false)
    expect((await oneRequestRecord()).error).toBeNull()
    expect(refundStorage).toHaveBeenCalledTimes(1)
  })

  it("a one-request takeover over unrecorded joined parts, before the release is in the database, answers unfinished, nothing touched", async () => {
    db.releaseMissing = true
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    crashedCompletion(payload.uploadId)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unfinished")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
    expect(db.ledger.get(LINK_ASSET)!.state).toBe("reserved")
  })

  it("a late complete after a takeover never changes the link's mark, and never frees anything", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    vi.mocked(releaseLargeUploadSlot).mockClear()
    const late = await post("/v1/upload-page/large/complete", { token }, null)
    expect(late.statusCode).toBe(409)
    expect(late.json().error.code).toBe("upload_ended")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("a late complete between a takeover's settle and its mark move leaves the mark to the takeover", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const real = redisEval.getMockImplementation()!
    let late: Awaited<ReturnType<typeof post>> | null = null
    redisEval.mockImplementation(async (script: string, n: number, ...args: unknown[]) => {
      // The takeover's mark move: a complete with the aborted upload's token arrives just before it.
      if (script === SETTLE_CLAIM_LUA && args[0] === "upload:jti:link-jti-1" && late === null) {
        late = await post("/v1/upload-page/large/complete", { token }, null)
      }
      return real(script, n, ...args)
    })
    try {
      const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
      expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    } finally {
      redisEval.mockImplementation(real)
    }
    expect(late!.json().error.code).toBe("upload_ended")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(store.aborted.has(payload.uploadId)).toBe(true)
  })

  it("a takeover whose abort runs past half the completion claim's life stops: refused, the claim given back, the mark unchanged", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    vi.mocked(abortLargeUpload).mockImplementationOnce(() => new Promise((resolve) => setTimeout(resolve, 200)))
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log, "1", { pendingTtlMs: 40 })).toBe("refused")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(store.redis.has(`upload:large:complete:${payload.uploadId}`)).toBe(false)
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
  })

  it("a takeover past half its completion claim's life before the abort stops before aborting anything", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log, "1", { pendingTtlMs: 0 })).toBe("unavailable")
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(store.redis.has(`upload:large:complete:${payload.uploadId}`)).toBe(false)
  })

  it("a takeover whose completion claim another run took before the abort stops before aborting anything", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const claimKey = `upload:large:complete:${payload.uploadId}`
    const redisSet = appRedis.set as unknown as Mock<(key: string, value: string, ...args: unknown[]) => Promise<unknown>>
    const real = redisSet.getMockImplementation()!
    redisSet.mockImplementation(async (key: string, value: string, ...args: unknown[]) => {
      const answer = await real(key, value, ...args)
      // Right after the takeover takes the claim, it lapses and another run takes it.
      if (key === claimKey && answer === "OK") store.redis.set(claimKey, "pending:other-run")
      return answer
    })
    try {
      const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
      expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("unavailable")
    } finally {
      redisSet.mockImplementation(real)
    }
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(payload.linkClaim)
    expect(store.redis.get(claimKey)).toBe("pending:other-run")
  })

  it("a large mark no upload is named for (a start that stopped) is taken by the one-request upload once it is old enough", async () => {
    store.redis.set("upload:jti:link-jti-1", "large:stopped")
    store.expiry.set("upload:jti:link-jti-1", Date.now() + 48 * 60 * 60 * 1000)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    // Fresh: a start may still be naming its upload.
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:stopped")
    store.expiry.set("upload:jti:link-jti-1", Date.now() + 1000)
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("taken")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
  })

  it("a large mark no upload is named for is never taken while a file is recorded under the link", async () => {
    store.redis.set("upload:jti:link-jti-1", "large:stopped")
    store.expiry.set("upload:jti:link-jti-1", Date.now() + 1000)
    db.rows.set(LINK_ASSET, { id: LINK_ASSET, user_id: USER, r2_key: LINK_KEY } as never)
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never
    expect(await takeOverLinkFromLargeUpload(verifyLinkToken(link())!, log)).toBe("refused")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:stopped")
  })

  it("a complete that lost its claim to another run changes nothing of the link: the mark, the slot and the record stay that run's", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const mark = store.redis.get("upload:jti:link-jti-1")
    let wake!: () => void
    db.insertGate = new Promise((r) => { wake = r })
    const r1 = post("/v1/upload-page/large/complete", { token }, null)
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    // Its claim lapses, and another run holds the work.
    store.redis.set(`upload:large:complete:${payload.uploadId}`, "pending:other-run")
    db.insertError = { code: "XX000", message: "db down" }
    vi.mocked(releaseLargeUploadSlot).mockClear()
    wake()
    const res = await r1
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_completing")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(mark)
    expect(store.redis.get(`upload:large:complete:${payload.uploadId}`)).toBe("pending:other-run")
    expect(releaseLargeUploadSlot).not.toHaveBeenCalled()
    expect(refundStorage).not.toHaveBeenCalled()
  })

  it("an aborted upload's parts cannot be joined: a complete after the abort answers upload_not_found and deletes nothing", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    store.aborted.add(payload.uploadId)
    store.objectGone = true
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("upload_not_found")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("a complete whose upload storage no longer knows, over another file at the key (another upload's), never deletes that file", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    store.aborted.add(payload.uploadId)
    store.objectTag = null // the one-request upload's file: no tag, another size
    store.objectSize = SIZE + MIB
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.json().error.code).toBe("upload_not_found")
    expect(deleteKeyRecordingFailure).not.toHaveBeenCalled()
  })

  it("a complete refused for good while the database cannot say whether a file is recorded answers 503 with the mark unchanged; asked again, it refuses and gives the link back", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const mark = store.redis.get("upload:jti:link-jti-1")
    vi.mocked(readStoredMedia).mockImplementationOnce(async () => {
      db.lookupError = true
      return { durationSec: MEDIA_IMPORT_MAX_SEC + 1, metadata: { width: 1, height: 1, durationSeconds: 0, codec: "h264" } }
    })
    const first = await post("/v1/upload-page/large/complete", { token }, null)
    expect(first.statusCode).toBe(503)
    expect(first.headers["retry-after"]).toBeDefined()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(mark)
    const again = await post("/v1/upload-page/large/complete", { token }, null)
    expect(again.statusCode).toBe(422)
    expect(claimed()).toBe(false)
  })

  it("a complete whose link record cannot be read right before the join answers 503 large_upload_busy with Retry-After, joins nothing, keeps the mark; asked again, it records the file", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const mark = store.redis.get("upload:jti:link-jti-1")
    vi.mocked(listLargeUploadParts).mockImplementationOnce(async () => {
      // The reserve comes next, then the link's record read before the join: that read fails once.
      db.lookupError = true
      return store.parts
    })
    const first = await post("/v1/upload-page/large/complete", { token }, null)
    expect(first.statusCode).toBe(503)
    expect(first.json().error.code).toBe("large_upload_busy")
    expect(Number(first.headers["retry-after"])).toBeGreaterThan(0)
    expect(completeLargeUpload).not.toHaveBeenCalled()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(mark)
    expect(db.ledger.get(LINK_ASSET)).toMatchObject({ state: "reserved" })
    const again = await post("/v1/upload-page/large/complete", { token }, null)
    expect(again.statusCode).toBe(200)
    expect(db.rows.has(LINK_ASSET)).toBe(true)
  })

  it("an abort while the database cannot say whether a file is recorded answers 503 with the mark unchanged; asked again, it gives the link back", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const mark = store.redis.get("upload:jti:link-jti-1")
    db.lookupError = true
    const first = await post("/v1/upload-page/large/abort", { token }, null)
    expect(first.statusCode).toBe(503)
    expect(first.headers["retry-after"]).toBeDefined()
    expect(store.redis.get("upload:jti:link-jti-1")).toBe(mark)
    const again = await post("/v1/upload-page/large/abort", { token }, null)
    expect(again.statusCode).toBe(200)
    expect(claimed()).toBe(false)
  })

  it("busy answers on the link lane carry Retry-After (the open-upload count unreadable)", async () => {
    store.slotAnswer = "down"
    const res = await linkStart()
    expect(res.statusCode).toBe(503)
    expect(res.headers["retry-after"]).toBeDefined()
    // A fresh mark this start wrote is given back.
    expect(claimed()).toBe(false)
  })

  it("a complete whose own completion claim cannot be taken (Redis down) answers 503 with Retry-After, not 500", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const uploadId = verifyLargeUploadToken(token)!.uploadId
    const realSet = redisSet.getMockImplementation()!
    redisSet.mockImplementation(async (...args: unknown[]) => {
      if (args[0] === `upload:large:complete:${uploadId}`) throw new Error("redis down")
      return realSet(...args)
    })
    try {
      const res = await post("/v1/upload-page/large/complete", { token }, null)
      expect(res.statusCode).toBe(503)
      expect(res.headers["retry-after"]).toBeDefined()
    } finally {
      redisSet.mockImplementation(realSet)
    }
    expect(completeLargeUpload).not.toHaveBeenCalled()
  })

  it("the link's mark outlives the upload's token by a wide margin (a complete near the token's end still finds it)", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const exp = verifyLargeUploadToken(token)!.exp
    const markExpiry = store.expiry.get("upload:jti:link-jti-1")!
    expect(markExpiry - exp).toBeGreaterThanOrEqual(LARGE_UPLOAD_TOKEN_TTL_MS - 60_000)
  })

  it("a complete of an upload whose link's mark moved on answers upload_ended, never 'used'", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    store.parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `"e${n}"`, sizeBytes: n < 3 ? 16 * MIB : SIZE - 32 * MIB }))
    store.redis.set("upload:jti:link-jti-1", "large:other")
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("upload_ended")
    expect(completeLargeUpload).not.toHaveBeenCalled()
  })

  it("Cancel by the link (no upload token yet) gives the link's open upload up, settles its completion as refused, and frees the link", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const payload = verifyLargeUploadToken(token)!
    const res = await post("/v1/upload-page/large/abort", { link: link() }, null)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { aborted: true } })
    expect(abortLargeUpload).toHaveBeenCalledWith(LINK_KEY, payload.uploadId)
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect(claimed()).toBe(false)
    expect(store.redis.has(startKeyRedisKey(USER, "upload-link/link-jti-1"))).toBe(false)
    expect((await post("/v1/upload-page/large/complete", { token }, null)).statusCode).toBe(409)
    expect(completeLargeUpload).not.toHaveBeenCalled()
    // Nothing open now: nothing to give up.
    expect((await post("/v1/upload-page/large/abort", { link: link() }, null)).json()).toEqual({ data: { aborted: false, state: "none" } })
  })

  it("Cancel by the link while the key entry says the upload is being opened (Redis state set by the test) is asked again later; an invalid link is refused", async () => {
    store.redis.set(startKeyRedisKey(USER, "upload-link/link-jti-1"), "starting:owner")
    const busy = await post("/v1/upload-page/large/abort", { link: link() }, null)
    expect(busy.statusCode).toBe(409)
    expect(busy.json().error.code).toBe("upload_in_progress")
    expect(busy.headers["retry-after"]).toBeDefined()
    expect((await post("/v1/upload-page/large/abort", { link: "nope" }, null)).statusCode).toBe(403)
    expect((await post("/v1/upload-page/large/abort", { link: link({ jti: "link-jti-9" }) }, null)).json()).toEqual({ data: { aborted: false, state: "none" } })
    expect(abortLargeUpload).not.toHaveBeenCalled()
  })

  it("Cancel while the completion claim is held (Redis state set by the test) aborts nothing and says so", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    store.redis.set(`upload:large:complete:${verifyLargeUploadToken(token)!.uploadId}`, "pending:running")
    expect((await post("/v1/upload-page/large/abort", { token }, null)).json()).toEqual({ data: { aborted: false, state: "completing" } })
    expect(abortLargeUpload).not.toHaveBeenCalled()
    expect(claimed()).toBe(true)
  })

  it("giving the link back while a file is recorded for it leaves it used, never unused", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    db.rows.set(LINK_ASSET, {
      id: LINK_ASSET, user_id: USER, type: "video", filename: "long.mp4", mime_type: "video/mp4", size_bytes: SIZE,
      r2_key: LINK_KEY, r2_url: `https://cdn.test/${LINK_KEY}`, metadata: { sent_size_bytes: SIZE }, restricted_at: null,
    })
    await post("/v1/upload-page/large/abort", { token }, null)
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1")
  })

  it("the one-request upload's give-back deletes only its own attempt's mark, never a large upload's or another attempt's", async () => {
    store.redis.set("upload:jti:link-jti-1", "large:someone")
    await releaseUploadToken(verifyLinkToken(link())!, "1:mine")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("large:someone")
    store.redis.set("upload:jti:link-jti-1", "1:another")
    await releaseUploadToken(verifyLinkToken(link())!, "1:mine")
    expect(store.redis.get("upload:jti:link-jti-1")).toBe("1:another")
    store.redis.set("upload:jti:link-jti-1", "1:mine")
    await releaseUploadToken(verifyLinkToken(link())!, "1:mine")
    expect(claimed()).toBe(false)
  })

  it("the limits say whether the link already stored its file, and nothing of the file", async () => {
    const before = await post("/v1/upload-page/large/limits", { link: link() }, null)
    expect((before.json() as { data: { link: unknown } }).data.link).toEqual({ stored: false })
    db.rows.set(LINK_ASSET, {
      id: LINK_ASSET, user_id: USER, type: "video", filename: "long.mp4", mime_type: "video/mp4", size_bytes: SIZE,
      r2_key: LINK_KEY, r2_url: `https://cdn.test/${LINK_KEY}`, metadata: { sent_size_bytes: SIZE }, restricted_at: null,
    })
    const after = await post("/v1/upload-page/large/limits", { link: link() }, null)
    expect((after.json() as { data: { link: unknown } }).data.link).toEqual({ stored: true })
    expect(after.body).not.toContain(LINK_KEY)
    expect(after.body).not.toContain(LINK_ASSET)
  })

  it("completes into the link's announced address and Media id, as an MCP upload, with the link's own answer", async () => {
    const { token } = (await linkStart()).json() as { token: string }
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, url: `https://cdn.test/${LINK_KEY}`, bytes: SIZE, mime: "video/mp4", asset_id: LINK_ASSET })
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      id: LINK_ASSET, user_id: USER, r2_key: LINK_KEY, source: "mcp", source_detail: "Test Client",
      metadata: expect.objectContaining({ sent_size_bytes: SIZE }),
    }))
    // Used: a later start is refused (the complete, asked again with the upload's token, still answers the file).
    expect((await linkStart()).statusCode).toBe(409)
    const replay = await post("/v1/upload-page/large/complete", { token }, null)
    expect(replay.statusCode).toBe(200)
    expect(replay.json()).toMatchObject({ asset_id: LINK_ASSET })
  })

  it("parts lists the link's upload; abort drops it and gives the link back", async () => {
    store.parts = [{ partNumber: 2, etag: '"e2"', sizeBytes: 16 * MIB }]
    const { token } = (await linkStart()).json() as { token: string }
    const parts = await post("/v1/upload-page/large/parts", { token }, null)
    expect(parts.statusCode).toBe(200)
    expect((parts.json() as { data: { missing: Array<{ partNumber: number }> } }).data.missing.map((p) => p.partNumber)).toEqual([1, 3])
    expect(claimed()).toBe(true)
    const aborted = await post("/v1/upload-page/large/abort", { token }, null)
    expect(aborted.json()).toEqual({ data: { aborted: true } })
    expect(releaseLargeUploadSlot).toHaveBeenCalledWith(USER, LINK_KEY)
    expect(claimed()).toBe(false)
  })

  it("a refusal that ends the upload (too long) gives the link back; one that opened nothing (storage full) never took it", async () => {
    vi.mocked(readStoredMedia).mockResolvedValueOnce({ durationSec: MEDIA_IMPORT_MAX_SEC + 1, metadata: { width: 1, height: 1, durationSeconds: 0, codec: "h264" } })
    const { token } = (await linkStart()).json() as { token: string }
    const res = await post("/v1/upload-page/large/complete", { token }, null)
    expect(res.statusCode).toBe(422)
    expect(claimed()).toBe(false)

    vi.mocked(checkStorageQuota).mockResolvedValueOnce({ allowed: false, error: "full" } as never)
    const full = await linkStart({ sizeBytes: SIZE + MIB })
    expect(full.statusCode).toBe(413)
    expect(claimed()).toBe(false)
  })

  it("each lane takes only its own upload tokens", async () => {
    const { token: linkToken } = (await linkStart()).json() as { token: string }
    const signedIn = await post("/v1/uploads/large/complete", { token: linkToken })
    expect(signedIn.statusCode).toBe(400)
    expect(signedIn.json().error.code).toBe("invalid_token")
    const own = await tokenFor()
    const viaLink = await post("/v1/upload-page/large/complete", { token: own }, null)
    expect(viaLink.statusCode).toBe(400)
    expect(viaLink.json().error.code).toBe("invalid_token")
  })

  it("answers the server's limits to a valid link only", async () => {
    const ok = await post("/v1/upload-page/large/limits", { link: link() }, null)
    expect(ok.statusCode).toBe(200)
    expect((ok.json() as { data: { large: { thresholdBytes: number | null } } }).data.large.thresholdBytes).toBe(64 * MIB)
    expect((await post("/v1/upload-page/large/limits", { link: "nope" }, null)).statusCode).toBe(403)
  })

  it("never logs a link or an upload token", async () => {
    const l = link()
    const { token } = (await linkStart({}, l)).json() as { token: string }
    await post("/v1/upload-page/large/complete", { token }, null)
    const text = JSON.stringify(logs)
    expect(text).not.toContain(l)
    expect(text).not.toContain(token)
  })
})

describe("the upload release functions' availability (migration 988), as one process sees it", () => {
  const by = (id: string) => ({ uploadId: `up-${id}`, objectKey: `uploads/video/${USER}/${id}.mp4`, objectTag: `tag-${id}` })
  const reserve = async (id: string) => (await import("../../lib/upload-storage-ledger.js")).reserveNamedFileStorage(USER, id, SIZE, by(id))

  it("a missing function right after the migration keeps the older behaviour for about a minute only", async () => {
    const { supabase } = await import("../../lib/supabase.js")
    const now = vi.spyOn(Date, "now")
    try {
      now.mockReturnValue(1_000_000)
      db.releaseMissing = true
      expect(await reserve("m-1")).toBe("unavailable")
      db.releaseMissing = false
      vi.mocked(supabase.rpc).mockClear()
      now.mockReturnValue(1_000_000 + 30_000)
      expect(await reserve("m-1")).toBe("unavailable")
      expect(supabase.rpc).not.toHaveBeenCalled()
      now.mockReturnValue(1_000_000 + 61_000)
      expect(await reserve("m-1")).toBe("reserved")
    } finally {
      now.mockRestore()
    }
  })

  it("once a release function answered in this process, a passing 'missing' answer is an error, never a switch to the older behaviour", async () => {
    expect(await reserve("m-1")).toBe("reserved")
    db.releaseMissing = true
    await expect(reserve("m-2")).rejects.toThrow()
    db.releaseMissing = false
    expect(await reserve("m-2")).toBe("reserved")
  })

  it("a reservation read on a database without the migration's columns is not asked again until the short cache runs out", async () => {
    const { readUploadReservation } = await import("../../lib/upload-storage-ledger.js")
    const { supabase } = await import("../../lib/supabase.js")
    db.ledger.set("m-3", { user: USER, bytes: SIZE, state: "reserved" })
    db.releaseMissing = true
    expect(await readUploadReservation(USER, "m-3")).toBe("unavailable")
    vi.mocked(supabase.from).mockClear()
    expect(await readUploadReservation(USER, "m-3")).toBe("unavailable")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
