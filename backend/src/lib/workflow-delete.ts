import { supabase } from "./supabase.js"
import { r2KeyFromOurUrl } from "./storage.js"
import { deleteKeyRecordingFailure } from "./storage-delete.js"
import { isRelayedJob, relayOwnedKeys } from "./asset-delete.js"
import { isOwnedObjectKey } from "./job-policy-outputs.js"
import { relayPossible } from "./relay-possible.js"
import { RetainedImageInUseError } from "./retained-image-errors.js"
import { readCoversInScope, type CoverScope } from "./job-cover/cover-release.js"
import { releaseCoversOfJobs } from "./job-cover/cover-store.js"
import { hasCredits } from "./config.js"
import type { DeleteScopeForRelease } from "./deferred-child-delete.js"
import { deferDeletedJobFiles, removeDeletedJobsFiles } from "./deleted-job-files.js"
import type { DeferralWrite } from "./deleted-job-file-deferral.js"
import { deletedJobFileRemovalOn } from "./deleted-job-file-removal-setting.js"

interface WorkflowDeleteLogger {
  warn(fields: Record<string, unknown>, message: string): void
}

interface DeleteWorkflowResult {
  deleted: boolean
  baseUrls: string[]
}

type DeleteScope =
  | { workflowId: string }
  | { projectId: string }
  | { jobId: string }

function parseDeleteResult(value: unknown): DeleteWorkflowResult | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.deleted !== "boolean" || !Array.isArray(row.baseUrls)) return null
  if (!row.baseUrls.every((url) => typeof url === "string" && url.length > 0)) return null
  return { deleted: row.deleted, baseUrls: row.baseUrls as string[] }
}

/** Whether a delete answer without its stored bytes was already reported (once per process). */
let storedBytesFieldMissingReported = false

/**
 * Give back to each owner the bytes its deleted jobs recorded as stored, as
 * the delete answered them (`storedBytesByOwner`, migration 708). A delete
 * function that does not answer them yet (that migration not applied) gives
 * back nothing, said once — never a read of the records here, which the delete
 * has just destroyed. Never throws.
 */
async function giveBackDeletedJobsStoredBytes(answer: unknown, logger?: WorkflowDeleteLogger): Promise<void> {
  const field = (answer as { storedBytesByOwner?: unknown } | null)?.storedBytesByOwner
  if (field === undefined) {
    if (!storedBytesFieldMissingReported) {
      storedBytesFieldMissingReported = true
      const message = "the delete answered no stored bytes (migration 708 not applied): nothing given back"
      if (logger) logger.warn({}, message)
      else console.warn(`[workflow-delete] ${message}`)
    }
    return
  }
  if (typeof field !== "object" || field === null || Array.isArray(field)) return
  for (const [ownerId, value] of Object.entries(field as Record<string, unknown>)) {
    const bytes = Number(value)
    if (!Number.isFinite(bytes) || bytes <= 0) continue
    // The record is gone with the delete: a give-back that does not land is
    // logged with its owner and bytes so it can be repaired by hand.
    if (!hasCredits()) continue
    try {
      const { error } = await supabase.rpc("increment_storage", { p_user_id: ownerId, p_bytes: -bytes })
      if (error) throw new Error(error.message)
    } catch (err) {
      console.error(`[ALERT] [workflow-delete] giving back stored bytes after a delete failed — owner ${ownerId}, bytes ${bytes}:`, err instanceof Error ? err.message : err)
    }
  }
}

/** For tests: report a missing stored-bytes answer again. */
export function _resetStoredBytesReportForTests(): void {
  storedBytesFieldMissingReported = false
}

/**
 * The file removals deletes for good have started and not finished, run one at
 * a time per process: a purge or a project delete answers at once, and its
 * lookups never pile up against the database beside other deletes' lookups.
 */
let removals: Promise<void> = Promise.resolve()

async function removeNow(answer: unknown, logger: WorkflowDeleteLogger | undefined, scope: DeleteScope, deferral: DeferralWrite): Promise<void> {
  try {
    await removeDeletedJobsFiles(answer, { logger, scope, deferral })
  } catch (err) {
    // It never throws; this keeps the queue going if it ever does. The files a
    // written deferral put on the retry list stay there.
    const message = err instanceof Error ? err.message : String(err)
    if (logger) logger.warn({ ...scope, err: message }, "the deleted jobs' files were not removed; the retry pass removes the ones on its list")
    else console.warn(`[workflow-delete] the deleted jobs' files were not removed; the retry pass removes the ones on its list: ${message}`)
  }
}

function removeDeletedJobFilesLater(answer: unknown, logger: WorkflowDeleteLogger | undefined, scope: DeleteScope, deferral: DeferralWrite): void {
  removals = removals.then(() => removeNow(answer, logger, scope, deferral))
}

/** Waits for every file removal started so far (the server's shutdown, and tests). Never throws. */
export async function drainDeletedJobFileRemovals(): Promise<void> {
  await removals
}

/**
 * Atomically delete an owner-scoped workflow (or project, or job) while
 * retaining what its cascading job delete would otherwise erase: the
 * server-only R2 cleanup manifest of private Recast bases, and the files the
 * deleted jobs' records held and their outputs name (lib/deleted-job-files.ts).
 * The private URLs never leave this backend helper or enter owner-readable
 * jobs JSON. R2 deletion is deliberately best-effort after the durable delete:
 * a storage outage must not resurrect a workflow the user already destroyed.
 */
async function deleteWithPrivateMedia(args: {
  rpcName:
    | "delete_workflow_with_recast_cleanup"
    | "delete_project_with_recast_cleanup"
    | "delete_job_with_recast_cleanup"
    | "delete_trashed_job_with_recast_cleanup"
  rpcArgs: Record<string, string | boolean | null>
  scope: DeleteScope
  resourceLabel: "workflow" | "project" | "job"
  logger?: WorkflowDeleteLogger
  /** Remove the deleted jobs' files before answering (the Trash purge: no request waits on it). */
  waitForFileRemoval?: boolean
}): Promise<boolean> {
  // RELAY RULE (spec 2026-09-04-sai-local-development §9.3, D18): an object our
  // relay target created is never deleted here. Read BEFORE the RPC, because
  // the RPC cascades the `jobs` rows away and `relay_job_id` is unreadable
  // after it returns — the base urls arrive only in its response.
  //
  // TWO markers, because they answer at different times and cover different
  // scopes.
  //
  // (1) The JOB ROW, read HERE — before the RPC, which cascades the `jobs` rows
  //     away and makes `relay_job_id` unreadable afterwards. Only the JOB scope
  //     can be asked this with the ids we hold: a base url belongs to a GVP job
  //     somewhere inside the deleted subtree, and PostgREST cannot express "the
  //     relayed jobs under this workflow / project / recursive parent chain" in
  //     one call.
  //
  // (2) The DURABLE PER-OBJECT marker (`assets.relay_job_id`, migration 384),
  //     applied to the harvested keys below. It is keyed on the OBJECT rather
  //     than on a job row the RPC just deleted, so it answers for ALL THREE
  //     scopes and survives the cascade — which is what closes the scope hole
  //     (1) could only document. `assets.job_id` is ON DELETE SET NULL, so the
  //     asset row and its marker both outlive the job.
  //
  // Neither costs anything today on a mainline deployment: a `recast_audio_bases`
  // row is written by the GVP finalizer and by Recast's fork, both of which
  // upload a LOCALLY stitched, pre-watermark remux under this instance's own
  // key — and no GVP or recast job type has a relay lane at all
  // (`CLOUD_ROUTE_BY_JOB_TYPE` in providers/nodaro/run-on-cloud.ts, and the
  // capability router serves image/video/audio only), so a private audio base
  // is never a far-end object.
  //
  // THE ARMING GATE (lib/relay-possible.ts) sits in front of both. Without it
  // marker (1) is a `jobs` round trip on EVERY job delete on every deployment,
  // paid ahead of the durable delete for an answer that can only ever be NULL
  // where nothing relays — the one thing this change promised not to do.
  const relayScopedJobId = "jobId" in args.scope ? args.scope.jobId : null
  const scopeJobWasRelayed =
    relayPossible() && relayScopedJobId ? await isRelayedJob(relayScopedJobId) : false

  // A job's cover copy is recorded only on its row (lib/job-cover/cover-release.ts):
  // read before the RPC deletes the rows, released after. A failed read never blocks the delete.
  const covers = await readCoversInScope(coverScopeOf(args.scope, args.rpcArgs), { probe: true, logger: args.logger })

  // A held engine step (lib/deferred-child-delete.ts) is released before the
  // RPC cascades it away: its usage log would otherwise lose its job, still
  // reserved. Cloud only, loaded on use; never throws, never blocks the delete.
  if (hasCredits()) {
    const { releaseHeldChildrenBeforeDelete } = await import("./deferred-child-delete.js")
    await releaseHeldChildrenBeforeDelete(releaseScopeOf(args.scope, args.rpcArgs))
  }

  const { data, error } = await supabase.rpc(args.rpcName, args.rpcArgs)
  if (error?.message === "This production has active jobs using retained images") {
    throw new RetainedImageInUseError("Wait for the active jobs to finish or cancel them before deleting this production")
  }
  if (error) throw new Error(`Failed to delete ${args.resourceLabel}: ${error.message}`)

  const result = parseDeleteResult(data)
  if (!result) throw new Error(`Malformed ${args.resourceLabel} delete response`)
  if (!result.deleted) return false

  // What the deleted jobs recorded as stored (a video's kept original), read by
  // the delete itself under the row lock in its own transaction (decided
  // 2026-11-25, migration 708): given back to each job's own owner now that the
  // delete really happened. Never throws.
  await giveBackDeletedJobsStoredBytes(data, args.logger)

  // The deleted jobs' files, as the same delete answered them: those records
  // held (a kept original, a raw clip; migration 736) and those their outputs
  // name (a preview, images, thumbnails, audio; migration 799). Removed unless
  // something still uses them, and each removed file's storage given back at
  // most once with it (lib/deleted-job-files.ts, BYTES) — after this delete has
  // answered, never holding the request for its lookups (the purge, with no
  // request to hold, waits). The recorded bytes above stay given back in the
  // request: they are the record's, which this delete destroyed.
  // First on the retry list, durably, in the request (one upsert per 1000
  // files; on a database with migration 863 only): a process that stops before
  // the removal ends leaves them to the retry pass, which finishes the removal
  // and the give-back.
  // With the removal of result files switched off on this deployment
  // (DELETED_JOB_FILE_REMOVAL), nothing is written on the retry list and only
  // the recorded files go, inside the request: as before that removal existed,
  // when nothing but the request made sure they went.
  const deferral = await deferDeletedJobFiles(data, args.logger)
  if (args.waitForFileRemoval || !deletedJobFileRemovalOn()) await removeNow(data, args.logger, args.scope, deferral)
  else removeDeletedJobFilesLater(data, args.logger, args.scope, deferral)

  const keys = new Set<string>()
  let skipped = 0
  for (const privateUrl of result.baseUrls) {
    const key = r2KeyFromOurUrl(privateUrl)
    if (key) keys.add(key)
    else skipped += 1
  }

  // Byte-inert without a relay: the predicate returns false before any query
  // for a key in this job's own family, and `relay_job_id` is NULL on every row
  // a non-relaying instance can produce.
  if (scopeJobWasRelayed && relayScopedJobId) {
    for (const key of [...keys]) {
      // A key in the job's OWN family is ours even on a relayed job: a
      // relaying instance without a shared bucket copied those bytes itself.
      if (isOwnedObjectKey(relayScopedJobId, key)) continue
      keys.delete(key)
      args.logger?.warn(
        { ...args.scope, kept: 1 },
        "private base kept: created by our relay target, not by this instance",
      )
    }
  }

  // Marker (2), plus the key-stem fence behind it (lib/asset-delete.ts): two
  // queries, all three scopes, and the same arming gate — a deployment with no
  // relay target issues neither, so the post-RPC cleanup keeps the exact shape
  // it had before this rule existed.
  for (const key of relayPossible() ? await relayOwnedKeys([...keys]) : []) {
    keys.delete(key)
    args.logger?.warn(
      { ...args.scope, kept: 1 },
      "private base kept: the asset row records our relay target as its author",
    )
  }

  const outcomes = await Promise.allSettled(
    // A failed delete is recorded for the retry pass (and still counted below).
    [...keys].map((key) => deleteKeyRecordingFailure(key, "workflow")),
  )
  const failed = outcomes.filter((outcome) => outcome.status === "rejected").length
  if (failed > 0 || skipped > 0) {
    args.logger?.warn(
      { ...args.scope, attempted: keys.size, failed, skipped },
      "private Recast audio-base cleanup incomplete",
    )
  }

  // The deleted jobs' cover copies, read before the delete: each released
  // once nothing names it (never throws).
  await releaseCoversOfJobs(covers)
  return true
}

/** The jobs a delete scope takes with it, as the held-step release asks for them. */
function releaseScopeOf(scope: DeleteScope, rpcArgs: Record<string, string | boolean | null>): DeleteScopeForRelease {
  const userId = String(rpcArgs.p_user_id ?? "")
  if ("jobId" in scope) return { jobId: scope.jobId }
  if ("workflowId" in scope) return { workflowId: scope.workflowId, userId }
  return { projectId: scope.projectId, userId }
}

/** The jobs a delete scope takes with it, as the cover read asks for them. */
function coverScopeOf(scope: DeleteScope, rpcArgs: Record<string, string | boolean | null>): CoverScope {
  const userId = String(rpcArgs.p_user_id ?? "")
  if ("jobId" in scope) return { jobIds: [scope.jobId] }
  if ("workflowId" in scope) return { workflowId: scope.workflowId, userId }
  return { projectId: scope.projectId, userId }
}

export function deleteWorkflowWithPrivateMedia(args: {
  workflowId: string
  userId: string
  logger?: WorkflowDeleteLogger
}): Promise<boolean> {
  return deleteWithPrivateMedia({
    rpcName: "delete_workflow_with_recast_cleanup",
    rpcArgs: {
      p_workflow_id: args.workflowId,
      p_user_id: args.userId,
    },
    scope: { workflowId: args.workflowId },
    resourceLabel: "workflow",
    logger: args.logger,
  })
}

export function deleteProjectWithPrivateMedia(args: {
  projectId: string
  userId: string
  logger?: WorkflowDeleteLogger
}): Promise<boolean> {
  return deleteWithPrivateMedia({
    rpcName: "delete_project_with_recast_cleanup",
    rpcArgs: {
      p_project_id: args.projectId,
      p_user_id: args.userId,
    },
    scope: { projectId: args.projectId },
    resourceLabel: "project",
    logger: args.logger,
  })
}

/**
 * Delete a job for good, with its child jobs and private media. With
 * `onlyTrashedBefore` (an ISO time, or "infinity") it deletes only a job that
 * has been in the Trash since before then — re-checked under the row lock
 * (migration 561), so a job restored meanwhile is kept: the Trash's "delete
 * forever" and its 30-day purge (lib/job-trash.ts). `actorUserId` null with
 * `isAdmin` is the purge itself.
 */
export function deleteJobWithPrivateMedia(args: {
  jobId: string
  actorUserId: string | null
  isAdmin: boolean
  onlyTrashedBefore?: string
  logger?: WorkflowDeleteLogger
  /** Remove the deleted jobs' files before answering (the Trash purge: no request waits on it). */
  waitForFileRemoval?: boolean
}): Promise<boolean> {
  const rpcArgs = {
    p_job_id: args.jobId,
    p_actor_user_id: args.actorUserId,
    p_is_admin: args.isAdmin,
  }
  return deleteWithPrivateMedia({
    ...(args.onlyTrashedBefore === undefined
      ? { rpcName: "delete_job_with_recast_cleanup" as const, rpcArgs }
      : {
          rpcName: "delete_trashed_job_with_recast_cleanup" as const,
          rpcArgs: { ...rpcArgs, p_trashed_before: args.onlyTrashedBefore },
        }),
    scope: { jobId: args.jobId },
    resourceLabel: "job",
    logger: args.logger,
    ...(args.waitForFileRemoval ? { waitForFileRemoval: true } : {}),
  })
}
