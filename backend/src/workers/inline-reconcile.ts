/**
 * Inline reconciliation for BullMQ stall-retry.
 *
 * When BullMQ re-picks a job whose `provider_task_id` is already set (the
 * original worker died mid-poll — Railway redeploy, OOM, etc.), the stall-retry
 * guard in `video-worker.ts` calls this dispatcher to recover the row IMMEDIATELY
 * via the same per-provider handler the reconcile cron uses, instead of waiting
 * up to <threshold> + <cron cadence> minutes for the cron.
 *
 * Best-effort: any thrown error is logged but swallowed so the BullMQ job exits
 * "completed" (the cron remains the safety net). Idempotency is guaranteed by
 * the underlying reconcile handlers (CAS-guarded `markJobCompleted` inside
 * `finalizeJobWithMedia`; `bumpAttemptsOrExhaust` is safe to repeat).
 */

/**
 * Field shape matches the reconcile row schemas (id, not jobId) so we can
 * pass through to `reconcileKieJob` / `reconcileReplicateJob` /
 * `reconcileElevenLabsJob` without remapping.
 */
interface InlineReconcileRow {
  id: string
  provider_kind: string | null
  provider_task_id: string
  reconcile_attempts: number
  job_type: string | null
  /** The user-submitted request config. The fal path reads it (to recover
   *  the fal endpoint from `input_data.provider`), and the KIE path (a refused
   *  job's error hint: the model it ran — `jobModelIdOf` — and whether it sent
   *  an input video), and so does the choice of the handler itself
   *  (`recoveryKindOf`); other handlers ignore it. Optional so legacy callers /
   *  narrow test rows keep working. */
  input_data?: Record<string, unknown> | null
  /** When the task was started or claimed: the image route's recovery gives a fresh claim a short grace. */
  provider_call_started_at?: string | null
}

// Dispatch sets live in lib/reconcile/types.ts (single source of truth,
// audit M5) — shared with the cron dispatcher and the worker's
// leave-for-reconcile predicate so the three consumers can never drift.
import {
  KIE_RECOVER_KINDS as KIE_KINDS,
  REPLICATE_RECOVER_KINDS as REPLICATE_KINDS,
  ELEVENLABS_RECOVER_KINDS as ELEVENLABS_KINDS,
  FAL_RECOVER_KINDS as FAL_KINDS,
  NODARO_CLOUD_RECOVER_KINDS as NODARO_CLOUD_KINDS,
  HOUSE_MODEL_RECOVER_KINDS as HOUSE_MODEL_KINDS,
  ALTERNATE_ROUTE_RECOVER_KINDS as ALTERNATE_ROUTE_KINDS,
  IMAGE_ROUTE_RECOVER_KINDS as IMAGE_ROUTE_KINDS,
  recoveryKindOf,
} from "../lib/reconcile/types.js"
import { DrainAbortError } from "../lib/worker-drain.js"
import { MAX_POLL_ATTEMPTS } from "../providers/kie/client.js"

export async function tryInlineReconcile(row: InlineReconcileRow): Promise<void> {
  // Where the row's task is read: its saved kind, except for the rows whose
  // model has moved since (`recoveryKindOf`).
  const kind = recoveryKindOf(row)
  if (!kind) {
    // No provider_kind on a row with a task_id is a Phase-1 backfill artifact
    // (or a bug); leave the cron to sweep it via sync-sweep.
    console.log(
      `[worker:inline-reconcile] Stall-retry for job ${row.id} (task=${row.provider_task_id}) ` +
      `but provider_kind is null — leaving to reconcile cron`,
    )
    return
  }

  try {
    if (KIE_KINDS.has(kind)) {
      const { reconcileKieJob } = await import("../lib/reconcile/kie.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — running reconcileKieJob inline`,
      )
      // Full resume-poll budget (incident 2026-07-15): this runs inside a live
      // BullMQ handler (lock auto-renews), so a task the dead worker left
      // STILL RUNNING upstream is polled to completion right here — not
      // one-shot-probed and parked for the cron's 20-min staleness threshold.
      await reconcileKieJob(row, { claimant: "worker", pollAttempts: MAX_POLL_ATTEMPTS })
      return
    }
    if (REPLICATE_KINDS.has(kind)) {
      const { reconcileReplicateJob } = await import("../lib/reconcile/replicate.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — running reconcileReplicateJob inline`,
      )
      await reconcileReplicateJob({ ...row, provider_kind: kind }, { claimant: "worker" })
      return
    }
    if (ELEVENLABS_KINDS.has(kind)) {
      const { reconcileElevenLabsJob } = await import("../lib/reconcile/elevenlabs.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — running reconcileElevenLabsJob inline`,
      )
      // ElevenLabs handler accepts a wider row shape (includes input_data) but
      // ignores fields it doesn't read; passing the narrow row is safe.
      await reconcileElevenLabsJob({ ...row, input_data: null }, { claimant: "worker" })
      return
    }
    if (FAL_KINDS.has(kind)) {
      const { reconcileFalJob } = await import("../lib/reconcile/fal.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — running reconcileFalJob inline`,
      )
      // reconcileFalJob recovers the fal endpoint from input_data.provider, so
      // the row must carry it (the worker's stall-retry SELECT includes input_data).
      // A Rhea request (`fal-rhea`) the dead worker left still running is read
      // to its end here, inside the live queue handler, within what is left of
      // its wait — not read once and parked for the cron's 75-minute threshold.
      await reconcileFalJob({ ...row, input_data: row.input_data ?? null }, { claimant: "worker", pollToEnd: true })
      return
    }
    if (NODARO_CLOUD_KINDS.has(kind)) {
      const { reconcileNodaroCloudJob } = await import("../lib/reconcile/nodaro-cloud.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — polling the nodaro.ai cloud job inline`,
      )
      await reconcileNodaroCloudJob({
        id: row.id,
        provider_task_id: row.provider_task_id,
        reconcile_attempts: row.reconcile_attempts,
        job_type: row.job_type,
      }, { claimant: "worker" })
      return
    }
    if (HOUSE_MODEL_KINDS.has(kind)) {
      const { reconcileHouseModelJob } = await import("../lib/reconcile/house-model.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — reading the house model's task inline`,
      )
      // Inside a live queue handler: a run the dead worker left still going is
      // read to its end here, on the model's own cadence, as the provider path
      // does — not read once and parked for the cron's staleness threshold.
      await reconcileHouseModelJob({
        id: row.id,
        provider_task_id: row.provider_task_id,
        reconcile_attempts: row.reconcile_attempts,
        job_type: row.job_type,
        input_data: row.input_data ?? null,
      }, { claimant: "worker", pollToEnd: true })
      return
    }
    if (ALTERNATE_ROUTE_KINDS.has(kind)) {
      const { reconcileAlternateRouteJob } = await import("../lib/reconcile/alternate-route.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — reading the alternate route's task inline`,
      )
      // Inside a live queue handler: a task still running is read on to the
      // worker's own budget here; one this process cannot read is left alone.
      await reconcileAlternateRouteJob({
        id: row.id,
        provider_task_id: row.provider_task_id,
        reconcile_attempts: row.reconcile_attempts,
        job_type: row.job_type,
        input_data: row.input_data ?? null,
      }, { claimant: "worker", pollToEnd: true })
      return
    }
    if (IMAGE_ROUTE_KINDS.has(kind)) {
      const { reconcileImageRouteJob } = await import("../lib/reconcile/image-route.js")
      console.log(
        `[worker:inline-reconcile] Stall-retry recovery for job ${row.id} ` +
        `(kind=${kind}, task=${row.provider_task_id}) — reading the image route's task inline`,
      )
      // Inside a live queue handler: a task still running is read on to the send's own budget here.
      await reconcileImageRouteJob({
        id: row.id,
        provider_task_id: row.provider_task_id,
        reconcile_attempts: row.reconcile_attempts,
        job_type: row.job_type,
        input_data: row.input_data ?? null,
        provider_call_started_at: row.provider_call_started_at ?? null,
      }, { claimant: "worker", pollToEnd: true })
      return
    }
    // Unknown async kind — leave to the cron's catch-all sync sweep.
    console.log(
      `[worker:inline-reconcile] Stall-retry for job ${row.id} ` +
      `(kind=${kind}, task=${row.provider_task_id}) — unknown async kind, leaving to cron`,
    )
  } catch (err) {
    // Drain (deploy SIGTERM) mid-recovery is the ONE error that must escape:
    // swallowing it completes the BullMQ job and strands the row until the
    // cron's staleness threshold. Rethrowing fails this attempt, releases the
    // lock, and the replacement process re-picks it within seconds of boot.
    if (err instanceof DrainAbortError) throw err
    // Otherwise never throw — the BullMQ job should exit successfully so the
    // next attempt isn't retried again. The cron picks up any row we couldn't
    // recover here.
    console.error(
      `[worker:inline-reconcile] Inline reconcile threw for job ${row.id} ` +
      `(kind=${kind}, task=${row.provider_task_id}); reconcile cron will retry:`,
      err instanceof Error ? err.message : err,
    )
  }
}
