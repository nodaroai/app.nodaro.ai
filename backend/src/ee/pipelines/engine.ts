import type { SupabaseClient } from "@supabase/supabase-js"
import { PIPELINE_STAGE_NAMES, type JsonPatch, type PipelineStageName } from "@nodaro/shared/pipeline"
import { resolveEffectiveTier } from "@nodaro/shared/credits"
import { coverageOf } from "../../lib/deployment-payer.js"
import { runScriptStage } from "./stages/script.js"
import { pipelineEvents } from "./events.js"
import { incrementCriticRetry, failPipelineWithCriticReason } from "./stage-utils.js"
import { validateCanvasAgainstPlan, getStageExpectedEntityIds } from "./drift.js"
import { applyStageEdit } from "./chat/apply-stage-edit.js"
import { creditAdmittedPipelineWait } from "../../lib/concurrency-lanes/coordinator-wait.js"
import { deniedCapabilityForUser } from "../../lib/availability-viewer.js"
import { FILM_PIPELINE_FEATURE } from "../../lib/availability-override.js"

export interface DriveArgs {
  supabase: SupabaseClient
  pipelineId: string
}

// Canonical ordering used to pick the next pending stage when no in-flight row
// exists. `PIPELINE_STAGE_NAMES` in @nodaro/shared is the single source of
// truth for stage names + ordering — backing PipelineStageNameSchema (consumed
// by SSE event validators) AND this engine's ordered walk.
const STAGE_ORDER = PIPELINE_STAGE_NAMES
type StageOrderName = PipelineStageName

/** The statuses a drive's claim (`running`) moves a pipeline from: every open one (migration 132's CHECK). */
export const PIPELINE_CLAIM_STATUSES = ["queued", "running", "awaiting_approval"] as const

/**
 * Engine entry. Reads the pipeline row, picks the next stage to run based on
 * `pipeline_stages` state, dispatches the corresponding stage orchestrator, and
 * advances through Stages 1–5 → `completed`. Returns early when a stage is
 * `awaiting_approval` (user must drive) or when the pipeline is in a terminal
 * state.
 */
export async function drivePipeline(args: DriveArgs): Promise<void> {
  const { supabase, pipelineId } = args
  const { data: pipeline, error } = await supabase
    .from("pipelines")
    .select("*")
    .eq("id", pipelineId)
    .single()
  if (error || !pipeline) throw new Error(`Pipeline ${pipelineId} not found`)

  if (pipeline.status === "cancelled" || pipeline.status === "failed" || pipeline.status === "completed" || pipeline.status === "forked") {
    return // nothing to do
  }

  // THE CLAIM: a compare-and-set from the statuses a drive may start or go
  // on from. The row read above can be stale by now — a Cancel, or the
  // concurrency lanes' queue timeout failing a pipeline that still waited,
  // may have ended it — and a drive that claims nothing runs nothing: no
  // stage, no charge, no status event. A claim the database could not answer
  // goes on, as the plain write always did.
  const claim = await supabase
    .from("pipelines")
    .update({ status: "running" })
    .eq("id", pipelineId)
    .in("status", [...PIPELINE_CLAIM_STATUSES])
    .select("id")
  if (!claim.error && (!Array.isArray(claim.data) || claim.data.length === 0)) {
    console.warn(`[pipeline] ${pipelineId} ended before its drive claimed it (cancelled, timed out in its queue, or deleted) — not driving it`)
    return
  }
  // A pipeline that waited for its run slot (concurrency lanes) starts now: that wait stays off its clocks.
  // Credited from the row as read (still `queued`), only once the drive is really going on.
  await creditAdmittedPipelineWait(supabase as unknown as Parameters<typeof creditAdmittedPipelineWait>[0], pipeline as Record<string, unknown>)
  pipelineEvents.publish({ type: "pipeline:status", pipelineId, status: "running" })

  // Determine current stage by reading pipeline_stages.
  const { data: stages } = await supabase
    .from("pipeline_stages")
    .select("stage_name, status, stage_order")
    .eq("pipeline_id", pipelineId)
    .order("stage_order", { ascending: true })

  const stageRows = (stages ?? []) as Array<{
    stage_name: string
    status: string
    stage_order: number
  }>

  // First non-terminal stage row, in stage_order. Status counts as "in flight"
  // unless it's approved/cancelled/failed.
  const nextStage = stageRows.find(
    (s) => s.status !== "approved" && s.status !== "cancelled" && s.status !== "failed",
  )

  // If no in-flight stage, find the next pending stage to insert.
  let stageToRun: StageOrderName
  if (nextStage) {
    if (nextStage.status === "awaiting_approval") return // wait for user
    stageToRun = nextStage.stage_name as StageOrderName
  } else {
    // All current rows approved — advance to next pending stage in sequence.
    const approvedRows = stageRows.filter((s) => s.status === "approved")
    const lastApproved = approvedRows[approvedRows.length - 1]
    const lastIdx = lastApproved
      ? STAGE_ORDER.indexOf(lastApproved.stage_name as StageOrderName)
      : -1
    if (lastIdx + 1 >= STAGE_ORDER.length) {
      // Phase 1C.1: after Stage 8 (post_merge) the pipeline is completed.
      // Stage 8's own handler also flips `pipelines.status` and publishes
      // `pipeline:completed`; this branch is a defensive fallback for the
      // theoretical case where every stage row is approved but the pipeline
      // row didn't move yet.
      await supabase.from("pipelines").update({ status: "completed" }).eq("id", pipelineId)
      const { settleFinishedFilm } = await import("./film-settle.js")
      await settleFinishedFilm(supabase, pipelineId)
      pipelineEvents.publish({ type: "pipeline:status", pipelineId, status: "completed" })
      pipelineEvents.publish({ type: "pipeline:done", pipelineId })
      return
    }
    // For a freshly-queued pipeline (no stage rows yet), lastIdx is -1 and
    // STAGE_ORDER[-1 + 1] = STAGE_ORDER[0] = "script". The script handler
    // calls `ensureStageRow` to insert the script `pipeline_stages` row at
    // dispatch time. Removing the `lastIdx < 0` short-circuit (which used to
    // wrap into this branch) is critical — otherwise fresh pipelines mark
    // `completed` before Stage 1 ever runs (caught by Phase 1D.2a L1 review).
    stageToRun = STAGE_ORDER[lastIdx + 1]!
  }

  // Phase 1B.4 drift detection — only meaningful Stage 2 onwards, since
  // Stage 1 is the script generator and there are no prior entities to
  // diverge from. When drift is detected, pause the stage at
  // awaiting_approval with `awaiting_reason='canvas_drift'`; the panel
  // renders the DriftBanner and the user picks resolution
  // (regenerate / fork / abandon).
  if (stageToRun !== "script") {
    const expectedIds = await getStageExpectedEntityIds(supabase, pipelineId)
    const drift = await validateCanvasAgainstPlan(
      supabase,
      pipelineId,
      expectedIds,
      stageToRun,
    )
    if (!drift.ok) {
      // Find the pipeline_stages row for this stage (may not exist yet — only
      // pause if it does; the engine inserts the row at stage-start otherwise).
      const { data: stageRow } = await supabase
        .from("pipeline_stages")
        .select("id")
        .eq("pipeline_id", pipelineId)
        .eq("stage_name", stageToRun)
        .maybeSingle()
      if (stageRow?.id) {
        await supabase
          .from("pipeline_stages")
          .update({
            status: "awaiting_approval",
            awaiting_reason: "canvas_drift",
          })
          .eq("id", stageRow.id)
      }
      await supabase
        .from("pipelines")
        .update({ status: "awaiting_approval" })
        .eq("id", pipelineId)
      pipelineEvents.publish({
        type: "pipeline:status",
        pipelineId,
        status: "awaiting_approval",
      })
      return
    }
  }

  // The deployment's availability of the film pipeline (`film-pipeline`),
  // asked again before every stage it runs — as the workflow orchestrator asks
  // a node's availability before each node it runs. Every POST that starts or
  // continues a pipeline is refused at its door (lib/film-pipeline-availability.ts),
  // but an auto-mode run, the reconcile cron and a resume go on with no request:
  // where the feature is now withheld from the pipeline's owner, the next stage
  // does not start and the pipeline fails, its unspent reservation refunded.
  // A pipeline paused at an approval gate stays paused (returned above). On a
  // deployment with no node lists and no override nothing is refused.
  const withheld = await deniedCapabilityForUser(FILM_PIPELINE_FEATURE, undefined, pipeline.user_id)
  if (withheld) {
    console.warn(`[pipeline] ${pipelineId}: ${withheld} is not available to its owner — failing it before stage ${stageToRun}`)
    await failPipelineWithCriticReason({
      supabase,
      pipelineId,
      failureReason: "node_not_available",
      stageName: stageToRun,
      pipelineRow: pipeline,
    })
    return
  }

  // Dispatch.
  const userTier = await resolveUserTier(supabase, pipelineId, pipeline.user_id)

  if (stageToRun === "script") {
    await runScriptAndPersist(args, pipeline, userTier)
    return
  }
  // Phase 1D.2a §4.1 (G1/G2/G3): pass the pipeline's mode through to the
  // entity stages so they can short-circuit the approval gates under
  // `mode === "auto"`. Manual/guided modes preserve the prior pause-for-user
  // behavior.
  const pipelineMode = ((pipeline as { mode?: string }).mode ?? "manual") as
    | "manual"
    | "auto"
    | "guided"
  if (stageToRun === "characters") {
    const { runCharactersStage } = await import("./stages/characters.js")
    await runCharactersStage({
      supabase,
      pipelineId,
      userId: pipeline.user_id,
      userTier,
      mode: pipelineMode,
      config: pipeline.config ?? undefined,
    })
    return
  }
  if (stageToRun === "objects") {
    const { runObjectsStage } = await import("./stages/objects.js")
    await runObjectsStage({
      supabase,
      pipelineId,
      userId: pipeline.user_id,
      userTier,
      mode: pipelineMode,
      config: pipeline.config ?? undefined,
    })
    return
  }
  if (stageToRun === "locations") {
    const { runLocationsStage } = await import("./stages/locations.js")
    await runLocationsStage({
      supabase,
      pipelineId,
      userId: pipeline.user_id,
      userTier,
      mode: pipelineMode,
      config: pipeline.config ?? undefined,
    })
    return
  }
  if (stageToRun === "shot_list") {
    const { runShotListStage } = await import("./stages/shot-list.js")
    await runShotListStage({
      supabase,
      pipelineId,
      userId: pipeline.user_id,
      userTier,
      mode: pipelineMode,
      config: pipeline.config ?? undefined,
    })
    return
  }
  if (stageToRun === "scene_images") {
    const { runSceneImagesStage } = await import("./stages/scene-images.js")
    await runSceneImagesStage({
      supabase,
      pipelineId,
      userId: pipeline.user_id,
      userTier,
      mode: pipelineMode,
      config: pipeline.config ?? undefined,
    })
    return
  }
  if (stageToRun === "animate_audio_edit") {
    const { runAnimateAudioEditStage } = await import("./stages/animate-audio-edit.js")
    await runAnimateAudioEditStage({ supabase, pipelineId, userId: pipeline.user_id, userTier })
    return
  }
  if (stageToRun === "post_merge") {
    const { runPostMergeStage } = await import("./stages/post-merge.js")
    await runPostMergeStage({ supabase, pipelineId, userId: pipeline.user_id, userTier })
    return
  }
  // Exhaustive switch — should never reach.
  throw new Error(`Unknown stage to run: ${stageToRun as string}`)
}

/**
 * Stage 1 (Script) dispatch + outcome persistence. Extracted so `drivePipeline`'s
 * switch stays tight. `pipeline` carries the loose shape `select("*").single()`
 * returns from the un-typed supabase client; we trust the schema since the row
 * was already loaded by `drivePipeline`.
 */
async function runScriptAndPersist(
  args: DriveArgs,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pipeline: any,
  userTier: string,
): Promise<void> {
  const { supabase, pipelineId } = args
  const outcome = await runScriptStage({
    supabase,
    pipelineId,
    userId: pipeline.user_id,
    storyPrompt: pipeline.input_prompt,
    targetDurationSeconds: pipeline.target_duration_seconds,
    format: pipeline.format,
    outputResolution: pipeline.output_resolution,
    language: pipeline.language,
    mode: pipeline.mode,
    activationMode: pipeline.activation_mode,
    userTier,
    styleDirectives: pipeline.style_directives ?? undefined,
    config: pipeline.config ?? undefined,
  })

  if (outcome.status === "failed") {
    // Phase 1D.2c follow-up: delegate to `failPipelineWithCriticReason` — the
    // same shared helper used by Stage 2/4/7 auto-mode aggregators (extended
    // to also accept Stage 1's `critic_feedback` blob). The previous inline
    // body did the same triple-update (pipeline_stages + pipelines + SSE) +
    // refund; consolidating into the helper preserves behavior bit-for-bit
    // and removes the last duplicate site.
    //
    // /simplify pass-2: the helper now derives `userId` + `refundCredits`
    // from `pipelineRow` directly. `outputPatch: null` opts Stage 1 out of
    // the default `output: { failure_reason }` write — Stage 1's failure
    // surface is the `critic_feedback` blob, not the `output` column.
    await failPipelineWithCriticReason({
      supabase,
      pipelineId,
      failureReason: outcome.reason,
      stageName: "script",
      pipelineRow: pipeline,
      criticFeedback: {
        failure_detail: outcome.failure_detail,
      },
      outputPatch: null,
    })
    return
  }

  // outcome.status === 'approved' (auto-mode) or 'awaiting_approval' (manual-mode).
  // Both arms share the same payload — write the same pipeline_stages.output and
  // critic_feedback regardless of which arm fired.
  const stageStatus = outcome.status // 'approved' | 'awaiting_approval'
  const criticFeedback = {
    script: outcome.scriptCritic,
    cast_coverage: outcome.castCoverageCritic,
    locations_coverage: outcome.locationsCoverageCritic,
    objects_validation: outcome.objectsValidation,
  } as unknown as Record<string, unknown>

  await supabase
    .from("pipeline_stages")
    .update({
      status: stageStatus,
      output: { plan: outcome.plan } as unknown as Record<string, unknown>,
      critic_feedback: criticFeedback,
      completed_at: new Date().toISOString(),
    })
    .eq("pipeline_id", pipelineId)
    .eq("stage_name", "script")

  if (stageStatus === "approved") {
    // Auto-mode: don't pause the pipeline. The engine re-enqueue happens via
    // `approveScriptStage` -> queue; mirror that here so the next stage starts.
    pipelineEvents.publish({
      type: "stage:status",
      pipelineId,
      stageName: "script",
      status: "approved",
      output: outcome.plan,
      criticFeedback,
    })
    const { enqueuePipelineRun } = await import("./queue.js")
    await enqueuePipelineRun({
      pipelineId,
      userId: pipeline.user_id,
      reason: "stage_advance",
    })
    return
  }

  await supabase
    .from("pipelines")
    .update({ status: "awaiting_approval" })
    .eq("id", pipelineId)

  pipelineEvents.publish({
    type: "stage:status",
    pipelineId,
    stageName: "script",
    status: "awaiting_approval",
    output: outcome.plan,
    criticFeedback,
  })
  pipelineEvents.publish({ type: "pipeline:status", pipelineId, status: "awaiting_approval" })
}

/**
 * Phase 1D.2b E1 — generalized stage approval.
 *
 * Approve a stage. If `edits` is a non-empty JSON Patch, routes through
 * `applyStageEdit` (which patches the artifact, inserts an attempt row,
 * CAS-flips status, and writes back to pipeline_stages.output). Otherwise
 * the no-edits path runs (CAS-flip status='approved' from 'awaiting_approval',
 * enqueue stage_advance).
 *
 * Generalized from the original Phase 1A `approveScriptStage`; the old name
 * remains as a deprecation shim so call sites can migrate incrementally.
 */
export async function approveStage(
  supabase: SupabaseClient,
  pipelineId: string,
  stageName: PipelineStageName,
  userId: string,
  edits?: JsonPatch,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { data: stage } = await supabase
    .from("pipeline_stages")
    .select("id, status")
    .eq("pipeline_id", pipelineId)
    .eq("stage_name", stageName)
    .maybeSingle()
  if (!stage) return { ok: false, reason: "stage_not_found" }

  if (edits && edits.length > 0) {
    const result = await applyStageEdit({
      supabase,
      pipelineId,
      stageName,
      stageId: stage.id as string,
      userId,
      jsonPatch: edits,
      source: "approve_edits",
    })
    return result.ok ? { ok: true } : { ok: false, reason: result.reason }
  }

  // No-edits path — extracted from the original approveScriptStage body.
  return approveStageNoEdits(supabase, pipelineId, stageName, userId)
}

/**
 * No-edits approval path: CAS-flip status='approved' from 'awaiting_approval',
 * publish stage:status SSE, and enqueue the next pipeline drive.
 */
async function approveStageNoEdits(
  supabase: SupabaseClient,
  pipelineId: string,
  stageName: PipelineStageName,
  userId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  // Optimistic concurrency: only flip from awaiting_approval to approved.
  const { data, error } = await supabase
    .from("pipeline_stages")
    .update({
      status: "approved",
      completed_at: new Date().toISOString(),
    })
    .eq("pipeline_id", pipelineId)
    .eq("stage_name", stageName)
    .eq("status", "awaiting_approval")
    .select("id")
  if (error) return { ok: false, reason: error.message }
  if (!data || data.length === 0) return { ok: false, reason: "stage_already_advanced" }

  pipelineEvents.publish({ type: "stage:status", pipelineId, stageName, status: "approved" })

  // Re-enqueue the orchestrator to drive the next stage. Lazy-loaded to avoid
  // circular module imports (queue.ts imports config which can pull in
  // supabase setup).
  const { enqueuePipelineRun } = await import("./queue.js")
  await enqueuePipelineRun({
    pipelineId,
    userId,
    reason: "stage_advance",
  })
  return { ok: true }
}

/**
 * @deprecated — call `approveStage(supabase, pipelineId, 'script', userId, edits)` instead.
 *
 * Preserves the original 3-arg signature for call sites that haven't migrated
 * yet. Internally resolves `userId` via `resolveUserId(supabase, pipelineId)`
 * — matching the original behavior — and delegates to the new helper.
 */
export async function approveScriptStage(
  supabase: SupabaseClient,
  pipelineId: string,
  edits?: unknown,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const userId = await resolveUserId(supabase, pipelineId)
  return approveStage(
    supabase,
    pipelineId,
    "script",
    userId,
    edits as JsonPatch | undefined,
  )
}

export async function rejectScriptStage(
  supabase: SupabaseClient,
  pipelineId: string,
  feedback: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  // Look up the stage_id first.
  const { data: stage } = await supabase
    .from("pipeline_stages")
    .select("id")
    .eq("pipeline_id", pipelineId)
    .eq("stage_name", "script")
    .maybeSingle()
  if (!stage) return { ok: false, reason: "stage_not_found" }

  // Cap-check + increment.
  const next = await incrementCriticRetry(supabase, stage.id)
  if (next === null) return { ok: false, reason: "critic_retry_cap_reached" }

  // Now flip status from awaiting_approval back to running.
  const { data, error } = await supabase
    .from("pipeline_stages")
    .update({
      status: "running",
      critic_feedback: { user_feedback: feedback } as Record<string, unknown>,
    })
    .eq("pipeline_id", pipelineId)
    .eq("stage_name", "script")
    .eq("status", "awaiting_approval")
    .select("id")
  if (error) return { ok: false, reason: error.message }
  if (!data || data.length === 0) return { ok: false, reason: "stage_already_advanced" }
  return { ok: true }
}

/**
 * The tier a pipeline's stages are sized at: the creator's effective tier, or,
 * under a deployment payer, the payer account's grade. That grade is read off
 * the payer stamped on the pipeline (`coverageOf`, decided 2026-11-08): this
 * runs in the pipeline worker, which brings no payer up of its own.
 */
async function resolveUserTier(supabase: SupabaseClient, pipelineId: string, userId: string): Promise<string> {
  const { getPipelineBillingContext } = await import("./pipeline-payer.js")
  const covered = coverageOf(await getPipelineBillingContext(supabase, pipelineId, userId))
  if (covered) return covered.tier
  const { data } = await supabase
    .from("profiles")
    .select("tier, subscription_tier, lifetime_topup_credits")
    .eq("id", userId)
    .single()
  if (!data) return "free"
  // Effective tier — payg stages get basic-equivalent budgets/parallelism.
  return resolveEffectiveTier({
    tier: data.tier ?? null,
    subscription_tier: data.subscription_tier ?? null,
    lifetime_topup_credits: (data.lifetime_topup_credits as number) ?? 0,
  })
}

async function resolveUserId(supabase: SupabaseClient, pipelineId: string): Promise<string> {
  const { data } = await supabase
    .from("pipelines")
    .select("user_id")
    .eq("id", pipelineId)
    .single()
  return data?.user_id ?? ""
}
