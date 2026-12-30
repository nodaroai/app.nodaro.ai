import type { SupabaseClient } from "@supabase/supabase-js"
import { insertInternalJob } from "../../../lib/insert-job.js"
import { JobBlockedError } from "../../../lib/job-policy.js"
import { sideHoldChargesFor, withSideCharge } from "../../../lib/job-step-charge.js"
import { freeVideoRequestForJob, isVideoModelId } from "../../billing/free-video-limits.js"
import { deniedModelRejectionMessage, isModelDenied } from "../../../lib/surface-deny.js"
import { isModelSwitchedOff } from "../../../lib/model-switch.js"
import { routeOnlyHoldRefusal } from "../../../lib/route-only-gate.js"
import { pollForAssetId, pollJobUntilComplete } from "./_poll.js"
import { failWalletDeclinedHoldJob } from "./pipeline-hold-refusal.js"

/**
 * Args for the generic pipeline service-wrapper. Every wrapper
 * (pipelineGenerateImage, pipelineAnimateShot, pipelineGenerateSpeech,
 * pipelineLipSync, pipelineCombineVideos, pipelineExtractFrame) maps onto
 * this same 5-step shape: insert `jobs` row tagged `pipeline_id` → reserve
 * credits → enqueue the worker → poll for completion → extract URL +
 * (optionally) link the resulting asset row to the entity.
 *
 * The wrapper-specific parts (input_data shape, queue name, payload to the
 * worker, how the output URL is read from `jobs.output_data`) are passed
 * in as configuration. Everything else is identical across the 6 wrappers.
 */
export interface RunPipelineWorkerJobArgs {
  supabase: SupabaseClient
  pipelineId: string
  /** Optional entity to attribute the resulting asset row to. When set, the
   *  asset row's `pipeline_entity_id` is filled AFTER the worker writes it,
   *  so the DB trigger can cascade `pipeline_id` onto the asset. */
  pipelineEntityId?: string
  userId: string
  /** Shape stored on `jobs.input_data`. Wrapper-specific; mirrors the per-route
   *  body shape so admin/billing/cleanup paths see the same payload they would
   *  for a single-node request. */
  inputData: Record<string, unknown>
  /** BullMQ queue (currently always `videoQueue` but kept as a hook for the
   *  rare future case where a wrapper enqueues onto a different queue). */
  queueName: string
  /** Job name passed to `queue.add(jobName, payload)` — the worker's switch
   *  key (e.g., "generate-image", "image-to-video", "lip-sync"). */
  jobName: string
  /** Flat payload the worker handler destructures. Should contain `jobId` +
   *  `usageLogId` plus whatever the handler expects. Built by the wrapper. */
  buildPayload: (jobId: string, usageLogId: string) => Record<string, unknown>
  /** Credit identifier passed to `CreditsService.reserveCredits` — typically
   *  built via `buildCreditModelIdentifier()` / `buildVideoCreditModelIdentifier()`
   *  / `buildLipSyncCreditId()` for variable-priced models, or a static string
   *  like "extract-frame" / "combine-videos" for fixed-price ones. */
  modelIdentifier: string
  /** A computed amount the reservation takes instead of `modelIdentifier`'s
   *  row — what the speech services pass while length pricing is on
   *  (`speechChargeOverride`, lib/speech-estimate.ts: the one override for
   *  every seam that holds a payload). Undefined = the row, as always. */
  creditOverride?: number
  /** Asset type written by the worker's `createAssetFromJob` call. Used to
   *  scope the `pollForAssetId` lookup. */
  assetType: "image" | "video" | "audio"
  /** Reads the output URL out of `jobs.output_data`. Wrappers vary in the
   *  field name: image-gen uses `imageUrl`, video uses `videoUrl`/`url`,
   *  extract-frame uses `imageUrl`/`frameUrl`, etc. */
  pickOutputUrl: (output: Record<string, unknown>) => string | undefined
  /** Error message for the "completed without output URL" case. Wrappers
   *  vary in phrasing — e.g. "Image job completed without imageUrl in
   *  output_data" vs "combine-videos job completed without videoUrl in
   *  output_data". Passed verbatim so existing tests don't churn. */
  missingOutputError: string
}

export interface RunPipelineWorkerJobResult {
  jobId: string
  /** Asset id from `assets` table — null only in the rare race window where
   *  the asset row hasn't landed within the post-completion grace period. */
  assetId: string | null
  /** Output URL extracted from `jobs.output_data` via `pickOutputUrl`. */
  assetUrl: string
  /** Actual credits committed by the worker; falls back to 0 if commit hasn't
   *  caught up by the time we observe status=completed. */
  creditsSpent: number
}

/**
 * Generic pipeline service-wrapper. Implements the 5-step shape every
 * `pipelineXxx` wrapper repeats. Wrappers call this with their per-call
 * specifics (input_data, queue name, payload, credit identifier, output
 * reader, asset type).
 */
export async function runPipelineWorkerJob(
  args: RunPipelineWorkerJobArgs,
): Promise<RunPipelineWorkerJobResult> {
  const {
    supabase,
    pipelineId,
    pipelineEntityId,
    userId,
    inputData,
    queueName,
    jobName,
    buildPayload,
    modelIdentifier,
    creditOverride,
    assetType,
    pickOutputUrl,
    missingOutputError,
  } = args

  // 1. Create jobs row tagged with pipeline_id so admin/billing/cleanup paths
  //    can correlate this child job back to its parent pipeline. `jobName` is
  //    the worker's switch key ("generate-image", "lip-sync", …), i.e. the
  //    job_type vocabulary.
  // P14/W7: the pipeline's durable payer stamp rides the job row too (the
  // reporting pair + the DB privacy clamp), read ONCE here and reused below.
  const { getPipelineBillingContext } = await import("../pipeline-payer.js")
  const billingContext = await getPipelineBillingContext(supabase, pipelineId, userId)
  await assertJobAdmitted(args, billingContext)
  const { data: job, error: insertErr } = await insertInternalJob(
    `pipeline:${jobName}`,
    {
      user_id: userId,
      status: "pending",
      input_data: inputData,
      job_type: jobName,
      pipeline_id: pipelineId,
    },
    { client: supabase, billingContext },
  )
  // A request-gate BLOCK is a policy decision, not an insert failure. Flattened
  // into the generic error below it would reach the pipeline stage — and from
  // there the user — as "Failed to create generate-image job", hiding both the
  // reason and the fact that nothing is retryable. WS4's stage-utils codes
  // `policy_blocked` off this class.
  if (insertErr?.blocked) throw new JobBlockedError(insertErr.blocked)
  if (insertErr || !job?.id) {
    throw new Error(
      `Failed to create ${jobName} job: ${insertErr?.message ?? "no id returned"}`,
    )
  }
  const jobId = job.id as string

  // 2. Reserve credits via the canonical service. Worker commits/refunds the
  //    real cost on its own — we don't double-commit here. A computed override
  //    rides the options only when a wrapper passes one (the options are
  //    otherwise exactly what they always were).
  //    A hold a deployment's wallet declined, saying why, fails this job with
  //    the wallet's words, which the pipeline then reports.
  const { CreditsService } = await import("../../billing/credits.js")
  const reservation = await CreditsService.reserveCredits(
    userId,
    jobId,
    modelIdentifier,
    0,
    0,
    { isAppRun: false, billingContext, ...(creditOverride !== undefined ? { creditOverride } : {}) },
  ).catch(async (err: unknown) => {
    await failWalletDeclinedHoldJob(jobId, err)
    throw err
  })

  // 3. Enqueue with the flat payload shape the worker handler destructures.
  const { videoQueue } = await import("../../../lib/queue.js")
  if (queueName !== "videoQueue") {
    throw new Error(`Unsupported queue: ${queueName}`)
  }
  await videoQueue.add(jobName, buildPayload(jobId, reservation.usageLogId))

  // 4. Poll the jobs row until terminal.
  const row = await pollJobUntilComplete(supabase, jobId)
  const output = (row.output_data ?? {}) as Record<string, unknown>
  const url = pickOutputUrl(output)
  if (!url) {
    throw new Error(missingOutputError)
  }

  // 5. Optionally link the asset to the entity (DB trigger fills pipeline_id).
  //    The asset row is inserted by `createAssetFromJob` AFTER the handler
  //    resolves, so we poll briefly to give it time to land.
  const assetId = await pollForAssetId(supabase, jobId, assetType)
  if (assetId && pipelineEntityId) {
    await supabase
      .from("assets")
      .update({ pipeline_entity_id: pipelineEntityId })
      .eq("id", assetId)
  }

  return {
    jobId,
    assetId,
    assetUrl: url,
    // R53: plus the job's settled metered side holds (554).
    creditsSpent: withSideCharge(row.credits_actual ?? 0, jobId, await sideHoldChargesFor([jobId])),
  }
}

/** The job a check is asked of, before it is made. */
type JobToMake = Pick<RunPipelineWorkerJobArgs, "supabase" | "pipelineId" | "userId" | "inputData" | "jobName" | "modelIdentifier" | "creditOverride">
type PipelineBillingContext = Awaited<ReturnType<typeof import("../pipeline-payer.js").getPipelineBillingContext>>

/**
 * Throws when this job would be refused, or when the balance does not cover it
 * together with `first`, the price id of a step it needs that is charged on its
 * own. Asked before that step is paid for (the frame a continued shot starts
 * on), so a job that is refused costs nothing.
 *
 * It holds nothing: what only a hold can answer (a workspace's budget, a
 * deployment's outside wallet, credits spent in between) is still answered by
 * the job's own.
 */
export async function assertPipelineJobPayable(job: JobToMake, first: string): Promise<void> {
  const { getPipelineBillingContext } = await import("../pipeline-payer.js")
  const billingContext = await getPipelineBillingContext(job.supabase, job.pipelineId, job.userId)
  await assertJobAdmitted(job, billingContext)
  const { checkRunSetCredits, getModelCreditCostFromDB } = await import("../../billing/credits.js")
  const own = job.creditOverride ?? (await getModelCreditCostFromDB(job.modelIdentifier)).creditCost
  const balance = await checkRunSetCredits(job.userId, own + (await getModelCreditCostFromDB(first)).creditCost, { billingContext })
  if (!balance.sufficient) throw new Error(balance.message)
}

/**
 * The refusals of a job that are answered before any row or hold of it exists.
 *
 * Pipeline jobs reserve without the route guard's preflight, so the two
 * refusals that guard answers BEFORE a row exists are asked here: a model an
 * admin switched off (any job), and the free-credit video limits (a video
 * job — an account that never paid cannot reach Kling, the director's
 * default, or a long / high-resolution clip through a pipeline either).
 */
async function assertJobAdmitted(job: Omit<JobToMake, "supabase" | "pipelineId">, billingContext: PipelineBillingContext): Promise<void> {
  const { userId, jobName, modelIdentifier, inputData, creditOverride } = job
  await assertModelAdmitted(userId, jobName, modelIdentifier, inputData, billingContext, creditOverride)
  // A model served only by a route runs only where its route admission placed
  // the run, which a pipeline's hold never asks: refused before any row or hold.
  const routeOnlyRefusal = routeOnlyHoldRefusal({ priceId: modelIdentifier, jobType: jobName, input: inputData, unseen: "unadmitted" })
  if (routeOnlyRefusal) throw routeOnlyRefusal
}

/**
 * Throws the refusals the route guard answers before anything exists — the
 * reservation itself reads none of them, so without this a pipeline RAN a
 * model nobody may pick:
 *
 * 1. The deployment's model availability (`isModelDenied`: the surface
 *    profile, the admin override, the admin's switch), asked of the job's
 *    BASE model id as well as its credit id — a shot priced under a composite
 *    (`kling:5s:720p`) has no pricing row of its own to carry the switch,
 *    which lives on the base row (`lib/model-switch.ts`) — and, for a video
 *    job, of the catalog model its payload names: a row's name is not always
 *    its model's (LTX 2.3 Pro Extend is priced on
 *    `ltx-2.3-pro-extend:per-second`, and the model is `ltx-2.3-pro`).
 * 2. For a video job, the credit check's free-credit video refusal (and its
 *    own `model_disabled`, read fresh off the pricing row). Any other answer
 *    (a short balance) is left to the reservation, as before; a job that is
 *    not a video makes no check here, as before — the switch above is asked
 *    of every job.
 */
async function assertModelAdmitted(
  userId: string,
  jobName: string,
  modelIdentifier: string,
  inputData: Record<string, unknown>,
  billingContext: PipelineBillingContext,
  creditOverride: number | undefined,
): Promise<void> {
  const base = modelIdentifier.split(":")[0] || modelIdentifier
  const judged = freeVideoRequestForJob(jobName, modelIdentifier, inputData)
  // No film step offers a resolution, so a refusal on one does not ask for it.
  const video = judged && { ...judged, resolutionFixed: true }
  for (const id of new Set([base, modelIdentifier])) {
    if (isModelSwitchedOff(id)) throw new Error("This model is currently disabled")
    if (isModelDenied(id)) throw new Error(deniedModelRejectionMessage([base]))
  }
  // Only a provider that is itself a catalog video id: a mode twin such as
  // Grok Imagine's text-to-video `grok` shares its id with the IMAGE model.
  if (video && video.provider !== base && isVideoModelId(video.provider)) {
    if (isModelSwitchedOff(video.provider)) throw new Error("This model is currently disabled")
    if (isModelDenied(video.provider)) throw new Error(deniedModelRejectionMessage([video.provider]))
  }
  if (!video && !isVideoModelId(base)) return
  const { CreditsService } = await import("../../billing/credits.js")
  const check = await CreditsService.checkCredits(userId, modelIdentifier, false, creditOverride, { billingContext, ...(video ? { video } : {}) })
  if (check.allowed) return
  if (check.code === "model_disabled") throw new Error(check.error ?? "This model is currently disabled")
  if (check.code === "free_video_limit") throw new Error(check.error ?? "Not available on free credits")
}
