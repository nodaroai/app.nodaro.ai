// @reads-none talks to the database and Redis; reads no repo file
import { createHash, randomUUID } from "node:crypto"
import { redis } from "./queue.js"
import { supabase } from "./supabase.js"
import { RELEASE_CLAIM_LUA, RENEW_CLAIM_LUA, SETTLE_CLAIM_LUA } from "./large-upload-claim.js"
import { RESTRICTED_ASSET_COLUMN } from "./content-restrictions-column.js"
import { withoutCompanions } from "./asset-companions.js"
import { asStoredImageSize, type StoredImageSize } from "@nodaro/shared/workflow"
import type { FileCategory } from "../utils/file-validation.js"
import type { FileMetadata } from "../utils/thumbnail.js"

/**
 * A retried `POST /v1/upload` returns the first file (`Idempotency-Key`).
 *
 * A connection cut near the end of an upload (by a proxy, or by the client)
 * can leave the file stored and counted while the sender saw an error; its
 * retry would store it a second time. With an `Idempotency-Key` header the
 * retry gets the first file back instead.
 *
 *   - The key is the caller's (8–200 characters of `[A-Za-z0-9_.:-]`). The
 *     Media id is DERIVED from it — UUIDv5 of `<userId>:<key>` under a fixed
 *     namespace — so the `assets` primary key is the durable "already stored"
 *     record, scoped to the caller by construction: no table of its own.
 *   - A row under that id answers the retry: the same `data` the first answer
 *     carried, rebuilt from the row, before any byte of the body is read, when
 *     the declared length fits the size the first request SENT
 *     (`metadata.sent_size_bytes`; never the stored size, which a HEIC
 *     conversion or a faststart rewrite changes). A body of another size is
 *     another file: `422 idempotency_key_reused`. A body with no declared
 *     length is read and its SHA-256 compared with `metadata.sent_sha256`.
 *   - Redis keeps only what lives minutes: `pending` while the first request
 *     runs (renewed while it does; it lapses on its own when a process dies),
 *     answered `409 upload_in_progress` with `Retry-After`, and a refusal the
 *     same bytes can never pass (kept {@link IDEMPOTENCY_TIMING} `refusedTtlMs`).
 *     A refusal that can change (storage full, a busy server, a failure) frees
 *     the key at once, so the same key can be sent again.
 *   - Without Redis (an error, or no answer in time) the upload goes on
 *     without the lock: two racing requests then meet the primary key, and the
 *     one that loses gives back its own storage reservation and deletes its
 *     own stored object — never two rows, never two charges.
 */

/** The accepted key: 8–200 characters of letters, digits and `_ . : -`. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,200}$/

/** The fixed namespace the Media id is derived under (a random v4, never to change: changing it forgets every key). */
export const UPLOAD_KEY_NAMESPACE = "6f1d3c52-9a8e-4b47-a1d0-2c5e7b9f4e13"

/**
 * How long each Redis entry lives and how long a call to it may take:
 *   - `pendingTtlMs` — a running upload's lock without a renewal (a dead process frees its key within this);
 *   - `heartbeatMs` — how often the running upload renews it;
 *   - `refusedTtlMs` — how long a refusal the same bytes can never pass is answered again;
 *   - `redisAnswerMs` — the longest a Redis call is waited for before the upload goes on without it;
 *   - `retryAfterSec` — the `Retry-After` of `409 upload_in_progress`.
 */
export const IDEMPOTENCY_TIMING = Object.freeze({
  pendingTtlMs: 60_000,
  heartbeatMs: 20_000,
  refusedTtlMs: 10 * 60_000,
  redisAnswerMs: 1_000,
  retryAfterSec: 3,
})

/** How far the declared length may be from the first request's (its form's own parts: boundary, field names, other fields). */
export const DECLARED_LENGTH_TOLERANCE_BYTES = 2 * 1024

/** The answers' headers a browser page may read (they are not on the CORS safelist). */
export const IDEMPOTENCY_EXPOSED_HEADERS = "Retry-After, Idempotent-Replayed"

export type IdempotencyKeyHeader = { readonly kind: "absent" } | { readonly kind: "invalid" } | { readonly kind: "key"; readonly key: string }

/** The request's `Idempotency-Key`: absent (or empty), malformed, or the key. */
export function readIdempotencyKey(headers: Record<string, string | string[] | undefined>): IdempotencyKeyHeader {
  const raw = headers["idempotency-key"]
  // Node joins a repeated header with ", ": never a valid key.
  const value = Array.isArray(raw) ? raw.join(", ") : raw
  if (value === undefined || value === "") return { kind: "absent" }
  return IDEMPOTENCY_KEY_PATTERN.test(value) ? { kind: "key", key: value } : { kind: "invalid" }
}

/** The 400 a malformed key is answered with. */
export const INVALID_KEY_BODY = Object.freeze({
  error: {
    code: "validation_error",
    message: "Idempotency-Key must be 8–200 characters of letters, digits, '_', '.', ':' and '-'.",
  },
})

/** RFC 4122 §4.3: a name-based UUID (version 5, SHA-1). */
export function uuidV5(namespace: string, name: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex")
  if (ns.length !== 16) throw new Error(`not a UUID: ${namespace}`)
  const bytes = createHash("sha1").update(ns).update(name, "utf8").digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The Media id an upload with this key is recorded under: one per caller and key. */
export function uploadAssetIdForKey(userId: string, key: string): string {
  return uuidV5(UPLOAD_KEY_NAMESPACE, `${userId}:${key}`)
}

/** SHA-256 of the bytes as sent, in hex. */
export function sentDigest(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex")
}

/** What the first request sent, kept in the row's metadata (`sent_*`). */
export interface SentFile {
  /** The file's bytes as they arrived (before any conversion). */
  readonly sizeBytes: number
  /** Their SHA-256, hex. */
  readonly sha256: string
  /** The request's declared length, when it declared one: the file and its form. */
  readonly requestBytes?: number
}

/** `SentFile` as the row's metadata keeps it. */
export function sentMetadata(sent: SentFile): Record<string, unknown> {
  return {
    sent_size_bytes: sent.sizeBytes,
    sent_sha256: sent.sha256,
    ...(sent.requestBytes !== undefined ? { sent_request_bytes: sent.requestBytes } : {}),
  }
}

/** The row's metadata keys that are the record's, not the file's: never part of the answer's `metadata`. */
// `storedImage` is answered beside the metadata, as the first answer had it, never inside it.
const RECORD_KEYS = new Set(["thumbnail_url", "original_filename", "sent_size_bytes", "sent_sha256", "sent_request_bytes", "storedImage"])

/** The `data` `POST /v1/upload` answers. */
export interface UploadAnswerData {
  readonly url: string
  readonly thumbnailUrl: string | null
  readonly assetId: string | null
  readonly category: FileCategory
  readonly filename: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly metadata: FileMetadata | null
  readonly r2Key: string
  /** An image whose stored file was measured when it was uploaded: that size, with the address it describes (`url`). */
  readonly storedImage?: StoredImageSize
}

export type KeyedUpload =
  /** The file is stored: its answer, and what its first request sent. */
  | { readonly kind: "stored"; readonly data: UploadAnswerData; readonly sent: Partial<SentFile> }
  /**
   * The id is taken but there is no file to answer (removed by retention, or restricted): the key is used up.
   * `r2Key`: the object the row still names, if any (a run must never remove it). `sentSha256`: what the first
   * request sent, when `POST /v1/upload` wrote the row.
   */
  | { readonly kind: "gone"; readonly r2Key?: string | null; readonly sentSha256?: string }

interface KeyedRow {
  id: string
  type: string
  filename: string | null
  mime_type: string | null
  size_bytes: number | string | null
  r2_key: string | null
  r2_url: string | null
  metadata: unknown
  restricted_at: string | null
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)

/** A row as `POST /v1/upload` answered it (exported for the tests). */
export function keyedUploadOf(row: KeyedRow): KeyedUpload {
  // A restricted file reads as one that does not exist; one without an address has no file.
  const stored = withoutCompanions(row.metadata)
  if (row.restricted_at !== null || !row.r2_url || !row.r2_key) {
    const sha = stored.sent_sha256
    return { kind: "gone", r2Key: row.r2_key, ...(typeof sha === "string" ? { sentSha256: sha } : {}) }
  }
  const fileMetadata = Object.fromEntries(Object.entries(stored).filter(([k]) => !RECORD_KEYS.has(k)))
  const thumbnail = stored.thumbnail_url
  const storedImage = asStoredImageSize(stored.storedImage)
  return {
    kind: "stored",
    data: {
      url: row.r2_url,
      thumbnailUrl: typeof thumbnail === "string" ? thumbnail : null,
      assetId: row.id,
      category: row.type as FileCategory,
      filename: row.filename ?? "upload",
      mimeType: row.mime_type ?? "application/octet-stream",
      sizeBytes: Number(row.size_bytes ?? 0),
      // The first answer's metadata was null when it could not be read: the row then keeps none of the file's own.
      metadata: Object.keys(fileMetadata).length > 0 ? (fileMetadata as unknown as FileMetadata) : null,
      r2Key: row.r2_key,
      // The first answer's record of the stored picture, when the row kept one for this very file.
      ...(storedImage && storedImage.url === row.r2_url ? { storedImage } : {}),
    },
    sent: {
      sizeBytes: num(stored.sent_size_bytes),
      sha256: typeof stored.sent_sha256 === "string" ? stored.sent_sha256 : undefined,
      requestBytes: num(stored.sent_request_bytes),
    },
  }
}

/** The caller's file recorded under `assetId`, if any. Throws on a database error. */
export async function readKeyedUpload(userId: string, assetId: string): Promise<KeyedUpload | null> {
  const { data, error } = await supabase
    .from("assets")
    // restricted-read: the uploader's own row by its key's id; a restricted row is answered as used up, never as a file (keyedUploadOf)
    // fileless-read: a lookup by id; a row without an address is answered as used up, never as a file (keyedUploadOf)
    // companions-read: the metadata is answered through withoutCompanions (keyedUploadOf)
    .select(`id, type, filename, mime_type, size_bytes, r2_key, r2_url, metadata, ${RESTRICTED_ASSET_COLUMN}`)
    .eq("id", assetId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the upload's Media record: ${error.message}`)
  return data ? keyedUploadOf(data as unknown as KeyedRow) : null
}

/** A declared `Content-Length`, when there is one. */
export function declaredLength(header: string | string[] | undefined): number | undefined {
  const value = Number(Array.isArray(header) ? header[0] : header)
  return header !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/**
 * Whether a request of `declared` bytes can carry the file the first request
 * sent: `unknown` without a declared length (the body must be read and its
 * digest compared). A body is never smaller than its file; it may be larger by
 * its form's own parts, which are compared with the first request's when it
 * declared its length, else allowed up to {@link DECLARED_LENGTH_TOLERANCE_BYTES}.
 */
export function declaredLengthFits(declared: number | undefined, sent: Partial<SentFile>): "fits" | "differs" | "unknown" {
  if (declared === undefined) return "unknown"
  if (sent.sizeBytes === undefined || declared < sent.sizeBytes) return "differs"
  const expected = sent.requestBytes ?? sent.sizeBytes
  return Math.abs(declared - expected) <= DECLARED_LENGTH_TOLERANCE_BYTES ? "fits" : "differs"
}

/** The 422 a key used for another file is answered with. */
export function keyReusedBody(gone = false) {
  return {
    error: {
      code: "idempotency_key_reused",
      message: gone
        ? "This Idempotency-Key was used for a file that is no longer available. Send the file with a new key."
        : "This Idempotency-Key was already used for a different file. Send this file with a new key.",
    },
  }
}

/** The 409 a key whose first upload is still running is answered with. */
export function inProgressBody() {
  return {
    error: {
      code: "upload_in_progress",
      message: "An upload with this Idempotency-Key is still running. Ask again in a few seconds.",
      retryAfterSeconds: IDEMPOTENCY_TIMING.retryAfterSec,
    },
  }
}

// ── the Redis lock ──────────────────────────────────────────────────────────

/** The slice of a Redis client the lock uses (a test passes its own). */
export interface IdempotencyClient {
  set(key: string, value: string, ...args: Array<string | number>): Promise<unknown>
  get(key: string): Promise<string | null>
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>
}

let clientOverride: IdempotencyClient | null = null
/** Test-only: the client the lock talks to (null: the app's). */
export function setIdempotencyClientForTests(client: IdempotencyClient | null): void {
  clientOverride = client
}
const client = (): IdempotencyClient => clientOverride ?? (redis as unknown as IdempotencyClient)

/** `upload:idem:<userId>:<sha256(key)>`: the key itself is never written to Redis. */
export const idempotencyRedisKey = (userId: string, key: string) =>
  `upload:idem:${userId}:${createHash("sha256").update(key).digest("hex")}`

const PENDING_PREFIX = "pending:"

/**
 * A Redis call, or a rejection when it does not answer in time. A write that
 * was given up on may still land later (the client sends it once the server is
 * back): a lock taken that way names no running upload and lapses with its own
 * life ({@link IDEMPOTENCY_TIMING} `pendingTtlMs`), answering `409` meanwhile;
 * a release or a kept refusal that lands late changes only a lock its owner
 * still holds (compare-then-act scripts), so it never frees another upload's.
 * (A client whose server is down queues its calls forever: hence the cap.)
 */
export function answered<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`redis did not answer within ${IDEMPOTENCY_TIMING.redisAnswerMs} ms`)), IDEMPOTENCY_TIMING.redisAnswerMs)
    timer.unref?.()
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

export interface KeptRefusal {
  readonly status: number
  readonly body: unknown
  /** What the refused request sent: a retry with other bytes is another file (422), never this refusal. */
  readonly sent: Partial<SentFile>
}

export type KeyState =
  /** The first request is running. */
  | { readonly kind: "busy" }
  /** The first request was refused in a way the same bytes can never pass. */
  | { readonly kind: "refused"; readonly refusal: KeptRefusal }

function parseHeld(held: string): KeyState {
  if (held.startsWith(PENDING_PREFIX)) return { kind: "busy" }
  try {
    const parsed = JSON.parse(held) as { status?: unknown; body?: unknown; sent?: Partial<SentFile> }
    if (typeof parsed.status === "number" && parsed.body !== undefined && parsed.sent && typeof parsed.sent === "object") {
      return { kind: "refused", refusal: { status: parsed.status, body: parsed.body, sent: parsed.sent } }
    }
  } catch {
    // Not ours: read as running, which lapses on its own.
  }
  return { kind: "busy" }
}

/** What Redis holds for the key: null when nothing does, `unavailable` when Redis cannot say. */
export async function peekKeyState(userId: string, key: string): Promise<KeyState | null | "unavailable"> {
  try {
    const held = await answered(client().get(idempotencyRedisKey(userId, key)))
    return held === null ? null : parseHeld(held)
  } catch {
    return "unavailable"
  }
}

/** The running upload's hold on its key: renewed until it ends, then freed or kept as a refusal. */
export interface KeyLock {
  /** This upload is refused in a way the same bytes can never pass: answer it again to a retry for a while. */
  keepRefusal(status: number, body: unknown, sent: SentFile): void
  /** The upload is over: free the key (or keep the refusal). Never throws. */
  end(): Promise<void>
}

/** A lock that holds nothing (Redis could not be asked): the primary key decides. */
export const NO_KEY_LOCK: KeyLock = { keepRefusal: () => undefined, end: async () => undefined }

export type KeyClaim = { readonly kind: "claimed"; readonly lock: KeyLock } | KeyState

/**
 * Take the key for this upload, or read what holds it. Without Redis the
 * upload goes on with a lock that holds nothing.
 */
export async function claimKey(userId: string, key: string): Promise<KeyClaim> {
  const redisKey = idempotencyRedisKey(userId, key)
  const owner = `${PENDING_PREFIX}${randomUUID()}`
  let set: unknown
  try {
    set = await answered(client().set(redisKey, owner, "PX", IDEMPOTENCY_TIMING.pendingTtlMs, "NX"))
  } catch {
    return { kind: "claimed", lock: NO_KEY_LOCK }
  }
  if (set !== "OK") {
    const held = await answered(client().get(redisKey)).catch(() => undefined)
    // Freed between the two calls (or Redis went away): the primary key decides.
    if (held === null || held === undefined) return { kind: "claimed", lock: NO_KEY_LOCK }
    return parseHeld(held)
  }
  let refusal: KeptRefusal | null = null
  let ended = false
  const heartbeat = setInterval(() => {
    void answered(client().eval(RENEW_CLAIM_LUA, 1, redisKey, owner, String(IDEMPOTENCY_TIMING.pendingTtlMs))).catch(() => undefined)
  }, IDEMPOTENCY_TIMING.heartbeatMs)
  heartbeat.unref?.()
  return {
    kind: "claimed",
    lock: {
      keepRefusal(status, body, sent) {
        refusal = { status, body, sent }
      },
      async end() {
        if (ended) return
        ended = true
        clearInterval(heartbeat)
        const settle = refusal
          ? client().eval(SETTLE_CLAIM_LUA, 1, redisKey, owner, JSON.stringify(refusal), String(IDEMPOTENCY_TIMING.refusedTtlMs))
          : client().eval(RELEASE_CLAIM_LUA, 1, redisKey, owner)
        // A lost release lapses with the lock's own life.
        await answered(settle).catch(() => undefined)
      },
    },
  }
}
