// @reads-none talks only to Redis; reads no repo file
import { randomUUID } from "node:crypto"
import { redis } from "./queue.js"
import type { StoredMediaReading } from "./large-upload-media.js"

/**
 * The large-upload lane's once-only claim on a `/complete`
 * (`lib/large-upload-complete.ts`), kept in Redis so it holds across
 * processes and replicas:
 *
 *   - `pending:<owner>` while one call does the work — it lives
 *     {@link CLAIM_TIMING} `pendingTtlMs` and that call renews it, so a dead
 *     process's claim lapses and a repeat takes the work over;
 *   - then the recorded outcome (the answer, or the refusal that ended the
 *     upload), kept for the token's life and a day.
 *
 * Renewing, settling and freeing a claim are compare-then-act scripts: only
 * the call that holds it can change it. A bare `pending` (written by a build
 * before owners existed, with a day-long life) is cut to the running claim's
 * life the first time a call finds it, so it is taken over like any other.
 *
 * Every function takes the client it talks to (the app's by default; the
 * real-Redis test passes its own).
 */

/** The `data` `/complete` answers — the same shape as `POST /v1/upload`. */
export interface UploadData {
  readonly url: string
  readonly thumbnailUrl: string | null
  readonly assetId: string | null
  readonly category: "video" | "audio"
  readonly filename: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly metadata: StoredMediaReading["metadata"] | null
  readonly r2Key: string
}

/** An error body, as every route answers one. */
export type RefusalBody = { readonly error: { readonly code: string; readonly message?: string; readonly [k: string]: unknown } }

export interface ClaimTiming {
  /** How long a running claim lives without a renewal (ms). */
  readonly pendingTtlMs: number
  /** How often the running work renews it (ms). */
  readonly heartbeatMs: number
}

/** 3 minutes, renewed every 30 s: a dead process's claim lapses within 3 minutes. */
export const CLAIM_TIMING: ClaimTiming = Object.freeze({ pendingTtlMs: 180_000, heartbeatMs: 30_000 })

export const claimKey = (uploadId: string) => `upload:large:complete:${uploadId}`
/** Set right after the storage is reserved, so work taken over does not reserve it again. */
export const reservedKey = (uploadId: string) => `upload:large:reserved:${uploadId}`
/** A running claim's value: `pending:<owner>`. */
const PENDING_PREFIX = "pending"
/** What a build before owners wrote for a running claim. */
export const LEGACY_PENDING = "pending"

export type Recorded = { readonly kind: "done"; readonly data: UploadData } | { readonly kind: "refused"; readonly status: number; readonly body: RefusalBody }

export type Claim = { readonly kind: "claimed"; readonly owner: string } | { readonly kind: "busy" } | Recorded

function parseRecorded(held: string): Recorded {
  const parsed = JSON.parse(held) as { kind?: string; data?: UploadData; status?: number; body?: RefusalBody }
  if (parsed.kind === "done" && parsed.data) return { kind: "done", data: parsed.data }
  if (parsed.kind === "refused" && typeof parsed.status === "number" && parsed.body) {
    return { kind: "refused", status: parsed.status, body: parsed.body }
  }
  // Written before refusals were kept: the bare data.
  return { kind: "done", data: parsed as unknown as UploadData }
}

/** KEYS[1] claim. ARGV: owner value, ttl ms. Renews the claim only while it is still this owner's. */
export const RENEW_CLAIM_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 0
`
/** KEYS[1] claim. ARGV: owner value, new value, ttl ms. Replaces the claim only while it is still this owner's. */
export const SETTLE_CLAIM_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) return 1 end
return 0
`
/** KEYS[1] claim. ARGV: owner value. Frees the claim only while it is still this owner's. */
export const RELEASE_CLAIM_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`
/**
 * KEYS[1] claim. ARGV: the legacy value, the running claim's life (ms). A
 * legacy running claim living longer than that (or with no expiry) is cut to
 * it, once. Answers 1 when it was cut.
 */
export const SHORTEN_LEGACY_CLAIM_LUA = `
local ttl = redis.call('PTTL', KEYS[1])
if redis.call('GET', KEYS[1]) == ARGV[1] and (ttl == -1 or ttl > tonumber(ARGV[2])) then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 1
end
return 0
`

/** The slice of a Redis client the claim uses. */
export interface ClaimClient {
  set(key: string, value: string, ...args: Array<string | number>): Promise<unknown>
  get(key: string): Promise<string | null>
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>
}

const appClient = (): ClaimClient => redis as unknown as ClaimClient

/** Take the claim, or read what holds it. Throws when Redis cannot answer. */
export async function claimCompletion(uploadId: string, timing: ClaimTiming = CLAIM_TIMING, client: ClaimClient = appClient()): Promise<Claim> {
  const owner = `${PENDING_PREFIX}:${randomUUID()}`
  const set = await client.set(claimKey(uploadId), owner, "PX", timing.pendingTtlMs, "NX")
  if (set === "OK") return { kind: "claimed", owner }
  // A legacy running claim lives a day: cut it to the running claim's life, so a dead one is taken over.
  await client.eval(SHORTEN_LEGACY_CLAIM_LUA, 1, claimKey(uploadId), LEGACY_PENDING, String(timing.pendingTtlMs))
  return (await peekCompletion(uploadId, client)) ?? { kind: "busy" }
}

/** What holds the claim without taking it: null when nothing does. Throws when Redis cannot answer. */
export async function peekCompletion(uploadId: string, client: ClaimClient = appClient()): Promise<Exclude<Claim, { kind: "claimed" }> | null> {
  const held = await client.get(claimKey(uploadId))
  if (held === null) return null
  if (held.startsWith(PENDING_PREFIX)) return { kind: "busy" }
  return parseRecorded(held)
}

/** Whether `owner` still holds the claim. False when it lapsed or Redis cannot say. */
export async function stillHolds(uploadId: string, owner: string, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.get(claimKey(uploadId)).catch(() => null)) === owner
}

/** Replace `owner`'s running claim with the outcome. True when it was still this owner's. Throws when Redis cannot answer. */
export async function settleClaim(uploadId: string, owner: string, recorded: Recorded, ttlMs: number, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.eval(SETTLE_CLAIM_LUA, 1, claimKey(uploadId), owner, JSON.stringify(recorded), String(ttlMs))) === 1
}

/** Free `owner`'s running claim. True when it was still this owner's. Throws when Redis cannot answer. */
export async function releaseClaim(uploadId: string, owner: string, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.eval(RELEASE_CLAIM_LUA, 1, claimKey(uploadId), owner)) === 1
}

/** Renew `owner`'s running claim for `ttlMs`. True when it was still this owner's. Throws when Redis cannot answer. */
export async function renewClaim(uploadId: string, owner: string, ttlMs: number, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.eval(RENEW_CLAIM_LUA, 1, claimKey(uploadId), owner, String(ttlMs))) === 1
}

/** Overwrite a recorded answer (a poster added after it was kept). Throws when Redis cannot answer. */
export async function rewriteRecorded(uploadId: string, recorded: Recorded, ttlMs: number, client: ClaimClient = appClient()): Promise<void> {
  await client.set(claimKey(uploadId), JSON.stringify(recorded), "PX", ttlMs)
}

/**
 * KEYS[1] reservation marker. ARGV: the new tag, ttl ms. Hands an existing
 * reservation to a run that took the work over: rewrites whatever tag is there
 * to `adopted:<owner>`, so the run that made it can no longer return it.
 * Answers 1 when there was one to adopt.
 */
export const ADOPT_RESERVATION_LUA = `
if redis.call('GET', KEYS[1]) then redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1 end
return 0
`
/**
 * KEYS[1] reservation marker. ARGV: this run's tag. Takes the right to return
 * the reservation: deletes the marker only while it still carries this run's
 * tag. Answers 1 when it did.
 */
export const TAKE_RESERVATION_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) return 1 end
return 0
`

/** The tag a run's reservation marker carries: `reserved:<owner>` when it reserved, `adopted:<owner>` when it took one over. */
export const reservationTag = (how: "reserved" | "adopted", owner: string) => `${how}:${owner}`

/** Mark the upload's storage as reserved by `tag`. Throws when Redis cannot answer. */
export async function markReserved(uploadId: string, tag: string, ttlMs: number, client: ClaimClient = appClient()): Promise<void> {
  await client.set(reservedKey(uploadId), tag, "PX", ttlMs)
}

/** Adopt an existing reservation under `tag`. True when there was one. Throws when Redis cannot answer. */
export async function adoptReservation(uploadId: string, tag: string, ttlMs: number, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.eval(ADOPT_RESERVATION_LUA, 1, reservedKey(uploadId), tag, String(ttlMs))) === 1
}

/** Take the right to return the reservation marked `tag`. True when it was still this tag's. Throws when Redis cannot answer. */
export async function takeReservation(uploadId: string, tag: string, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.eval(TAKE_RESERVATION_LUA, 1, reservedKey(uploadId), tag)) === 1
}

/** Whether the upload's storage was marked reserved. Throws when Redis cannot answer. */
export async function wasReserved(uploadId: string, client: ClaimClient = appClient()): Promise<boolean> {
  return (await client.get(reservedKey(uploadId))) !== null
}
