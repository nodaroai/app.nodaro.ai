// @reads-none talks to Redis, object storage and the database; reads no repo file
import type { FastifyBaseLogger } from "fastify"
import { CLAIM_TIMING, releaseClaim, settleClaim, stillHolds } from "../lib/large-upload-claim.js"
import { reopenShutReservation, releaseUnrecordedUpload } from "../lib/large-upload-release.js"
import { isNoSuchUpload, objectStored, redisErrorMessage } from "../lib/large-upload-start.js"
import { peekStartKey, releaseStartKey } from "../lib/large-upload-start-key.js"
import { releaseLargeUploadSlot } from "../lib/large-upload-slots.js"
import { abortLargeUpload, listLargeUploadParts } from "../lib/large-upload-storage.js"
import { verifyLargeUploadToken, type LargeUploadTokenPayload } from "../lib/large-upload-token.js"
import { readKeyedUpload } from "../lib/upload-idempotency.js"
import {
  MARK_TTL_MS,
  ONE_REQUEST_MARK_TTL_MS,
  SHUT_TTL_MS,
  reopenSpentLink,
  shutCompletion,
  shutRecorded,
  startKeyOfLink,
} from "./upload-link-large.js"
import {
  ONE_REQUEST_CLAIM,
  isLargeUploadClaim,
  moveUploadTokenClaimStrict,
  readUploadTokenClaimStrict,
  readUploadTokenClaimTtlStrict,
  type TokenPayload,
} from "./upload-proxy.js"

/** A `large:` mark older than this with no upload named under the link's key is left over (a start that stopped). */
const DANGLING_MARK_AGE_MS = 2 * 60 * 1000

/** `promise`, or a rejection once `ms` have passed (the work itself keeps running). */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("timed out"), { name: "TimeoutError" })), Math.max(0, ms))
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/**
 * Let the link's one-request upload (routes/upload-handoff.ts) take over a link whose only claim is a large upload
 * still open (a tab closed mid-upload). Exclusive with that upload's completion, and ordered so every stop leaves a
 * link that can take a file:
 *   1. the upload's completion claim is taken (a completion running, or recorded, refuses; one given up for good is
 *      reopened first, {@link reopenSpentLink});
 *   2. the upload is aborted in storage, within half the claim's life and only while the claim is still held (a
 *      claim lost or a step too slow refuses, nothing else changed: the claim is never relied on past its life);
 *      when storage says it is gone with a file joined and not recorded, that file is released
 *      (lib/large-upload-release.ts), or the takeover refused as unfinished;
 *   3. the claim is settled as refused, compare-and-set: not settled (lost to a completion, or Redis down) refuses
 *      with the mark unchanged, so the one-request upload never writes while a completion may hold the key;
 *   4. the mark moves to the one-request upload's (a mark that changed meanwhile refuses; Redis down answers
 *      `unavailable`: the mark stays the aborted upload's, and the next start replaces it).
 * The aborted upload's slot and the key's entry are given back on every path once the abort is done.
 * A `large:` mark with no upload named under the key, older than {@link DANGLING_MARK_AGE_MS} and with no file
 * recorded, is a start that stopped: moved to the one-request upload's, compare-and-set.
 * `taken`, `refused`, `unfinished`, `spent`, or `unavailable` (Redis or the database could not answer, or the claim
 * could not be kept: asked again).
 */
export async function takeOverLinkFromLargeUpload(
  link: TokenPayload,
  log: FastifyBaseLogger,
  /** The one-request upload's own mark value (lib/upload-link-mark.ts), written when the link is taken over. */
  attempt: string = ONE_REQUEST_CLAIM,
  timing: { readonly pendingTtlMs: number } = CLAIM_TIMING,
): Promise<"taken" | "refused" | "unfinished" | "spent" | "unavailable"> {
  if (!link.assetId || !link.jti) return "refused"
  const linkId = link.jti
  const userId = link.userId
  const key = startKeyOfLink(link as TokenPayload & { assetId: string })
  // Every step that needs the claim ends before half its life has passed.
  const deadline = Date.now() + timing.pendingTtlMs / 2
  let current: string
  let open: LargeUploadTokenPayload
  let heldToken: string
  let owner: string | null
  try {
    const mark = await readUploadTokenClaimStrict(linkId)
    if (!isLargeUploadClaim(mark)) return "refused"
    if (await readKeyedUpload(userId, link.assetId)) return "refused"
    const held = await peekStartKey(userId, key)
    if (held === null) {
      // Nothing named under the key: a start that stopped after writing the mark, once the mark is old enough that
      // no start can still be naming its upload.
      const ttl = await readUploadTokenClaimTtlStrict(linkId)
      if (ttl < 0 || MARK_TTL_MS - ttl < DANGLING_MARK_AGE_MS) return "refused"
      // A reservation an earlier upload left under the link's Media id goes first (as below), or the one-request
      // file could not be recorded under the id.
      if ((await reopenShutReservation(userId, link.assetId, log, "any")) !== "free") return "unavailable"
      return (await moveUploadTokenClaimStrict(linkId, mark, attempt, ONE_REQUEST_MARK_TTL_MS)) ? "taken" : "refused"
    }
    if (held.kind !== "open") return "refused"
    const named = verifyLargeUploadToken(held.token)
    if (!named || named.userId !== userId || named.linkClaim !== mark) return "refused"
    const shut = await shutCompletion(named.uploadId)
    // A completion running, or a file recorded: refused. Already settled as refused (an earlier takeover that
    // stopped after the abort): nothing can join, and the takeover goes on.
    if (shut.kind === "busy" || (shut.kind === "recorded" && shut.done)) return "refused"
    if (shut.kind === "recorded" && shut.spent && (await reopenSpentLink(named)) === "spent") return "spent"
    current = mark
    open = named
    heldToken = held.token
    owner = shut.kind === "claimed" ? shut.owner : null
  } catch (err) {
    log.warn(`[upload-link-large] the link's large upload could not be read: ${redisErrorMessage(err)}`)
    return "unavailable"
  }

  /** Whether this takeover may still act on the claim: held (when it took it) and within its life. */
  const stillOurs = async () => Date.now() < deadline && (owner === null || (await stillHolds(open.uploadId, owner)))
  const giveBack = async () => {
    if (owner) await releaseClaim(open.uploadId, owner).catch(() => undefined)
  }
  const freeOpenUpload = async () => {
    await releaseLargeUploadSlot(userId, open.key).catch(() => undefined)
    await releaseStartKey(userId, key, heldToken).catch(() => undefined)
  }

  if (!(await stillOurs())) {
    await giveBack()
    return "unavailable"
  }
  try {
    await within(abortLargeUpload(open.key, open.uploadId), deadline - Date.now())
  } catch (err) {
    // Gone only when storage says so: no such upload (and, below, nothing joined at its key, or what is joined released).
    const gone = await listLargeUploadParts(open.key, open.uploadId).then(
      () => false,
      (listErr: unknown) => isNoSuchUpload(listErr),
    )
    const stored = gone ? await objectStored(open.key).catch(() => true) : true
    if (!gone) {
      log.warn(`[upload-link-large] the link's large upload could not be given up: ${(err as Error)?.name ?? "error"}`)
      await giveBack()
      return "refused"
    }
    if (stored) {
      // Joined by a completion that stopped before recording (no record, checked above): released while the claim
      // is still this takeover's; otherwise left for the same file (the key's entry kept, so a start resumes it).
      const file = { sizeBytes: open.sizeBytes, tag: open.objectTag ?? null }
      const released = (await stillOurs())
        ? await releaseUnrecordedUpload({ userId, assetId: link.assetId, key: open.key, uploadId: open.uploadId, file }, log)
        : "failed"
      if (released !== "released") {
        await giveBack()
        await releaseLargeUploadSlot(userId, open.key).catch(() => undefined)
        return released === "recorded" ? "refused" : "unfinished"
      }
    }
  }
  // The upload is gone: its slot and the key's entry go with it, whatever happens below.
  await freeOpenUpload()

  // Settled as refused, compare-and-set: from here no completion of the upload can run. Not settled: a completion may
  // hold the claim (it lapsed), so the mark is left as it is and nothing is written over the key.
  if (owner) {
    const settled = (await stillOurs()) ? await settleClaim(open.uploadId, owner, shutRecorded, SHUT_TTL_MS).catch(() => null) : null
    if (settled !== true) {
      log.warn("[upload-link-large] the large upload's completion claim could not be settled during the takeover")
      return "unavailable"
    }
  }
  // The upload can never record now. A reservation left returned under the link's Media id (its file released, here,
  // by the hourly cleanup, or an earlier upload's) is removed, so the one-request upload's file can be recorded under
  // the id. Still held (not answered, or an upload whose completion is still held): asked again, the mark unchanged
  // (still the aborted upload's, whose entry under the key is gone: the next takeover moves it once it is old enough,
  // removing the reservation first, or the next start replaces it).
  const reopened = await reopenShutReservation(userId, link.assetId, log, "any")
  if (reopened !== "free") return "unavailable"

  let moved: boolean
  try {
    moved = await moveUploadTokenClaimStrict(linkId, current, attempt, ONE_REQUEST_MARK_TTL_MS)
  } catch (err) {
    log.warn(`[upload-link-large] the link's mark could not be moved: ${redisErrorMessage(err)}`)
    return "unavailable"
  }
  return moved ? "taken" : "refused"
}
