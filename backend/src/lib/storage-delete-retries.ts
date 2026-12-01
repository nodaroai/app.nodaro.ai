/**
 * The retry pass for storage deletes that failed (decided 2026-10-08, rounds
 * 11 and 12 of the expiry walk).
 *
 * Every path that deletes our storage objects records each key storage did
 * not confirm gone in `storage_delete_retries` (migration 496) through the
 * funnel in `lib/storage-delete.ts`. This pass — every edition, once a day
 * (`startStorageDeleteRetry`, started in `server.ts`) — tries each again, at
 * most `MAX_DELETE_RETRIES` times, then logs the key and gives up. A file's
 * link stays in every job output until storage confirms the delete; only then
 * is it blanked everywhere (`blankUrlsInEveryJobOutput`).
 *
 * The retry asks the guards again before it deletes, and stricter than the
 * first try: between the two the link was live, so ANY library row now naming
 * the key keeps the file (`keysHeldByOtherLibraryRows` with no row counted as
 * the file's own — a row that names it is cleaned up by its own path, which
 * deletes the file then), and a relay target's object is never ours to delete
 * (`deletableKeys`). A file one of them holds is left alone and its record is
 * dropped, as is a key storage would refuse outright.
 *
 * A failed delete from a path that checked job links on its first try asks
 * one more (decided 2026-10-09): a job created after the failure began whose
 * output links the file keeps it, and the record is dropped
 * (`urlsLinkedByJobsSince`, the same "links" the blanking would clear). Those
 * paths are the user's own deletes (`GUARDED_BY_NEWER_JOB_LINKS`): `source`
 * "asset" — the library delete, and the media delete of a file with a library
 * row (through the same asset delete) — "media" — the media delete's
 * row-less branch and media-process — and "job-delete" — the files a job
 * deleted for good leaves (`lib/deleted-job-files.ts`), which asked every
 * job's output first. Their first-try rules differ: the
 * library delete and media-process held a file one of the user's jobs linked,
 * the media delete did not (the job being wiped still names the url). One
 * rule for all of them on the retry: only a job made since the failure counts
 * — a new link, like a rewritten object — so the job being wiped never pins
 * the file. Compared with the same clock allowance as below, in the same
 * direction: a job made in the failure's second keeps the file.
 *
 * A "job-delete" record asks the deleted-job check once more, whole
 * (`deliverablesStillInUse`, lib/deleted-job-deliverables.ts, decided
 * 2026-11-23): every place that can name the file, unfinished jobs and runs,
 * the Library, the hold and the relay rule. It asks that of a kept original
 * or a raw clip too, which the first try checked by fewer rules: a retry
 * keeps more than the first try would have, never less. A check that cannot
 * run (its lookup not on this database yet, or failing) leaves those records
 * for the next pass and never stops the pass for the others. A file the check
 * keeps only while rows' file names are not read yet (`names-unread`,
 * `WAITING_ON_UNREAD_NAMES`) is no final answer either: its record stays,
 * one check is counted on it each pass (a day apart), and at the cap it is
 * given up like any record (the file stays in storage), so a row that is
 * never read cannot keep records waiting, or the pass busy, without end.
 * Logged as counts only. A "job-delete"
 * record whose delete wrote whose storage gets the file's charge back
 * (`give_back_to`, lib/deleted-job-file-deferral.ts) has that charge given back
 * here when this pass deletes the file, at most once — read off storage before
 * the delete, never for a file already gone (the removal that deleted it gave
 * it back, or a delete reported failed had removed it: then nothing is given
 * back), an uncounted one, or a record of any other source (the funnel clears
 * the owner when another source records the key). A pass that stops between
 * its delete and the give-back gives nothing back.
 *
 * With the removal of a deleted job's result files switched off on this
 * deployment (`DELETED_JOB_FILE_REMOVAL`,
 * lib/deleted-job-file-removal-setting.ts), a "job-delete" record is not read
 * and not claimed: it stays exactly as it is (its attempts, its last attempt,
 * its owner), for a deployment sharing this database where the removal is on,
 * or for this one once it is. Not filtered after the claim: a claim stamps the
 * record, which would hide it from that other deployment's pass for a day.
 *
 * A record its delete wrote BEFORE the check carries no failure moment
 * (`failed_at` is `UNCHECKED_FAILED_AT`, lib/storage-delete.ts, so that a
 * retry pass from before these records existed keeps its file). Wherever this
 * pass asks "since the failure" of such a record — a newer job's link, a new
 * object at the key — it asks since the record was written (`created_at`,
 * `recordMomentOf`). The record it drops is still named by its `failed_at`.
 *
 * Every other record is retried without it. The free-user reaper and the
 * canceled-user wipe record theirs as "retention" (decided 2026-10-09): the
 * account's files are going, so a later echo of one does not keep it — its
 * link is blanked with the rest once the delete lands.
 *
 * And one guard the first try did not need: the object must still be the one
 * that failed. Before deleting, the pass asks storage for it (`headR2Object`).
 * An object storage last wrote at or after the moment the failed delete BEGAN
 * (`failed_at`, taken before the delete call) is a NEW object at a reused key
 * (a job re-run, a plugin rewriting its checkpoint) — it is left alone and the
 * record dropped. Storage dates an object to the whole second, so that moment
 * is compared to the second, less `CLOCK_SKEW_MS` for the two clocks: an
 * object written in the same second is kept (a file left behind, never a new
 * one deleted). An object storage no longer has is already gone: its links
 * are blanked and the record dropped, with no delete.
 *
 * ONE PASS PER RECORD. Every boot of every replica runs a pass, so a pass
 * CLAIMS its batch before it touches storage: one update stamps
 * `last_attempt_at` on the rows it read, under the same filter, and returns
 * the rows it won (the database re-checks the filter under each row's lock,
 * so two passes never both win a row). The attempt it counts names its own
 * claim stamp (decided 2026-10-09): the funnel's re-record never writes
 * `last_attempt_at`, so a newer failure recorded at the key between the claim
 * and the count still has the attempt counted, and the cap holds — the newer
 * failure stays, with its own `failed_at`, for the next pass. The record it
 * drops names the failure it worked (`failed_at`): a newer failure recorded
 * at the key meanwhile is left for the next pass, never dropped.
 *
 * COMMUNITY: the table arrives with the migrations on every install and the
 * pass needs nothing edition-gated (no credits, no admin; the relay guard is
 * inert without a relay target). Without object storage it does not start.
 *
 * A DEPLOYMENT THAT DELETES NOTHING (STORAGE_DELETES=skip,
 * lib/storage-deletes-setting.ts): the pass stands down before it reads,
 * claims or counts anything, and every record stays as it is. Its
 * bookkeeping would read a skipped delete as a failed one (an attempt counted
 * on every record, then given up), and the records a database copy came with
 * belong to the deployment that wrote them. The funnel records nothing there.
 *
 * STAGING: dev code runs on the shared database before `main` applies 496. A
 * missing table (42P01 / PGRST205) or column (42703 / PGRST204) makes the
 * pass a no-op.
 */
import { supabase } from "./supabase.js"
import { batchDeleteFromR2, headR2Object, isStorageConfigured, isUncountedObject } from "./storage.js"
import { updateStorageUsage } from "../utils/file-validation.js"
import { deletableKeys } from "./asset-delete.js"
import { keysHeldByOtherLibraryRows } from "./key-ownership.js"
import { coverKeysNamedByJobs } from "./job-cover/cover-job-refs.js"
import { blankUrlsInEveryJobOutput, urlsLinkedByJobsSince } from "./job-output-references.js"
import { isMissingColumnError, isMissingTableError } from "./postgrest-errors.js"
import { isRetryableDeleteKey, recordMomentOf, STORAGE_DELETE_RETRIES_TABLE as TABLE, type DeleteSource } from "./storage-delete.js"
import { STORAGE_DELETES_OFF, storageDeletesSkipped } from "./storage-deletes-setting.js"
import { DeliverableLookupDeferredError, DeliverableLookupUnavailableError, deliverablesStillInUse, WAITING_ON_UNREAD_NAMES } from "./deleted-job-deliverables.js"
import { deletedJobFileRemovalOn } from "./deleted-job-file-removal-setting.js"
import { keyStem } from "./job-key-family.js"

/**
 * The sources whose failed delete a job made after the failure keeps: the
 * user's own deletes that checked job links on their first try.
 */
const GUARDED_BY_NEWER_JOB_LINKS: ReadonlySet<string> = new Set<DeleteSource>(["asset", "media", "job-delete"])

/** The source of a deleted job's file (lib/deleted-job-files.ts). */
const JOB_DELETE_SOURCE: DeleteSource = "job-delete"

/** Retries per file before the pass logs it and gives up. */
export const MAX_DELETE_RETRIES = 5
/** Records one batch takes. */
const RETRY_BATCH = 100
/** Batches one pass runs at most; the rest wait for the next pass. */
const MAX_BATCHES_PER_PASS = 20
const RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000
/** A record is tried again only this long after its last attempt. */
const MIN_HOURS_BETWEEN_ATTEMPTS = 20
/** How far storage's clock may run behind ours: an object dated this close before a failed delete is kept. */
export const CLOCK_SKEW_MS = 1000

const RETRY_COLUMNS_BASE = "r2_key, url, source, job_id, attempts, failed_at, created_at"
/** With migration 863's `give_back_to` (a deleted job's file whose charge the pass that deletes it gives back). */
const RETRY_COLUMNS_WITH_OWNER = `${RETRY_COLUMNS_BASE}, give_back_to`

interface RetryRow {
  r2_key: string
  url: string | null
  source: string
  job_id: string | null
  attempts: number
  failed_at: string
  /** When the record was written: the moment of one written before its file was checked (`recordMomentOf`). */
  created_at?: string | null
  give_back_to?: string | null
}

/**
 * Whether storage's copy of the key is a NEW object, written at or after the
 * failed delete began (or with no date to prove otherwise). `lastModified`
 * has whole seconds, so the moment is floored to the second first.
 */
export function isNewerObject(lastModified: Date | undefined, failedAt: string): boolean {
  const began = Date.parse(failedAt)
  if (!lastModified || !Number.isFinite(began)) return true
  return lastModified.getTime() >= Math.floor(began / 1000) * 1000 - CLOCK_SKEW_MS
}

/** Whether a missing deleted-job lookup was already reported (once per process). */
let lookupUnavailableReported = false
/** Whether a deleted-job check put off while many rows' file names are not read yet was already reported (once per process). */
let lookupDeferredReported = false

/** The job id a key of a job's own family starts its file name with, or null. */
function jobIdOfFamilyKey(key: string): string | null {
  const head = keyStem(key).slice(0, 36)
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(head) ? head : null
}

export interface RetryResult {
  readonly retried: number
  readonly deleted: number
  readonly failed: number
  readonly gaveUp: number
  /** Records dropped because another row, a newer job, or a new object at the key holds the file. */
  readonly released: number
  readonly errors: number
}

function notOnThisDatabase(error: { code?: string | null } | null | undefined): boolean {
  return isMissingTableError(error) || isMissingColumnError(error)
}

/**
 * One retry pass over the recorded failures. Per batch: ask the guards again,
 * delete what is still ours, count an attempt on what storage again did not
 * confirm (giving up at `MAX_DELETE_RETRIES`), blank the links of what it did,
 * and drop the records of the files deleted or now held by another row. Stops
 * at the first failed lookup or write; everything it does is safe to repeat.
 */
export async function retryFailedStorageDeletes(): Promise<RetryResult> {
  if (storageDeletesSkipped()) {
    console.warn(`[storage-delete] the failed-delete retry pass does not run: ${STORAGE_DELETES_OFF}`)
    return { retried: 0, deleted: 0, failed: 0, gaveUp: 0, released: 0, errors: 0 }
  }
  // At most one attempt per record per ~day, however many replicas run the
  // pass and however often a deploy restarts it (each start runs one pass):
  // a record is worked only by the pass whose claim stamped it.
  const attemptedBefore = new Date(Date.now() - MIN_HOURS_BETWEEN_ATTEMPTS * 60 * 60 * 1000).toISOString()
  const due = `last_attempt_at.is.null,last_attempt_at.lt.${attemptedBefore}`
  let retried = 0
  let deleted = 0
  let failed = 0
  let gaveUp = 0
  let releasedCount = 0
  let errors = 0
  /** Whether this database has `give_back_to` (cleared for the rest of the pass, which goes on without it, when it does not). */
  let ownerColumn = true
  /** Whether "job-delete" records are left out of this pass (see the note at the top). */
  const jobDeleteWaits = !deletedJobFileRemovalOn()

  for (let batch = 0; batch < MAX_BATCHES_PER_PASS; batch++) {
    const unfinished = supabase.from(TABLE).select("r2_key").is("gave_up_at", null)
    const { data, error } = await (jobDeleteWaits ? unfinished.neq("source", JOB_DELETE_SOURCE) : unfinished)
      // Not a record tried within the last day (this pass's included).
      .or(due)
      .order("created_at", { ascending: true })
      .limit(RETRY_BATCH)
    if (error) {
      if (!notOnThisDatabase(error)) {
        console.error("[storage-delete] Reading failed storage deletes failed:", error.message)
        errors++
      }
      break
    }
    const read = (data ?? []) as Array<{ r2_key: string }>
    if (read.length === 0) break

    // Claim them: stamped under the same filter, so a row another pass
    // claimed since the read is not returned here. The stamp is this pass's
    // mark on the row: the attempt it counts names it.
    const claimedAt = new Date().toISOString()
    const claim = (columns: string) => {
      const mine = supabase
        .from(TABLE)
        .update({ last_attempt_at: claimedAt })
        .in("r2_key", read.map((r) => r.r2_key))
        .is("gave_up_at", null)
      // Asked again here: a key read as another source's may be a deleted job's by now.
      return (jobDeleteWaits ? mine.neq("source", JOB_DELETE_SOURCE) : mine).or(due).select(columns)
    }
    let claimed = await claim(ownerColumn ? RETRY_COLUMNS_WITH_OWNER : RETRY_COLUMNS_BASE)
    // A database without migration 863 yet: the claim did not run, so it is made
    // again without the column (and nothing is given back on this database).
    // On any missing column: a claim still failing without it is a no-op below.
    if (claimed.error && ownerColumn && isMissingColumnError(claimed.error)) {
      ownerColumn = false
      claimed = await claim(RETRY_COLUMNS_BASE)
    }
    if (claimed.error) {
      if (!notOnThisDatabase(claimed.error)) {
        console.error("[storage-delete] Claiming failed storage deletes failed:", claimed.error.message)
        errors++
      }
      break
    }
    const rows = (claimed.data ?? []) as unknown as RetryRow[]
    if (rows.length === 0) {
      if (read.length < RETRY_BATCH) break
      continue
    }

    const keys = rows.map((r) => r.r2_key)
    /** Records whose check could not run: left as they are, neither retried nor dropped. */
    const deferred = new Set<string>()
    /**
     * Records the check kept only while rows' file names are not read yet (no final answer): neither retried nor
     * dropped, one check counted on each, so a row never read gives each record up at the cap instead of holding it.
     */
    const waiting = new Set<string>()
    let ours: Set<string>
    try {
      // Any library row naming the key holds it: none counts as the file's own.
      // A key storage refuses outright is never retried (released below).
      const retryable = keys.filter(isRetryableDeleteKey)
      const held = await keysHeldByOtherLibraryRows(retryable, () => false)
      // A job's cover copy a job shows again (lib/job-cover/cover-job-refs.ts) is kept too.
      for (const key of await coverKeysNamedByJobs(retryable)) held.add(key)
      ours = new Set(await deletableKeys(retryable.filter((k) => !held.has(k))))
      // A failed delete that checked job links (asset, media): a job made
      // since the failure that links the file keeps it. "retention" and the
      // other paths are retried without asking.
      const guardedLinks = rows
        .filter((r) => GUARDED_BY_NEWER_JOB_LINKS.has(r.source) && r.url && ours.has(r.r2_key))
        .map((r) => ({ key: r.r2_key, url: r.url as string, since: new Date(Date.parse(recordMomentOf(r)) - CLOCK_SKEW_MS) }))
      if (guardedLinks.length > 0) {
        const linked = await urlsLinkedByJobsSince(guardedLinks.map(({ url, since }) => ({ url, since })))
        for (const l of guardedLinks) if (linked.has(l.url)) ours.delete(l.key)
      }
      // A deleted job's file (lib/deleted-job-files.ts): retried only when the
      // delete's own check still finds nothing that uses it, every place asked
      // again (lib/deleted-job-deliverables.ts); a key whose job cannot be told
      // stays. A check that cannot run never stops the pass: those records are
      // left as they are for the next pass (neither retried nor dropped), and
      // the other records go on.
      const jobDeleteRows = rows.filter((r) => r.source === "job-delete" && ours.has(r.r2_key))
      if (jobDeleteRows.length > 0) {
        const files = jobDeleteRows.flatMap((r) => {
          const jobId = r.job_id ?? jobIdOfFamilyKey(r.r2_key)
          if (!jobId) {
            ours.delete(r.r2_key)
            return []
          }
          return [{ key: r.r2_key, jobId }]
        })
        try {
          for (const [key, why] of await deliverablesStillInUse(files)) {
            ours.delete(key)
            if (why === WAITING_ON_UNREAD_NAMES) waiting.add(key)
          }
        } catch (err) {
          for (const f of files) {
            ours.delete(f.key)
            deferred.add(f.key)
          }
          if (err instanceof DeliverableLookupDeferredError) {
            if (!lookupDeferredReported) {
              lookupDeferredReported = true
              console.warn(`[storage-delete] ${err.message}: deleted jobs' files wait for them, the other records are retried`)
            }
          } else if (err instanceof DeliverableLookupUnavailableError) {
            if (!lookupUnavailableReported) {
              lookupUnavailableReported = true
              console.warn(`[storage-delete] ${err.message}: deleted jobs' files wait for it, the other records are retried`)
            }
          } else {
            console.error("[storage-delete] The deleted-job check failed; those files wait for the next pass:", err)
            errors++
          }
        }
      }
    } catch (err) {
      console.error("[storage-delete] Failed-delete retry guard lookup failed:", err)
      errors++
      break
    }

    // Still the object that failed? One written at or after the record (or
    // with no date to prove otherwise) is a new object at a reused key: kept,
    // record dropped. One storage no longer has is already gone.
    const candidates = rows.filter((r) => ours.has(r.r2_key))
    let heads: Array<{ exists: boolean; lastModified?: Date; sizeBytes?: number; metadata?: Record<string, string> }>
    try {
      heads = await Promise.all(candidates.map((r) => headR2Object(r.r2_key)))
    } catch (err) {
      console.error("[storage-delete] Failed-delete retry storage lookup failed:", err)
      errors++
      break
    }
    const alreadyGone: RetryRow[] = []
    const rewritten: RetryRow[] = []
    const toDelete: RetryRow[] = []
    candidates.forEach((r, i) => {
      const head = heads[i]!
      if (!head.exists) alreadyGone.push(r)
      else if (isNewerObject(head.lastModified, recordMomentOf(r))) rewritten.push(r)
      else toDelete.push(r)
    })

    const now = new Date().toISOString()
    const released = [...rows.filter((r) => !ours.has(r.r2_key) && !deferred.has(r.r2_key) && !waiting.has(r.r2_key)), ...rewritten]

    const stillThere = new Set<string>()
    if (toDelete.length > 0) {
      try {
        const result = await batchDeleteFromR2(toDelete.map((r) => r.r2_key))
        for (const k of result.notDeleted) stillThere.add(k)
      } catch (err) {
        console.error("[storage-delete] Failed-delete retry storage call failed:", err)
        errors++
        break
      }
    }
    retried += toDelete.length

    // Count an attempt on each file storage again did not confirm gone.
    let countFailed = false
    for (const r of toDelete.filter((x) => stillThere.has(x.r2_key))) {
      const attempts = (r.attempts ?? 0) + 1
      const giveUp = attempts >= MAX_DELETE_RETRIES
      const { error: updateErr } = await supabase
        .from(TABLE)
        .update({
          attempts,
          last_attempt_at: now,
          last_error: "storage did not confirm the delete",
          ...(giveUp ? { gave_up_at: now } : {}),
        })
        .eq("r2_key", r.r2_key)
        // The row this pass claimed, even when a newer failure was recorded at
        // the key since (a re-record keeps the stamp): every attempt counts.
        .eq("last_attempt_at", claimedAt)
      if (updateErr) {
        console.error(`[storage-delete] Counting a failed-delete retry for ${r.r2_key} failed:`, updateErr.message)
        errors++
        countFailed = true
        break
      }
      failed++
      if (giveUp) {
        gaveUp++
        console.error(`[storage-delete] Giving up on deleting ${r.r2_key} after ${attempts} retries; the file stays in storage and its links stay in place`)
      }
    }
    if (countFailed) break

    // A file kept only while rows' file names are not read yet: one check counted, its record kept for the next
    // pass, given up (left in storage, as any record at the cap) once the cap is reached. Counts only in the log.
    let waited = 0
    let gaveUpWaiting = 0
    for (const r of rows.filter((x) => waiting.has(x.r2_key))) {
      const attempts = (r.attempts ?? 0) + 1
      const giveUp = attempts >= MAX_DELETE_RETRIES
      const { error: updateErr } = await supabase
        .from(TABLE)
        .update({
          attempts,
          last_attempt_at: now,
          last_error: "a row whose file names are not read yet may name it",
          ...(giveUp ? { gave_up_at: now } : {}),
        })
        .eq("r2_key", r.r2_key)
        .eq("last_attempt_at", claimedAt)
      if (updateErr) {
        console.error(`[storage-delete] Counting a check for ${r.r2_key} failed:`, updateErr.message)
        errors++
        countFailed = true
        break
      }
      waited++
      if (giveUp) {
        gaveUp++
        gaveUpWaiting++
      }
    }
    if (waited > 0) {
      console.warn(
        `[storage-delete] ${waited} deleted job file(s) wait for rows whose file names are not read yet: checked again on a later pass` +
          (gaveUpWaiting > 0 ? `; ${gaveUpWaiting} given up after ${MAX_DELETE_RETRIES} checks (they stay in storage)` : ""),
      )
    }
    if (countFailed) break

    // Storage confirmed these gone: clear their links everywhere first, then
    // drop the records. A failed blanking keeps the records, so the next pass
    // deletes again (a no-op) and blanks again.
    const gone = [...alreadyGone, ...toDelete.filter((r) => !stillThere.has(r.r2_key))]
    try {
      const urls = gone.flatMap((r) => (r.url ? [r.url] : []))
      if (urls.length > 0) await blankUrlsInEveryJobOutput(urls)
    } catch (err) {
      console.error("[storage-delete] Blanking the links of retried deletes failed:", err)
      errors++
      break
    }
    deleted += gone.length

    // A deleted job's file whose charge its delete left to whichever path
    // deletes it (lib/deleted-job-file-deferral.ts, `give_back_to`): given back
    // now, for the files THIS pass deleted, at most once — never for one already
    // gone (the removal that deleted it gave it back), an uncounted one, or a
    // record another source wrote since.
    const headOf = new Map(candidates.map((r, i) => [r.r2_key, heads[i]!]))
    const giveBack = new Map<string, number>()
    for (const r of toDelete) {
      if (stillThere.has(r.r2_key) || r.source !== "job-delete" || !r.give_back_to) continue
      const head = headOf.get(r.r2_key)
      const bytes = head && !isUncountedObject(r.r2_key, head.metadata) ? Number(head.sizeBytes ?? 0) : 0
      if (bytes > 0) giveBack.set(r.give_back_to, (giveBack.get(r.give_back_to) ?? 0) + bytes)
    }
    for (const [owner, bytes] of giveBack) {
      try {
        await updateStorageUsage(owner, -bytes)
      } catch (err) {
        console.error(`[ALERT] [storage-delete] giving back a deleted job's file storage failed — owner ${owner}, bytes ${bytes}:`, err instanceof Error ? err.message : err)
      }
    }

    // Drop each finished record — only the failure this pass worked (a newer
    // one recorded at the key meanwhile stays for the next pass).
    let dropFailed = false
    for (const r of [...gone, ...released]) {
      const { error: dropErr } = await supabase.from(TABLE).delete().eq("r2_key", r.r2_key).eq("failed_at", r.failed_at)
      if (dropErr) {
        console.error("[storage-delete] Dropping finished failed-delete records failed:", dropErr.message)
        errors++
        dropFailed = true
        break
      }
    }
    if (dropFailed) break
    releasedCount += released.length

    if (read.length < RETRY_BATCH) break
  }

  if (retried > 0 || releasedCount > 0 || errors > 0) {
    console.log(`[storage-delete] Failed-delete retry: ${retried} retried, ${deleted} deleted, ${failed} failed again (${gaveUp} given up), ${releasedCount} released (another row or a newer job holds the file, or a new object took the key), ${errors} errors`)
  }
  return { retried, deleted, failed, gaveUp, released: releasedCount, errors }
}

/**
 * Runs the pass on boot, then once a day, on every edition. Returns the stop
 * function the server's `onClose` awaits. A no-op without object storage.
 */
export function startStorageDeleteRetry(report: (message: string) => void): () => Promise<void> {
  if (!isStorageConfigured()) return async () => {}
  let stopped = false
  let pending: Promise<void> | undefined
  const tick = () => {
    if (stopped || pending) return
    pending = (async () => {
      try {
        const result = await retryFailedStorageDeletes()
        if (result.errors > 0 || result.gaveUp > 0) {
          report(`Storage delete retry: ${result.errors} error(s), ${result.gaveUp} file(s) given up after ${MAX_DELETE_RETRIES} retries`)
        }
      } catch (err) {
        report(`Storage delete retry failed: ${(err as Error).message}`)
      }
    })().finally(() => { pending = undefined })
  }
  const timer = setInterval(tick, RETRY_INTERVAL_MS)
  timer.unref()
  tick()
  return async () => {
    stopped = true
    clearInterval(timer)
    await pending
  }
}
