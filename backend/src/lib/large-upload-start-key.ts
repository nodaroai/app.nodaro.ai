// @reads-none talks only to Redis; reads no repo file
import { createHash, randomUUID } from "node:crypto"
import { redis } from "./queue.js"
import { RELEASE_CLAIM_LUA, SETTLE_CLAIM_LUA } from "./large-upload-claim.js"
import { answered } from "./upload-idempotency.js"
import { verifyLargeUploadToken, type LargeUploadTokenPayload } from "./large-upload-token.js"

/**
 * Which open large upload an `Idempotency-Key` started
 * (`POST /v1/uploads/large/start`, routes/large-upload.ts), so a start sent
 * again with the same key — a retry whose answer was lost, or a page reloaded
 * mid-upload — gets the SAME upload back instead of opening a second one.
 *
 *   `upload:large:key:<userId>:<sha256(key)>` holds
 *     - `starting:<owner>` for the few seconds a start takes (a second start
 *       with the key meanwhile is answered `409 upload_in_progress`), then
 *     - the upload's signed token, for as long as the token lives.
 *
 * The key itself is never written to Redis, and the entry is scoped to the
 * caller. Once the file is recorded, its Media record (under the id derived
 * from the key, lib/upload-idempotency.ts) is what answers; this entry only
 * names an upload still open. Changing it is compare-then-act (the claim's
 * own scripts), so a start that lost its place never overwrites another's.
 *
 * Every call throws when Redis cannot answer: the lane fails closed.
 */

/** How long a start may hold the key before its entry names the upload: a start that dies frees it on its own. */
export const STARTING_TTL_MS = 60_000

const STARTING_PREFIX = "starting:"

/** The key's digest, as its entry is named (and as an upload's token carries it: never the key itself). */
export const startKeyDigest = (key: string) => createHash("sha256").update(key).digest("hex")

export const startKeyRedisKey = (userId: string, key: string) => startKeyDigestRedisKey(userId, startKeyDigest(key))

const startKeyDigestRedisKey = (userId: string, digest: string) => `upload:large:key:${userId}:${digest}`

/**
 * Whether the upload `payload` names is the one its key's entry names now (the newest upload sent with that key):
 * `current`, `not` (another upload's valid token: this one can never be the newest again), `starting` (a start
 * opening another upload, which may still fail), `unknown` (Redis cannot say), or null when it cannot be told: the
 * token carries no digest of its key (signed before it was added), the entry holds no valid token, or it is gone (a start whose
 * entry could not be named still answers its upload, so a missing entry says nothing about which upload is newest). An upload started without a key
 * is under a Media id of its own, which no other upload shares: always `current`.
 */
export async function keyedUploadIsCurrent(
  payload: LargeUploadTokenPayload,
  client: StartKeyClient = appClient(),
): Promise<"current" | "not" | "starting" | "unknown" | null> {
  if (!payload.keyed) return "current"
  if (!payload.startKeyDigest) return null
  let held: string | null
  try {
    held = await answered(client.get(startKeyDigestRedisKey(payload.userId, payload.startKeyDigest)))
  } catch {
    return "unknown"
  }
  if (held === null) return null
  if (held.startsWith(STARTING_PREFIX)) return "starting"
  const named = verifyLargeUploadToken(held)
  if (!named) return null
  return named.uploadId === payload.uploadId ? "current" : "not"
}

/** The slice of a Redis client the entry uses (a test passes its own). */
export interface StartKeyClient {
  set(key: string, value: string, ...args: Array<string | number>): Promise<unknown>
  get(key: string): Promise<string | null>
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>
}

const appClient = (): StartKeyClient => redis as unknown as StartKeyClient

export type StartKeyHold =
  /** This start holds the key: open the upload, then {@link fillStartKey} (or {@link releaseStartKey}). */
  | { readonly kind: "taken"; readonly owner: string }
  /** Another start with the key is opening its upload right now. */
  | { readonly kind: "starting" }
  /** The key names this open upload (its token). */
  | { readonly kind: "open"; readonly token: string }

function heldAs(held: string): StartKeyHold {
  return held.startsWith(STARTING_PREFIX) ? { kind: "starting" } : { kind: "open", token: held }
}

/** Take the key for a new upload, or read what it names. */
export async function takeStartKey(userId: string, key: string, client: StartKeyClient = appClient()): Promise<StartKeyHold> {
  const redisKey = startKeyRedisKey(userId, key)
  const owner = `${STARTING_PREFIX}${randomUUID()}`
  if ((await answered(client.set(redisKey, owner, "PX", STARTING_TTL_MS, "NX"))) === "OK") return { kind: "taken", owner }
  const held = await answered(client.get(redisKey))
  // Freed between the two calls: take it again, once.
  if (held === null) {
    return (await answered(client.set(redisKey, owner, "PX", STARTING_TTL_MS, "NX"))) === "OK" ? { kind: "taken", owner } : { kind: "starting" }
  }
  return heldAs(held)
}

/** What the key names, without taking it: null when nothing. */
export async function peekStartKey(userId: string, key: string, client: StartKeyClient = appClient()): Promise<StartKeyHold | null> {
  const held = await answered(client.get(startKeyRedisKey(userId, key)))
  return held === null ? null : heldAs(held)
}

/**
 * Take the key over from the upload `token` names (one that ended, or that
 * cannot be resumed): the key is this start's only while it still names that
 * token. Null when it changed meanwhile.
 */
export async function replaceStartKey(userId: string, key: string, token: string, client: StartKeyClient = appClient()): Promise<{ readonly owner: string } | null> {
  const owner = `${STARTING_PREFIX}${randomUUID()}`
  const done = await answered(client.eval(SETTLE_CLAIM_LUA, 1, startKeyRedisKey(userId, key), token, owner, String(STARTING_TTL_MS)))
  return done === 1 ? { owner } : null
}

/** Name the upload this start opened: its token, until `expiresAt` (ms). True when the key was still this start's. */
export async function fillStartKey(
  userId: string,
  key: string,
  owner: string,
  token: string,
  expiresAt: number,
  client: StartKeyClient = appClient(),
): Promise<boolean> {
  const ttlMs = Math.max(1_000, expiresAt - Date.now())
  return (await answered(client.eval(SETTLE_CLAIM_LUA, 1, startKeyRedisKey(userId, key), owner, token, String(ttlMs)))) === 1
}

/** Free the key a start held without opening an upload (best-effort: it frees itself within {@link STARTING_TTL_MS}). */
export async function releaseStartKey(userId: string, key: string, owner: string, client: StartKeyClient = appClient()): Promise<void> {
  await answered(client.eval(RELEASE_CLAIM_LUA, 1, startKeyRedisKey(userId, key), owner)).catch(() => undefined)
}
