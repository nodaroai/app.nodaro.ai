// The video-queue handler: one Remove FX run (providers/kie/suno-market.ts
// `sunoRemoveFx`), delivered through the ONE delivery (`deliverRemoveFx`,
// below): both dry files stored, the first as the node's audio, both as its
// takes. The delivery lives here because a unit's worker is the file that
// stores a run's result; the reconcile's recovery (recover.ts) calls the same
// function with the same inputs, read back from the job's saved task. Never relayed to a connected cloud: an install with no
// key of its own hears the plain missing-key message. Its task is saved under
// the kind the reconcile reads a market task record by, so a job whose
// delivery failed, or whose worker died after the task was created, is
// finished from that task by the reconcile (recover.ts) — polled, never
// created again. A task the provider fails ends the run at once with the
// provider's failure, and the job's failure path refunds it.
import { variantJobId } from "@nodaro/shared/workflow"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { finalizeJobWithMedia, type FinalizeClaimant, type FinalizeOutcome } from "../../lib/job-finalize.js"
import { assertLinkImportAllowed } from "../../lib/link-imports.js"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { uploadToR2 } from "../../lib/storage.js"
import { SUNO_TRACK_NOT_OWN_MESSAGE, resolveSunoOwnTrackSource } from "../../lib/suno-id-source.js"
import { supabase } from "../../lib/supabase.js"
import { kieRecoveredCostUsd } from "../../providers/kie/billed-cost.js"
import { SUNO_REMOVE_FX_PROVIDER_COST_USD, sunoRemoveFx, type SunoRemoveFxResult } from "../../providers/kie/suno-market.js"
import { setJobProgress, withProgressRamp } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { SUNO_REMOVE_FX_NO_SOURCE_MESSAGE, sunoRemoveFxLinkProblem, sunoRemoveFxRunOf } from "./quote.js"

/** What the one delivery is handed — the same on the worker's path and the reconcile's. */
export interface RemoveFxDelivery {
  readonly jobId: string
  /** The finished task's result (`sunoRemoveFxResultOf`). */
  readonly result: SunoRemoveFxResult
  /**
   * What the provider's own task record says the task cost, in USD
   * (`kieRecoveredCostUsd`); null when the record says nothing, and the
   * provider's listed per-request figure is recorded instead.
   */
  readonly costUsd: number | null
  /** Who finalizes: the worker (its run, or its stall re-pick), or the reconcile cron. */
  readonly claimant: FinalizeClaimant
}

export const worker: UnitWorker = async function handleSunoRemoveFx(job, ctx) {
  const run = sunoRemoveFxRunOf(job.data as Record<string, unknown>)
  if (!run) throw new DeterministicJobError(SUNO_REMOVE_FX_NO_SOURCE_MESSAGE)
  // A workflow run reaches here without the route, so its link is judged here
  // too (the deployment's switch, an unusable link, a social page).
  if (run.audioUrl !== undefined) {
    assertLinkImportAllowed(run.audioUrl)
    const problem = sunoRemoveFxLinkProblem(run.audioUrl)
    if (problem) throw new DeterministicJobError(problem)
  } else {
    // By ids: the route's prechecks already held them to the caller's own
    // finished runs. Asked again here against the job's own account, so ids
    // that reach the queue any other way are never sent (refused for good,
    // refunded). A lookup that fails throws a plain error: retried, not sent.
    if (!ctx.jobUserId) throw new DeterministicJobError(SUNO_TRACK_NOT_OWN_MESSAGE)
    const source = await resolveSunoOwnTrackSource({ taskId: run.taskId, audioId: run.audioId, userId: ctx.jobUserId })
    if (!source.ok) throw new DeterministicJobError(source.message)
  }
  console.log(`[worker] ${descriptor.type} ${ctx.jobId} (${run.audioUrl !== undefined ? "an audio file" : `a track by its ids, audioId: ${run.audioId}`})`)

  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 80 }, () =>
    sunoRemoveFx(run, { onTaskCreated: makeOnTaskCreated(ctx.jobId, "kie-standard"), modelKey: descriptor.type }))
  await setJobProgress(job, ctx.jobId, 85)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: ${result.files.length} dry file(s) returned${result.kieCredits !== undefined ? ` (task: ${result.kieCredits} KIE credits)` : ""}`)

  // A file that cannot be stored throws a refundable error here; on a retry
  // the stall re-pick finishes the job from the saved task (recover.ts).
  const outcome = await deliverRemoveFx({ jobId: ctx.jobId, result, costUsd: kieRecoveredCostUsd(result.kieCredits), claimant: "worker" })
  if (!outcome.ok) return
  await setJobProgress(job, ctx.jobId, 100)
}

/**
 * Finalize a finished Remove FX task. The files are stored before the
 * finalize claim, under the job's own variant keys (`<jobId>`, `<jobId>-v1`),
 * as a Suno run's tracks are: a second finalizer writes the same keys. A job
 * that already ended (cancelled, failed, completed) stores nothing. A file
 * that cannot be stored throws a plain error — nothing usable was delivered,
 * so the job fails and is refunded, or is finished from its saved task on the
 * next look.
 *
 * Recorded only (`jobs.provider_cost`): what the provider's own task record
 * says the task consumed (`provider_bill`); when the record says nothing, the
 * provider's listed price of one request (`list_price`), on the worker's path
 * and the recovery's alike — the price is per request, whatever was sent.
 */
export async function deliverRemoveFx(d: RemoveFxDelivery): Promise<FinalizeOutcome> {
  const { jobId } = d
  // trash-read: a job still running is delivered whether or not its row was
  // moved to the Trash meanwhile; only its account and status are read.
  const { data } = await supabase.from("jobs").select("user_id, status").eq("id", jobId).single()
  const row = data as { user_id?: string | null; status?: string | null } | null
  if (!row || (row.status !== "pending" && row.status !== "processing")) return { ok: false }
  const userId = row.user_id ?? undefined

  const files = d.result.files
  const stored = await Promise.all(files.map((file, i) => uploadToR2(file.url, variantJobId(jobId, i), "audio", userId)))
  const billed = d.costUsd !== null
  const cost = d.costUsd ?? SUNO_REMOVE_FX_PROVIDER_COST_USD
  return finalizeJobWithMedia({
    jobId,
    // The media kind finalize stores and files the result as: audio, under the kind every Suno delivery states.
    jobType: "generate-music",
    claimant: d.claimant,
    result: {
      url: stored[0]!,
      cost,
      costBasis: billed ? ("provider_bill" as const) : ("list_price" as const),
      providerUsed: "kie",
      kieTaskId: d.result.taskId,
      ...(d.result.providerMs !== undefined ? { providerMs: d.result.providerMs } : {}),
    },
    mediaUrl: stored[0]!,
    extraOutputData: {
      ...(stored.length > 1 ? { audioUrls: stored } : {}),
      trackCount: stored.length,
      // Each stored file with the provider's own id and length for it, in the provider's order.
      removeFxFiles: files.map((file, i) => ({
        audioUrl: stored[i]!,
        ...(file.id ? { id: file.id } : {}),
        ...(file.duration !== undefined ? { duration: file.duration } : {}),
      })),
    },
  })
}
