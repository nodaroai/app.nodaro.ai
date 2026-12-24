// @reads-none talks to Redis, object storage and the database; reads no repo file
import { createHash } from "node:crypto"
import type { FastifyBaseLogger } from "fastify"
import {
  CLAIM_TIMING,
  releaseClaim,
  renewClaim,
  rewriteRecorded,
  settleClaim,
  stillHolds,
  type ClaimTiming,
  type RefusalBody,
  type UploadData,
} from "./large-upload-claim.js"
import { r2Url } from "./storage.js"
import { releaseLargeUploadSlot } from "./large-upload-slots.js"
import {
  LargeUploadUnavailableError,
  abortLargeUpload,
  completeLargeUpload,
  largeUploadObjectFacts,
  largeUploadPartCount,
  listLargeUploadParts,
  presignLargeUploadRead,
  readLargeUploadRange,
} from "./large-upload-storage.js"
import { largeUploadPosterKey } from "./large-upload-keys.js"
import { readStoredMedia, storedMediaIndexPosition, storedVideoPoster, type MediaIndexPosition, type StoredMediaReading } from "./large-upload-media.js"
import type { LargeUploadTokenPayload } from "./large-upload-token.js"
import { MediaImportLengthError, assertImportableMedia } from "./media-import-length.js"
import {
  findUploadedMedia,
  findUploadedMediaByKey,
  putUploadObject,
  recordUploadedMedia,
  sanitizeUploadFilename,
  setRecordedMediaThumbnail,
} from "./upload-media.js"
import { fileReservation, type FileReservation, type ReserveOutcome } from "./large-upload-reservation.js"
import { storedJoinOf } from "./large-upload-join.js"
import { UPLOAD_RESERVATION_METADATA_KEY } from "./upload-storage-ledger.js"
import { releaseStoppedReservation, type CurrentUploadVerdict } from "./large-upload-release.js"
import { keyedUploadIsCurrent } from "./large-upload-start-key.js"
import {
  EARLIER_UPLOAD_BUSY,
  UPLOAD_REPLACED,
  dropObject,
  dropOwnJoin,
  givenUpAnswer,
  linkSpent,
  recordUnread,
  refused,
  releaseKept,
  releaseReservedFirst,
  reserveBeforeJoin,
  type ReservedFirst,
} from "./large-upload-complete-steps.js"

export { LINK_SPENT_CODE } from "./large-upload-complete-steps.js"
import { keyReusedBody, readKeyedUpload, type KeyedUpload } from "./upload-idempotency.js"

/**
 * `POST /v1/uploads/large/complete`'s work (`routes/large-upload.ts`): join
 * the parts, check the size and the length, reserve the storage, make the
 * poster, record the Media file — answered within a proxy's ~100 s of
 * silence in the common case, and never twice.
 *
 * TIME. `/complete` holds its answer until the file is recorded, under two
 * budgets ({@link COMPLETE_BUDGETS}):
 *   - join + size + length probe: 45 s. This work is never cut short — a
 *     probe stopped early would read as "length unreadable", a refusal — so an
 *     overrun only skips the next step's wait and is logged;
 *   - the poster: at most 20 s of waiting (none after an overrun). A poster
 *     still running then is finished AFTER the answer and written onto the
 *     Media record (`metadata.thumbnail_url`) and into the claim below, so a
 *     repeated /complete answers it.
 * A caller whose answer a proxy cut anyway asks /complete again: the claim
 * answers 409 `upload_completing` while the work runs, then the first result.
 *
 * ONCE. One Redis claim per upload id: the first call does the work; a repeat
 * while it runs is `busy`; a repeat after it reads the recorded outcome — the
 * data, or the refusal that ended the upload (its object was deleted, so it
 * could not be done again). Missing parts and errors before the join release
 * the claim: that upload is still open and can be completed again.
 *
 * A PROCESS THAT DIES MID-WORK (a deploy, a crash). The running claim lives
 * {@link CLAIM_TIMING} `pendingTtlMs` (3 min) and is renewed every 30 s while
 * the work runs, so a dead process's claim lapses within 3 minutes and a
 * repeated /complete takes the work over. The renewal is a timer, not a step:
 * no step's length (the probe's own limit is 2 minutes, a join or a poster
 * can take longer) bears on it, and 3 minutes outlasts five missed renewals.
 * A process that lost its claim stops before it reserves storage. The work
 * taken over is safe to do again:
 *   - the parts already joined: storage no longer knows the multipart upload,
 *     so the token's key is asked directly; an object there is carried on
 *     from after the join (only no object at all is `upload_not_found`);
 *   - the storage already reserved: a marker written right after the
 *     reservation says so, and it is not reserved again;
 *   - the record already written: the fixed Media id finds it, and the file is
 *     answered as recorded, nothing reserved or refused again.
 */

export type { UploadData, RefusalBody, Claim, ClaimTiming } from "./large-upload-claim.js"
export { CLAIM_TIMING } from "./large-upload-claim.js"

export type CompletionOutcome =
  /** Recorded: the file is one of the person's Media files. */
  | { readonly kind: "done"; readonly data: UploadData }
  /** The upload is over without a file (its object, if any, deleted); a repeat answers the same. */
  | { readonly kind: "refused"; readonly status: number; readonly body: RefusalBody }
  /** Refused, but the upload is still open (missing parts): send them and complete again. */
  | { readonly kind: "open"; readonly status: number; readonly body: RefusalBody }
  /** An unexpected error before the parts were joined: the upload is still open. */
  | { readonly kind: "failed"; readonly err: unknown }
  /** This call's claim lapsed and another call took the work over: it stopped before reserving. */
  | { readonly kind: "lost" }

export interface CompleteBudgets {
  /** Join + size + length probe, from the request's start (ms). */
  readonly joinProbeMs: number
  /** The most the answer waits for the poster (ms). */
  readonly posterMs: number
}

/** The answer comes after at most 45 + 20 s of waiting in the common case, inside a proxy's 100 s. */
export const COMPLETE_BUDGETS: CompleteBudgets = Object.freeze({ joinProbeMs: 45_000, posterMs: 20_000 })

/** The longest the log line waits for the index position before writing `unknown`. */
const INDEX_READ_LIMIT_MS = 5_000

/** How long a recorded outcome is kept: the token's remaining life and a day. */
const recordTtlMs = (payload: LargeUploadTokenPayload) => Math.max(60_000, payload.exp - Date.now() + 24 * 60 * 60 * 1000)

/** Renew the running claim every `heartbeatMs` until stopped. */
function heartbeat(uploadId: string, owner: string, timing: ClaimTiming, log: FastifyBaseLogger): () => void {
  const timer = setInterval(() => {
    renewClaim(uploadId, owner, timing.pendingTtlMs).catch((err: unknown) => log.warn({ err }, "[large-upload] could not renew the completion claim"))
  }, timing.heartbeatMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

/**
 * The Media id a token without one (signed by a build before ids rode the
 * token) is recorded under: derived from its upload id, so a run that takes
 * the work over finds the record an earlier run of this build wrote.
 */
export function legacyLargeUploadAssetId(uploadId: string): string {
  const h = createHash("sha256").update(`large-upload-asset:${uploadId}`).digest()
  const b = Buffer.from(h.subarray(0, 16))
  b[6] = (b[6]! & 0x0f) | 0x50 // version 5 shape
  b[8] = (b[8]! & 0x3f) | 0x80 // RFC 4122 variant
  const hex = b.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ── Background posters (finished after the answer) ─────────────────────────

const background = new Set<Promise<void>>()

/** Test-only: wait for every poster still being finished after its answer. */
export async function settleLargeUploadBackgroundWork(): Promise<void> {
  while (background.size > 0) await Promise.all([...background])
}

function track(work: Promise<void>): void {
  const tracked = work.finally(() => background.delete(tracked))
  background.add(tracked)
}

// ── The work ───────────────────────────────────────────────────────────────

const isNoSuchUpload = (err: unknown) => (err as { name?: string } | null)?.name === "NoSuchUpload"

/** `promise`'s value, or `late` when it has not settled within `ms` (it keeps running). */
function within<T>(promise: Promise<T>, ms: number): Promise<{ readonly late: false; readonly value: T } | { readonly late: true }> {
  if (ms <= 0) return Promise.resolve({ late: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<{ late: true }>((resolve) => {
    timer = setTimeout(() => resolve({ late: true }), ms)
  })
  return Promise.race([promise.then((value) => ({ late: false as const, value })), late]).finally(() => clearTimeout(timer))
}

export interface CompletionInput {
  readonly payload: LargeUploadTokenPayload
  readonly userId: string
  /** Which surface uploaded it (`assetSourceColumns(req)`). */
  readonly sourceColumns: { source: string; source_detail: string | null }
  readonly log: FastifyBaseLogger
  /** When the request started (ms): the join + probe budget counts from it. */
  readonly startedAt: number
  readonly budgets?: CompleteBudgets
  /** The claim this call took (`claimCompletion`). */
  readonly owner: string
  readonly claimTiming?: ClaimTiming
  /**
   * Whether this upload is still its link's (or key's) newest, asked while it holds its completion claim (see
   * `releaseStoppedReservation`). An upload link answers from its mark; otherwise the key's start entry decides.
   */
  readonly isCurrent?: () => Promise<CurrentUploadVerdict>
}

/**
 * What the log line reports, and whether a poster object was stored. `forRecord`: the answer is a record another
 * run or route wrote, never this run's file, so a poster this run stores late is not that record's.
 */
export type Facts = {
  index: Promise<MediaIndexPosition>
  poster: string
  overrun: boolean
  posterStored: boolean
  removedFile: boolean
  forRecord: boolean
}

/** Milliseconds each step took, for the one log line per completion. */
type Steps = Partial<Record<"list" | "join" | "size" | "probe" | "reserve" | "poster" | "record", number>>

/**
 * Do the completion the claim was taken for, record its outcome on the claim,
 * free or keep the open-upload slot, and log one line of timings. Never
 * throws: an unexpected error before the join is `failed`, after it the
 * object is deleted and the upload ends with 500 `upload_failed`.
 */
export async function runLargeUploadCompletion(input: CompletionInput): Promise<CompletionOutcome> {
  const { payload, userId, log } = input
  const steps: Steps = {}
  const facts: Facts = {
    index: Promise.resolve("n/a"),
    poster: "none",
    overrun: false,
    posterStored: false,
    removedFile: false,
    forRecord: false,
  }
  const poster: { later: Promise<string> | null } = { later: null }

  const stopHeartbeat = heartbeat(payload.uploadId, input.owner, input.claimTiming ?? CLAIM_TIMING, log)
  let outcome: CompletionOutcome
  try {
    outcome = await completeOnce(input, steps, facts, (later) => {
      poster.later = later
    })
  } finally {
    stopHeartbeat()
  }

  if (outcome.kind === "done" || outcome.kind === "refused") {
    const settled = await settleClaim(payload.uploadId, input.owner, outcome, recordTtlMs(payload)).catch((err: unknown) => {
      log.error({ err }, "[large-upload] could not record the completed upload")
      return null
    })
    if (settled === false && outcome.kind === "refused") {
      // The claim lapsed and another run holds the work: that run's outcome is the upload's, not this refusal (its
      // caller is told the upload is being completed, and changes nothing: not the link, not the slot).
      outcome = { kind: "lost" }
    } else if (settled === true) {
      await releaseLargeUploadSlot(userId, payload.key)
    }
    // Not settled (lost to another run, or Redis did not answer): the slot is left to the run that holds the work, or
    // to the upload's token running out; never freed while another run may still be joining at the key.
  } else if (outcome.kind !== "lost") {
    // Still open (missing parts, or an error before the join): the claim is freed so /complete can run again.
    await releaseClaim(payload.uploadId, input.owner).catch(() => false)
  }

  // Past the budget, the answer does not wait for the index read either.
  const index = await within(facts.index.catch((): MediaIndexPosition => "unknown"), facts.overrun ? 0 : INDEX_READ_LIMIT_MS)
  const code = outcome.kind === "done" ? "done" : outcome.kind === "failed" ? "error" : outcome.kind === "lost" ? "lost" : outcome.body.error.code
  const ms = (k: keyof Steps) => (steps[k] === undefined ? "-" : String(steps[k]))
  log.info(
    `[large-upload] complete ms list=${ms("list")} join=${ms("join")} size=${ms("size")} probe=${ms("probe")} ` +
      `reserve=${ms("reserve")} poster=${facts.poster === "made" ? ms("poster") : facts.poster} record=${ms("record")} ` +
      `total=${Date.now() - input.startedAt} parts=${largeUploadPartCount(payload.sizeBytes, payload.partSize)} ` +
      `overrun=${facts.overrun} index=${index.late ? "unknown" : index.value} outcome=${code}`,
  )

  const later = poster.later
  if (later !== null) {
    // Only onto this run's own record: an answer from another record never takes this run's late poster.
    if (outcome.kind === "done" && !facts.forRecord) track(finishPosterAfterAnswer(input, outcome.data, later))
    // This run removed the file: its poster, stored after the answer, goes too (another run's file keeps it).
    else if (facts.removedFile) track(later.then(() => dropObject(largeUploadPosterKey(payload.key), log), () => undefined))
  }
  return outcome
}

async function completeOnce(
  input: CompletionInput,
  steps: Steps,
  facts: Facts,
  setPosterLater: (later: Promise<string>) => void,
): Promise<CompletionOutcome> {
  const { payload, userId, log } = input
  const budgets = input.budgets ?? COMPLETE_BUDGETS
  const { key, uploadId, sizeBytes, partSize, mimeType, category } = payload
  const time = async <T>(step: keyof Steps, run: () => Promise<T>): Promise<T> => {
    const t = Date.now()
    try {
      return await run()
    } finally {
      steps[step] = Date.now() - t
    }
  }

  // ── An upload started with an Idempotency-Key: another upload sent with the key may have recorded the file
  // already (two starts whose shared entry was lost, or the same file through POST /v1/upload). Its record is
  // the answer, before anything is joined: joining would write over the recorded file's object (the key's id
  // names both). A record that cannot be read: nothing is reserved or joined yet, so the complete is asked again. ──
  if (payload.keyed && payload.assetId) {
    const recorded = await keyedRecord(input, payload.assetId, facts)
    if (recorded?.kind === "failed") return recordUnread(log, recorded.err)
    if (recorded) return recorded
  }

  // The Media id the file is recorded under, and its storage reservation.
  let assetId = payload.assetId ?? legacyLargeUploadAssetId(uploadId)
  const reservationFor = (id: string) =>
    fileReservation({
      userId,
      uploadId,
      assetId: id,
      sizeBytes,
      objectKey: key,
      objectTag: payload.objectTag,
      owner: input.owner,
      markerTtlMs: recordTtlMs(payload),
    })
  let reservation = reservationFor(assetId)
  /**
   * The storage was reserved, with the declared size, BEFORE the parts were joined (the ledger with migration 988):
   * every object this upload joins then has a reservation row naming it, which the hourly cleanup can find and
   * release even when this process stops before the file is recorded. From then on a refused file goes through
   * the bound release (begin, delete, finish), never a bare delete.
   */
  const first: ReservedFirst = { reserved: false, released: false }

  // ── Before the join: the upload stays open on any error. ──
  let parts: Awaited<ReturnType<typeof listLargeUploadParts>>
  /** The parts were joined by an earlier call whose process died: carry on from after the join. */
  let joinedBefore = false
  try {
    try {
      parts = await time("list", () => listLargeUploadParts(key, uploadId))
    } catch (err) {
      if (!isNoSuchUpload(err)) throw err
      // Storage no longer knows the upload: joined already (its own join is at the key), or aborted / expired. Another
      // file at the key (another upload to the same link or key) is not this upload's, and is never touched here.
      if ((await storedJoinOf(payload)) !== "ours") {
        return refused(400, "upload_not_found", "This upload no longer exists. Start the upload again.")
      }
      joinedBefore = true
      parts = []
    }
  } catch (err) {
    return { kind: "failed", err }
  }
  try {
    if (joinedBefore) {
      // Nothing to join.
    } else {
    const expected = largeUploadPartCount(sizeBytes, partSize)
    const complete = parts.length === expected && parts.every((p, i) => p.partNumber === i + 1)
    if (!complete) {
      return {
        kind: "open",
        status: 400,
        body: { error: { code: "upload_incomplete", message: `The upload is missing parts (${parts.length} of ${expected} arrived). Send every part, then complete again.` } },
      }
    }
    // Reserve first (with the declared size), then join: a file that does not fit is never joined.
    const early = await time("reserve", () => reserveBeforeJoin(input, reservation, assetId))
    if (early.kind === "answer") return early.outcome
    if (early.kind === "recorded") return await recordedBeforeJoin(input, assetId, facts)
    first.reserved = early.kind === "reserved"
    // On a key uploads share, the key's record is asked again right before the join, on every deployment: where no
    // reservation is taken before the join (storage not counted per file, or the database without migration 988),
    // this is the only guard, and it narrows the window in which another upload's record could land before this
    // join without closing it. A record there is the answer; nothing is joined over it.
    if (payload.keyed && payload.assetId) {
      const recorded = await keyedRecord(input, assetId, facts)
      // A read that failed answers nothing: the reservation stays held (the next complete finds it `held`), nothing
      // is joined, and the complete is asked again. Only a real record gives it back.
      if (recorded?.kind === "failed") return recordUnread(log, recorded.err)
      if (recorded) {
        if (first.reserved) await reservation.giveBack().catch(() => false)
        return recorded
      }
    }
    await time("join", () => completeLargeUpload(key, uploadId, parts))
    }
  } catch (err) {
    if (err instanceof LargeUploadUnavailableError) {
      await abortLargeUpload(key, uploadId).catch(() => undefined)
      // Nothing was joined: what was reserved for it is given back (bound to this upload, once).
      if (first.reserved) await reservation.giveBack().catch(() => false)
      return { kind: "refused", status: 409, body: { error: { code: err.code, message: err.message } } }
    }
    // Any other failure keeps the reservation: the upload stays open (the complete is asked again and finds it
    // held), and whether the join happened is unknown. A run that never comes back leaves a reserved row the daily
    // cleanup releases: it deletes the object when this upload's join is there, and gives the storage back once.
    if (!isNoSuchUpload(err)) return { kind: "failed", err }
    // Another run joined the parts between our listing and our join (a take-over race), or the upload was
    // aborted: the same check as above — a joined object is carried on from, only no object is not found.
    try {
      if ((await storedJoinOf(payload)) !== "ours") {
        // Nothing of this upload's is stored: what was reserved for it is given back (bound to this upload, once).
        if (first.reserved) await reservation.giveBack().catch(() => false)
        return refused(400, "upload_not_found", "This upload no longer exists. Start the upload again.")
      }
    } catch (headErr) {
      return { kind: "failed", err: headErr }
    }
    joinedBefore = true
  }

  // Work taken over may find the file already recorded.
  let recordedBefore = false
  if (joinedBefore) {
    try {
      // By the fixed id, else by the file's key (a record a build before fixed ids wrote, under the database's id).
      const existing = (await findUploadedMedia(userId, assetId)) ?? (await findUploadedMediaByKey(userId, key))
      if (existing) {
        recordedBefore = true
        if (existing.id !== assetId) {
          assetId = existing.id
          reservation = reservationFor(assetId)
        }
      }
    } catch (err) {
      return { kind: "failed", err }
    }
    // A run that stopped after the join, carried on from: its reservation (taken before that join) is held here, so a
    // refusal below releases the file with it through the bound release. Any other answer keeps the old order (the
    // reserve below). Never the before-join refusals: the object exists.
    if (!recordedBefore && payload.objectTag !== undefined) {
      if (!(await stillHolds(uploadId, input.owner))) return { kind: "lost" }
      const held = await time("reserve", () => reservation.reserveBeforeJoin()).catch(() => null)
      first.reserved = held?.kind === "ok"
    }
  }

  // ── After the join: the object exists. A file already recorded is never deleted or refused: it is
  // answered as it is. Before the reservation, a run removes a refused file only while it still holds the
  // work; after it, only when it gave the storage back (so nothing names the file). A reservation taken before
  // the join is released with its file through the bound release (begin, delete, finish): a stop at any step
  // leaves a row the hourly cleanup finishes. ──
  const dropIfStillOurs = async (anySize = false) => {
    if (!(await stillHolds(uploadId, input.owner))) return
    if (first.reserved) await releaseReservedFirst(input, assetId, facts, first)
    else facts.removedFile = await dropOwnJoin(payload, log, anySize)
  }
  try {
    const stored = await time("size", () => largeUploadObjectFacts(key))
    // The object at the key carries another upload's tag: another upload's join replaced this one's at the shared
    // key. Never recorded as this upload's file; this upload's reservation is released, nothing of the other's is
    // deleted (the release and the delete go by this upload's tag), and the upload ends. (No tag at all: a store that
    // does not keep it; the size alone decides, as before.)
    if (payload.objectTag !== undefined && stored.tag != null && stored.tag !== payload.objectTag && !recordedBefore) {
      await dropIfStillOurs()
      return refused(409, "upload_ended", "The file at this upload's address is now another upload's. Send the file again.")
    }
    const storedBytes = stored.sizeBytes
    if (storedBytes !== sizeBytes && !recordedBefore) {
      await dropIfStillOurs(true)
      return refused(400, "size_mismatch", "The uploaded file's size does not match the size declared when the upload started.")
    }

    const readUrl = await presignLargeUploadRead(key)
    facts.index = storedMediaIndexPosition(mimeType, sizeBytes, (start, length) => readLargeUploadRange(key, start, length))
    facts.index.catch(() => undefined)
    let reading: StoredMediaReading | undefined
    try {
      reading = await time("probe", () => readStoredMedia(key, readUrl, category))
    } catch (err) {
      log.warn({ err }, "[large-upload] could not read the stored file's length")
    }
    // The budget is a target, never a refusal: past it, only the poster's wait is skipped.
    facts.overrun = Date.now() - input.startedAt > budgets.joinProbeMs
    const posterWaitMs = facts.overrun ? 0 : budgets.posterMs

    if (!recordedBefore) {
      try {
        // Length, size, and the bitrate the two imply (a short duration forged
        // into a big file's header is refused for its bitrate).
        assertImportableMedia({ durationSec: reading?.durationSec, sizeBytes, kind: category })
      } catch (err) {
        if (!(err instanceof MediaImportLengthError)) throw err
        await dropIfStillOurs()
        return refused(422, err.code, err.message)
      }

      // A call whose claim lapsed (another took the work over) stops here.
      if (!(await stillHolds(uploadId, input.owner))) return { kind: "lost" }
      // Reserved before the join: held.
      let outcome: ReserveOutcome = first.reserved ? { kind: "ok" } : await time("reserve", () => reservation.reserve())
      if (outcome.kind === "busy") {
        const stopped = await releaseStoppedReservation({ userId, assetId, uploadId, key, exp: payload.exp, isCurrent: input.isCurrent ?? (() => keyedUploadIsCurrent(payload)) }, log)
        if (stopped === "ended") {
          // A newer upload holds the link or key for good: this one can never record. Its own join goes (only while
          // the object at the key still carries this upload's tag); the other upload's reservation and file stay.
          await dropIfStillOurs()
          return UPLOAD_REPLACED
        }
        if (stopped === "released") {
          // An earlier upload's stopped reservation held the id; shut and released, the id is this upload's to reserve.
          if (!(await stillHolds(uploadId, input.owner))) return { kind: "lost" }
          outcome = await time("reserve", () => reservation.reserve())
        }
      }
      if (outcome.kind === "refused") {
        // Nothing was counted for the file, and nothing names it: removed while this run still holds the work.
        await dropIfStillOurs()
        return { kind: "refused", status: 413, body: outcome.body }
      }
      if (outcome.kind === "given-up") {
        // The id's storage was given up: another run of this upload gave it up and removed its file, or (a Media id
        // fixed per link or per Idempotency-Key, whose object key the id names) an earlier upload under the same id
        // was. Nothing can be recorded under the id, and nothing names what this run joined, so it goes while this
        // run still holds the work.
        await dropIfStillOurs()
        return givenUpAnswer(payload, reservation, outcome, first)
      }
      if (outcome.kind === "busy") {
        // Another upload's reservation holds the id (being released, or its completion still running): the joined
        // file stays, and the complete is asked again.
        return { kind: "open", status: 503, body: EARLIER_UPLOAD_BUSY }
      }
      if (outcome.kind === "recorded") recordedBefore = true
    }

    return await recordReserved(input, assetId, reservation, first, readUrl, reading, posterWaitMs, steps, facts, setPosterLater)
  } catch (err) {
    if (recordedBefore) {
      // The file is recorded: it stays. The work can be asked again.
      return { kind: "failed", err }
    }
    log.error({ err }, "[large-upload] completion failed after the join")
    // A run that no longer holds the work leaves the file to the run that does. One that holds it removes the
    // file only when the reservation says so: on the ledger only when its storage was given back (a reservation
    // whose answer was lost included), so nothing names the file.
    const holds = await stillHolds(uploadId, input.owner)
    // Reserved before the join: released with its file through the bound release below (never given back first).
    const mayRemove = !holds || first.reserved ? false : reservation.decidesRemoval() ? await reservation.giveBack().catch(() => false) : true
    if (mayRemove) {
      facts.removedFile = await dropOwnJoin(payload, log)
    } else if (holds && (await (first.reserved ? releaseReservedFirst(input, assetId, facts, first) : releaseKept(input, assetId, facts))) === "recorded") {
      // A Media row has the file after all (an insert whose answer was lost): it stays, and the complete asked again
      // answers it.
      return { kind: "failed", err }
    }
    return linkSpent(payload, reservation, first) ?? refused(500, "upload_failed", "The upload could not be finished, and nothing was kept. Please upload the file again.")
  }
}

/**
 * The file already recorded under a keyed upload's Media id, as this
 * upload's outcome: the file when it is this one (same size as sent, same
 * kind), else `422 idempotency_key_reused`. Either way this upload's own parts
 * are dropped (best-effort). When the record names another object (the key's
 * file sent through `POST /v1/upload`), an object an earlier run of this
 * upload already joined is named by nothing: the run holding the work removes
 * it and its poster. When the record names this object it stays. Undefined
 * when nothing is recorded.
 */
async function keyedRecord(input: CompletionInput, assetId: string, facts: Facts): Promise<CompletionOutcome | undefined> {
  const { payload, log } = input
  const keyRow = await keyRecord(input, assetId)
  if (keyRow.kind === "failed") return keyRow
  if (keyRow.kind === "none") return undefined
  await abortLargeUpload(payload.key, payload.uploadId).catch((err: unknown) => {
    const name = (err as { name?: string } | null)?.name
    if (name !== "NoSuchUpload") log.warn({ err }, "[large-upload] could not drop the parts of an upload its key already recorded")
  })
  if (keyRow.kind === "other" && (await stillHolds(payload.uploadId, input.owner))) {
    facts.removedFile = await dropOwnJoin(payload, log)
  }
  facts.forRecord = true
  return answerForRecord(payload, keyRow.prior)
}

/**
 * The id recorded while this upload's parts are still unjoined, on a key uploads share (an Idempotency-Key's, an
 * upload link's among them): another upload's file is at the key, and this upload never joins over it. The key's
 * record is the answer, as in the check before the join (this upload's parts go; nothing of it was joined or
 * counted). A record gone again by now: the complete is asked again, and starts over.
 */
async function recordedBeforeJoin(input: CompletionInput, assetId: string, facts: Facts): Promise<CompletionOutcome> {
  const recorded = await keyedRecord(input, assetId, facts)
  return recorded?.kind === "failed" ? recordUnread(input.log, recorded.err) : (recorded ?? { kind: "open", status: 503, body: EARLIER_UPLOAD_BUSY })
}

/** Whether `POST /v1/upload` wrote the record: only it keeps the SHA-256 of what it was sent. */
function recordedByDirectRoute(prior: KeyedUpload): boolean {
  return (prior.kind === "stored" ? prior.sent.sha256 : prior.sentSha256) !== undefined
}

/** A keyed upload's outcome from the record its key already has: that file when it is this one, else 422. */
function answerForRecord(payload: LargeUploadTokenPayload, prior: KeyedUpload): CompletionOutcome {
  const sentBytes = prior.kind === "stored" ? (prior.sent.sizeBytes ?? prior.data.sizeBytes) : undefined
  if (prior.kind === "gone" || sentBytes !== payload.sizeBytes || prior.data.category !== payload.category) {
    const body = keyReusedBody(prior.kind === "gone")
    return { kind: "refused", status: 422, body }
  }
  return { kind: "done", data: { ...prior.data, category: payload.category } }
}

async function recordReserved(
  input: CompletionInput,
  assetId: string,
  reservation: FileReservation,
  first: ReservedFirst,
  readUrl: string,
  reading: StoredMediaReading | undefined,
  posterWaitMs: number,
  steps: Steps,
  facts: Facts,
  setPosterLater: (later: Promise<string>) => void,
): Promise<CompletionOutcome> {
  const { payload, userId, log } = input
  const { key, sizeBytes, mimeType, category } = payload
  const posterKey = largeUploadPosterKey(key)

  // The poster: best-effort, like /v1/upload's. Waited for within its budget;
  // one still running then is finished after the answer.
  let thumbnailUrl: string | null = null
  let posterStored = false
  if (category === "video") {
    const t = Date.now()
    const run = storedVideoPoster(readUrl).then(async (png) => {
      const url = await putUploadObject(png, posterKey, "image/png")
      posterStored = true
      facts.posterStored = true
      return url
    })
    const waited = await within(run.then((url) => ({ url }), (err: unknown) => ({ err })), posterWaitMs)
    steps.poster = Date.now() - t
    if (waited.late) {
      facts.poster = posterWaitMs <= 0 ? "skipped" : "late"
      setPosterLater(run)
      run.catch(() => undefined)
    } else if ("url" in waited.value) {
      thumbnailUrl = waited.value.url
      facts.poster = "made"
    } else {
      facts.poster = "failed"
      log.warn({ err: waited.value.err }, "[large-upload] poster could not be made")
    }
  }

  // A run whose claim lapsed while it worked leaves the record to the run that took over (its reservation
  // stays with the file: on the ledger, or adopted on the marker).
  if (!(await stillHolds(payload.uploadId, input.owner))) return { kind: "lost" }

  const filename = sanitizeUploadFilename(payload.filename) || "upload"
  const publicUrl = r2Url(key)
  const t = Date.now()
  const recorded = await recordUploadedMedia({
    userId,
    assetId,
    category,
    mime: mimeType,
    r2Key: key,
    publicUrl,
    filename,
    originalFilename: payload.filename,
    sourceColumns: input.sourceColumns,
    stored: { sizeBytes, metadata: reading?.metadata ?? null, thumbnailUrl, thumbnailKey: thumbnailUrl ? posterKey : null },
    recordMetadata: {
      // A keyed upload keeps what it sent, as POST /v1/upload's does: a retry or a by-key read with another size is another file.
      ...(payload.keyed ? { sent_size_bytes: sizeBytes } : {}),
      // Reserved before the join (migration 988): the insert names this upload, and the database records it only
      // while this upload's own reservation is there (the name is removed before the row is stored).
      ...(first.reserved || reservation.namesUpload() ? { [UPLOAD_RESERVATION_METADATA_KEY]: payload.uploadId } : {}),
    },
  })
  steps.record = Date.now() - t
  if (recorded.duplicate && payload.keyed) {
    // The key's record may name another object: the same key's file sent through POST /v1/upload (between
    // the check before the join and now). That record is the answer; this upload's own object goes.
    const keyRow = await keyRecord(input, assetId)
    if (keyRow.kind === "failed") return keyRow
    if (keyRow.kind === "other") {
      await reservation.giveBackForOtherRecord(recordedByDirectRoute(keyRow.prior)).catch((err: unknown) =>
        log.error(`[large-upload] could not give back the storage of a file its key recorded elsewhere: ${err instanceof Error ? err.message : String(err)}`),
      )
      if (await stillHolds(payload.uploadId, input.owner)) facts.removedFile = await dropOwnJoin(payload, log)
    }
    if (keyRow.kind === "ours") {
      // Another run of this key recorded this object: the record owns the storage (a run that counted its own
      // bytes, on the marker, gives them back).
      await reservation.afterDuplicate()
    }
    // The record names this object or another: either way it is the answer.
    if (keyRow.kind !== "none") {
      facts.forRecord = true
      return answerForRecord(payload, keyRow.prior)
    }
  }
  // A record already there (another run wrote it): the record owns the storage.
  if (recorded.duplicate) await reservation.afterDuplicate()

  let recordedId = recorded.assetId
  if (recordedId === null) {
    const holds = await stillHolds(payload.uploadId, input.owner)
    if (first.reserved) {
      // Reserved before the join: released with its file through the bound release (begin, delete, finish), so a
      // stop between the steps leaves a row the hourly cleanup finishes. Only the run holding the work releases.
      const released = holds ? await releaseReservedFirst(input, assetId, facts, first) : "kept"
      if (released === "released") {
        return linkSpent(payload, reservation, first) ?? refused(500, "media_record_failed", "The file could not be added to your Media, and nothing was kept. Please try the upload again.")
      }
    } else if (holds && (await reservation.giveBack().catch(() => false))) {
      // Give the storage back only when nothing names the file — then the file goes too.
      // Only the run holding the work gives back (another run may be about to record the file).
      facts.removedFile = await dropOwnJoin(payload, log)
      return linkSpent(payload, reservation) ?? refused(500, "media_record_failed", "The file could not be added to your Media, and nothing was kept. Please try the upload again.")
    }
    // Not given back: the record may be there after all (an insert whose answer was lost), or another run owns
    // the file now. Answer the record when it is there; otherwise a run that still holds the work releases the file
    // (lib/large-upload-release.ts), and one that cannot keeps it for a later release (never given back while kept).
    try {
      recordedId = (await findUploadedMedia(userId, assetId))?.id ?? null
    } catch (err) {
      log.error({ err }, "[large-upload] could not check the record; the stored file is kept")
    }
    if (recordedId === null && !first.reserved && (await stillHolds(payload.uploadId, input.owner))) {
      const released = await releaseKept(input, assetId, facts)
      if (released === "recorded") recordedId = (await findUploadedMedia(userId, assetId).catch(() => null))?.id ?? null
    }
    if (recordedId === null) {
      return refused(500, "media_record_failed", "The file could not be added to your Media, and nothing was kept. Please try the upload again.")
    }
  }

  return {
    kind: "done",
    data: {
      url: publicUrl,
      thumbnailUrl,
      assetId: recordedId,
      category,
      filename,
      mimeType,
      sizeBytes,
      metadata: reading?.metadata ?? null,
      r2Key: key,
    },
  }
}

/**
 * The record under a keyed upload's id, and whether it names this upload's object: `ours` (it does — the
 * object is never removed, whoever recorded it), `other` (another object: the same key's file sent through
 * `POST /v1/upload`), `none` (no row now), or `failed` (not readable: the file is kept and the completion
 * can be asked again).
 */
async function keyRecord(
  input: CompletionInput,
  assetId: string,
): Promise<
  | { readonly kind: "ours" | "other"; readonly prior: KeyedUpload }
  | { readonly kind: "none" }
  | { readonly kind: "failed"; readonly err: unknown }
> {
  let prior: KeyedUpload | null
  try {
    prior = await readKeyedUpload(input.userId, assetId)
  } catch (err) {
    return { kind: "failed", err }
  }
  if (prior === null) return { kind: "none" }
  const names = prior.kind === "stored" ? prior.data.r2Key : (prior.r2Key ?? null)
  return { kind: names === input.payload.key ? "ours" : "other", prior }
}

/** A poster that missed its time, written onto the Media record and the claim once it is stored. */
async function finishPosterAfterAnswer(input: CompletionInput, data: UploadData, later: Promise<string>): Promise<void> {
  const { payload, userId, log } = input
  const t = Date.now()
  let url: string
  try {
    url = await later
  } catch (err) {
    log.warn({ err }, `[large-upload] poster after answer failed ms=${Date.now() - t}`)
    return
  }
  const onRecord = data.assetId ? await setRecordedMediaThumbnail(userId, data.assetId, url).catch((): "unknown" => "unknown") : "gone"
  if (onRecord === "set") {
    await rewriteRecorded(payload.uploadId, { kind: "done", data: { ...data, thumbnailUrl: url } }, recordTtlMs(payload)).catch((err: unknown) =>
      log.warn({ err }, "[large-upload] could not add the poster to the recorded answer"),
    )
  } else if (onRecord === "gone") {
    // The Media record is gone (deleted meanwhile): nothing will ever name the poster, so it is taken down.
    await dropObject(largeUploadPosterKey(payload.key), log)
  }
  // "unknown" (a read or write whose answer is not known): kept, since the record may name it.
  log.info(`[large-upload] poster after answer ms=${Date.now() - t} record=${onRecord}`)
}
