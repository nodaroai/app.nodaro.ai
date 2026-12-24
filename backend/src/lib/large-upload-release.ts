// @reads-none talks to the database and object storage; reads no repo file
import type { FastifyBaseLogger } from "fastify"
import { largeUploadPosterKey } from "./large-upload-keys.js"
import { deleteKeyRecordingFailure } from "./storage-delete.js"
import {
  beginUploadStorageRelease,
  claimUnfinishedUploadReservations,
  finishUploadStorageRelease,
  readUploadReservation,
  reopenUploadReservation,
} from "./upload-storage-ledger.js"
import { claimCompletion, peekCompletion, releaseClaim, settleClaim } from "./large-upload-claim.js"
import { LARGE_UPLOAD_PART_URL_TTL_SEC, abortLargeUpload, largeUploadObjectFacts } from "./large-upload-storage.js"
import { keyNamespaceOwner } from "./key-ownership.js"
import { hasCredits } from "./config.js"

/**
 * Releasing a large upload's unfinished file: one joined in storage whose
 * completion stopped before it was recorded as a Media file (migration 988).
 * Its storage reservation is given back exactly once, and the file deleted,
 * in an order where any stop leaves something a later run finishes:
 *
 *   1. begin  the reservation becomes `releasing`: still counted, and no Media
 *             row can be written under the id from here on;
 *   2. delete the object and its poster, only while the stored object is still
 *             that upload's file ({@link deleteIfStillFile}: the tag the upload
 *             wrote on it, a random value no other upload's object carries, so
 *             a join refused for its size is matched too); a delete that fails
 *             stops here;
 *   3. finish the reservation is given back, once.
 *
 * Every step names the upload that left the file: another upload's reservation
 * under the same id is never released (begin answers `other`), and another
 * upload's file at the same key (every upload of a link, or of an
 * Idempotency-Key, writes to one key) is never deleted.
 *
 * A stop after 1 or 2 leaves a `releasing` row, which the hourly cleanup
 * ({@link releaseUnfinishedUploads}) deletes again and finishes. A Media row
 * never names a deleted file. An object with no tag to match (written before
 * tags) is never deleted: only its storage count is given back.
 *
 * WHO MAY ASK. The database cannot see the completion claims (Redis). A
 * request releases a file only while it holds what decides the key: the MCP
 * upload link's mark and the completion claim of the upload that left the
 * file (routes/upload-link-large.ts), or the claim of the completion that
 * joined it (lib/large-upload-complete.ts). The cleanup takes only rows reserved
 * longer ago than an upload token lives, plus an hour (migration 988), so no
 * completion of that upload can still start; it also skips a row whose upload's
 * completion claim is held right then.
 *
 * Before migration 988 is in the database: `unavailable`, nothing touched
 * (the caller keeps the file, as before).
 */

export type ReleaseResult =
  /** Deleted (when it was still the upload's file), and its storage (if any was counted) given back. */
  | "released"
  /** A Media row has the id or names the object: never released. */
  | "recorded"
  /** The reservation is another upload's: nothing touched. */
  | "other"
  /** The functions are not in the database yet: nothing touched. */
  | "unavailable"
  /** The database or storage failed: what was begun is left for the hourly cleanup to finish. */
  | "failed"

/** The file an upload left, as it was when stored: deleted only while the object at its key is still this. */
export interface StoredFile {
  /** Its byte size (undefined: the tag alone decides). */
  readonly sizeBytes?: number
  /** The tag the upload wrote on the object (null or undefined: nothing can show it is this file, so nothing is deleted). */
  readonly tag?: string | null
}

export interface UnrecordedFile {
  readonly userId: string
  /** The Media id the file would have been recorded under (its reservation's key). */
  readonly assetId: string
  /** Where the file is stored. */
  readonly key: string
  /** The upload that left it: only its reservation is released. */
  readonly uploadId: string
  /** The file as the upload stored it (its token's size and tag), used when the reservation does not say. */
  readonly file?: StoredFile
}

const isNotFound = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404
}

/**
 * Delete the object at `key` (and its poster) only while it is still `file`: the stored object carries the file's
 * tag and, when given, its size. `deleted`; `gone` (nothing stored there: only the poster is deleted); `kept` (another
 * object, or no tag to match: nothing deleted). Throws when storage cannot say or a delete is not confirmed.
 */
export async function deleteIfStillFile(key: string, file: StoredFile): Promise<"deleted" | "gone" | "kept"> {
  let facts: Awaited<ReturnType<typeof largeUploadObjectFacts>>
  try {
    facts = await largeUploadObjectFacts(key)
  } catch (err) {
    if (!isNotFound(err)) throw err
    await deleteKeyRecordingFailure(largeUploadPosterKey(key), "media")
    return "gone"
  }
  if (!file.tag || facts.tag !== file.tag) return "kept"
  if (file.sizeBytes !== undefined && facts.sizeBytes !== file.sizeBytes) return "kept"
  await deleteKeyRecordingFailure(key, "media")
  await deleteKeyRecordingFailure(largeUploadPosterKey(key), "media")
  return "deleted"
}

/** Release one unfinished file (see the module comment): begin, delete (while still the file), finish. Never throws. */
export async function releaseUnrecordedUpload(file: UnrecordedFile, log: Pick<FastifyBaseLogger, "warn">): Promise<ReleaseResult> {
  // Only a key in the uploader's own folder (every upload key the server mints for them is): never another's object.
  if (keyNamespaceOwner(file.key) !== file.userId.toLowerCase()) return "failed"
  let begun: Awaited<ReturnType<typeof beginUploadStorageRelease>>
  try {
    begun = await beginUploadStorageRelease(file.userId, file.assetId, file.key, file.uploadId)
  } catch (err) {
    log.warn(`[large-upload] could not begin releasing an unfinished upload: ${err instanceof Error ? err.message : String(err)}`)
    return "failed"
  }
  if (begun === "unavailable" || begun === "recorded" || begun === "other") return begun
  // `releasing`: counted until the finish below. `none` (nothing was counted for it) and `refunded` (already given
  // back): only the file is left to delete. What the file is: the reservation's own record of it (bound to this
  // upload by the begin above), else what the caller knows of it.
  try {
    const row = begun === "none" ? null : await readUploadReservation(file.userId, file.assetId)
    const own = row && row !== "unavailable" && row.uploadId === file.uploadId ? row : null
    // The tag alone: it is this upload's own random value, and a join refused for its size has another size.
    const stored: StoredFile = { tag: own?.objectTag ?? file.file?.tag ?? null }
    const deleted = await deleteIfStillFile(file.key, stored)
    if (deleted === "kept") log.warn("[large-upload] an unfinished upload's key holds another object (or one that cannot be matched); kept")
  } catch (err) {
    log.warn(`[large-upload] could not delete an unfinished upload: ${(err as Error)?.name ?? "error"}`)
    return "failed"
  }
  if (begun !== "releasing") return "released"
  try {
    const finished = await finishUploadStorageRelease(file.userId, file.assetId, file.uploadId)
    // False: another run (the hourly cleanup) finished it first; given back once either way.
    if (finished === "unavailable") return "failed"
  } catch (err) {
    log.warn(`[large-upload] could not finish releasing an unfinished upload: ${err instanceof Error ? err.message : String(err)}`)
    return "failed"
  }
  return "released"
}

/**
 * The cleanup's part (ee/billing/cleanup-cron.ts, hourly): every unfinished file whose upload can no longer complete
 * (see migration 988's claim), and every release that stopped, is deleted (only while the stored object still carries
 * that upload's tag) and its storage given back. A file whose delete fails, or whose upload's completion claim is held
 * right then, stays `releasing` (still counted) for a later run. Null where migration 988 is not in the database yet.
 */
export async function releaseUnfinishedUploads(log: Pick<FastifyBaseLogger, "warn">, limit = 100): Promise<{ released: number; failed: number } | null> {
  const batch = await claimUnfinishedUploadReservations(limit, UNFINISHED_RESERVATION_AGE_SEC)
  if (batch === null) return null
  let released = 0
  let failed = 0
  for (const row of batch) {
    // The key comes from a row: deleted only when it sits in that account's own upload folder (lib/key-ownership.ts),
    // and (the database's own check) no Media row names it. Anything else stays counted, for a person to look at.
    if (keyNamespaceOwner(row.objectKey) !== row.userId.toLowerCase()) {
      failed += 1
      log.warn("[large-upload] an unfinished upload's key is not in its account's folder; kept")
      continue
    }
    try {
      // A completion of that upload holding its claim right now (it cannot, once its token has expired; checked all
      // the same): left `releasing` for a later run. Its insert is refused meanwhile.
      if (row.uploadId && (await peekCompletion(row.uploadId))?.kind === "busy") throw new Error("its completion claim is held")
      // Another upload's file at the same key (a later upload of the link or key) is not this row's: kept.
      // Matched by the row's tag (its upload's own random value): an object that is gone is simply finished.
      await deleteIfStillFile(row.objectKey, { tag: row.objectTag })
      if ((await finishUploadStorageRelease(row.userId, row.assetId, row.uploadId)) === "unavailable") throw new Error("finish unavailable")
      released += 1
    } catch (err) {
      failed += 1
      log.warn(`[large-upload] an unfinished upload could not be released yet: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { released, failed }
}

/**
 * How old a `reserved` row must be before the cleanup takes it: an upload token's life (its part addresses' life plus
 * an hour; a completion is only ever started with a live token, and the reserve is part of a completion, so the
 * token has expired an hour before this), plus an hour.
 */
export const UNFINISHED_RESERVATION_AGE_SEC = LARGE_UPLOAD_PART_URL_TTL_SEC + 2 * 60 * 60

/**
 * Abort that upload's multipart upload in storage before its reservation is released, so a completion of it that
 * lost its claim can never join afterwards over a newer upload's file at the same key. True when aborted, or when
 * storage no longer knows it (joined or aborted already); false when storage could not say.
 */
async function abortBeforeRelease(key: string, uploadId: string): Promise<boolean> {
  try {
    await abortLargeUpload(key, uploadId)
    return true
  } catch (err) {
    return (err as { name?: string } | null)?.name === "NoSuchUpload"
  }
}

/** An upload token's life (lib/large-upload-start.ts): its part addresses' life plus an hour. */
export const LARGE_UPLOAD_TOKEN_LIFE_MS = (LARGE_UPLOAD_PART_URL_TTL_SEC + 60 * 60) * 1000

/** Allowance for the database's clock and this process's differing. */
const CLOCK_MARGIN_MS = 60 * 1000

/** How long that settle is kept: past the shut upload's token (its part addresses' life plus an hour), plus an hour. */
const ENDED_TTL_MS = (LARGE_UPLOAD_PART_URL_TTL_SEC + 2 * 60 * 60) * 1000

/** What a completion that took an earlier upload's work over settles that upload with (as a replace does). */
const ENDED = {
  kind: "refused" as const,
  status: 409,
  body: { error: { code: "upload_ended", message: "This upload was replaced or cancelled. Send the file again." } },
}

/** Whether a completing upload is its link's (or key's) newest: see {@link releaseStoppedReservation}. */
export type CurrentUploadVerdict = "current" | "not" | "starting" | "unknown" | null

/**
 * A completion whose reserve answered `busy` (another upload's reservation holds the file's Media id, migration 988):
 * that other upload's reservation is released here only when this upload is the link's (or key's) newest, asked
 * with `isCurrent` while this upload holds its own completion claim (a replace takes that claim, or answers
 * "completing", before it moves the link or key on): `current` (an upload link's mark still this upload's; the
 * key's start entry still naming this upload; an upload without a key, whose Media id no other upload shares), so
 * every other upload under the id has been replaced. Then, in order: the other upload's multipart upload is aborted
 * (nothing of it can be joined after), its completion claim taken and settled as ended (compare-and-set; a
 * completion holding it: asked again), and its reservation released, bound to it, its file deleted only while the
 * object at the key still carries its tag. A row being released (`releasing`) is finished again the same way.
 * `not` (another upload is the newest for good: the link's mark moved, or the key's entry names another upload's
 * valid token): this upload can never record, so it ends (`ended`), and nothing of the other upload is touched.
 * `starting` (a start opening another upload, which may still fail) or `unknown` (Redis cannot say): nothing is
 * touched. A token that cannot tell (null: signed before it carried
 * what to ask) falls back to the clock: the other upload is shut from a claim nothing holds only when it reserved
 * over a minute before this upload started; one whose completion already ended is released either way. The insert
 * trigger refuses any record of the other upload once its reservation is gone. `released` when the id is free for
 * this upload's reserve; `ended` when this upload is no longer the newest; `busy` otherwise (asked again). Never
 * throws.
 */
export async function releaseStoppedReservation(
  input: {
    readonly userId: string
    readonly assetId: string
    readonly uploadId: string
    readonly key: string
    readonly exp: number
    readonly isCurrent: () => Promise<CurrentUploadVerdict>
  },
  log: FastifyBaseLogger,
): Promise<"released" | "ended" | "busy"> {
  try {
    const row = await readUploadReservation(input.userId, input.assetId)
    if (!row || row === "unavailable" || (row.state !== "reserved" && row.state !== "releasing")) return "busy"
    if (!row.uploadId || row.uploadId === input.uploadId || !row.objectKey) return "busy"
    const other = row.uploadId
    const verdict = await input.isCurrent()
    if (verdict === "not") return "ended"
    if (verdict === "starting" || verdict === "unknown") return "busy"
    const ended = await peekCompletion(other)
    // Recorded: that upload's file, never released here.
    if (ended?.kind === "done") return "busy"
    if (verdict === null && ended?.kind !== "refused") {
      // Nothing authoritative to go by: only an upload that reserved before this one started is provably the older.
      const startedAt = input.exp - LARGE_UPLOAD_TOKEN_LIFE_MS
      if (row.createdAtMs === null || row.createdAtMs + CLOCK_MARGIN_MS >= startedAt) return "busy"
    }
    if (!(await abortBeforeRelease(row.objectKey, other))) return "busy"
    const claim = await claimCompletion(other)
    // A completion of it running (its join now refused, its record refused once the row is gone), or recorded.
    if (claim.kind === "busy" || claim.kind === "done") return "busy"
    if (claim.kind === "claimed") {
      const settled = await settleClaim(other, claim.owner, ENDED, ENDED_TTL_MS).catch(() => null)
      if (settled !== true) {
        if (settled === null) await releaseClaim(other, claim.owner).catch(() => undefined)
        return "busy"
      }
    }
    const released = await releaseUnrecordedUpload(
      { userId: input.userId, assetId: input.assetId, key: row.objectKey, uploadId: other, file: { tag: row.objectTag } },
      log,
    )
    return released === "released" ? "released" : "busy"
  } catch (err) {
    log.warn(`[large-upload] an earlier upload's reservation could not be released: ${err instanceof Error ? err.message : String(err)}`)
    return "busy"
  }
}

/**
 * An open upload just aborted in storage (signed-in lane, routes/large-upload.ts): it never joined a file, so a
 * reservation it took before a join that failed is released now rather than by the hourly cleanup, bound to it (nothing
 * of it is stored to delete; another upload's object at a shared key is never deleted). Only while no completion of it
 * runs: its completion claim is held for the release, then freed. Best-effort, never throws.
 */
export async function releaseAbortedReservation(
  input: { readonly userId: string; readonly assetId: string; readonly uploadId: string },
  log: Pick<FastifyBaseLogger, "warn">,
): Promise<void> {
  // Only where storage is counted per Media id (lib/large-upload-reservation.ts: elsewhere nothing is reserved here).
  if (!hasCredits()) return
  try {
    const row = await readUploadReservation(input.userId, input.assetId)
    // A `releasing` row is the cleanup's to finish.
    if (!row || row === "unavailable" || row.uploadId !== input.uploadId || !row.objectKey || row.state !== "reserved") return
    const claim = await claimCompletion(input.uploadId)
    if (claim.kind !== "claimed") return
    try {
      await releaseUnrecordedUpload({ userId: input.userId, assetId: input.assetId, key: row.objectKey, uploadId: input.uploadId, file: { tag: row.objectTag } }, log)
    } finally {
      await releaseClaim(input.uploadId, claim.owner).catch(() => undefined)
    }
  } catch (err) {
    log.warn(`[large-upload] an aborted upload's reservation could not be released yet: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Shut an upload whose completion claim nothing holds: take the claim and settle it as ended (as a replace does). True
 * once it is shut (settled here, or found settled meanwhile); false when a completion took the claim first or the
 * settle did not land (the claim this took is then freed, or lapses within its short life).
 */
async function shutNow(uploadId: string): Promise<boolean> {
  const claim = await claimCompletion(uploadId)
  if (claim.kind === "busy") return false
  if (claim.kind !== "claimed") return true
  const settled = await settleClaim(uploadId, claim.owner, ENDED, ENDED_TTL_MS).catch(() => null)
  if (settled === null) await releaseClaim(uploadId, claim.owner).catch(() => undefined)
  return settled === true
}

/**
 * A link's (or key's) Media id whose reservation an earlier upload left returned (`refunded`): every later upload
 * under the id must be able to record, a one-request upload included (which writes no reservation, and whose Media
 * row a returned id refuses). The row is removed once the upload that left it is shut: its completion claim settled
 * (as a replace, a cancel, a takeover or a later completion settles it), so it can never record. When nothing holds
 * that claim (the settle of a replace or cancel did not land, and the claim it took has lapsed; or the settled record
 * itself has expired), no completion of that upload is running: the claim is taken and settled as ended here first,
 * exactly as a replace does (compare-and-set: not settled, nothing is removed), and the row then removed. Only the
 * caller's own upload (`mayShut.upload`) is shut that way: an empty claim of ANOTHER upload does not mean it is over
 * (a completion that failed after reserving frees its claim and stays open for a retry), so another upload's row is
 * removed only once its completion has ended on its own. `mayShut: "any"` is for a caller that holds the link's mark
 * and so knows no newer upload can exist (a takeover, a one-request upload). A row that upload still holds
 * (`reserved`: reserved before a join that never happened or was never recorded) is first released, bound to that
 * upload, after its multipart upload is aborted (its file deleted only while it carries the upload's tag; nothing
 * stored: only the storage given back, once). A `releasing` row (a release that stopped) is finished again the same
 * way once that upload's completion has ended; until then it is left to the cleanup. A recorded completion's row
 * is never touched. `free` when the id
 * takes a file (no row, or removed now; also before migration 988, where nothing is kept per upload, and where storage
 * is not counted per file, where no row is ever written); `taken` when a
 * row still holds it (reserved, being released, a Media row, or an upload not yet shut); `unavailable` when the
 * database or Redis did not answer.
 */
export async function reopenShutReservation(
  userId: string,
  assetId: string,
  log: Pick<FastifyBaseLogger, "warn">,
  mayShut: { readonly upload: string } | "any",
): Promise<"free" | "taken" | "unavailable"> {
  // Only where storage is counted per Media id: elsewhere no reservation row is ever written, so the id is free.
  if (!hasCredits()) return "free"
  try {
    const row = await readUploadReservation(userId, assetId)
    if (row === null || row === "unavailable") return "free"
    if (!row.uploadId) return "taken"
    const releasing = row.state === "releasing"
    const held = row.state === "reserved" || releasing
    if (!held && row.state !== "refunded") return "taken"
    if (held && !row.objectKey) return "taken"
    const own = mayShut === "any" || mayShut.upload === row.uploadId
    const shut = await peekCompletion(row.uploadId)
    if (shut?.kind === "busy" || (held && shut?.kind === "done")) return "taken"
    // A release that stopped is finished again here only once that upload's completion has ended (settled): deleting
    // by its tag twice is harmless, and the finish is bound to it and gives back once. Otherwise it is the cleanup's.
    if (releasing && shut?.kind !== "refused") return "taken"
    if (shut === null && (!own || !(await shutNow(row.uploadId)))) return "taken"
    if (held) {
      // That upload is shut: nothing of it can record. Its multipart upload is aborted (no join can land after), then
      // its reservation released (bound to it), then removed below.
      if (!(await abortBeforeRelease(row.objectKey!, row.uploadId))) return "taken"
      const released = await releaseUnrecordedUpload(
        { userId, assetId, key: row.objectKey!, uploadId: row.uploadId, file: { tag: row.objectTag } },
        log,
      )
      if (released !== "released") return "taken"
    }
    const answer = await reopenUploadReservation(userId, assetId, row.uploadId)
    if (answer === "reopened" || answer === "none") return "free"
    return answer === "unavailable" ? "free" : "taken"
  } catch (err) {
    log.warn(`[large-upload] a returned reservation could not be removed: ${err instanceof Error ? err.message : String(err)}`)
    return "unavailable"
  }
}
