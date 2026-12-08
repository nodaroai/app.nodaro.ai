import { supabase } from "../../lib/supabase.js"
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { deleteFromR2, getR2ObjectSize, listObjectsByPrefixWithMeta } from "../../lib/storage.js"
import { resolveTierFrom, tierColumns } from "./tier-columns.js"
import { downgradeToEffectiveFloor, endPaidPlan, fetchLifetimeTopups, readLiveOrClaimedSubscriptions } from "./downgrade-floor.js"
import { isPaygRetentionActive, PAYG_RETENTION_DAYS } from "@nodaro/shared/credits"
/**
 * R2 prefix under which the video-analysis worker writes its transient
 * intermediates (`<prefix>/<jobId>/{source.mp4,window-<k>.mp4,state.json}`).
 * The WRITER now lives in the private `@nodaroai/cloud-plugins` package
 * (in the plugin repo), which this public repo
 * cannot import — so this reaper carries its own copy of the literal.
 *
 * SYNC NOTE: keep this in lockstep with the plugin's `VIDEO_ANALYSIS_TMP_PREFIX`
 * (a matching sync note lives there). They MUST be equal or this cron reaps the
 * wrong prefix and orphaned tmp files accumulate. (A shared constant would
 * couple the plugin to a `@nodaro/shared` release for one folder name.)
 */
export const VIDEO_ANALYSIS_TMP_PREFIX = "video-analysis-tmp"
/**
 * R2 prefix under which the edit-plan (podcast editing) worker writes its
 * transient intermediates (windowed transcript chunks / probe scratch), keyed
 * `<prefix>/<jobId>/…`. Same rationale + SYNC NOTE as VIDEO_ANALYSIS_TMP_PREFIX:
 * the WRITER lives in `@nodaroai/cloud-plugins`; keep this equal to the plugin's
 * copy or the reaper misses these orphans on a double-stall / crash.
 */
export const EDIT_PLAN_TMP_PREFIX = "edit-plan-tmp"
/**
 * R2 prefix under which an editor agent session keeps the frames an agent
 * asked of the person's editor tab (`ee/lib/editor-agent/frames-store.ts`),
 * keyed `<prefix>/<sessionId>/<commandId>/…`. Referenced by nothing in the
 * database; kept a day, then reaped by `sweepEditorFramesTmp`.
 */
export { EDITOR_FRAMES_TMP_PREFIX }
import { updateStorageUsage } from "../../utils/file-validation.js"
import { EDITOR_FRAMES_TMP_PREFIX } from "../lib/editor-agent/keys.js"
import { relayOwnedKeys, deletableKeys } from "../../lib/asset-delete.js"
import { isOwnedObjectKey } from "../../lib/job-policy-outputs.js"
import { reapRecordedObjects, refundClaimedRecordedObjects, serverOutputOf } from "../../lib/job-server-output.js"
import { jobIdOfKeptOriginalKey, keptOriginalKeysOf } from "../../lib/video-original-keys.js"
import { withServerOutput } from "../../lib/job-server-output-column.js"
import { ownedJobOutputFiles, r2KeyFromUrl, type JobOutputFile } from "../../lib/job-output-keys.js"
import { blankUrlsInEveryJobOutput, jobOutputBlankingAvailable, markJobOutputsCleaned } from "../../lib/job-output-references.js"
import { judgeAssetRows, keysHeldByOtherLibraryRows, keysUserMayDelete } from "../../lib/key-ownership.js"
import { deleteKeysRecordingFailures, publicUrlOfKey, type RecordOptions } from "../../lib/storage-delete.js"
import { heldAmong } from "../../lib/legal-hold.js"
import { TIER_STORAGE_LIMITS, TIER_CREDITS, ENDED_SUBSCRIPTION_CREDITS } from "./stripe-config.js"
import { mediaKeptByDeploymentPayer } from "./payer-media-retention.js"
import { invalidateBalanceCache } from "../routes/credits.js"
import { CreditsService } from "./credits.js"

// ============================================================
// Types
// ============================================================

interface CleanupResult {
  readonly filesDeleted: number
  readonly bytesFreed: number
  readonly errors: number
}

interface ExpiryResult {
  readonly usersDowngraded: number
  readonly errors: number
}

interface RenewalResult {
  readonly usersRenewed: number
  readonly errors: number
}

interface WarningResult {
  readonly warnings80: number
  readonly warnings95: number
  readonly warningsFull: number
}

// ============================================================
// Constants
// ============================================================

const BATCH_SIZE = 100
const MEDIA_RETENTION_DAYS = 60
// A former subscriber lands here: the free tier and its storage, with the
// plan's credits ended (ENDED_SUBSCRIPTION_CREDITS, 0) — never the free grant.
// The expiry safety net ends them through `endPaidPlan`; the 60-day reap never
// writes credits.
const FREE_TIER_DEFAULTS = {
  tier: "free",
  subscription_credits: ENDED_SUBSCRIPTION_CREDITS,
  storage_limit_bytes: TIER_STORAGE_LIMITS.free, // 1 GB
} as const

// ============================================================
// Helpers
// ============================================================

/** Re-exported: the url → key rule lives with the job-output walk. */
export { r2KeyFromUrl }

/**
 * What a reaper may delete for a batch of completed jobs (decided 2026-10-08).
 *
 * Each job's files are read off its WHOLE output — nested objects and lists
 * included — by `ownedJobOutputFiles`, the walk the admin app expunge uses,
 * and only the files in the job's own key family are taken (`<prefix>/<jobId>`
 * or `<prefix>/<jobId>-<suffix>`; decided 2026-10-06, migration 474). Owning
 * the row does not vouch for the urls in it: before 474 a client could insert
 * its own job as 'completed' with any output, and a legitimate output echoes
 * its inputs (an upload, a saved reference, a relayed far-end file) at any
 * depth. Those are left to their own job, asset or location row.
 *
 * Then expunge's guard (`keysHeldByOtherLibraryRows`): a file a library row
 * ties to another job, or to no job (a later gallery save of the output), is
 * kept. Phase A1 / the canceled wipe have already cleared this user's own aged
 * rows, so a row still naming the key is a live claim. And the relay rule
 * (`deletableKeys`, below) keeps anything our relay target made.
 *
 * Returns the keys to delete and the files they are (`files`, each with the
 * url that names it). Which urls lose their links is decided only AFTER the
 * delete, from what storage confirms gone (`deletedLinks`). Throws when the
 * library lookup fails; the reaper then stops the batch.
 */
async function reapableJobFiles(
  jobs: ReadonlyArray<{ id: unknown; output_data: unknown; server_output?: unknown }>,
): Promise<{ keys: string[]; files: ReapedFile[]; heldBack: number; libraryKept: number }> {
  const byJob = new Map<string, JobOutputFile[]>()
  let heldBack = 0
  for (const job of jobs) {
    // The job's server-only record too (migration 695): a watermarked Extend's
    // raw clip is named there and nowhere the owner can read.
    const owned = ownedJobOutputFiles(job.id as string, { output: job.output_data, server: job.server_output ?? null })
    // And every object the record holds, whether or not a url names it
    // (decided 2026-11-23): a store that could not tell its record landed, an
    // earlier attempt's original. Its key is in the job's family by
    // construction; isOwnedObjectKey still fences it below.
    const named = new Set(owned.files.map((f) => f.key))
    const recordedOnly = Object.keys(serverOutputOf(job.server_output).stored ?? {})
      .filter((key) => !named.has(key) && isOwnedObjectKey(job.id as string, key))
      .map((key) => ({ key, url: publicUrlOfKey(key) ?? key }))
    byJob.set(job.id as string, [...owned.files, ...recordedOnly])
    heldBack += owned.heldBack
  }
  const ownKeys = [...byJob.values()].flatMap((files) => files.map((f) => f.key))
  const libraryHeld = await keysHeldByOtherLibraryRows(ownKeys, (key, jobId) => isOwnedObjectKey(jobId, key))
  // A relayed job's `output_data` holds the FAR end's url, and under a shared
  // bucket `r2KeyFromUrl` resolves it (see the relay-delete note below).
  const candidates = new Set(await deletableKeys([...new Set(ownKeys.filter((k) => !libraryHeld.has(k)))]))

  const files = [...byJob].flatMap(([jobId, list]) =>
    list.filter((f) => candidates.has(f.key)).map((f) => ({ ...f, jobId })),
  )
  return { keys: [...candidates], files, heldBack, libraryKept: libraryHeld.size }
}

/** The reaped files whose job recorded them as stored (migration 695): the ones a claim gives back. */
function recordedFilesOf(
  jobs: ReadonlyArray<{ id: unknown; server_output?: unknown }>,
  files: readonly ReapedFile[],
): ReapedFile[] {
  const byJob = new Map(jobs.map((j) => [j.id as string, serverOutputOf(j.server_output)]))
  return files.filter((f) => byJob.get(f.jobId)?.stored?.[f.key] !== undefined)
}

/** A file a reaper is about to delete, with the job whose output names it. */
type ReapedFile = JobOutputFile & { readonly jobId: string }

/**
 * How a reaper records the job files storage did not confirm gone (decided
 * 2026-10-08, rounds 11 and 12): each with the url its output names and its
 * job. The batch is still marked cleaned and a later pass retries these; a
 * failed record throws, so the batch stays unmarked instead.
 */
function jobFileRecording(files: readonly ReapedFile[]): RecordOptions {
  const byKey = new Map(files.map((f) => [f.key, f]))
  return {
    urlOf: (key) => byKey.get(key)?.url ?? publicUrlOfKey(key),
    jobIdOf: (key) => byKey.get(key)?.jobId ?? null,
    recordErrors: "throw",
  }
}

/**
 * The urls whose files this run really deleted (review round 10): the batch's
 * files minus every key storage did not confirm gone (`notDeleted` — a failed
 * call, a per-key error, a skipped archived asset). These are the only urls
 * `blankDeletedLinks` clears everywhere and the batch's own update nulls, so
 * no output keeps a link to a deleted file and none loses a link to a file
 * still in storage.
 */
function deletedLinks(files: readonly JobOutputFile[], notDeleted: Iterable<string> | undefined): Set<string> {
  const kept = new Set(notDeleted ?? [])
  return new Set(files.filter((f) => !kept.has(f.key)).map((f) => f.url))
}

/**
 * Clears the links to the files a batch just deleted from EVERY job output
 * that names them (decided 2026-10-08): this batch's, and any other job's
 * whoever owns it (a later job that echoed one as its input, a copy). Only
 * those urls change. Runs BEFORE the batch's jobs are marked `_cleaned`, and
 * throws on a failed call: the reaper then stops without marking them, so the
 * next run walks them again and retries (the R2 delete and the blanking are
 * both idempotent).
 */
async function blankDeletedLinks(deleted: ReadonlySet<string>): Promise<void> {
  if (deleted.size > 0) await blankUrlsInEveryJobOutput([...deleted])
}

/**
 * Whether a reaper may run its job-output pass: migration 495's functions are
 * on this database (staging runs dev code before `main` applies 495). Asked
 * BEFORE anything is deleted — a deleted file whose links could not then be
 * blanked would leave outputs pointing at nothing — so without them the pass
 * deletes nothing and marks nothing; `main`'s own reaper covers the shared
 * database until the promotion. A failed probe is an error, and also skips.
 */
async function jobOutputPassReady(): Promise<{ ready: boolean; failed: boolean }> {
  try {
    if (await jobOutputBlankingAvailable()) return { ready: true, failed: false }
    console.warn("[cleanup] Job-output expiry skipped: migration 495 (blank_job_output_urls) is not on this database yet")
    return { ready: false, failed: false }
  } catch (err) {
    console.error("[cleanup] Job-output expiry skipped: the migration 495 probe failed:", err)
    return { ready: false, failed: true }
  }
}

/** One aged `assets` row a retention reaper reads. */
interface AgedAssetRow {
  readonly id: string
  readonly user_id?: string | null
  readonly r2_key: string | null
  readonly size_bytes: number | null
}

/** What one batch of aged rows came to. */
interface AssetBatchOutcome {
  readonly deleted: number
  readonly errors: number
  /** Bytes that left storage: the charged rows whose objects were deleted. */
  readonly bytesFreed: number
  /** Per user, the charges returned: every charged row whose user let go of it. */
  readonly refunds: ReadonlyMap<string, number>
  /** Rows nobody can be shown to own, left holding their keys. */
  readonly keptWithKey: number
  /** The batch's rows could not all be settled: stop this run here. */
  readonly stop: boolean
}

/**
 * WHOSE FILE (decided 2026-10-06; the allow proof 2026-10-15), and what
 * becomes of a row whose object is KEPT (MEDIUM 3 of the 2026-10-15 review).
 *
 * A row says where a file is, not whose it is: before 480 a browser could
 * insert an `assets` row or write a location naming ANY key, and API paths
 * recorded urls their callers named. So each aged row is judged
 * (`judgeAssetRows`) and its object deleted on its user's behalf only when the
 * platform recorded them as its maker and no other user claims it. Then:
 *   - object deleted (or the relay target's, invariant 10a): the row loses its
 *     key;
 *   - object kept because another user claims it: that claim keeps the object
 *     and a pointer to it, so this row lets go of the key;
 *   - object kept because nobody can be shown to own it: the row KEEPS its
 *     key — it may be the object's only record, and nulling it would orphan
 *     the object where nothing could ever show or delete it. Counted, so the
 *     run's log puts it in front of an operator.
 * Every row that lets go of its key and was a charge (`refundable`: the user's
 * own origin row) is refunded, whether or not the object went — a user whose
 * upload outlives the reap only because another library holds it stops paying
 * for it. Not a relay-owned object's row: the passthrough never charged it.
 *
 * Throws when the ownership lookup or the failure record fails (the reapers
 * then stop the batch). `stop` reports a failed row update.
 */
async function reapAssetBatch(
  assets: readonly AgedAssetRow[],
  ownerFallback: string | undefined,
  where: string,
): Promise<AssetBatchOutcome> {
  const rows = assets.filter((a) => !!a.r2_key)
  const verdicts = await judgeAssetRows(
    rows.map((a) => ({ id: a.id, user_id: a.user_id ?? ownerFallback ?? "", r2_key: a.r2_key })),
  )
  const verdictOf = (a: AgedAssetRow) => verdicts.get(String(a.id))
  // A row held as evidence of a complaint (migration 582) is left as it is,
  // whatever its verdict: its object is not deleted, and its key stays on the
  // row (the row's trigger would refuse the loss anyway, and a refused update
  // would stop the whole batch). Asked once for the batch, before anything is
  // deleted; a hold that cannot be read throws, and the batch stops.
  const heldKeys = await heldAmong(rows.map((a) => a.r2_key as string))
  const isHeld = (a: AgedAssetRow) => !!a.r2_key && heldKeys.has(a.r2_key)
  const deletable = rows.filter((a) => verdictOf(a)?.deleteObject && !isHeld(a)).map((a) => a.r2_key as string)
  const relayKept = await relayOwnedKeys(deletable)
  // A row naming a kept original (a job that completed on its original when
  // its preview could not be made): that object's bytes are its job's
  // record's, so it is claimed off the record, deleted only once the claim
  // ran, and given back by the claim — never by the row's size as well
  // (decided 2026-11-23). A row whose claim did not run keeps its key.
  const originals = deletable.filter((k) => !relayKept.has(k) && jobIdOfKeptOriginalKey(k) !== undefined)
  // And the original kept beside a preview this batch deletes (as a library
  // delete takes it): still in storage and named by no other library row.
  const besidePreviews = await originalsBesidePreviews(deletable.filter((k) => !relayKept.has(k) && !originals.includes(k)), new Set(rows.map((a) => String(a.id))))
  // Every one is deleted once its claim ran, claimed or not — a row whose job
  // is gone claims nothing, and its object must not outlive the row — and
  // only the claim is given back (decided 2026-11-23).
  const originalReap = await reapRecordedObjects(
    [...originals, ...besidePreviews].map((key) => ({ jobId: jobIdOfKeptOriginalKey(key)!, key })),
    "retention",
    { deleteUnclaimed: true },
  )
  const originalKept = new Set(originals.filter((k) => originalReap.failedJobIds.has(jobIdOfKeptOriginalKey(k)!) || originalReap.keptKeys.has(k)))
  const isOriginalRow = (a: AgedAssetRow) => originals.includes(a.r2_key as string)
  // What storage did not delete is recorded for a later retry (decided
  // 2026-10-08), BEFORE the rows lose their keys: if the record fails, the
  // rows stay keyed and the next run deletes them again.
  const batch = await deleteKeysRecordingFailures(
    deletable.filter((k) => !relayKept.has(k) && !originals.includes(k)),
    "retention",
    { recordErrors: "throw" },
  )

  const letGo = rows.filter((a) => {
    const v = verdictOf(a)
    return (v?.deleteObject || v?.claimedByOthers) && !isHeld(a) && !originalKept.has(a.r2_key as string)
  })
  const keptWithKey = rows.length - letGo.length
  if (letGo.length > 0) {
    // Check the error: a row left keyed is read again by the next run, and
    // its object may already be gone. Stop instead of carrying on.
    const { error } = await supabase
      .from("assets")
      .update({ r2_key: null, r2_url: null })
      .in("id", letGo.map((a) => a.id))
    if (error) {
      console.error(`[cleanup] ${where}: failed to clear reaped rows' keys:`, error.message)
      return { deleted: batch.deleted, errors: batch.errors + 1, bytesFreed: 0, refunds: new Map(), keptWithKey, stop: true }
    }
  }

  let bytesFreed = 0
  const refunds = new Map<string, number>()
  for (const a of letGo) {
    const v = verdictOf(a)
    // A kept original's row: its claim gave its bytes back above.
    if (!v?.refundable || relayKept.has(a.r2_key as string) || isOriginalRow(a)) continue
    const size = Number(a.size_bytes ?? 0)
    if (!(size > 0)) continue
    if (v.deleteObject) bytesFreed += size
    const user = a.user_id ?? ownerFallback
    if (user) refunds.set(user, (refunds.get(user) ?? 0) + size)
  }
  const heldRows = rows.filter(isHeld).length
  if (heldRows > 0) console.warn(`[cleanup] ${where}: ${heldRows} row(s) held as evidence of a complaint keep their keys and objects`)
  if (keptWithKey > heldRows) {
    console.warn(`[cleanup] ${where}: ${keptWithKey - heldRows} row(s) name an object nobody can be shown to own; the rows keep their keys and the objects stay`)
  }
  return { deleted: batch.deleted + originalReap.deleted, errors: batch.errors + originalReap.errors, bytesFreed: bytesFreed + originalReap.refunded, refunds, keptWithKey, stop: false }
}

/**
 * The kept originals beside `previewKeys` (`videos/<id>-master.<ext>` next to
 * `videos/<id>.mp4`) that are still in storage and that no library row other
 * than this batch's names. Throws when the library lookup fails (the batch
 * then stops, as for any ownership lookup).
 */
async function originalsBesidePreviews(previewKeys: readonly string[], batchRowIds: ReadonlySet<string>): Promise<string[]> {
  const candidates = previewKeys.flatMap((k) => keptOriginalKeysOf(k))
  if (candidates.length === 0) return []
  const sizeOf = async (k: string): Promise<number> => {
    try {
      return Number(await getR2ObjectSize(k)) || 0
    } catch {
      return 0
    }
  }
  const present = (await Promise.all(candidates.map(async (k) => [k, await sizeOf(k)] as const)))
    .filter(([, size]) => size > 0)
    .map(([k]) => k)
  if (present.length === 0) return []
  const { data, error } = await supabase.from("assets").select("id, r2_key").in("r2_key", present)
  if (error) throw new Error(`[cleanup] library lookup of kept originals failed: ${error.message}`)
  const named = new Set(((data ?? []) as Array<{ id: unknown; r2_key: unknown }>).filter((r) => !batchRowIds.has(String(r.id))).map((r) => String(r.r2_key)))
  return present.filter((k) => !named.has(k))
}

/** A user's location keys minus every object they cannot be shown to own
 *  alone. Throws on a failed lookup (see `reapAssetBatch`). */
async function ownLocationKeys(userId: string, keys: string[]): Promise<{ keys: string[]; kept: number }> {
  if (keys.length === 0) return { keys, kept: 0 }
  const deletable = await keysUserMayDelete(userId, keys)
  const own = keys.filter((k) => deletable.has(k))
  return { keys: own, kept: keys.length - own.length }
}

/**
 * Collect every R2 key referenced by the user's active locations.
 *
 * Scans `locations.source_image_url`, the 6 JSONB asset columns (time_of_day,
 * weather, seasons, angles, lighting, atmosphere_motions), and
 * `reference_photos`. Soft-deleted rows (`deleted_at IS NOT NULL`) are skipped
 * — restore would otherwise fail with broken URLs after cleanup runs.
 *
 * URLs that don't match the configured R2 public URL (e.g. external CDNs the
 * user pasted in) are filtered out — `r2KeyFromUrl` returns null for those.
 */
async function collectLocationR2Keys(userId: string, cutoff?: string): Promise<string[]> {
  let query = supabase
    .from("locations")
    .select(
      "source_image_url, time_of_day, weather, seasons, angles, lighting, atmosphere_motions, reference_photos",
    )
    .eq("user_id", userId)
    .is("deleted_at", null)
  // The free-user reaper passes the 60-day retention cutoff so ONLY media past the
  // grace is collected. Without it, an active free user's brand-new Location Studio
  // media was deleted on the very next nightly run (the assets/jobs phases already
  // apply this cutoff — the location phase was the lone outlier, deleting in-use
  // media with zero grace). The canceled-user reaper omits the cutoff (full wipe —
  // its 60-day post-cancellation grace has already expired).
  if (cutoff) query = query.lt("created_at", cutoff)
  const { data } = await query.limit(1000)

  const keys: string[] = []
  const JSONB_COLUMNS = [
    "time_of_day",
    "weather",
    "seasons",
    "angles",
    "lighting",
    "atmosphere_motions",
  ] as const

  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.source_image_url === "string") {
      const key = r2KeyFromUrl(row.source_image_url)
      if (key) keys.push(key)
    }
    for (const col of JSONB_COLUMNS) {
      const items = row[col]
      if (!Array.isArray(items)) continue
      for (const item of items) {
        const url = (item as { url?: unknown } | null)?.url
        if (typeof url !== "string") continue
        const key = r2KeyFromUrl(url)
        if (key) keys.push(key)
      }
    }
    const refPhotos = row.reference_photos
    if (Array.isArray(refPhotos)) {
      for (const photo of refPhotos) {
        const url = (photo as { url?: unknown } | null)?.url
        if (typeof url !== "string") continue
        const key = r2KeyFromUrl(url)
        if (key) keys.push(key)
      }
    }
  }
  return keys
}

/**
 * THE RELAY DELETE RULE, for the reapers (spec 2026-09-04-sai-local-development
 * §9.3, D18, invariants 9 and 10a).
 *
 * These crons are the ONLY delete paths in the codebase that were not
 * conventionally reachable on a relaying instance — and "conventionally" is not
 * a guarantee: relaying is gated on `isNodaroConnected()` alone
 * (providers/nodaro/run-on-cloud.ts) with no edition test, and
 * `R2_SHARED_WITH_RELAY_TARGET` is an independent env var, so
 * `EDITION=cloud` + a connection + a shared bucket is a configurable state and
 * `startCleanupCron()` runs behind `hasCredits()` in exactly that state. In it,
 * a free-tier user's relayed asset older than 60 days had its FAR-END object
 * batch-deleted and `storage_used_bytes` walked DOWN by bytes the passthrough
 * never charged (uploadToR2 returns above trackStorage) — the mirror image of
 * the ratchet workers/shared.ts guards against, landing on migration 022's
 * GREATEST(0,…) floor.
 *
 * So every harvested key set here goes through the shared predicate, which is
 * inert without a relay target (it issues no query at all) and answers from
 * `assets.relay_job_id` plus the key stem otherwise. The near end's row lets go
 * of a relay-owned object's key (the far end's rows keep pointing at it), but
 * the BYTES and the QUOTA do not move. (The loops page by id, so a row that
 * keeps its key — `reapAssetBatch` — never re-selects the same page.)
 */

// ============================================================
// A) Clean up media for Free-tier users (>60 days old)
// ============================================================

export async function cleanupFreeUserMedia(): Promise<CleanupResult> {
  // Under a deployment payer every user is stored free while the payer holds
  // the plan: this sweep keeps everyone's media, whatever the payer's own plan
  // (decided 2026-11-08, payer-media-retention.ts). Asked before any user is read.
  if (await mediaKeptByDeploymentPayer("free-user media cleanup")) return { filesDeleted: 0, bytesFreed: 0, errors: 0 }

  let filesDeleted = 0
  let bytesFreed = 0
  let errors = 0
  let keysHeldBack = 0
  let keysNotOwned = 0
  let keysLibraryKept = 0

  const cutoffDate = new Date()
  cutoffDate.setDate(cutoffDate.getDate() - MEDIA_RETENTION_DAYS)
  const cutoff = cutoffDate.toISOString()

  // Step 1: Get free-tier user IDs
  const { data: freeUsers, error: usersError } = await supabase
    .from("profiles")
    .select("id, lifetime_topup_credits, last_topup_at")
    .or("tier.eq.free,tier.is.null")
    // Exclude users canceled within the last MEDIA_RETENTION_DAYS. handleSubscriptionCanceled
    // downgrades to tier='free' IMMEDIATELY, so without this a just-canceled long-term
    // subscriber's >60-day-old media would be reaped on the very next nightly run —
    // overriding the intended 60-day post-cancellation grace (which cleanupCanceledUserMedia
    // cannot grant: its `tier != 'free'` filter never matches the now-free canceled user).
    // Once the grace expires (subscription_ended_at < cutoff) the user re-enters this reaper.
    .or(`subscription_ended_at.is.null,subscription_ended_at.lt.${cutoff}`)
    .limit(1000)

  if (usersError || !freeUsers || freeUsers.length === 0) {
    if (usersError) console.error("[cleanup] Failed to query free users:", usersError.message)
    return { filesDeleted: 0, bytesFreed: 0, errors: usersError ? 1 : 0 }
  }

  // payg retention window (design §4.6): a stored-free user with net lifetime
  // top-ups > 0 whose PURCHASE or SPEND activity falls inside the 90-day
  // window is exempt from this reaper. Spend comes from usage_logs (never
  // last_daily_reset — read-only balance polls bump that), batched in ONE
  // query for the whole payg subset of the page.
  const now = new Date()
  const paygCandidates = freeUsers.filter(
    (u) => ((u.lifetime_topup_credits as number) ?? 0) > 0
  )
  let activeSpenderIds = new Set<string>()
  if (paygCandidates.length > 0) {
    const spendCutoff = new Date(
      now.getTime() - PAYG_RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString()
    const { data: recentSpend } = await supabase
      .from("usage_logs")
      .select("user_id")
      .in("user_id", paygCandidates.map((u) => u.id))
      .gte("created_at", spendCutoff)
      .limit(10000)
    activeSpenderIds = new Set((recentSpend ?? []).map((r) => r.user_id as string))
  }

  const freeUserIds = freeUsers
    .filter(
      (u) =>
        !isPaygRetentionActive(
          {
            lifetimeTopupCredits: ((u.lifetime_topup_credits as number) ?? 0),
            lastTopupAt: (u.last_topup_at as string | null) ?? null,
            lastSpendAt: activeSpenderIds.has(u.id) ? now : null,
          },
          now
        )
    )
    .map((u) => u.id)

  if (freeUserIds.length === 0) {
    return { filesDeleted: 0, bytesFreed: 0, errors: 0 }
  }

  // --- Phase A1: Clean assets table (batch R2 deletes) ---
  // Paged by id: a row whose object is kept keeps its key (`reapAssetBatch`)
  // and still matches the read, so the next page starts after this one.
  let afterId: string | null = null
  for (;;) {
    const base = supabase
      .from("assets")
      .select("id, user_id, r2_key, size_bytes")
      .in("user_id", freeUserIds)
      .not("r2_key", "is", null)
      .lt("created_at", cutoff)
    const { data: assets, error } = await (afterId === null ? base : base.gt("id", afterId))
      .order("id")
      .limit(BATCH_SIZE)

    if (error) {
      console.error("[cleanup] Failed to query free user assets:", error.message)
      errors++
      break
    }
    if (!assets || assets.length === 0) break

    // Whose file, and what becomes of each row (`reapAssetBatch`) — minus
    // anything our relay target created (see the relay-delete note above).
    let outcome: AssetBatchOutcome
    try {
      outcome = await reapAssetBatch(assets as AgedAssetRow[], undefined, "free-user assets")
    } catch (err) {
      console.error("[cleanup] Free-user asset ownership lookup, delete or failure record failed:", err)
      errors++
      break
    }
    filesDeleted += outcome.deleted
    errors += outcome.errors
    keysNotOwned += outcome.keptWithKey
    bytesFreed += outcome.bytesFreed
    // One storage update per user for the batch.
    for (const [uid, bytes] of outcome.refunds) {
      await updateStorageUsage(uid, -bytes).catch(() => {})
    }
    if (outcome.stop) break

    if (assets.length < BATCH_SIZE) break
    afterId = String(assets[assets.length - 1]!.id)
  }

  // --- Phase A2: Clean job output files (batch R2 deletes) ---
  const jobPass = await jobOutputPassReady()
  if (jobPass.failed) errors++
  let hasMoreJobs = jobPass.ready
  while (hasMoreJobs) {
    // The job's server-only store record too (695).
    const { data: jobRows, error } = await withServerOutput("id, user_id, output_data", (cols) => supabase
      .from("jobs")
      .select(cols)
      .in("user_id", freeUserIds)
      .eq("status", "completed")
      .not("output_data", "is", null)
      .lt("created_at", cutoff)
      // Exclude jobs we've already marked _cleaned. Without this filter the
      // marker key is added to output_data but the row still matches the
      // other predicates, so the same BATCH_SIZE rows return forever and
      // the loop never terminates (jobs.length stays at BATCH_SIZE).
      .is("output_data->>_cleaned", null)
      .limit(BATCH_SIZE))
    const jobs = jobRows as unknown as Array<{ id: string; user_id: string; output_data: unknown; server_output?: unknown }> | null

    if (error) {
      console.error("[cleanup] Failed to query free user jobs:", error.message)
      errors++
      break
    }

    if (!jobs || jobs.length === 0) {
      hasMoreJobs = false
      break
    }

    // Defensive belt-and-suspenders: if every row in the batch is somehow
    // already _cleaned (e.g. Postgrest version doesn't apply the JSONB
    // filter as expected), break instead of looping forever.
    const jobsToClean = jobs.filter(job => {
      const o = job.output_data as Record<string, unknown> | null
      return o != null && !o._cleaned
    })
    if (jobsToClean.length === 0) {
      hasMoreJobs = false
      break
    }

    // The files each job owns, read off its whole output (`reapableJobFiles`).
    let reap: Awaited<ReturnType<typeof reapableJobFiles>>
    try {
      reap = await reapableJobFiles(jobsToClean)
    } catch (err) {
      console.error("[cleanup] Free-user job-output library lookup failed:", err)
      errors++
      break
    }
    keysHeldBack += reap.heldBack
    keysLibraryKept += reap.libraryKept

    // Delete, recording what storage did not delete for a later retry, then
    // clear the deleted files' links from every job output that names them
    // (`blankDeletedLinks`), all before marking this batch. A failed record
    // or blanking leaves the batch unmarked: the next run walks it again.
    let deleted = new Set<string>()
    // Jobs whose recorded objects could not be claimed: left unmarked (their
    // record still holds keys), and this run's pass stops after the batch.
    let failedClaimJobIds: ReadonlySet<string> = new Set()
    try {
      if (reap.keys.length > 0) {
        // A kept video original (or raw clip) was charged its recorded bytes
        // when stored: claimed off its job's record, deleted only once the
        // claim ran, and given back once, whichever other path deletes the
        // same object (`reapRecordedObjects`). The rest in one batch.
        const recorded = recordedFilesOf(jobsToClean, reap.files)
        const recordedKeys = new Set(recorded.map((f) => f.key))
        const recordedReap = await refundClaimedRecordedObjects(recorded, new Set(reap.keys))
        failedClaimJobIds = recordedReap.failedJobIds
        const plain = reap.keys.filter((k) => !recordedKeys.has(k))
        const batchResult = plain.length > 0
          ? await deleteKeysRecordingFailures(plain, "retention", jobFileRecording(reap.files))
          : { deleted: 0, errors: 0, notDeleted: [] as string[] }
        filesDeleted += batchResult.deleted + recordedReap.deleted
        errors += batchResult.errors + recordedReap.errors
        const notDeleted = [...(batchResult.notDeleted ?? []), ...recorded.filter((f) => !recordedReap.deletedKeys.has(f.key)).map((f) => f.key)]
        deleted = deletedLinks(reap.files, notDeleted)
      }
      await blankDeletedLinks(deleted)
    } catch (err) {
      console.error("[cleanup] Free-user job-output delete, failure record or link blanking failed:", err)
      errors++
      break
    }

    // Mark the batch in the database, from each row's CURRENT output with the
    // deleted links nulled (`markJobOutputsCleaned`): an output written from
    // this read would put back a link another path blanked since.
    try {
      const ids = jobsToClean.map((job) => job.id as string).filter((id) => !failedClaimJobIds.has(id))
      const marked = ids.length > 0 ? await markJobOutputsCleaned(ids, deleted) : 0
      // A row left unmarked would be selected again: stop rather than spin.
      if (marked < ids.length) {
        console.warn(`[cleanup] ${ids.length - marked} free-user job output(s) were not marked cleaned; stopping this run's job-output pass`)
        break
      }
      if (failedClaimJobIds.size > 0) {
        console.warn(`[cleanup] ${failedClaimJobIds.size} free-user job(s) keep recorded objects whose claim failed; they stay unmarked for the next run`)
        break
      }
    } catch (err) {
      console.error("[cleanup] Marking free-user job outputs cleaned failed:", err)
      errors++
      break
    }

    if (jobs.length < BATCH_SIZE) hasMoreJobs = false
  }

  // --- Phase A3: Locations table — sweep R2 keys for every free user ---
  // The locations table holds 6 JSONB asset columns + source_image_url +
  // reference_photos, NONE of which appear in `assets` or `jobs.output_data`.
  // Without this pass, every location asset uploaded by a free-tier user
  // would orphan its R2 object forever. Soft-deleted rows are skipped by
  // collectLocationR2Keys so /restore still works after cleanup runs.
  // Pass `cutoff` so ONLY locations past the 60-day retention grace are reaped —
  // matching Phase A1/A2 and protecting active free users' in-use media.
  for (const userId of freeUserIds) {
    // Whose file first (a location's urls are the user's to write), then the
    // same relay fence the interactive twin (routes/locations.ts) runs.
    let owned: { keys: string[]; kept: number }
    try {
      owned = await ownLocationKeys(userId, await collectLocationR2Keys(userId, cutoff))
    } catch (err) {
      console.error(`[cleanup] Location ownership lookup failed for ${userId}:`, err)
      errors++
      continue
    }
    keysNotOwned += owned.kept
    const locationKeys = await deletableKeys(owned.keys)
    if (locationKeys.length === 0) continue
    // What storage did not delete is recorded for a later retry (decided
    // 2026-10-08); a failed record is logged (the next run sweeps again).
    const batchResult = await deleteKeysRecordingFailures(locationKeys, "retention")
    filesDeleted += batchResult.deleted
    errors += batchResult.errors
  }

  console.log(`[cleanup] Deleted ${filesDeleted} files for free users (${bytesFreed} bytes freed, ${errors} errors, ${keysHeldBack} job-output keys outside their job's family kept, ${keysLibraryKept} job-output keys a library row still holds kept, ${keysNotOwned} keys not provably the user's alone kept)`)
  return { filesDeleted, bytesFreed, errors }
}

// ============================================================
// B) Clean up media for canceled users (60 days after subscription ended)
// ============================================================

export async function cleanupCanceledUserMedia(): Promise<CleanupResult> {
  // Same rule as the free-user sweep (payer-media-retention.ts): under a
  // deployment payer no user's media is wiped, and nobody is reset to the free
  // defaults here, whatever their own or the payer's subscription says.
  if (await mediaKeptByDeploymentPayer("canceled-user media cleanup")) return { filesDeleted: 0, bytesFreed: 0, errors: 0 }

  let filesDeleted = 0
  let bytesFreed = 0
  let errors = 0
  let keysHeldBack = 0
  let keysNotOwned = 0
  let keysLibraryKept = 0

  const cutoffDate = new Date()
  cutoffDate.setDate(cutoffDate.getDate() - MEDIA_RETENTION_DAYS)
  const cutoff = cutoffDate.toISOString()

  // Who this reaches: profiles whose subscription ended more than 60 days ago
  // and whose tier is NOT free. The webhook and the expiry net set tier free
  // in the same write that stamps subscription_ended_at, so an ordinary former
  // subscriber never matches here (its media falls to the free-media reaper).
  // A row matches only after something put the account back on a paid tier
  // without clearing the stamp — an admin tier change, the admin
  // subscription-health sync, a plan change — and one with a live
  // subscription is skipped below.
  const { data: users, error: usersError } = await supabase
    .from("profiles")
    .select("id, tier, subscription_tier")
    .not("subscription_ended_at", "is", null)
    .lt("subscription_ended_at", cutoff)
    .neq("tier", "free")
    .limit(50)

  if (usersError) {
    console.error("[cleanup] Failed to query expired users:", usersError.message)
    return { filesDeleted: 0, bytesFreed: 0, errors: 1 }
  }

  if (!users || users.length === 0) {
    return { filesDeleted: 0, bytesFreed: 0, errors: 0 }
  }

  // SAFETY (irreversible-data-loss guard): never reap media for a user who
  // currently has an ACTIVE subscription. `subscription_ended_at` can be left
  // stale by reactivation paths (handleSubscriptionUpdated / change-plan), and
  // this reaper's `tier != 'free'` filter then matches a paying customer. Re-
  // verify against live subscription status; skip + self-heal the stale marker
  // rather than delete a paying customer's entire media library.
  const candidateIds = users.map((u) => u.id)
  // A subscription claimed but not yet given its live status counts too.
  const { data: activeSubs, error: activeSubsError } = await readLiveOrClaimedSubscriptions("user_id", (q) => q.in("user_id", candidateIds))
  // A failed read cannot tell a paying customer from a former one: skip the
  // whole batch (it would demote accounts and delete their media) and let the
  // next run retry.
  if (activeSubsError) {
    console.error("[cleanup] Failed to read live subscriptions for the canceled-user reap:", activeSubsError.message)
    return { filesDeleted: 0, bytesFreed: 0, errors: 1 }
  }
  const activeUserIds = new Set((activeSubs ?? []).map((s) => (s as { user_id: string }).user_id))
  if (activeUserIds.size > 0) {
    // Clear the stale cancellation marker so they stop matching on the next run.
    await supabase
      .from("profiles")
      .update({ subscription_ended_at: null })
      .in("id", [...activeUserIds])
  }

  // payg-landing split: a canceled user with net lifetime top-ups > 0 keeps
  // their media (the free-media reaper's retention window governs it from
  // here) and gets the 10 GB floor instead of the full wipe (design §4.5/4.6).
  const lifetimes = await fetchLifetimeTopups(users.map((u) => u.id))

  // Migration 495's functions first (`jobOutputPassReady`): without them no
  // user's job outputs are deleted, and no user is downgraded this run.
  const jobPass = await jobOutputPassReady()
  if (jobPass.failed) errors++

  for (const user of users) {
    if (activeUserIds.has(user.id)) continue // active subscriber — never reap

    // No credit write here or in the full downgrade below. The stamp this
    // reap selects on is set only by the cancel webhook and the expiry net,
    // each in the same update that ended the plan's credits; whatever the
    // account holds now came after that (a paid tier set again, a welcome
    // offer claimed, an admin gift) and is not this reap's to end. The reap
    // changes tier and storage, and deletes media.
    if ((lifetimes.get(user.id) ?? 0) > 0) {
      const { error: floorErr } = await downgradeToEffectiveFloor(user.id, resolveTierFrom(user))
      if (floorErr) {
        console.error("[cleanup] payg floor downgrade failed:", user.id, floorErr.message)
        errors++
      } else {
        console.log(`[cleanup] Canceled user ${user.id} landed on payg floor — media kept`)
      }
      continue
    }

    let userFilesDeleted = 0
    let userBytesFreed = 0
    // Set when whose-file could not be answered: this user's wipe is then
    // incomplete, so the downgrade below waits for the next run.
    let ownershipFailed = false

    // Delete all user's R2 assets (batch), paged by id: a row whose object is
    // kept keeps its key (`reapAssetBatch`) and still matches the read.
    let afterId: string | null = null
    for (;;) {
      const base = supabase
        .from("assets")
        .select("id, r2_key, size_bytes")
        .eq("user_id", user.id)
        .not("r2_key", "is", null)
      const { data: assets } = await (afterId === null ? base : base.gt("id", afterId)).order("id").limit(BATCH_SIZE)

      if (!assets || assets.length === 0) break

      // Whose file, and what becomes of each row (`reapAssetBatch`). A failed
      // lookup or failure record leaves the wipe incomplete, so no downgrade.
      // This user's storage_used_bytes is reset to 0 below either way, so of
      // the outcome only the reported figure counts — and it never claims
      // bytes that are still in the bucket.
      let outcome: AssetBatchOutcome
      try {
        outcome = await reapAssetBatch(assets as AgedAssetRow[], user.id, `canceled user ${user.id}`)
      } catch (err) {
        console.error(`[cleanup] Asset ownership lookup, delete or failure record failed for canceled user ${user.id}:`, err)
        errors++
        ownershipFailed = true
        break
      }
      userFilesDeleted += outcome.deleted
      errors += outcome.errors
      keysNotOwned += outcome.keptWithKey
      userBytesFreed += outcome.bytesFreed
      if (outcome.stop) {
        ownershipFailed = true
        break
      }

      if (assets.length < BATCH_SIZE) break
      afterId = String(assets[assets.length - 1]!.id)
    }

    // Delete all user's job output files (batch)
    if (!jobPass.ready) ownershipFailed = true
    let hasMore = jobPass.ready
    while (hasMore) {
      const { data: jobRows } = await withServerOutput("id, output_data", (cols) => supabase
        .from("jobs")
        .select(cols)
        .eq("user_id", user.id)
        .eq("status", "completed")
        .not("output_data", "is", null)
        // Exclude jobs we've already marked _cleaned. Without this filter the
        // marker key is added to output_data but the row still matches the
        // other predicates, so the same BATCH_SIZE rows return forever and
        // the loop never terminates.
        .is("output_data->>_cleaned", null)
        .limit(BATCH_SIZE))
      const jobs = jobRows as unknown as Array<{ id: string; output_data: unknown; server_output?: unknown }> | null

      if (!jobs || jobs.length === 0) {
        hasMore = false
        break
      }

      // Defensive: if every row is somehow already _cleaned, break instead of
      // looping forever (covers the case where the JSONB filter doesn't apply).
      const jobsToClean = jobs.filter(j => {
        const o = j.output_data as Record<string, unknown> | null
        return o && !o._cleaned
      })
      if (jobsToClean.length === 0) {
        hasMore = false
        break
      }

      // The files each job owns, read off its whole output (`reapableJobFiles`).
      let reap: Awaited<ReturnType<typeof reapableJobFiles>>
      try {
        reap = await reapableJobFiles(jobsToClean)
      } catch (err) {
        console.error(`[cleanup] Job-output library lookup failed for canceled user ${user.id}:`, err)
        errors++
        ownershipFailed = true
        break
      }
      keysHeldBack += reap.heldBack
      keysLibraryKept += reap.libraryKept

      // Delete, recording what storage did not delete for a later retry, and
      // clear the deleted files' links everywhere (`blankDeletedLinks`),
      // before marking; a failure leaves the user's wipe incomplete, so no
      // downgrade.
      let deleted = new Set<string>()
      let failedClaimJobIds: ReadonlySet<string> = new Set()
      try {
        if (reap.keys.length > 0) {
          // Recorded objects only once their claim ran (`reapRecordedObjects`), the rest in one batch.
          const recorded = recordedFilesOf(jobsToClean, reap.files)
          const recordedKeys = new Set(recorded.map((f) => f.key))
          const recordedReap = await refundClaimedRecordedObjects(recorded, new Set(reap.keys))
          failedClaimJobIds = recordedReap.failedJobIds
          const plain = reap.keys.filter((k) => !recordedKeys.has(k))
          const batchResult = plain.length > 0
            ? await deleteKeysRecordingFailures(plain, "retention", jobFileRecording(reap.files))
            : { deleted: 0, errors: 0, notDeleted: [] as string[] }
          userFilesDeleted += batchResult.deleted + recordedReap.deleted
          errors += batchResult.errors + recordedReap.errors
          const notDeleted = [...(batchResult.notDeleted ?? []), ...recorded.filter((f) => !recordedReap.deletedKeys.has(f.key)).map((f) => f.key)]
          deleted = deletedLinks(reap.files, notDeleted)
        }
        await blankDeletedLinks(deleted)
      } catch (err) {
        console.error(`[cleanup] Job-output delete, failure record or link blanking failed for canceled user ${user.id}:`, err)
        errors++
        ownershipFailed = true
        break
      }

      // Mark the batch in the database, from each row's current output (see
      // the free-user reaper). A failed mark leaves the wipe incomplete.
      try {
        const ids = jobsToClean.map((job) => job.id as string).filter((id) => !failedClaimJobIds.has(id))
        const marked = ids.length > 0 ? await markJobOutputsCleaned(ids, deleted) : 0
        // A row left unmarked would be selected again: stop rather than spin.
        if (marked < ids.length || failedClaimJobIds.size > 0) {
          console.warn(`[cleanup] job output(s) of canceled user ${user.id} were not all marked cleaned (recorded objects whose claim failed stay unmarked); the wipe finishes next run`)
          ownershipFailed = true
          break
        }
      } catch (err) {
        console.error(`[cleanup] Marking job outputs cleaned failed for canceled user ${user.id}:`, err)
        errors++
        ownershipFailed = true
        break
      }

      if (jobs.length < BATCH_SIZE) hasMore = false
    }

    // Locations sweep — same rationale as Phase A3 in cleanupFreeUserMedia.
    // Soft-deleted rows are skipped by collectLocationR2Keys.
    let ownedLocationKeys: string[] = []
    if (!ownershipFailed) {
      try {
        const owned = await ownLocationKeys(user.id, await collectLocationR2Keys(user.id))
        ownedLocationKeys = owned.keys
        keysNotOwned += owned.kept
      } catch (err) {
        console.error(`[cleanup] Location ownership lookup failed for canceled user ${user.id}:`, err)
        errors++
        ownershipFailed = true
      }
    }
    if (ownershipFailed) {
      // Not downgraded: the user still matches next run, which finishes the wipe.
      filesDeleted += userFilesDeleted
      bytesFreed += userBytesFreed
      continue
    }
    const locationKeys = await deletableKeys(ownedLocationKeys)
    if (locationKeys.length > 0) {
      // What storage did not delete is recorded for a later retry. A failed
      // record leaves the wipe incomplete: no downgrade, so the next run
      // sweeps again.
      let batchResult: Awaited<ReturnType<typeof deleteKeysRecordingFailures>>
      try {
        batchResult = await deleteKeysRecordingFailures(locationKeys, "retention", { recordErrors: "throw" })
      } catch (err) {
        console.error(`[cleanup] Location delete or its failure record failed for canceled user ${user.id}:`, err)
        errors++
        filesDeleted += userFilesDeleted
        bytesFreed += userBytesFreed
        continue
      }
      userFilesDeleted += batchResult.deleted
      errors += batchResult.errors
    }

    // Downgrade user to free tier and reset storage (credits are left alone, above)
    await supabase
      .from("profiles")
      .update({
        ...tierColumns(FREE_TIER_DEFAULTS.tier, resolveTierFrom(user)),
        storage_limit_bytes: FREE_TIER_DEFAULTS.storage_limit_bytes,
        storage_used_bytes: 0,
      })
      .eq("id", user.id)

    filesDeleted += userFilesDeleted
    bytesFreed += userBytesFreed

    console.log(`[cleanup] Cleaned up canceled user ${user.id} -- ${userFilesDeleted} files deleted, downgraded to free`)
  }

  console.log(`[cleanup] Canceled user cleanup: ${filesDeleted} files, ${bytesFreed} bytes freed across ${users.length} users (${errors} errors, ${keysHeldBack} job-output keys outside their job's family kept, ${keysLibraryKept} job-output keys a library row still holds kept, ${keysNotOwned} keys not provably the user's alone kept)`)
  return { filesDeleted, bytesFreed, errors }
}

// ============================================================
// C) Expire subscriptions (safety net for webhook failures)
// ============================================================
//
// The primary downgrade happens in handleSubscriptionCanceled (webhook).
// This cron catches edge cases where the webhook failed or wasn't received.
// It finds "canceled" subscriptions whose paid period has ended and whose
// user profile hasn't been downgraded yet, then downgrades them.

export async function expireSubscriptions(): Promise<ExpiryResult> {
  let usersDowngraded = 0
  let errors = 0

  const now = new Date().toISOString()

  // Find canceled subscriptions whose paid period has ended
  const canceledPastPeriod = (columns: string) =>
    supabase
      .from("subscriptions")
      .select(columns)
      .eq("status", "canceled")
      .lt("current_period_end", now)
      .limit(100)
  let { data: subs, error: subsError } = await canceledPastPeriod("id, user_id, stripe_subscription_id, plan_granted")
  // A database without migration 650's grant marker yet: every row there was
  // granted when it was created, so the rows are read without it.
  if (isMissingColumnError(subsError)) {
    ;({ data: subs, error: subsError } = await canceledPastPeriod("id, user_id, stripe_subscription_id"))
  }

  if (subsError) {
    console.error("[cleanup] Failed to query expired subscriptions:", subsError.message)
    return { usersDowngraded: 0, errors: 1 }
  }

  if (!subs || subs.length === 0) {
    return { usersDowngraded: 0, errors: 0 }
  }

  const rows = subs as unknown as Array<{ id: string; user_id: string; plan_granted?: boolean | null }>

  try {
    // A subscription that ended before it was ever paid granted nothing, so it
    // downgrades nobody (an account's own tier, an admin-set one included, is
    // not its to take). It is still marked expired below, like the rest.
    const userIds = [...new Set(rows.filter(s => s.plan_granted !== false).map(s => s.user_id))]

    // Batch: fetch all affected profiles in one query. A failed read ends
    // nothing and marks nothing expired: the next hourly run retries.
    const { data: profiles, error: profilesError } = userIds.length > 0
      ? await supabase
        .from("profiles")
        .select("id, tier")
        .in("id", userIds)
      : { data: [] as Array<{ id: string; tier: string | null }>, error: null }
    if (profilesError) {
      console.error("[cleanup] Expiry net: reading the profiles failed, retrying next run:", profilesError.message)
      return { usersDowngraded: 0, errors: 1 }
    }

    // SAFETY (billing-data guard): the subscriptions table permits multiple rows
    // per user (the partial unique index only forbids two status='active' rows —
    // migration 024), so a stale 'canceled' row and a live 'active' row coexist
    // after a cancel→re-subscribe. The candidate rows above are matched purely on
    // the STALE canceled row's expired period; re-verify against LIVE subscription
    // status and never downgrade a user who currently has an active/trialing/
    // past_due subscription. Mirrors the live-sub re-check in
    // cleanupCanceledUserMedia. Without this, a paying re-subscriber is silently
    // reset to free tier / no plan credits / 1GB on the next hourly run.
    // A failed read cannot tell a re-subscriber from a former subscriber:
    // end nothing, mark nothing expired, and let the next hourly run retry.
    // A subscription claimed but not yet given its live status counts too.
    const { data: activeSubs, error: activeSubsError } = await readLiveOrClaimedSubscriptions("user_id", (q) => q.in("user_id", userIds))
    if (activeSubsError) {
      console.error("[cleanup] Expiry net: reading the live subscriptions failed, retrying next run:", activeSubsError.message)
      return { usersDowngraded: 0, errors: 1 }
    }
    const activeUserIds = new Set((activeSubs ?? []).map(s => (s as { user_id: string }).user_id))

    // Find users still on paid tiers (webhook may have already downgraded some)
    // AND who do NOT currently hold a live subscription (re-subscribers).
    const toDowngrade = (profiles ?? [])
      .filter(p => p.tier !== "free" && !activeUserIds.has(p.id))
      .map(p => p.id)
    // One account at a time (`endPaidPlan`): the free tier with its storage
    // floor (payg-landing users, net lifetime top-ups > 0, keep the 10 GB
    // floor — design §4.5), the plan's credits ended, and a ledger line of
    // exactly what was removed. An account the webhook already ended (on the
    // free tier) is left alone; one whose read or write fails is counted as an
    // error and picked up again next hour (its row is not marked expired).
    const failedUserIds = new Set<string>()
    for (const id of toDowngrade) {
      try {
        const ended = await endPaidPlan(id, { subscription_ended_at: now })
        if (ended.status !== "ended") continue
        usersDowngraded++
        invalidateBalanceCache(id)
        if (ended.removed > 0) {
          await CreditsService.logTransaction({
            userId: id,
            amount: -ended.removed,
            creditType: "subscription",
            source: "expiry",
            description: "Subscription ended: downgraded to free tier (plan credits ended)",
            balanceAfter: FREE_TIER_DEFAULTS.subscription_credits,
          })
        }
      } catch (err) {
        console.error("[cleanup] Failed to end the plan of", id, err)
        failedUserIds.add(id)
        errors++
      }
    }

    // Batch: mark all subscriptions as expired. Check the error — 'expired'
    // must be permitted by the subscriptions_status_check constraint
    // (migration 180); a rejected UPDATE here previously failed silently and
    // left rows re-matching every hour.
    const subIds = rows.filter(s => !failedUserIds.has(s.user_id)).map(s => s.id)
    const { error: expireErr } = subIds.length === 0
      ? { error: null }
      : await supabase
        .from("subscriptions")
        .update({ status: "expired", updated_at: now })
        .in("id", subIds)
    if (expireErr) {
      console.error("[cleanup] Failed to mark subscriptions expired:", expireErr.message)
    }
  } catch (err) {
    console.error(`[cleanup] Failed to expire subscriptions batch:`, err)
    errors++
  }

  if (usersDowngraded > 0) {
    console.log(`[cleanup] Expired ${usersDowngraded} subscriptions, users downgraded to free (${errors} errors)`)
  }
  return { usersDowngraded, errors }
}

// ============================================================
// D) Renew subscription credits (safety net for webhook failures)
// ============================================================
//
// The primary renewal happens in handleSubscriptionUpdated (webhook).
// This cron catches cases where the webhook was missed or delayed.
// It finds active subscriptions whose billing period has ended and
// whose credits haven't been reset since the period started.

export async function renewSubscriptionCredits(): Promise<RenewalResult> {
  let usersRenewed = 0
  let errors = 0

  const now = new Date().toISOString()

  // Find active subscriptions whose billing period has ended
  const activePastPeriod = (columns: string) =>
    supabase
      .from("subscriptions")
      .select(columns)
      .eq("status", "active")
      .lt("current_period_end", now)
      .limit(100)
  let { data: found, error: subsError } = await activePastPeriod("id, user_id, tier, current_period_end, plan_granted, renewal_credits_held")
  // A database without migration 650's grant marker yet: every row there was
  // granted when it was created, so the rows are read without it.
  if (isMissingColumnError(subsError)) {
    ;({ data: found, error: subsError } = await activePastPeriod("id, user_id, tier, current_period_end"))
  }
  // A subscription whose plan was never granted (recorded unpaid, then marked
  // active by a writer other than its claim) has no credits to renew: they
  // come with the plan's grant, once it is paid for.
  const subs = found
    ? (found as unknown as Array<{ id: string; user_id: string; tier: string; current_period_end: string; plan_granted?: boolean | null; renewal_credits_held?: number | null }>)
      // A subscription whose renewal charge failed holds its credits until it
      // is paid (subscription-renewal.ts): the paid invoice settles it, never
      // a date. A stale `active` event can leave such a row reading active.
      .filter((s) => s.plan_granted !== false && s.renewal_credits_held == null)
    : found

  if (subsError) {
    console.error("[cleanup] Failed to query renewable subscriptions:", subsError.message)
    return { usersRenewed: 0, errors: 1 }
  }

  if (!subs || subs.length === 0) {
    return { usersRenewed: 0, errors: 0 }
  }

  // Batch fetch all profiles to avoid N+1 queries
  const userIds = subs.map(s => s.user_id)
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, credits_reset_at")
    .in("id", userIds)

  const profilesById = new Map((profiles ?? []).map(p => [p.id, p]))

  // Until migration 656 reaches the database (staging runs ahead of main),
  // the grant falls back to the conditional update below; said once a run.
  let grantFunctionMissing = false

  for (const sub of subs) {
    try {
      // Skip if credits were already reset after the period end
      // (webhook already handled it)
      const profile = profilesById.get(sub.user_id)
      if (profile?.credits_reset_at && profile.credits_reset_at >= sub.current_period_end) {
        continue
      }

      const newCredits = TIER_CREDITS[sub.tier] ?? TIER_CREDITS.free

      const periodEnd = new Date(sub.current_period_end)
      if (Number.isNaN(periodEnd.getTime())) continue

      // Everything read above is checked again where the grant is written, under
      // the profile's row lock: a paid renewal invoice (its catch-up) or the
      // webhook can reset the pool between that read and this write, and a
      // failed renewal charge can put the period's credits on hold — a second
      // SET would refill what was spent, or what is held.
      let renewed: boolean | null = null
      if (!grantFunctionMissing) {
        const { data: didGrant, error: rpcError } = await supabase.rpc("renew_subscription_credits_safety_net", {
          p_user_id: sub.user_id,
          p_subscription_id: sub.id,
          // As stored: the function compares it with the row's period end exactly.
          p_period_end: sub.current_period_end,
          p_credits: newCredits,
        })
        if (rpcError && isMissingFunctionError(rpcError)) {
          grantFunctionMissing = true
          console.warn("[cleanup] Renewal safety net: migration 656 (renew_subscription_credits_safety_net) is not on this database yet, granting with the conditional update")
        } else if (rpcError) {
          console.error(`[cleanup] Failed to renew credits for user ${sub.user_id}:`, rpcError.message)
          errors++
          continue
        } else {
          renewed = didGrant === true
        }
      }

      if (renewed === null) {
        // The fallback: the "not reset since the period ended" check repeated in
        // the write itself (a hold landing in between is not seen here).
        const { data: resetRows, error: resetError } = await supabase
          .from("profiles")
          .update({
            subscription_credits: newCredits,
            credits_reset_at: now,
          })
          .eq("id", sub.user_id)
          .or(`credits_reset_at.is.null,credits_reset_at.lt.${periodEnd.toISOString()}`)
          .select("id")

        if (resetError) {
          console.error(`[cleanup] Failed to renew credits for user ${sub.user_id}:`, resetError.message)
          errors++
          continue
        }
        renewed = !(Array.isArray(resetRows) && resetRows.length === 0)
      }
      if (!renewed) continue // reset, held, moved or ended meanwhile

      invalidateBalanceCache(sub.user_id)

      await CreditsService.logTransaction({
        userId: sub.user_id,
        amount: newCredits,
        creditType: "subscription",
        source: "subscription_renewal",
        description: `Subscription renewal (cron safety net): ${sub.tier} tier (credits reset to ${newCredits})`,
        balanceAfter: newCredits,
      })

      usersRenewed++
      console.log(`[cleanup] Renewed credits for user ${sub.user_id}: ${sub.tier} tier, ${newCredits} credits`)
    } catch (err) {
      console.error(`[cleanup] Failed to renew subscription for user ${sub.user_id}:`, err)
      errors++
    }
  }

  if (usersRenewed > 0) {
    console.log(`[cleanup] Renewed ${usersRenewed} subscriptions (${errors} errors)`)
  }
  return { usersRenewed, errors }
}

// ============================================================
// E) Send storage warnings (80%, 95%, full)
// ============================================================

export async function sendStorageWarnings(): Promise<WarningResult> {
  let warnings80 = 0
  let warnings95 = 0
  let warningsFull = 0

  // Query users at >80% storage usage
  // Using raw RPC since we need to calculate the ratio
  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id, email, storage_used_bytes, storage_limit_bytes, tier, subscription_tier")
    .gt("storage_used_bytes", 0)
    .gt("storage_limit_bytes", 0)
    .limit(500)

  if (error) {
    console.error("[cleanup] Failed to query storage usage:", error.message)
    return { warnings80: 0, warnings95: 0, warningsFull: 0 }
  }

  if (!profiles || profiles.length === 0) {
    return { warnings80: 0, warnings95: 0, warningsFull: 0 }
  }

  for (const profile of profiles) {
    const used = profile.storage_used_bytes ?? 0
    const limit = profile.storage_limit_bytes ?? 0
    if (limit <= 0) continue

    const ratio = used / limit

    if (ratio >= 1.0) {
      // TODO: Replace console.log with actual notification system (email/in-app)
      console.log(`[storage-warning] FULL: User ${profile.id} at ${(ratio * 100).toFixed(1)}% (${formatBytes(used)}/${formatBytes(limit)})`)
      warningsFull++
    } else if (ratio >= 0.95) {
      // TODO: Replace console.log with actual notification system (email/in-app)
      console.log(`[storage-warning] URGENT: User ${profile.id} at ${(ratio * 100).toFixed(1)}% (${formatBytes(used)}/${formatBytes(limit)})`)
      warnings95++
    } else if (ratio >= 0.80) {
      // TODO: Replace console.log with actual notification system (email/in-app)
      console.log(`[storage-warning] WARNING: User ${profile.id} at ${(ratio * 100).toFixed(1)}% (${formatBytes(used)}/${formatBytes(limit)})`)
      warnings80++
    }
  }

  if (warnings80 + warnings95 + warningsFull > 0) {
    console.log(`[cleanup] Storage warnings: ${warnings80} at 80%, ${warnings95} at 95%, ${warningsFull} full`)
  }

  return { warnings80, warnings95, warningsFull }
}

// ============================================================
// Soft-delete R2 quarantine sweep (Phase 2 #8)
// ============================================================
// NB: The former `sweepStaleVoiceJobs` was migrated into the unified reconcile
// system as `kie-suno-voice-create` (2h) + `kie-suno-voice-validate` (24h)
// provider kinds — handled by `lib/reconcile/sync-sweep.ts` on the 5-min cron.

interface LocationR2SweepResult {
  rowsScanned: number
  rowsPurged: number
  r2KeysDeleted: number
  errors: number
}

/**
 * Phase 2 #8 — quarantine R2 assets attached to soft-deleted locations.
 *
 * Soft-deleted rows (`deleted_at IS NOT NULL`) preserve the DB row + asset
 * URLs so the user can restore for 30 days. After the grace period elapses,
 * the location is no longer recoverable from a UX standpoint — but the R2
 * objects remained publicly accessible via direct CDN URL. This sweep
 * hard-deletes the R2 keys once the grace period has expired so cached /
 * exported URLs return 404 from R2 even though the DB row stays around
 * (now with broken URLs — restore would emit a placeholder image).
 *
 * Tracking: `locations.r2_assets_purged_at` flips from NULL → now() when
 * this sweep processes a row, ensuring the sweep is idempotent and we
 * don't re-attempt R2 deletes that already succeeded.
 *
 * Cron cadence: same as other cleanup sweeps (daily 3AM UTC).
 *
 * Grace period: 30 days from `deleted_at`. Configurable via env
 * `LOCATION_R2_QUARANTINE_GRACE_DAYS` (defaults to 30).
 */
export async function sweepSoftDeletedLocationAssets(): Promise<LocationR2SweepResult> {
  const result: LocationR2SweepResult = {
    rowsScanned: 0,
    rowsPurged: 0,
    r2KeysDeleted: 0,
    errors: 0,
  }

  const graceDays = (() => {
    const raw = process.env.LOCATION_R2_QUARANTINE_GRACE_DAYS
    const n = raw ? parseInt(raw, 10) : NaN
    return Number.isInteger(n) && n > 0 ? n : 30
  })()
  const cutoff = new Date(Date.now() - graceDays * 24 * 60 * 60 * 1000).toISOString()

  const { data: rows, error: queryErr } = await supabase
    .from("locations")
    .select(
      "id, user_id, source_image_url, time_of_day, weather, seasons, angles, lighting, atmosphere_motions, reference_photos",
    )
    .not("deleted_at", "is", null)
    .is("r2_assets_purged_at", null)
    .lt("deleted_at", cutoff)
    .limit(BATCH_SIZE)

  if (queryErr) {
    console.error("[cleanup] sweep soft-deleted locations query failed:", queryErr.message)
    result.errors++
    return result
  }

  result.rowsScanned = rows?.length ?? 0
  if (!rows || rows.length === 0) return result

  const JSONB_COLUMNS = [
    "time_of_day",
    "weather",
    "seasons",
    "angles",
    "lighting",
    "atmosphere_motions",
  ] as const

  for (const row of rows as Array<Record<string, unknown>>) {
    const keys: string[] = []
    if (typeof row.source_image_url === "string") {
      const key = r2KeyFromUrl(row.source_image_url)
      if (key) keys.push(key)
    }
    for (const col of JSONB_COLUMNS) {
      const items = row[col]
      if (!Array.isArray(items)) continue
      for (const item of items) {
        const url = (item as { url?: unknown } | null)?.url
        if (typeof url !== "string") continue
        const key = r2KeyFromUrl(url)
        if (key) keys.push(key)
      }
    }
    const refPhotos = row.reference_photos
    if (Array.isArray(refPhotos)) {
      for (const photo of refPhotos) {
        const url = (photo as { url?: unknown } | null)?.url
        if (typeof url !== "string") continue
        const key = r2KeyFromUrl(url)
        if (key) keys.push(key)
      }
    }

    // Whose file first: the row's urls are its owner's to write, so a url
    // naming another user's object is never deleted for this row.
    let owned: { keys: string[]; kept: number }
    try {
      owned = await ownLocationKeys(String(row.user_id ?? ""), keys)
    } catch (err) {
      console.error(`[cleanup] Location ownership lookup failed for location ${row.id}:`, err)
      result.errors++
      continue
    }

    // The interactive twin (routes/locations.ts) already runs this fence; this
    // sweep harvests the identical columns and must not be the one path that
    // reaches a far-end object.
    const deletable = await deletableKeys(owned.keys)
    if (deletable.length > 0) {
      try {
        // What storage did not delete is recorded for a later retry (decided
        // 2026-10-08) before the row is marked purged; if the record fails,
        // the row stays unmarked and the next sweep deletes again.
        const batchResult = await deleteKeysRecordingFailures(deletable, "location", { recordErrors: "throw" })
        result.r2KeysDeleted += deletable.length - batchResult.failed.length
      } catch (err) {
        console.error(`[cleanup] R2 batch-delete failed for location ${row.id}:`, err)
        result.errors++
        continue
      }
    }

    const { error: markErr } = await supabase
      .from("locations")
      .update({ r2_assets_purged_at: new Date().toISOString() })
      .eq("id", row.id as string)
    if (markErr) {
      console.error(`[cleanup] mark r2_assets_purged_at failed for location ${row.id}:`, markErr.message)
      result.errors++
      continue
    }
    result.rowsPurged++
  }

  return result
}

// ============================================================
// Aged reaper for the video-analysis tmp prefix (double-stall residue)
// ============================================================

interface VaTmpSweepResult {
  /** Objects returned by the prefix listing (before age/prefix filtering). */
  objectsListed: number
  /** Objects successfully deleted. */
  deleted: number
  /** Delete rejections + a listing failure (best-effort; never throws). */
  failed: number
  /** Listed keys rejected by the structural prefix guard (should be 0 in prod). */
  skippedOutOfPrefix: number
}

/**
 * Reap orphaned video-analysis intermediates from `video-analysis-tmp/`.
 *
 * WHY this exists: the video-analysis worker keys ALL of its intermediates
 * (`source.mp4`, `window-<k>.mp4`, `state.json`) under
 * `video-analysis-tmp/<jobId>/` and best-effort deletes them in its `finally`
 * (the worker now lives in @nodaroai/cloud-plugins). A double-stall / crash
 * means that `finally` never runs, and
 * NO other lifecycle covers these keys — the media-cleanup reapers only delete
 * DB-referenced keys (assets / jobs.output_data / locations), and these
 * transient files are referenced by NOTHING in the DB. Left alone they
 * accumulate forever (up to ~600 MB per crashed job).
 *
 * PREFIX-SCOPED ONLY (irreversible-data-loss guard): this function is
 * structurally incapable of touching any other prefix. The one prefix it may
 * ever list/delete is built from the shared `VIDEO_ANALYSIS_TMP_PREFIX`
 * constant, and every key is re-asserted to start with that prefix immediately
 * before it can reach a delete. Real outputs live under `videos/` / `images/`
 * / `audios/` — plus a legacy singular `audio/` (#754: this repo's writers
 * until 2026-08-23, and plugin-minted keys until each plugin adopts
 * `tk.storage.mediaObjectKey`), every object of which is DB-referenced — and
 * provider-input scratch under `tmp/provider-input/`. None can match.
 *
 * Age gate: only objects strictly older than `maxAgeHours` (default 24 h) are
 * reaped — comfortably past the per-node 30-min + per-workflow 60-min timeouts,
 * so a slow-but-live job's checkpoint is never pulled out from under it. An
 * object with no `LastModified` is left in place (age unprovable → treat as
 * possibly-live).
 *
 * Best-effort: a listing failure or any individual delete rejection is counted,
 * never thrown — one bad key must not abort the sweep or the sibling crons.
 */
export async function sweepVideoAnalysisTmp(maxAgeHours = 24): Promise<VaTmpSweepResult> {
  return sweepTmpPrefix(VIDEO_ANALYSIS_TMP_PREFIX, maxAgeHours)
}

/**
 * Reap orphaned edit-plan intermediates from `edit-plan-tmp/`. Identical
 * mechanism + irreversible-data-loss guard as sweepVideoAnalysisTmp — the
 * edit-plan worker (also in @nodaroai/cloud-plugins) keys its transient windowed
 * transcript scratch under `edit-plan-tmp/<jobId>/`, and NO DB lifecycle covers
 * these (they are referenced by nothing). A double-stall means its `finally`
 * never runs. Prefix-scoped, age-gated, best-effort — see sweepTmpPrefix.
 */
export async function sweepEditPlanTmp(maxAgeHours = 24): Promise<VaTmpSweepResult> {
  return sweepTmpPrefix(EDIT_PLAN_TMP_PREFIX, maxAgeHours)
}

/**
 * Reap the frames editor agent sessions stored under `editor-frames-tmp/`
 * once they are a day old. Same mechanism and prefix guard as
 * sweepVideoAnalysisTmp: nothing in the database names these frames, and an
 * agent reads them within the call that asked for them.
 */
export async function sweepEditorFramesTmp(maxAgeHours = 24): Promise<VaTmpSweepResult> {
  return sweepTmpPrefix(EDITOR_FRAMES_TMP_PREFIX, maxAgeHours)
}

/**
 * The shared per-prefix tmp reaper. `tmpPrefix` is a fixed internal constant
 * (never user input); every listed key is re-asserted to start with
 * `${tmpPrefix}/` before it can reach a delete, so this is structurally
 * incapable of touching any other prefix. Age-gated (only objects strictly older
 * than `maxAgeHours` — default 24 h — are reaped; a missing LastModified is left
 * in place). Best-effort: a listing failure or any individual delete rejection
 * is counted, never thrown.
 */
async function sweepTmpPrefix(tmpPrefix: string, maxAgeHours: number): Promise<VaTmpSweepResult> {
  // The ONLY prefix this sweep may ever touch. Built from the constant +
  // trailing slash; the trailing slash also prevents a sibling like
  // `video-analysis-tmp-archive/` from ever matching.
  const LIST_PREFIX = `${tmpPrefix}/`
  const result: VaTmpSweepResult = {
    objectsListed: 0,
    deleted: 0,
    failed: 0,
    skippedOutOfPrefix: 0,
  }

  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000

  let objects
  try {
    objects = await listObjectsByPrefixWithMeta(LIST_PREFIX)
  } catch (err) {
    console.error(`[cleanup] ${tmpPrefix} list failed:`, err)
    result.failed++
    return result
  }
  result.objectsListed = objects.length

  // Structural guard + age gate. Even though we listed BY prefix, re-assert the
  // prefix on every key before it can be deleted — this is the last line of
  // defense against ever touching a non-tmp object.
  const toDelete: string[] = []
  for (const o of objects) {
    if (!o.key.startsWith(LIST_PREFIX)) {
      result.skippedOutOfPrefix++
      continue
    }
    // Missing LastModified → age unprovable → leave it (a fresh in-flight
    // checkpoint must never be reaped out from under a running worker).
    if (!o.lastModified) continue
    if (o.lastModified.getTime() < cutoffMs) toDelete.push(o.key)
  }

  if (toDelete.length === 0) {
    console.log(
      `[cleanup] ${tmpPrefix} sweep: listed=${result.objectsListed} ` +
      `deleted=0 (nothing older than ${maxAgeHours}h)`,
    )
    return result
  }

  // Best-effort per-key deletes. allSettled so one rejection never aborts the
  // rest (and never throws out of the sweep).
  const settled = await Promise.allSettled(toDelete.map((key) => deleteFromR2(key)))
  for (const s of settled) {
    if (s.status === "fulfilled") {
      result.deleted++
    } else {
      result.failed++
      console.error(`[cleanup] ${tmpPrefix} delete failed:`, s.reason)
    }
  }

  console.log(
    `[cleanup] ${tmpPrefix} sweep: listed=${result.objectsListed} ` +
    `deleted=${result.deleted} failed=${result.failed} ` +
    `skippedOutOfPrefix=${result.skippedOutOfPrefix} (maxAgeHours=${maxAgeHours})`,
  )
  return result
}

// ============================================================
// Top-up credit expiry (each grant's own date: 90 days from migration 906 on,
// 12 months for a grant made before)
// ============================================================

export interface TopupExpiryResult {
  readonly usersSwept: number
  readonly creditsExpired: number
  readonly errors: number
}

/**
 * Expire the unconsumed remainder of top-up grants past their own
 * expires_at (90 days after the grant; 12 months for a grant made before
 * migration 906). The FIFO waterfall itself runs atomically per user inside the
 * expire_topup_credits RPC (migration 314) — it locks the profile row,
 * attributes lifetime consumption to the oldest grants first, and decrements
 * ONLY profiles.topup_credits (never lifetime_topup_credits — payg tier is
 * derived from that, and expiry is not a refund).
 */
export async function expireTopupCredits(): Promise<TopupExpiryResult> {
  let usersSwept = 0
  let creditsExpired = 0
  let errors = 0

  // Candidates: users holding a due grant with a live remainder. PostgREST
  // can't compare two columns, so the remainder filter happens client-side.
  const { data: due, error: dueError } = await supabase
    .from("topup_grants")
    .select("user_id, amount, expired_amount")
    .lte("expires_at", new Date().toISOString())
    .limit(5000)

  if (dueError) {
    console.error("[cleanup] Failed to query due topup grants:", dueError.message)
    return { usersSwept: 0, creditsExpired: 0, errors: 1 }
  }

  const userIds = [...new Set(
    (due ?? [])
      .filter((g) => ((g.expired_amount as number) ?? 0) < ((g.amount as number) ?? 0))
      .map((g) => g.user_id as string),
  )]
  if (userIds.length === 0) {
    return { usersSwept: 0, creditsExpired: 0, errors: 0 }
  }

  for (const userId of userIds) {
    try {
      const { data: expired, error: rpcError } = await supabase
        .rpc("expire_topup_credits", { p_user_id: userId })
      if (rpcError) {
        console.error(`[cleanup] expire_topup_credits failed for ${userId}:`, rpcError.message)
        errors++
        continue
      }
      const amount = (expired as number) ?? 0
      usersSwept++
      if (amount > 0) {
        creditsExpired += amount
        const { data: profile } = await supabase
          .from("profiles")
          .select("topup_credits")
          .eq("id", userId)
          .single()
        await CreditsService.logTransaction({
          userId,
          amount: -amount,
          creditType: "topup",
          source: "expiry",
          description: "Top-up credits expired (their validity ended)",
          balanceAfter: (profile?.topup_credits as number) ?? 0,
        })
        invalidateBalanceCache(userId)
      }
    } catch (err) {
      console.error(`[cleanup] Topup expiry sweep error for ${userId}:`, err)
      errors++
    }
  }

  console.log(
    `[cleanup] Topup expiry sweep: users=${usersSwept} expired=${creditsExpired} errors=${errors}`,
  )
  return { usersSwept, creditsExpired, errors }
}

// ============================================================
// Formatting helper
// ============================================================

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

/** How long a signup's address is kept (migration 507) — long enough to measure a rule against two months of signups. */
export const SIGNUP_ADDRESS_RETENTION_DAYS = 60

/**
 * Drop signup addresses older than the retention. The hashed signals on
 * signup_signals stay; only the address itself goes. Returns the rows removed.
 * A missing table (staging before 507) is 0, not an error.
 */
export async function purgeSignupAddresses(now = Date.now()): Promise<number> {
  const cutoff = new Date(now - SIGNUP_ADDRESS_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await supabase.from("signup_addresses").delete().lt("created_at", cutoff).select("user_id")
  if (error) {
    if (isMissingTableError(error)) return 0
    throw error
  }
  return Array.isArray(data) ? data.length : 0
}
