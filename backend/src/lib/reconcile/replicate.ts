import { replicateOutputCost } from "../../providers/replicate/output-cost.js"
import { kling3OmniCostUsd } from "../../providers/replicate/kling-omni-cost.js"
import { kling3OmniRender, type Kling3OmniRequest } from "../../providers/kling3-omni-render.js"
import { extractCost } from "../../providers/replicate/client.js"
import { FACE_SWAP_COST_MODEL_KEY } from "../../providers/replicate/face-swap.js"
import { isLipSyncChargedAtRunCost, usdToCredits } from "@nodaro/shared/credits"
import { isKling3OmniProvider } from "@nodaro/shared/models"
import { faceSwapSettle } from "../face-swap-input.js"
import { TOPAZ_VIDEO_UNIT_CREDIT_ID } from "@nodaro/render-rules"
import { topazBilledUnits } from "../../providers/replicate/topaz-units.js"
import { unitRateBaseCredits } from "../credit-base-cost.js"
import { replicateFailureMessage } from "../../providers/replicate/failure-messages.js"
import { config } from "../config.js"
import { supabase } from "../supabase.js"
import { markJobFailed, FAILABLE_STATUSES } from "../job-failure.js"
import { withoutForeignLinksInText } from "../own-links.js"
import { finalizeJobWithMedia, isFinalizeJobType, NOT_GENERIC_RECOVERABLE, loadUsageLogId } from "../job-finalize.js"
import { recoveredMaskComposite } from "./mask-paste-back.js"
import { recoveredFaceSwapWithAudio } from "./face-swap-audio.js"
import { redactProviderDetail, logProviderFailure } from "../provider-error-detail.js"
import type { ReconcileOpts } from "./kie.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { deleteCharacterLora } from "../../providers/replicate/training.js"
import { bumpAttemptsOrExhaust } from "./bump-attempts.js"
import { isEntityMediaJobType, recoverEntityJob } from "./entity-recovery.js"
import { loopTrimAddonForReconcile } from "./loop-trim-refund.js"
import {
  mapWhisperOutput,
  mapFastWhisperOutput,
  type WhisperOutput,
  type FastWhisperOutput,
} from "../../providers/audio/transcribe-output.js"
import { markJobCompleted, commitJobCredits } from "../../workers/shared.js"
import { completedJobColumns } from "../job-status.js"

export interface ReplicateJobRow {
  id: string
  provider_kind: string | null
  provider_task_id: string | null
  reconcile_attempts: number
  job_type: string | null
  input_data?: Record<string, unknown> | null
}

interface ReplicatePrediction {
  id: string
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled"
  output?: string | string[] | null
  error?: string | null
  metrics?: { predict_time?: number }
}

interface ReplicateTraining {
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled"
  output?: { version?: string } | null
  version?: string
  error?: string | null
}

interface InflightCharacter {
  id: string
  user_id: string
  lora_training_replicate_id: string
  deleted_at: string | null
}

async function fetchReplicatePrediction(
  predictionId: string,
): Promise<ReplicatePrediction | null> {
  try {
    const res = await fetch(
      `https://api.replicate.com/v1/predictions/${predictionId}`,
      { headers: { Authorization: `Bearer ${config.REPLICATE_API_TOKEN}` } },
    )
    if (!res.ok) {
      console.warn(`[reconcile/replicate] GET prediction ${predictionId} → ${res.status}`)
      return null
    }
    return (await res.json()) as ReplicatePrediction
  } catch (err) {
    console.warn(
      `[reconcile/replicate] fetch ${predictionId} threw: ${(err as Error).message}`,
    )
    return null
  }
}

async function fetchReplicateTraining(
  trainingId: string,
): Promise<ReplicateTraining | null> {
  try {
    const res = await fetch(
      `https://api.replicate.com/v1/trainings/${trainingId}`,
      { headers: { Authorization: `Bearer ${config.REPLICATE_API_TOKEN}` } },
    )
    if (!res.ok) {
      console.warn(`[reconcile/replicate] GET training ${trainingId} → ${res.status}`)
      return null
    }
    return (await res.json()) as ReplicateTraining
  } catch (err) {
    console.warn(
      `[reconcile/replicate] fetch training ${trainingId} threw: ${(err as Error).message}`,
    )
    return null
  }
}

/**
 * Find the `characters` row tied to a stuck Replicate training. The link is
 * `characters.lora_training_replicate_id = jobs.provider_task_id` (set when
 * the training was dispatched). Returns null when no matching character is
 * found (orphan job; caller bumps attempts).
 */
async function findCharacterForTraining(
  trainingId: string,
): Promise<InflightCharacter | null> {
  const { data } = await supabase
    .from("characters")
    .select("id, user_id, lora_training_replicate_id, deleted_at")
    .eq("lora_training_replicate_id", trainingId)
    .limit(1)
    .single()
  return (data as InflightCharacter | null) ?? null
}

/**
 * Apply a terminal Replicate training status to the linked character +
 * the originating job row. Mirrors the webhook handler's monotonic
 * state guards: `.not("status", "in", "(...)")` blocks regressions when
 * a later webhook delivery races us.
 */
async function applyTrainingTerminalStatus(
  jobId: string,
  character: InflightCharacter,
  remote: ReplicateTraining,
): Promise<void> {
  if (remote.status === "succeeded") {
    const versionStr = remote.version ?? remote.output?.version ?? null
    await supabase
      .from("characters")
      .update({
        lora_training_status: "succeeded",
        lora_replicate_version: versionStr,
        lora_trained_at: new Date().toISOString(),
        lora_training_error: null,
      })
      .eq("id", character.id)
      .eq("user_id", character.user_id)
      .not("lora_training_status", "in", "(succeeded,cancelled)")

    // A LoRA training completion is a MODEL, not a media publication — it has
    // no output_data to moderate and no worker to route through, so it stays a
    // direct write (WS2's COMPLETED_ALLOWLIST records exactly that reason).
    // What it may NOT keep is the NEGATIVE status filter: `.not("status","in",
    // "(completed,failed,cancelled)")` matches `pending_review`, so a widened
    // vocabulary turns it into a writer that can complete a held row. Positive
    // filter, same set, no hazard (spec §17.1).
    await supabase
      .from("jobs")
      .update({
        status: "completed",
        ...completedJobColumns(),
      })
      .eq("id", jobId)
      .eq("user_id", character.user_id)
      .in("status", [...FAILABLE_STATUSES])

    if (character.deleted_at) {
      // Soft-deleted between dispatch and reconciliation — clean up the
      // orphan Replicate model. Idempotent (404 swallowed).
      await deleteCharacterLora(`nodaroai/char-${character.id}`)
    }
  } else if (remote.status === "failed" || remote.status === "canceled") {
    const finalStatus = remote.status === "canceled" ? "cancelled" : "failed"
    // remote.error is raw provider text. Redact it once, then use the SAME
    // redacted text everywhere a training owner can read it: jobs.error_detail
    // (admin-only) AND characters.lora_training_error, which the owner reads
    // directly via GET /v1/character-training/:id/status (M-2b — never raw
    // provider text on a user-visible surface).
    const detail = redactProviderDetail(remote.error) ?? `upstream ${remote.status}`
    await supabase
      .from("characters")
      .update({
        lora_training_status: finalStatus,
        lora_training_error: detail,
      })
      .eq("id", character.id)
      .eq("user_id", character.user_id)
      .not("lora_training_status", "in", "(succeeded,cancelled)")

    // The FAILED arm joins the one failure writer (markJobFailed); the
    // CANCELLED arm is not a failure, so it stays a direct write — both with a
    // positive status filter for the reason above.
    if (finalStatus === "failed") {
      await markJobFailed(jobId, {
        error_message: "Character training failed. Please try again.",
        error_detail: detail,
        from: FAILABLE_STATUSES,
      })
    } else {
      await supabase
        .from("jobs")
        .update({
          status: "cancelled",
          error_message: "Character training was cancelled.",
          // A direct failure-text write: its links that are not ours are replaced, as the funnel's are (lib/job-failure.ts).
          error_detail: withoutForeignLinksInText(detail),
          completed_at: new Date().toISOString(),
        })
        .eq("id", jobId)
        .eq("user_id", character.user_id)
        .in("status", [...FAILABLE_STATUSES])
    }
    await refundReservedCreditsForJob(jobId).catch(() => {})
  }
  // starting/processing → still in flight, caller bumps attempts
}

/**
 * `reason` is the USER-FACING string (it lands in `jobs.error_message`, which
 * `GET /v1/jobs/:id` and the app-report sweep both read). `detail` is the raw
 * provider text — redacted by the CALLER via `redactProviderDetail` /
 * `providerDetailOf` and written to the admin-only `jobs.error_detail` (W0,
 * migration 368). Never pass raw provider text as `reason`: that is exactly
 * how vendor stack traces and signed URLs reached job owners.
 *
 * Written UNCONDITIONALLY, matching `reconcile/kie.ts:244` — one shape for
 * one column (M-2b). `null` means "this writer had no provider text", and
 * recording that null is the honest answer.
 */
async function markFailed(jobId: string, reason: string, detail: string | null = null): Promise<void> {
  // Log BEFORE the write: this module had no per-job output at all, so a
  // cron-failed job was invisible in Railway (spec §11.3).
  logProviderFailure("reconcile/replicate", jobId, reason, detail)
  // The CAS lives in markJobFailed now (FAILABLE_STATUSES): never trample a job
  // a concurrent writer flipped to completed/cancelled, and never take a
  // `pending_review` row — a held job is out of every reconcile sweep's reach
  // by construction (spec D11).
  await markJobFailed(jobId, {
    error_message: reason,
    error_detail: detail,
    reconcile_last_error: "upstream_failed",
  })
}

/** The media URL(s) a succeeded prediction carries: a bare string, or an array
 *  of them. Shared by the entity lane and the generic finalize path so one
 *  output shape cannot mean two different things — and EMPTY strings are not
 *  URLs, which is what the old denylist branch encoded inline as
 *  `out === "" || (Array.isArray(out) && out.length === 0)`. */
function predictionOutputUrls(out: unknown): string[] {
  const raw = Array.isArray(out) ? out : typeof out === "string" ? [out] : []
  return raw.filter((x): x is string => typeof x === "string" && x.length > 0)
}

/**
 * Reconcile a stuck Replicate job. Polls /v1/predictions/:id once, then:
 *   - status=succeeded → finalize with output URL(s)
 *   - status=failed|canceled → markFailed + refund
 *   - status=starting|processing → bumpAttemptsOrExhaust
 *
 * For `provider_kind="replicate-training"`, fetches the training via
 * `/v1/trainings/:id`, looks up the linked `characters` row, and applies
 * the same terminal-state updates the LoRA webhook handler would have.
 * Replaces the standalone reconcileOrphanedTrainings cron (deleted in P3.5).
 */
export async function reconcileReplicateJob(row: ReplicateJobRow, opts?: ReconcileOpts): Promise<void> {
  if (!row.provider_task_id) return

  if (row.provider_kind === "replicate-training") {
    const remote = await fetchReplicateTraining(row.provider_task_id)
    if (!remote) {
      await bumpAttemptsOrExhaust(row.id, "fetch training failed")
      return
    }
    if (remote.status === "starting" || remote.status === "processing") {
      await bumpAttemptsOrExhaust(row.id, `training still ${remote.status}`)
      return
    }
    // Terminal — find the character + apply the same updates the webhook
    // handler would have. Skip silently if no character is linked (orphan job).
    const character = await findCharacterForTraining(row.provider_task_id)
    if (!character) {
      await bumpAttemptsOrExhaust(row.id, "no character linked to training")
      return
    }
    // P0.1 (audit Blocker B1): terminal-status application must bump on
    // failure — an uncaught throw here only increments the cron's error
    // counter and the row retries identically forever.
    try {
      await applyTrainingTerminalStatus(row.id, character, remote)
    } catch (err) {
      await bumpAttemptsOrExhaust(row.id, err)
    }
    return
  }

  // replicate-prediction path
  const pred = await fetchReplicatePrediction(row.provider_task_id)
  if (!pred) {
    await bumpAttemptsOrExhaust(row.id, "fetch failed")
    return
  }

  if (pred.status === "starting" || pred.status === "processing") {
    await bumpAttemptsOrExhaust(row.id, `still ${pred.status}`)
    return
  }

  if (pred.status === "failed" || pred.status === "canceled") {
    // A recognised failure signature gets the honest sentence instead of the
    // generic "please try again" — the SAME normalizer the worker lane uses
    // (providers/replicate/failure-messages.ts), scoped by job_type so a
    // generic library error is never read as a verdict for another model.
    const recognised =
      pred.status === "failed" ? replicateFailureMessage(row.job_type, pred.error) : null
    await markFailed(
      row.id,
      pred.status === "canceled"
        ? "Generation was cancelled by the provider."
        : recognised ?? "Generation failed on the provider. Please try again.",
      // pred.error is raw provider text — redact it before it reaches
      // error_detail (M-2b); never pass it through as-is.
      redactProviderDetail(pred.error) ?? `upstream ${pred.status}`,
    )
    await refundReservedCreditsForJob(row.id)
    return
  }

  // Text-output predictions (transcribe). `audio-ai.ts:279` persists the
  // prediction id under provider_kind="replicate-prediction", but the handler
  // writes {text, language, segments} — no URL. The generic path below found
  // none, called markFailed("succeeded but no output URLs") and refunded a job
  // the provider had already produced. Recover it through the SAME shape the
  // handler writes; never through finalizeJobWithMedia (it would try to upload
  // text as audio). transcribe stays a NOT_GENERIC_RECOVERABLE member (the
  // denylist below is the backstop for every OTHER caller of this function),
  // but this branch runs and unconditionally returns (success OR empty-
  // transcript failure) before that denylist is ever reached, so the two
  // paths never double-handle the same row.
  if (row.job_type === "transcribe") {
    const provider = (row.input_data?.provider as string | undefined) ?? "whisper"
    const wordTimestamps = row.input_data?.wordTimestamps === true
    const raw = pred.output as Record<string, unknown> | null | undefined
    const shaped = raw
      ? provider === "incredibly-fast-whisper"
        ? mapFastWhisperOutput(raw as FastWhisperOutput, {
            language: row.input_data?.language as string | undefined,
            wordTimestamps,
          })
        : mapWhisperOutput(raw as WhisperOutput, { wordTimestamps })
      : null
    if (!shaped || shaped.text.length === 0) {
      await markFailed(
        row.id,
        "The provider returned no transcript. Your credits were refunded.",
        `transcribe recovery: empty output (provider=${provider})`,
      )
      await refundReservedCreditsForJob(row.id)
      return
    }
    // What Replicate billed for the prediction (its GPU seconds at the
    // engine's rate), recorded as the worker records it. The commit below
    // takes no cost: the reservation is committed.
    const billedCost = extractCost(
      pred.metrics as Record<string, unknown> | undefined,
      provider === "incredibly-fast-whisper" ? "incredibly-fast-whisper" : "whisper",
    )
    const ok = await markJobCompleted(row.id, {
      output_data: shaped as unknown as Record<string, unknown>,
      ...(billedCost !== null ? { provider_cost: billedCost } : {}),
    })
    if (!ok) return
    await commitJobCredits(await loadUsageLogId(row.id), row.id)
    return
  }

  // Entity studios (Character / Face / Object / Creature / Location) are their
  // own completion writers, so the generic finalize below would complete the
  // job with the result invisible in the studio. They are NOT unrecoverable:
  // this lane runs the SAME completion tail the worker runs
  // (`lib/entity-finalize.ts`) with the attach spec read off `jobs.input_data`.
  // Entity images reach Replicate through `providerKindForImageModel` (every
  // REPLICATE_IMAGE_MODEL_IDS member + flux-lora-character), so this is a live
  // path, not a backstop. Returns unconditionally, so the denylist below never
  // double-handles the row.
  if (isEntityMediaJobType(row.job_type)) {
    const entityUrls = predictionOutputUrls(pred.output)
    if (entityUrls.length === 0) {
      await markFailed(
        row.id,
        "The provider returned a result we could not read. Your credits were refunded.",
        `empty provider output for ${row.job_type}`,
      )
      await refundReservedCreditsForJob(row.id)
      return
    }
    try {
      await recoverEntityJob({
        jobId: row.id,
        jobType: row.job_type,
        url: entityUrls[0]!,
        claimant: opts?.claimant ?? "cron",
      })
    } catch (err) {
      await bumpAttemptsOrExhaust(row.id, err)
    }
    return
  }

  // Types with their own completion writer, and unknown/NULL types, must not
  // reach finalize (same rationale as kie.ts's twin guard, M-4a/M-4b).
  if (NOT_GENERIC_RECOVERABLE.has(row.job_type ?? "")) {
    // A NOT_GENERIC_RECOVERABLE row (e.g. an entity/DAG handler dispatched
    // through a Replicate image model — image-ai.ts / entity.ts via
    // providerKindForImageModel) can still reach this point with a genuinely
    // EMPTY succeeded output: an empty string or an empty array. (An object
    // output — transcribe's shape above — still counts as "has output", but
    // transcribe already returned above and never reaches this branch.) That
    // is just as unrecoverable as "no output URLs" below, so fail it the same
    // way immediately instead of bumping it for up to 18 ticks first.
    const out = pred.output
    const isEmptyOutput = out === "" || (Array.isArray(out) && out.length === 0)
    if (isEmptyOutput) {
      await markFailed(
        row.id,
        "The provider returned a result we could not read. Your credits were refunded.",
        `empty provider output for ${row.job_type}`,
      )
      await refundReservedCreditsForJob(row.id)
      return
    }
    await bumpAttemptsOrExhaust(row.id, `not generically recoverable: ${row.job_type}`)
    return
  }
  if (!isFinalizeJobType(row.job_type)) {
    await bumpAttemptsOrExhaust(row.id, `unknown job_type for finalize: ${row.job_type ?? "null"}`)
    return
  }

  // succeeded
  const urls = predictionOutputUrls(pred.output)
  if (urls.length === 0) {
    await markFailed(
      row.id,
      "The provider returned a result we could not read. Your credits were refunded.",
      `succeeded but no output URLs (job_type=${row.job_type ?? "null"})`,
    )
    await refundReservedCreditsForJob(row.id)
    return
  }
  const providerMs = pred.metrics?.predict_time
    ? Math.round(pred.metrics.predict_time * 1000)
    : undefined
  // P0.1 (audit Blocker B1): the post-poll completion phase must bump on
  // failure so deterministic failures exhaust to refund+anomaly instead of
  // looping at every cron tick forever (see kie.ts twin for the full story).
  try {
    // i2v + loopTrim.enabled (single-node): addon comes OFF the commit,
    // applied by finalize post-completion (audit P0.3 — see kie.ts twin).
    const loopTrimAddon = loopTrimAddonForReconcile(row.job_type, row.input_data ?? null)

    const outputCost = row.job_type === "lip-sync"
      ? await replicateOutputCost(String(row.input_data?.provider ?? ""), urls[0]!) : null
    // A recovered Face Swap records what Replicate billed for the prediction
    // (its GPU seconds at the model's rate) and settles as its worker does:
    // within its row the reservation is committed, past it the run's cost is
    // charged, collected above the hold (`faceSwapSettle`).
    const billedCost = row.job_type === "face-swap"
      ? extractCost(pred.metrics as Record<string, unknown> | undefined, FACE_SWAP_COST_MODEL_KEY) : null
    const faceSwapSettleFields = row.job_type === "face-swap" ? await faceSwapSettle(billedCost) : {}
    // A recovered LatentSync run is charged what its prediction cost, as its
    // worker charges it (marked up once, never above the bucket it held), never
    // the whole hold.
    const lipSyncProvider = String(row.input_data?.provider ?? row.input_data?.resolvedModel ?? "")
    const lipSyncRunCost = row.job_type === "lip-sync" && isLipSyncChargedAtRunCost(lipSyncProvider)
      ? extractCost(pred.metrics as Record<string, unknown> | undefined, lipSyncProvider) : null
    // A recovered Kling 3 Omni run records what its worker records: Replicate's
    // rate for the seconds, resolution and sound its request renders.
    const omniRender = isKling3OmniProvider(row.input_data?.provider as string | undefined) ? kling3OmniRender(row.input_data as Kling3OmniRequest) : undefined
    const omniCost = omniRender ? kling3OmniCostUsd(omniRender.resolution, omniRender.sound, omniRender.seconds) : null
    // A Topaz video upscale is charged the units the prediction reports (the
    // worker's own settlement), never the whole hold it reserved.
    const topazUnits = row.job_type === "video-upscale"
      ? topazBilledUnits(pred.metrics as Record<string, unknown> | undefined)
      : undefined
    const meteredBaseCredits = topazUnits !== undefined
      ? await unitRateBaseCredits(TOPAZ_VIDEO_UNIT_CREDIT_ID, topazUnits)
      : lipSyncRunCost !== null && lipSyncRunCost > 0
        ? usdToCredits(lipSyncRunCost)
        : undefined
    // A recovered inpaint gets the composite its worker runs before finalize
    // (a failure throws into the catch below, never a raw result finalized).
    const composite = await recoveredMaskComposite(row, urls[0]!)
    // A recovered Face Swap gets the source clip's sound back, as its worker's
    // delivery does (the swap model returns the picture only).
    const swapWithSound = await recoveredFaceSwapWithAudio(row, urls[0]!)
    await finalizeJobWithMedia({
      jobId: row.id,
      jobType: row.job_type,
      claimant: opts?.claimant ?? "cron",
      ...(loopTrimAddon > 0 && { loopTrimAddonRefundCredits: loopTrimAddon }),
      ...(meteredBaseCredits !== undefined ? { meteredBaseCredits } : {}),
      ...(composite?.extraOutputData && { extraOutputData: composite.extraOutputData }),
      result: {
        url: composite?.url ?? swapWithSound ?? urls[0]!,
        extraUrls: composite ? [] : urls.slice(1),
        cost: outputCost ?? billedCost ?? lipSyncRunCost ?? omniCost,
        ...(omniCost !== null && { costBasis: "formula" as const }),
        ...faceSwapSettleFields,
        providerUsed: "replicate",
        providerMs,
      },
    })
  } catch (err) {
    await bumpAttemptsOrExhaust(row.id, err)
  }
}
