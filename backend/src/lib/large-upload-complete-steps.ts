// @reads-none talks to Redis, object storage and the database; reads no repo file
import type { FastifyBaseLogger } from "fastify"
import { stillHolds } from "./large-upload-claim.js"
import { deleteKeyRecordingFailure } from "./storage-delete.js"
import { abortLargeUpload } from "./large-upload-storage.js"
import { largeUploadPosterKey } from "./large-upload-keys.js"
import type { LargeUploadTokenPayload } from "./large-upload-token.js"
import type { FileReservation, ReserveOutcome } from "./large-upload-reservation.js"
import { keyReusedBody } from "./upload-idempotency.js"
import { deleteIfStillFile, releaseStoppedReservation, releaseUnrecordedUpload } from "./large-upload-release.js"
import { keyedUploadIsCurrent } from "./large-upload-start-key.js"
import type { CompletionInput, CompletionOutcome, Facts } from "./large-upload-complete.js"

/**
 * The answer while another upload's reservation still holds the file's Media id (another upload of the same link or
 * key, still completing or not yet ended): nothing is joined, the parts stay, and the complete is asked again.
 */
export const EARLIER_UPLOAD_BUSY = {
  error: {
    code: "large_upload_busy",
    message: "Another upload of this file is still finishing or being cleared. Nothing was lost: try again in a moment.",
  },
} as const

/**
 * The steps of a large upload's completion (lib/large-upload-complete.ts) that decide what happens to its storage and
 * its joined file: the reservation taken before the join, and how a refused file is removed (only this upload's own
 * join, through the bound release once its storage was reserved first).
 */

export const refused = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): CompletionOutcome => ({
  kind: "refused",
  status,
  body: { error: { code, message, ...extra } },
})

/**
 * An MCP upload link's refusal once its Media id's storage was given up: every upload on a link records under the
 * link's one Media id, and none can be recorded under an id whose storage was given back, so the link takes no
 * other file (routes/upload-link-large.ts keeps it used). Null off the link lane, or while the id can still be
 * recorded under.
 */
export const LINK_SPENT_CODE = "upload_link_spent"
export function linkSpent(payload: LargeUploadTokenPayload, reservation: FileReservation, first?: ReservedFirst): CompletionOutcome | null {
  if (payload.via !== "upload-link" || !(reservation.idGivenUp() || first?.released === true)) return null
  return refused(409, LINK_SPENT_CODE, "This upload link can no longer take a file. Ask the assistant for a new upload link.")
}

/**
 * The answer once the file's Media id was given up (`given-up`), nothing of this upload recorded: on an MCP upload link
 * its spent refusal; on an Idempotency-Key whose earlier file is gone while another Media row still names the key's
 * object (`taken`), the key's 422 (a join there would write over that file, so the key takes no other file); else 500.
 */
export function givenUpAnswer(
  payload: LargeUploadTokenPayload,
  reservation: FileReservation,
  outcome: Extract<ReserveOutcome, { kind: "given-up" }>,
  first?: ReservedFirst,
): CompletionOutcome {
  const spent = linkSpent(payload, reservation, first)
  if (spent) return spent
  if (outcome.taken && payload.keyed) return { kind: "refused", status: 422, body: keyReusedBody(true) }
  return refused(500, "upload_failed", "The upload could not be finished, and nothing was kept. Please upload the file again.")
}

/**
 * The key's record could not be read just before the join (or the database said the id is recorded and the record
 * could not be read): nothing was joined, a reservation taken stays held, and the upload can go on. Answered as busy
 * (503 `large_upload_busy`, with Retry-After from the route), so the SDK and the upload page ask again by themselves.
 */
export function recordUnread(log: FastifyBaseLogger, err: unknown): CompletionOutcome {
  log.warn({ err }, "[large-upload] the key's record could not be read before the join; asked again")
  return { kind: "open", status: 503, body: RECORD_UNREAD }
}

export const RECORD_UNREAD = {
  error: {
    code: "large_upload_busy",
    message: "The upload's record could not be checked just now. Nothing was lost: try again in a moment.",
  },
} as const

/** Remove an object a refusal leaves behind (best-effort; a failure is recorded for the retry pass). */
export async function dropObject(key: string, log: FastifyBaseLogger): Promise<void> {
  await deleteKeyRecordingFailure(key, "media").catch((err: unknown) => {
    log.error({ err }, "[large-upload] could not delete a refused object")
  })
}

/**
 * Remove this upload's own join and its poster, only while the object at the key is still that join: the tag the
 * upload wrote on it and (unless `anySize`: a join refused for its size) its declared size. Uploads through one MCP
 * upload link, or one Idempotency-Key, share one key, so the object there may be a later upload's file, which is
 * never removed here. A token from before object tags on a key no other upload shares is removed as before; on a
 * shared key, with no tag to match, nothing is removed. True when nothing of the join is left stored.
 */
export async function dropOwnJoin(payload: LargeUploadTokenPayload, log: FastifyBaseLogger, anySize = false): Promise<boolean> {
  if (payload.objectTag === undefined && !payload.keyed && payload.via !== "upload-link") {
    await dropObject(payload.key, log)
    await dropObject(largeUploadPosterKey(payload.key), log)
    return true
  }
  try {
    const result = await deleteIfStillFile(payload.key, { sizeBytes: anySize ? undefined : payload.sizeBytes, tag: payload.objectTag ?? null })
    if (result === "kept") log.warn("[large-upload] the object at the upload's key is not its own join; kept")
    return result !== "kept"
  } catch (err) {
    log.error({ err }, "[large-upload] could not delete a refused object")
    return false
  }
}

/**
 * A joined file this run could not give back (the ledger said no, or did not answer) and that nothing records: released
 * through the ledger's release (begin, delete, finish; lib/large-upload-release.ts) while this run holds the work. Kept
 * when that cannot be done (before migration 988, or a failure): the MCP upload link then stays this upload's until a
 * later start or the hourly cleanup releases it.
 */
export async function releaseKept(input: CompletionInput, assetId: string, facts: Facts): Promise<"released" | "recorded" | "kept"> {
  const { payload } = input
  const result = await releaseUnrecordedUpload(
    { userId: input.userId, assetId, key: payload.key, uploadId: payload.uploadId, file: { sizeBytes: payload.sizeBytes, tag: payload.objectTag ?? null } },
    input.log,
  )
  if (result === "released") {
    facts.removedFile = true
    return "released"
  }
  return result === "recorded" ? "recorded" : "kept"
}

/** A newer upload now holds this upload's link or key for good: it can never record, and ends (terminal). */
export const UPLOAD_REPLACED: CompletionOutcome = {
  kind: "refused",
  status: 409,
  body: { error: { code: "upload_ended", message: "A newer upload replaced this one. Send the file again if it is still needed." } },
}

/**
 * Reserve the file's storage before its parts are joined (`FileReservation.reserveBeforeJoin`). `reserved`: held
 * (counted here or by an earlier run of this upload); `later`: the old order (the marker, the database without
 * migration 988, the id already recorded, or a token from before object tags, whose file a release could not tell
 * from another's: joined, then reserved, as before); `recorded`: on a key uploads share, the id already recorded
 * (another upload's file, which a join would write over: the caller answers from that record and never joins);
 * `answer`: the upload's outcome, with the parts dropped when it
 * ends (nothing was joined, so nothing is left stored).
 */
export async function reserveBeforeJoin(
  input: CompletionInput,
  reservation: FileReservation,
  assetId: string,
): Promise<{ readonly kind: "reserved" | "later" | "recorded" } | { readonly kind: "answer"; readonly outcome: CompletionOutcome }> {
  const { payload, userId, log } = input
  const { key, uploadId } = payload
  if (payload.objectTag === undefined) return { kind: "later" }
  if (!(await stillHolds(uploadId, input.owner))) return { kind: "answer", outcome: { kind: "lost" } }
  let early = await reservation.reserveBeforeJoin()
  if (early?.kind === "busy") {
    const stopped = await releaseStoppedReservation({ userId, assetId, uploadId, key, exp: payload.exp, isCurrent: input.isCurrent ?? (() => keyedUploadIsCurrent(payload)) }, log)
    if (stopped === "ended") {
      // A newer upload holds the link or key for good: this one can never record. Nothing of it was joined or
      // reserved, so only its parts go; the other upload's reservation and file are left alone.
      await abortLargeUpload(key, uploadId).catch(() => undefined)
      return { kind: "answer", outcome: UPLOAD_REPLACED }
    }
    if (stopped === "released") {
      // An earlier upload's stopped reservation held the id; shut and released, the id is this upload's to reserve.
      if (!(await stillHolds(uploadId, input.owner))) return { kind: "answer", outcome: { kind: "lost" } }
      early = await reservation.reserveBeforeJoin()
    }
  }
  if (early === null) return { kind: "later" }
  if (early.kind === "recorded") {
    // The id is recorded while this upload's parts are still unjoined, so the record is another upload's file. On a
    // key that uploads share (an Idempotency-Key's, an upload link's among them) a join would write over that file:
    // never joined.
    return payload.keyed ? { kind: "recorded" } : { kind: "later" }
  }
  if (early.kind === "ok") return { kind: "reserved" }
  if (early.kind === "busy") {
    // Another upload's reservation holds the id: nothing joined, the parts stay, and the complete is asked again.
    return { kind: "answer", outcome: { kind: "open", status: 503, body: EARLIER_UPLOAD_BUSY } }
  }
  // Refused (the file does not fit) or the id given up: the upload ends, and its parts go (nothing was counted).
  await abortLargeUpload(key, uploadId).catch(() => undefined)
  if (early.kind === "refused") return { kind: "answer", outcome: { kind: "refused", status: 413, body: early.body } }
  return { kind: "answer", outcome: givenUpAnswer(payload, reservation, early) }
}

/**
 * A reservation taken before the join (the ledger with migration 988): `reserved` once held; `released` once this run
 * released it with its file through the bound release (begin, delete, finish), which gives the id's storage back.
 */
export type ReservedFirst = { reserved: boolean; released: boolean }

/** Release this run's file and the reservation taken before its join (begin, delete, finish). */
export async function releaseReservedFirst(input: CompletionInput, assetId: string, facts: Facts, first: ReservedFirst): Promise<"released" | "recorded" | "kept"> {
  const result = await releaseKept(input, assetId, facts)
  if (result === "released") first.released = true
  return result
}

