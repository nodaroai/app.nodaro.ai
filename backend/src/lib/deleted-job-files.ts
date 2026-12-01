/**
 * The files a job deleted for good leaves in storage (decided 2026-11-23:
 * "delete-forever removes the job's stored files (preview, original,
 * thumbnails) that no library asset still uses, and gives the bytes back, for
 * every job type").
 *
 * Deleting a job destroys its row, and with it the only thing that could find
 * its files again. So the delete functions answer, from the rows they delete
 * and in the same transaction, two lists per deleted job:
 *   - `recordedFilesByJob` (migration 736): the keys its server-only record
 *     (`jobs.server_output.stored`, migration 695) held — a kept original
 *     (`videos/<jobId>-master.<ext>`), a watermarked Extend's raw clip — and
 *     the urls its own output names;
 *   - `deliverablesByJob` (migration 799): its owner and the urls of its own
 *     files its output, held output and restricted output name — its preview,
 *     images, thumbnails, audio, a set's pictures.
 * The permanent-delete funnel (lib/workflow-delete.ts) hands that answer here
 * once the delete really happened. A delete the database refused answers
 * nothing, so it removes nothing. Every file considered is in its own job's
 * key family; an address the output merely repeats (an input, another job's
 * file) is never a candidate.
 *
 * A DELIVERABLE (any file `deliverablesByJob` names, a kept original the job
 * delivered as its result included) is removed only when nothing still uses
 * it: the one check of lib/deleted-job-deliverables.ts — every place that can
 * still name it is indexed and asked, beside the Library, the legal hold, the
 * relay rule, unfinished jobs and runs, and any user's video-editor projects.
 * The storage-delete retry pass asks the same check again before it retries
 * one.
 *
 * A RECORDED FILE that is not a deliverable (a kept original beside a preview,
 * a raw clip) keeps migration 736's rules, unchanged: removed unless a Library
 * row names it (for a kept original: names any file of its job, since the
 * original goes with that item), a job still in flight names the job in its
 * input, another job's output names it (at the public or the fallback host),
 * it is held, or our relay target made it. Nothing reads such a file from a
 * copy of the job's output, so the places the deliverable check asks are not
 * asked for it here (the retry pass asks them: it cannot tell the two apart).
 *
 * BYTES. Every file a job stores in its own key family is charged to its
 * owner's storage when it is stored, unless it is marked uncounted
 * (`storageChargeOf`, lib/storage.ts, the one sizing rule every give-back
 * uses). Three things give such a charge back, and each at most once:
 *   - a recorded file (server_output.stored): its recorded bytes, answered by
 *     the delete itself (`storedBytesByOwner`, migration 708) and given back by
 *     the funnel before this runs. Never sized again here;
 *   - a file a Library row was charged for (lib/library-filing.ts: a completed
 *     job's filed media, its extra images, their companions): that row gives it
 *     back when it is deleted (lib/asset-delete.ts), even when the file stays.
 *     A Library row naming it keeps it here; one already deleted gave it back.
 *     Never given back here;
 *   - every other file (a thumbnail, a child job's result, a by-product, a set's
 *     pictures, a file whose job never filed): every other path that gives one
 *     back also deletes it, and gives back only what storage confirmed gone. So
 *     one still in storage was not given back: whichever path deletes it — this
 *     removal, or the retry pass for one left to it — gives its charge back to
 *     the job's owner then, at most once (read before the delete; 0 when
 *     storage cannot say). The retry record carries whose it is
 *     (`give_back_to`). Not for a job a retention pass already processed
 *     (`_cleaned`: the canceled-account wipe resets the whole count), nor when
 *     the job's owner or filing facts are not answered. Nothing is given back
 *     for a deleted file when the process stops between the storage delete and
 *     the give-back; when a delete storage reported failed had in fact removed
 *     the object (the retry pass finds it gone); or when a first delete fails
 *     for a file whose record carries no owner — the deferral write failed, or
 *     the key already had a record of its own. On a database without
 *     `give_back_to` (migration 863) no retry pass gives one back, so this
 *     removal gives back what it leaves to the retry pass too, at its first
 *     try, as before the deferral existed.
 * A file kept gives nothing back.
 *
 * DURABLE. The delete writes every file it leaves to remove on the
 * storage-delete retry list first (lib/deleted-job-file-deferral.ts, on a
 * database with migration 863), then this runs after the delete has answered.
 * A process that stops in between leaves the records, and the retry pass —
 * which runs the same check — finishes the removal and the give-back.
 *
 * SWITCHED PER DEPLOYMENT (`DELETED_JOB_FILE_REMOVAL`,
 * lib/deleted-job-file-removal-setting.ts; off unless set). Off, the delete's
 * deliverables are read as not answered, which is this file as it was before
 * migration 799: only a recorded file its output does not name is removed
 * (migration 736's rules), a delivered one stays, nothing is given back here,
 * and nothing is written on the retry list ahead of the check. The funnel
 * then waits for the removal inside the request, as it did then.
 *
 * Never throws, and never blocks or fails the delete that called it.
 */
import { supabase } from "./supabase.js"
import { config } from "./config.js"
import { isOwnedObjectKey } from "./job-key-family.js"
import { isCanonicalObjectKey, keysHeldByOtherLibraryRows, storageUrlPath } from "./key-ownership.js"
import { heldAmong } from "./legal-hold.js"
import { relayOwnedKeysStrict } from "./asset-delete.js"
import { urlsLinkedByJobsSince } from "./job-output-references.js"
import { deleteKeysRecordingFailures, isRetryableDeleteKey, keyFailures, publicUrlOfKey, recordFailedDeletes } from "./storage-delete.js"
import { storageDeletesSkipped } from "./storage-deletes-setting.js"
import { deletedJobFileRemovalOn } from "./deleted-job-file-removal-setting.js"
import { isKeptOriginalKey, previewKeyOfKeptOriginal } from "./video-original-keys.js"
import { restrictedKeyOfAddress } from "./content-restriction-address.js"
import { deliverablesStillInUse, WAITING_ON_UNREAD_NAMES, type DeliverableKeptBecause } from "./deleted-job-deliverables.js"
import { libraryChargedUrls } from "./library-filing.js"
import { storageChargeOf } from "./storage.js"
import { updateStorageUsage } from "../utils/file-validation.js"
import { clearDeferral, NO_DEFERRAL, writeDeferral, type DeferralWrite } from "./deleted-job-file-deferral.js"

/** The delete functions' answer field (migration 736). */
export const RECORDED_FILES_FIELD = "recordedFilesByJob"
/** The delete functions' answer field (migration 799). */
export const DELIVERABLES_FIELD = "deliverablesByJob"
/** Migration 736: which needles an in-flight job's input names (its statuses are `IN_FLIGHT_JOB_STATUSES`, written out). */
export const IN_FLIGHT_INPUTS_FN = "in_flight_job_inputs_naming"
const NEEDLES_PER_CALL = 100

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Logger {
  warn(fields: Record<string, unknown>, message: string): void
}

/** One deleted job's recorded files, as its delete answered them (736). */
export interface DeletedJobFiles {
  readonly jobId: string
  /** The keys its server-only record held, in its own key family. */
  readonly recorded: readonly string[]
  /** The urls its own output names that carry its id (its result among them). */
  readonly namedUrls: readonly string[]
  /** The keys of `namedUrls` that are this job's own files. */
  readonly namedKeys: readonly string[]
}

/** One deleted job's deliverables, as its delete answered them (799). */
export interface DeletedJobDeliverables {
  readonly jobId: string
  readonly owner: string | null
  /** The keys of its own files its outputs name, in its own key family. */
  readonly keys: readonly string[]
  /**
   * The keys among `keys` whose charge is not a Library row's and not a
   * record's to give back: what its delete gives back when it removes them.
   * Empty when the filing facts are not answered, or a retention pass
   * processed the job.
   */
  readonly chargedHere: readonly string[]
}

/** Why a file stayed. */
export type KeptBecause =
  | "delivered"
  | "storage-deletes-off"
  | "not-deletable"
  | "library"
  | "held"
  | "relay"
  | "job-output"
  | "in-flight-input"
  | "unchecked"
  | DeliverableKeptBecause

export interface RemovalOutcome {
  /** Keys storage confirmed gone (or never had). */
  readonly removed: readonly string[]
  /** Keys left in storage, each with why. */
  readonly kept: ReadonlyMap<string, KeptBecause>
  /** Keys storage did not confirm gone: recorded for the retry pass. */
  readonly failed: readonly string[]
  /** The bytes given back to each owner for the deliverables removed (see BYTES). */
  readonly givenBack: ReadonlyMap<string, number>
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.length > 0) : []
}

/**
 * The answer's `recordedFilesByJob`, parsed: undefined when the delete
 * function does not answer it (migration 736 not applied), empty when it
 * answers anything but an object of jobs.
 */
export function recordedFilesOf(answer: unknown): DeletedJobFiles[] | undefined {
  const field = (answer as Record<string, unknown> | null)?.[RECORDED_FILES_FIELD]
  if (field === undefined) return undefined
  if (typeof field !== "object" || field === null || Array.isArray(field)) return []
  const out: DeletedJobFiles[] = []
  for (const [jobId, files] of Object.entries(field as Record<string, unknown>)) {
    if (!UUID_RE.test(jobId) || typeof files !== "object" || files === null) continue
    const f = files as Record<string, unknown>
    const namedUrls = stringsOf(f.named)
    const namedKeys = namedUrls.flatMap((url) => {
      const at = storageUrlPath(url)
      return at.kind === "ours" && isOwnedObjectKey(jobId, at.path) ? [at.path] : []
    })
    out.push({
      jobId,
      recorded: stringsOf(f.recorded).filter((key) => isOwnedObjectKey(jobId, key)),
      namedUrls,
      namedKeys,
    })
  }
  return out
}

/**
 * The answer's `deliverablesByJob`, parsed: undefined when the delete function
 * does not answer it (migration 799 not applied). Each url is read to the key
 * it names on our storage (a transform's source, the fallback host, a query
 * string dropped, percent-escapes decoded: `restrictedKeyOfAddress`), and only
 * a canonical key in the job's own key family is kept.
 */
export function deliverablesOf(answer: unknown): DeletedJobDeliverables[] | undefined {
  const field = (answer as Record<string, unknown> | null)?.[DELIVERABLES_FIELD]
  if (field === undefined) return undefined
  if (typeof field !== "object" || field === null || Array.isArray(field)) return []
  const out: DeletedJobDeliverables[] = []
  for (const [jobId, entry] of Object.entries(field as Record<string, unknown>)) {
    if (!UUID_RE.test(jobId) || typeof entry !== "object" || entry === null) continue
    const e = entry as Record<string, unknown>
    const ownKeyOf = (url: string): string | null => {
      const key = restrictedKeyOfAddress(url)
      return key && isCanonicalObjectKey(key) && isOwnedObjectKey(jobId, key) ? key : null
    }
    const keys = new Set<string>()
    for (const url of stringsOf(e.files)) {
      const key = ownKeyOf(url)
      if (key) keys.add(key)
    }
    // Which of them a Library row was charged for (lib/library-filing.ts): every
    // spelling the worker's own key reading could take of each filed url.
    const filing = e.filing as Record<string, unknown> | null | undefined
    let chargedHere: string[] = []
    if (typeof filing === "object" && filing !== null && typeof filing.completed === "boolean" && typeof filing.child === "boolean" && filing.cleaned !== true) {
      const library = new Set<string>()
      for (const url of libraryChargedUrls(filing.output, { completed: filing.completed, child: filing.child })) {
        const key = ownKeyOf(url)
        if (key) library.add(key)
        const base = (config.R2_PUBLIC_URL ?? "").trim()
        if (base && url.startsWith(`${base}/`)) library.add(url.slice(base.length + 1))
      }
      chargedHere = [...keys].filter((key) => !library.has(key))
    }
    out.push({ jobId, owner: typeof e.owner === "string" && UUID_RE.test(e.owner) ? e.owner : null, keys: [...keys], chargedHere })
  }
  return out
}

/**
 * The recorded files of `job` its output does not name: what its delete may
 * remove under 736's rules. One its output names (an original the job
 * completed on, delivered as its result) is the result: a deliverable, which
 * the deliverable check decides (or, before migration 799, stays).
 */
export function removableRecordedKeys(job: DeletedJobFiles): string[] {
  const named = new Set(job.namedKeys)
  return job.recorded.filter((key) => !named.has(key) && !job.namedUrls.some((url) => url.includes(key)))
}

/**
 * The keys a Library item of a job's video may name, which keep its kept
 * originals: the files its output names, its originals, and the preview each
 * original was stored beside. Its raw clips are not among them.
 */
function libraryKeysOf(job: DeletedJobFiles): string[] {
  const originals = job.recorded.filter(isKeptOriginalKey)
  return [...job.namedKeys, ...originals, ...originals.flatMap((key) => previewKeyOfKeptOriginal(key) ?? [])]
}

/** Every address a key is served at: the public url, and the fallback host's. */
function urlSpellingsOf(key: string): string[] {
  const out = new Set<string>()
  const pub = publicUrlOfKey(key)
  if (pub) out.add(pub)
  const fallback = (config.R2_PUBLIC_FALLBACK_DOMAIN ?? "").trim()
  if (fallback) out.add(`https://${fallback}/${key}`)
  return [...out]
}

/** The keys among `keys` another job's output names, at any address. Throws when it cannot be asked. */
async function keysNamedByJobOutputs(keys: readonly string[]): Promise<Set<string>> {
  const keyOfUrl = new Map<string, string>()
  for (const key of keys) for (const url of urlSpellingsOf(key)) keyOfUrl.set(url, key)
  if (keyOfUrl.size === 0) return new Set(keys)
  // The deleted jobs' rows are gone: any job that still names a url is another.
  const linked = await urlsLinkedByJobsSince([...keyOfUrl.keys()].map((url) => ({ url, since: new Date(0) })))
  const named = new Set<string>()
  for (const url of linked) {
    const key = keyOfUrl.get(url)
    if (key) named.add(key)
  }
  return named
}

/** The ids among `jobIds` a job still in flight names in its input. Throws when it cannot be asked. */
async function jobsNamedByInFlightInputs(jobIds: readonly string[]): Promise<Set<string>> {
  const named = new Set<string>()
  for (let i = 0; i < jobIds.length; i += NEEDLES_PER_CALL) {
    const { data, error } = await supabase.rpc(IN_FLIGHT_INPUTS_FN, { p_needles: jobIds.slice(i, i + NEEDLES_PER_CALL) })
    if (error) throw new Error(`${IN_FLIGHT_INPUTS_FN} failed: ${error.message ?? "unknown error"}`)
    for (const id of (data ?? []) as unknown[]) if (typeof id === "string") named.add(id)
  }
  return named
}

/** Whether an answer without a field was already reported (once per process, per field). */
const fieldMissingReported = new Set<string>()

/** For tests: report a missing field again. */
export function _resetRecordedFilesReportForTests(): void {
  fieldMissingReported.clear()
}

function warn(logger: Logger | undefined, fields: Record<string, unknown>, message: string): void {
  if (logger) logger.warn(fields, message)
  else console.warn(`[deleted-job-files] ${message}`, fields)
}

function warnOnce(field: string, logger: Logger | undefined, scope: Record<string, unknown>, message: string): void {
  if (fieldMissingReported.has(field)) return
  fieldMissingReported.add(field)
  warn(logger, scope, message)
}

/**
 * The recorded files (not deliverables) under 736's rules: the keys that stay,
 * each with why, in `kept`; the rest may go. Throws when a lookup fails.
 */
async function recordedFilesKept(
  jobs: readonly DeletedJobFiles[],
  keys: readonly string[],
  jobOfKey: ReadonlyMap<string, string>,
  kept: Map<string, KeptBecause>,
): Promise<string[]> {
  let pending = [...keys]
  const drop = (gone: Iterable<string>, why: KeptBecause): void => {
    const set = new Set(gone)
    if (set.size === 0) return
    for (const key of set) if (!kept.has(key)) kept.set(key, why)
    pending = pending.filter((key) => !set.has(key))
  }
  // A Library row naming a file keeps it; one naming any file of a job's
  // video keeps that job's kept originals, which go with the item
  // (lib/asset-delete.ts). Raw clips and other intermediates are not kept for it.
  if (pending.length > 0) {
    const inLibrary = await keysHeldByOtherLibraryRows([...pending, ...jobs.flatMap(libraryKeysOf)], () => false)
    const libraryJobs = new Set(jobs.filter((job) => libraryKeysOf(job).some((key) => inLibrary.has(key))).map((job) => job.jobId))
    drop(pending.filter((key) => inLibrary.has(key) || (isKeptOriginalKey(key) && libraryJobs.has(jobOfKey.get(key) ?? ""))), "library")
  }
  if (pending.length > 0) drop(await heldAmong(pending), "held")
  if (pending.length > 0) drop(await relayOwnedKeysStrict(pending), "relay")
  // In-flight inputs first, then outputs: a completion writes its status and
  // its output in one update, so a job that completes between the two
  // questions names the file in the second.
  if (pending.length > 0) {
    const inFlight = await jobsNamedByInFlightInputs([...new Set(pending.map((key) => jobOfKey.get(key) ?? ""))].filter(Boolean))
    drop(pending.filter((key) => inFlight.has(jobOfKey.get(key) ?? "")), "in-flight-input")
  }
  if (pending.length > 0) drop(await keysNamedByJobOutputs(pending), "job-output")
  return pending
}

/** What a delete's answer leaves to remove: each file, its job, and whose storage gets its charge back. */
export interface DeletedJobCandidates {
  readonly recorded: readonly DeletedJobFiles[]
  /** Undefined when the delete answered no deliverables (migration 799 not applied), or their removal is off on this deployment. */
  readonly deliverables: readonly DeletedJobDeliverables[] | undefined
  /** Recorded files under 736's rules (not delivered, not a deliverable). */
  readonly recordedKeys: readonly string[]
  /** Deliverables, a delivered recorded file among them. */
  readonly deliverableKeys: readonly string[]
  readonly jobOfKey: ReadonlyMap<string, string>
  /** The deliverables whose charge this delete gives back when it removes them, each with the owner it goes to. */
  readonly ownerToCharge: ReadonlyMap<string, string>
  /** Recorded files the job delivered, kept as always before migration 799. */
  readonly delivered: readonly string[]
}

/**
 * The files a delete's answer leaves to remove (see the note at the top), or
 * undefined when the delete answered no recorded files (migration 736 not
 * applied). Reads nothing but the answer and the deployment's switch
 * (`deletedJobFileRemovalOn`): the deferral and the removal read the same
 * list. With the switch off no deliverable is on it: a recorded file the job
 * delivered is `delivered`, kept, and the rest are `recordedKeys`.
 */
export function deletedJobCandidates(answer: unknown): DeletedJobCandidates | undefined {
  const recorded = recordedFilesOf(answer)
  if (recorded === undefined) return undefined
  const deliverables = deletedJobFileRemovalOn() ? deliverablesOf(answer) : undefined
  const jobOfKey = new Map<string, string>()
  const deliverableKeys = new Set<string>()
  const ownerToCharge = new Map<string, string>()
  for (const job of deliverables ?? []) {
    for (const key of job.keys) {
      deliverableKeys.add(key)
      jobOfKey.set(key, job.jobId)
    }
    if (job.owner) for (const key of job.chargedHere) ownerToCharge.set(key, job.owner)
  }
  // A recorded file's bytes came back with the delete (`storedBytesByOwner`): never sized again.
  for (const job of recorded) for (const key of job.recorded) ownerToCharge.delete(key)
  const recordedKeys: string[] = []
  const delivered: string[] = []
  for (const job of recorded) {
    const removable = new Set(removableRecordedKeys(job))
    for (const key of job.recorded) {
      if (removable.has(key)) {
        if (!deliverableKeys.has(key)) recordedKeys.push(key)
      } else if (deliverables !== undefined) {
        // Delivered as the result: a deliverable, under the deliverable check.
        deliverableKeys.add(key)
      } else {
        delivered.push(key)
        continue
      }
      jobOfKey.set(key, job.jobId)
    }
  }
  return { recorded, deliverables, recordedKeys, deliverableKeys: [...deliverableKeys], jobOfKey, ownerToCharge, delivered }
}

/**
 * Puts every file the delete leaves to remove on the storage-delete retry list
 * (lib/deleted-job-file-deferral.ts), with whose storage gets a deliverable's
 * charge back: what the retry pass finishes when the removal below never runs
 * or never ends. `none` when nothing is written (the deployment deletes
 * nothing, or has the removal of a deleted job's result files switched off;
 * the delete answered nothing to remove; the write failed);
 * `unsupported` on a database without migration 863, where nothing is written
 * either. Never throws.
 */
export async function deferDeletedJobFiles(answer: unknown, logger?: Logger): Promise<DeferralWrite> {
  try {
    if (storageDeletesSkipped() || !deletedJobFileRemovalOn()) return NO_DEFERRAL
    const candidates = deletedJobCandidates(answer)
    if (!candidates) return NO_DEFERRAL
    const keys = [...new Set([...candidates.recordedKeys, ...candidates.deliverableKeys])].filter((key) => isRetryableDeleteKey(key))
    return await writeDeferral(
      keys.map((key) => ({ key, jobId: candidates.jobOfKey.get(key)!, giveBackTo: candidates.ownerToCharge.get(key) ?? null })),
      logger,
    )
  } catch (err) {
    warn(logger, { err: err instanceof Error ? err.message : String(err) }, "a deleted job's files could not be put on the retry list")
    return NO_DEFERRAL
  }
}

/**
 * Remove the files the jobs a delete for good took leave unused (see the
 * note at the top). `answer` is the delete function's answer for a delete
 * that happened (`deleted` true). With a `written` deferral
 * (lib/deleted-job-file-deferral.ts, written before this runs), each file is
 * also on the storage-delete retry list: a file this removes or keeps comes off
 * it, and one it could not check, one kept only while rows' file names are not
 * read yet (no final answer), or one whose delete storage did not confirm,
 * stays on it for the retry pass. A removed deliverable's charge is given back
 * here only when this removal deleted it (the retry pass gives back the ones it
 * deletes) — except after an `unsupported` deferral (no migration 863), where
 * no retry pass gives one back: there a file left to the retry pass is given
 * back here too, as before the deferral existed. Never throws.
 */
export async function removeDeletedJobsFiles(
  answer: unknown,
  opts: { readonly logger?: Logger; readonly scope?: Record<string, unknown>; readonly deferral?: DeferralWrite } = {},
): Promise<RemovalOutcome> {
  const kept = new Map<string, KeptBecause>()
  const removed: string[] = []
  const failed: string[] = []
  const givenBack = new Map<string, number>()
  const outcome = (): RemovalOutcome => ({ removed, kept, failed, givenBack })
  const keep = (keys: Iterable<string>, why: KeptBecause): void => {
    for (const key of keys) if (!kept.has(key)) kept.set(key, why)
  }
  const scope = opts.scope ?? {}
  const deferral = opts.deferral?.status === "written" ? opts.deferral.deferral : null
  /** No retry pass gives a charge back on this database (no migration 863): this removal gives back what it leaves to one. */
  const givesBackWhatItLeaves = opts.deferral?.status === "unsupported"
  // The deferral's records of what this settled (removed, or kept on purpose)
  // come off the retry list; what it could not settle stays there: a file it
  // could not check, and one kept only while rows' file names are not read
  // yet (`WAITING_ON_UNREAD_NAMES`: no final answer, asked again by the retry
  // pass).
  const settle = async (): Promise<RemovalOutcome> => {
    const waiting = [...kept].filter(([, why]) => why === WAITING_ON_UNREAD_NAMES).length
    if (waiting > 0) {
      const where = deferral
        ? "they stay on the retry list, checked again later"
        : opts.deferral?.status === "unsupported"
          ? "they stay in storage (this database keeps no retry list for them)"
          : "they stay in storage (they could not be put on the retry list)"
      warn(opts.logger, { ...scope, waiting }, `some of a deleted job's files wait for rows whose file names are not read yet: ${where}`)
    }
    if (deferral) {
      const settled = [...removed, ...[...kept].filter(([, why]) => why !== "unchecked" && why !== WAITING_ON_UNREAD_NAMES).map(([key]) => key)]
      await clearDeferral(deferral, settled, opts.logger)
    }
    return outcome()
  }

  const candidates = deletedJobCandidates(answer)
  if (candidates === undefined) {
    warnOnce(RECORDED_FILES_FIELD, opts.logger, scope, "the delete answered no recorded files (migration 736 not applied): the deleted jobs' files stay in storage")
    return outcome()
  }
  if (candidates.deliverables === undefined && deletedJobFileRemovalOn()) {
    warnOnce(DELIVERABLES_FIELD, opts.logger, scope, "the delete answered no deliverables (migration 799 not applied): the deleted jobs' previews, images and other results stay in storage")
  }
  const { recorded, recordedKeys, deliverableKeys, jobOfKey, ownerToCharge } = candidates
  keep(candidates.delivered, "delivered")
  if (recordedKeys.length === 0 && deliverableKeys.length === 0) return settle()

  if (storageDeletesSkipped()) {
    keep([...recordedKeys, ...deliverableKeys], "storage-deletes-off")
    return settle()
  }
  // A key storage would refuse outright fails a whole batch: never sent.
  const plainRecorded = recordedKeys.filter((key) => isRetryableDeleteKey(key))
  keep(recordedKeys.filter((key) => !isRetryableDeleteKey(key)), "not-deletable")

  let pending: string[]
  try {
    const recordedPending = plainRecorded.length > 0 ? await recordedFilesKept(recorded, plainRecorded, jobOfKey, kept) : []
    const deliverableFiles = deliverableKeys.map((key) => ({ key, jobId: jobOfKey.get(key)! }))
    const inUse = deliverableFiles.length > 0 ? await deliverablesStillInUse(deliverableFiles) : new Map<string, DeliverableKeptBecause>()
    for (const [key, why] of inUse) keep([key], why)
    pending = [...recordedPending, ...deliverableKeys.filter((key) => !inUse.has(key))]
  } catch (err) {
    const unchecked = [...plainRecorded, ...deliverableKeys].filter((key) => !kept.has(key))
    warn(opts.logger, { ...scope, kept: unchecked.length, err: err instanceof Error ? err.message : String(err) }, "a deleted job's files could not be checked: they stay in storage (the retry pass checks them again)")
    keep(unchecked, "unchecked")
    return settle()
  }
  if (pending.length === 0) return settle()

  // What each deliverable whose charge is this delete's to give back was
  // charged, read before it goes (0 when storage cannot say, or for an
  // uncounted one). Never throws.
  const charged = await chargesOf(pending.filter((key) => ownerToCharge.has(key)))
  const giveBack = async (gone: readonly string[]): Promise<void> => {
    for (const key of gone) {
      const owner = ownerToCharge.get(key)
      const bytes = charged.get(key) ?? 0
      if (owner && bytes > 0) givenBack.set(owner, (givenBack.get(owner) ?? 0) + bytes)
    }
    for (const [owner, bytes] of givenBack) {
      try {
        await updateStorageUsage(owner, -bytes)
      } catch (err) {
        console.error(`[ALERT] [deleted-job-files] giving back the storage of a deleted job's files failed — owner ${owner}, bytes ${bytes}:`, err instanceof Error ? err.message : err)
      }
    }
  }

  const recordOpts = { jobIdOf: (key: string) => jobOfKey.get(key) ?? null }
  const attemptedAt = new Date()
  try {
    // Holds, kept prefixes and the deployment setting are asked again inside;
    // a key storage does not confirm gone is recorded for the retry pass
    // (its record keeps whose charge it is, so the retry gives it back).
    const result = await deleteKeysRecordingFailures(pending, "job-delete", recordOpts)
    const notDeleted = new Set(result.notDeleted ?? [])
    const notConfirmed = new Set(result.failed)
    for (const key of pending) {
      if (notConfirmed.has(key)) failed.push(key)
      else if (notDeleted.has(key)) keep([key], "held")
      else removed.push(key)
    }
  } catch (err) {
    // The delete threw before saying what it did (its funnel records nothing
    // then): every file goes to the retry pass, which checks again, deletes
    // what is still there and gives back what it deletes (on a database with
    // migration 863; without it, given back here, as before).
    failed.push(...pending)
    warn(opts.logger, { ...scope, keys: pending.length, err: err instanceof Error ? err.message : String(err) }, "removing a deleted job's files failed; they are left to the storage-delete retry pass")
    try {
      await recordFailedDeletes(keyFailures(pending, "job-delete", recordOpts, attemptedAt))
    } catch (recordErr) {
      console.error(`[deleted-job-files] ${pending.length} file(s) of deleted jobs could not be recorded for retry: ${pending.join(", ")}`, recordErr)
    }
    if (givesBackWhatItLeaves) await giveBack(pending)
    return settle()
  }
  if (failed.length > 0) {
    warn(opts.logger, { ...scope, attempted: pending.length, failed: failed.length }, "some of a deleted job's files were not removed; they are left to the storage-delete retry pass")
  }
  // Given back for what this removal deleted, at most once: a file left to the
  // retry pass is given back by the pass that deletes it (on a database without
  // migration 863, here, as before). A file held at the last moment is kept.
  await giveBack(givesBackWhatItLeaves ? [...removed, ...failed] : removed)
  return settle()
}

/** Storage reads in flight at once: a project delete can answer thousands of files. */
const CHARGE_READS_AT_ONCE = 25

/** Each key's charge (`storageChargeOf`), `CHARGE_READS_AT_ONCE` at a time; 0 for any that cannot be read. Never throws. */
async function chargesOf(keys: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (let i = 0; i < keys.length; i += CHARGE_READS_AT_ONCE) {
    await Promise.all(keys.slice(i, i + CHARGE_READS_AT_ONCE).map(async (key) => {
      try {
        out.set(key, (await storageChargeOf(key)).bytes)
      } catch {
        out.set(key, 0)
      }
    }))
  }
  return out
}
