import type { SupabaseClient } from "@supabase/supabase-js"
import { authorizeExternalReservation, externalWalletActive } from "../billing/external-wallet.js"
import { mapReserveError, type MappedReserveError } from "../../lib/reserve-errors.js"
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { blockedReservationRefusal } from "../../lib/access-blocks.js"
// Track A: the step-8 enforcement flip. False on any deployment with no
// `billing.payerAccount`, and false until the overlay sets
// `billing.allowances = "enforce"`.
import { allowanceEnforcementActive, deploymentPayerActive } from "../../lib/deployment-payer.js"
import type { BillingContext } from "../../lib/billing-context.js"
import { attemptAutoRecharge, autoRechargeTargetFor } from "../billing/auto-recharge.js"
import { CHAT_STAGES, CHAT_TURN_CAPS, TIER_MAX_PIPELINE_COST_CREDITS, SceneNodeDataSchema, ShowrunnerPlanSchema, filmLipSyncEnabled, type PipelineFormat, type PipelineMode, type SceneNodeData, type VideoCriticFrameMode } from "@nodaro/shared/pipeline"
import { buildVideoCreditModelIdentifier, creditsToUsd, usdToCredits, sunoCreditType } from "@nodaro/shared/credits"
import { canonicalVideoProvider, DEFAULT_SUNO_MODEL, pricedOutputDurationSec, pricesFramesWithReferencesApart } from "@nodaro/shared/models"
// ee-to-ee static import — allowed (only core/backend/src/lib/** is barred from
// statically importing ee/**). Direct precedent: scene-helper-credits.ts
// (same directory) statically imports this same module for the same reason —
// per-model credit lookup by identifier.
import { chargedCredits, getChargedPriceTable, getModelCreditCostFromDB } from "../billing/credits.js"
import { speechLengthPricingEnabled } from "../../lib/config.js"
import { speechLineEstimate } from "../../lib/speech-estimate.js"
import { generatedVoiceLength, slowScriptChars } from "../../lib/video-output-length.js"
import { continuedShotId, sceneContinuationProblem, sceneContinuesShots } from "./shot-continuation.js"
import { continuedShotCredits } from "./shot-continuation-price.js"
import { PIPELINE_LIP_SYNC_PROVIDER, pipelineLipSyncPricing, shotLipSyncAudioSec } from "./shot-lip-sync-price.js"
import { filmAudioMode, type PlannedLine } from "./shot-speech.js"
// Type-only — erased at compile time, so this can't form a runtime import
// cycle with seed-pipeline.ts's own (dynamic, function-body) import of this
// file's `estimateUpfrontCredits`/`reservePipelineCredits`.
import type { SeededPipelineInput } from "./seed-pipeline.js"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"

// Every upfront reservation below is stated in DOLLARS and converted, not
// written as a credit count. They were bare credit literals (2 / 5 / 2-3-4)
// through the 2026-07-30 ×10 re-denomination and were missed by it, which left
// every pipeline reserving a tenth of its intended budget — an under-reservation
// silently shifts cost onto the commit step instead of failing the balance gate.
// A reservation is a dollar amount; the credit count is just how it's denominated.
const PER_TURN_ESTIMATE_USD = 0.04 // one cached chat-refine turn
const STORYBOARD_COHESION_USD = 0.1 // Sonnet vision call with N images × markup

const PER_TURN_ESTIMATE_CREDITS = usdToCredits(PER_TURN_ESTIMATE_USD)
const STORYBOARD_COHESION_CREDITS = usdToCredits(STORYBOARD_COHESION_USD)

// The fixed per-pipeline stage reservations. These were bare literals inline in
// `estimateUpfrontCredits` (30 / 4 / 3 / 3), which is why the re-denomination
// swept the named constants around them and left these behind — a grep for
// `*_CREDITS =` cannot see a number written directly into an expression.
const STAGE_1_BASELINE_USD = 0.6 // Phase 1A stage-1 work
const MUSIC_TIMELINE_USD = 0.08 // 7f
const EDITOR_LLM_USD = 0.06 // 7h
const FINAL_MERGE_USD = 0.06 // 7j (FreeCut export is free; reserve worst case)

const STAGE_1_BASELINE_CREDITS = usdToCredits(STAGE_1_BASELINE_USD)
const MUSIC_TIMELINE_CREDITS = usdToCredits(MUSIC_TIMELINE_USD)
const EDITOR_LLM_CREDITS = usdToCredits(EDITOR_LLM_USD)
const FINAL_MERGE_CREDITS = usdToCredits(FINAL_MERGE_USD)

/**
 * Phase 1D.2c-b-ii (G1): per-shot Video Critic budget by frame extraction mode.
 *
 * Cost scales with how many frames the critic ingests (reserved at ~2× the
 * observed call cost, worst-case):
 *   - first_last         (2 frames): ~$0.02 call → $0.04 reserved
 *   - first_middle_last  (3 frames): ~$0.03 call → $0.06 reserved
 *   - five_evenly        (5 frames): ~$0.05 call → $0.08 reserved
 *
 * Reservations are upfront and worst-case. Unused credits refund on pipeline
 * completion via the normal credit reconciliation path.
 */
const VIDEO_CRITIC_PER_SHOT_USD: Record<VideoCriticFrameMode, number> = {
  first_last: 0.04,
  first_middle_last: 0.06,
  five_evenly: 0.08,
}

export const VIDEO_CRITIC_PER_SHOT_CREDITS: Record<VideoCriticFrameMode, number> = {
  first_last: usdToCredits(VIDEO_CRITIC_PER_SHOT_USD.first_last),
  first_middle_last: usdToCredits(VIDEO_CRITIC_PER_SHOT_USD.first_middle_last),
  five_evenly: usdToCredits(VIDEO_CRITIC_PER_SHOT_USD.five_evenly),
}

/**
 * Floor on `estimatedShots` so very short reels still budget for a few
 * shots' worth of video-critic calls. ceil(5/4) = 2 alone would be too
 * tight — 5 is the conservative minimum we've seen in practice for
 * <20s clips.
 */
const VIDEO_CRITIC_SHOT_FLOOR = 5

/**
 * Shot-count derivation for the upfront credit estimate. No pre-existing
 * scene/shot inventory exists at pipeline-creation time (the showrunner
 * runs in Stage 1), so we approximate from `target_duration_seconds`
 * assuming ~4s/shot. The floor keeps reservations safe for short reels.
 *
 * Exported for testability of the formula across frame-mode budgets.
 */
export function estimateShotCount(targetDurationSeconds: number): number {
  return Math.max(VIDEO_CRITIC_SHOT_FLOOR, Math.ceil(targetDurationSeconds / 4))
}

export interface EstimateUpfrontArgs {
  targetDurationSeconds: number
  format: PipelineFormat
  mode: PipelineMode
  musicEnabled: boolean
  narrationEnabled: boolean
  lipsyncEnabled: boolean
  /**
   * Phase 1D.2c-b-ii (G1): per-shot Video Critic frame extraction mode.
   * Defaults to "first_last" when absent so callers from older code paths
   * still get a correct (worst-case-cheap) reservation.
   */
  videoCriticFrameCount?: VideoCriticFrameMode
}

/**
 * Pipeline-level upfront credit estimate.
 *
 * Phase 1A baseline: 30 credits covers the Stage 1 LLM chain (Detection +
 * Showrunner + Script Critic + Cast Coverage Critic) with retry headroom.
 *
 * Phase 1C.2 adds the Stage 7 sub-step costs that run once per pipeline
 * (NOT per scene) and are reserved against pipeline-level identifiers in
 * `model_pricing` (migration 135):
 *
 *   - 7f music timeline   (`pipeline-music-timeline`)      4 credits
 *   - 7g beat-grid extract (`pipeline-beat-grid-extract`)  0 credits
 *   - 7h Editor LLM        (`pipeline-editor-llm`)          3 credits
 *   - 7j final merge       (`pipeline-final-merge`)         3 credits
 *
 * FreeCut export (`pipeline-freecut-export`) is 0 credits so the estimate
 * doesn't change when `freecut_export_enabled = true` — we always include
 * the 3 cr final-merge cost as the worst-case estimate so the user
 * reserves enough upfront, and the actual consumed identifier depends on
 * the runtime branch (mp4 vs freecut).
 *
 * Music can be disabled via `config.music_enabled = false`, in which case
 * the 4 cr music allocation is skipped. The estimate intentionally
 * doesn't model narration/lipsync at the pipeline level — those are
 * per-shot costs reserved separately by the worker jobs they invoke.
 *
 * Phase 1D.2c-b-i adds the Storyboard Cohesion critic budget (5 credits)
 * to the baseline. It runs once during Stage 6 (scene_images) in ALL 3
 * modes (manual / auto / guided) — warn-only, never blocks — so it's
 * added unconditionally outside the `mode === "guided"` branch.
 *
 * Phase 1D.2c-b-ii (G1) adds the per-shot Video Critic budget. Cost scales
 * with both the frame extraction mode (2/3/4 cr per shot for
 * first_last/first_middle_last/five_evenly) and the estimated shot count
 * `max(5, ceil(targetDuration/4))`. The shot-count formula is upfront
 * worst-case; the Showrunner's actual `shots` arrays only land after
 * Stage 5, by which point the reservation already needs to be in place.
 * Unused credits refund on completion via normal reconciliation.
 *
 * Phase 1D.2c (post-merge chat) widens the guided-mode chat budget to ALL
 * wired chat stages (loops over `CHAT_STAGES[stage].wired`). With Script
 * (20 turns × 2cr = 40cr) AND Post-merge (8 turns × 2cr = 16cr) wired in
 * 1D.2c, guided mode now reserves 56cr of chat budget upfront — was 40cr
 * pre-fix, exposing post-merge chat spend as mid-conversation unreserved
 * usage. Unused turns refund automatically via the pipeline's normal credit
 * reconciliation at completion.
 *
 * 1 credit = CREDIT_BASE_USD.
 */
export function estimateUpfrontCredits(args: EstimateUpfrontArgs): number {
  let credits = STAGE_1_BASELINE_CREDITS
  if (args.musicEnabled) credits += MUSIC_TIMELINE_CREDITS // 7f music timeline
  credits += EDITOR_LLM_CREDITS // 7h Editor LLM
  credits += FINAL_MERGE_CREDITS // 7j final merge (or FreeCut export — 0 cr, but reserve for worst case)
  credits += STORYBOARD_COHESION_CREDITS // Phase 1D.2c-b-i: Storyboard Cohesion critic (all modes)
  // Phase 1D.2c-b-ii (G1): per-shot Video Critic budget. Default frame mode
  // is "first_last" so older call-sites that don't thread the field through
  // still reserve a sensible worst-case amount.
  const frameMode: VideoCriticFrameMode = args.videoCriticFrameCount ?? "first_last"
  const estimatedShots = estimateShotCount(args.targetDurationSeconds)
  credits += VIDEO_CRITIC_PER_SHOT_CREDITS[frameMode] * estimatedShots
  if (args.mode === "guided") {
    // Reserve chat-refine budget for ALL stages whose chat code paths are
    // actually wired (CHAT_STAGES[stage].wired === true). 1D.2b wired Script
    // (20 turns); 1D.2c wired Post-merge (8 turns). Worst-case, at
    // PER_TURN_ESTIMATE_CREDITS per turn:
    //   script (20) + post_merge (8) = 28 turns × the per-turn reservation.
    // Unwired stages (shot_list pre-declared for 1D.2d) reserve 0.
    let chatBudget = 0
    for (const stage of Object.keys(CHAT_STAGES) as Array<keyof typeof CHAT_STAGES>) {
      if (CHAT_STAGES[stage].wired) {
        chatBudget += CHAT_TURN_CAPS[stage] * PER_TURN_ESTIMATE_CREDITS
      }
    }
    credits += chatBudget
  }
  return credits
}

export interface ResolveMaxCostArgs {
  requested?: number
  tier: string
}

export function resolveMaxCostCredits({ requested, tier }: ResolveMaxCostArgs): number {
  // An unrecognised tier gets the most conservative REAL cap rather than its own
  // literal — a second copy of "basic" would have to be re-denominated
  // separately, and this one wasn't (it sat at 300 while the table moved to 3000).
  const tierCap = TIER_MAX_PIPELINE_COST_CREDITS[tier] ?? TIER_MAX_PIPELINE_COST_CREDITS.basic
  if (requested === undefined || requested === null) return tierCap
  return Math.min(requested, tierCap)
}

export interface ReservePipelineCreditsArgs {
  supabase: SupabaseClient
  userId: string
  pipelineId: string
  credits: number
  /** The pipeline's resolved payer (P14) — stamped into pipelines.config at
   *  creation; in-request callers pass req.billingContext, worker-lane
   *  callers read the row via getPipelineBillingContext. */
  billingContext?: BillingContext
}

export type ReservePipelineResult =
  | { ok: true; usageLogId: string }
  | {
      ok: false
      reason: "insufficient_credits" | "rpc_error" | MappedReserveError["code"]
      detail?: string
      /** `external_wallet_denied`: what the deployment's wallet said (its reason and offer), when it did. */
      walletRefusal?: ExternalWalletRefusal
    }

/**
 * Reserves `credits` for a pipeline run via the shared `reserve_credits` RPC.
 * Passes `p_job_id: null` because `usage_logs.job_id` is FK-constrained to `jobs(id)`
 * and pipeline runs don't create a `jobs` row. The link from a usage_log back to
 * its pipeline is stored on `pipelines.reservation_usage_log_id` (migration 122),
 * which is sufficient for refund lookup.
 *
 * If the RPC returns `null`/error → insufficient credits.
 */
export async function reservePipelineCredits(
  args: ReservePipelineCreditsArgs,
): Promise<ReservePipelineResult> {
  // A blocked account reserves nothing — the same refusal every reserve site
  // gives (lib/access-blocks.ts), in this lane's {ok:false} shape.
  const blocked = await blockedReservationRefusal(args.userId)
  if (blocked) return { ok: false, reason: blocked.code, detail: blocked.message }
  // P14/W4e: the pipeline's resolved payer rides `p_workspace_id` into the
  // RPC's workspace branch. Conditional spread — a personal pipeline's wire
  // shape stays byte-identical to pre-P14.
  const ws = args.billingContext?.payer === "workspace" ? args.billingContext : undefined
  // Deployment payer (item 9): the debit user becomes the payer account —
  // the RPC's personal branch runs against its pools (the
  // CreditsService.reserveCredits mirror for this direct-RPC lane).
  const dep = args.billingContext?.payer === "deployment" ? args.billingContext : undefined
  const { data: usageLogId, error } = await args.supabase.rpc("reserve_credits", {
    p_user_id: dep ? dep.payerId : args.userId,
    p_credits: args.credits,
    p_job_id: null,
    p_model_identifier: "pipeline-orchestration",
    ...(ws ? { p_workspace_id: ws.workspaceId } : {}),
    p_provider_cost_usd: 0, // pipelines aggregate many provider calls; tracked separately
    p_display_cost_usd: creditsToUsd(args.credits),
    p_is_app_run: false,
    // Track A / D3: attribution and enforcement, spread conditionally so a
    // personal pipeline's wire shape stays byte-identical. Both parameters
    // are trailing and DEFAULTED in migration 382. The payer's own pipeline
    // passes neither — it owns the pool, it has no allowance (D13).
    ...(dep && args.userId !== dep.payerId
      ? { p_on_behalf_of: args.userId, p_enforce_allowance: allowanceEnforcementActive() }
      : {}),
  })
  if (error) {
    // Distinguish "insufficient credits" (RPC raises) from other DB errors.
    // NOTE for anyone adding a refusal prefix: this substring test runs
    // BEFORE mapReserveError, so a prefix containing "insufficient" or
    // "not enough" is silently downgraded to the generic wallet-empty answer.
    // `USER_ALLOWANCE_EXCEEDED` was named around exactly this (D9).
    const msg = error.message ?? ""
    if (msg.toLowerCase().includes("insufficient") || msg.toLowerCase().includes("not enough")) {
      return { ok: false, reason: "insufficient_credits" }
    }
    // P14.3 (dormant until W4e threads p_workspace_id here): a workspace
    // refusal classifies by its stable code, never as a generic rpc_error.
    const refusal = mapReserveError(new Error(msg))
    if (refusal) {
      return { ok: false, reason: refusal.code, detail: refusal.message }
    }
    return { ok: false, reason: "rpc_error", detail: msg }
  }
  if (!usageLogId) {
    return { ok: false, reason: "insufficient_credits" }
  }
  const wallet = externalWalletActive()
  if (wallet) {
    // Persist recovery's owner link before any external money is held. A lost
    // pipeline pointer must not become a successfully authorized orphan.
    const saved = await args.supabase.from("pipelines").update({ reservation_usage_log_id: usageLogId as string })
      .eq("id", args.pipelineId).eq("user_id", args.userId).select("id").maybeSingle()
    if (saved.error || !saved.data) {
      // billing-payer-ok: the reservation records the resolved payer; refund by usage ID restores that same pool.
      await args.supabase.rpc("refund_credits", { p_usage_log_id: usageLogId })
      return { ok: false, reason: "rpc_error", detail: "Pipeline reservation could not be persisted" }
    }
  }
  if (args.credits > 0) {
    try { await authorizeExternalReservation(usageLogId, args.userId) }
    catch (error) {
      const mapped = mapReserveError(error)
      return {
        ok: false,
        reason: mapped?.code ?? "rpc_error",
        detail: mapped?.message ?? "Shared wallet authorization failed",
        ...(mapped?.walletRefusal ? { walletRefusal: mapped.walletRefusal } : {}),
      }
    }
  }
  // Reserve succeeded — balance dropped; auto-recharge check (fire-and-
  // forget, never blocks the pipeline). Covers the direct-RPC reserve lane
  // the CreditsService hook can't see (audit F2.2). The target (none for a
  // workspace payer; the payer account, only for in-app work, for a
  // deployment payer) is autoRechargeTargetFor's invariant (mirrored).
  const rechargeTarget = autoRechargeTargetFor(args.userId, args.billingContext)
  if (rechargeTarget) void attemptAutoRecharge(rechargeTarget)
  // The post-hoc `on_behalf_of` UPDATE that used to live here is GONE (D5):
  // migration 382's `reserve_credits` names the column in its own INSERT, so
  // attribution is written in the same transaction as the debit instead of by
  // a second statement that could fail alone.
  // Persist for later refund.
  const { error: updateError } = wallet ? { error: null } : await args.supabase
    .from("pipelines")
    .update({ reservation_usage_log_id: usageLogId as string })
    .eq("id", args.pipelineId)
  if (updateError) {
    // The reservation succeeded; logging is non-fatal but we can't refund without the link.
    console.error("[pipelines/credits] Failed to persist reservation_usage_log_id:", updateError.message)
  }
  return { ok: true, usageLogId: usageLogId as string }
}

export interface RefundPipelineCreditsArgs {
  supabase: SupabaseClient
  userId: string
  pipelineId: string
  credits?: number // ignored — refund_credits refunds the full reserved amount
  reason: string
}

/**
 * Refunds the pipeline's prior reservation. Looks up the usage_log_id from
 * `pipelines.reservation_usage_log_id` and calls `refund_credits(p_usage_log_id)`.
 * Idempotent — safe to call multiple times; the RPC won't double-refund.
 */
export async function refundPipelineCredits(args: RefundPipelineCreditsArgs): Promise<void> {
  const { data: pipeline, error: fetchError } = await args.supabase
    .from("pipelines")
    .select("reservation_usage_log_id")
    .eq("id", args.pipelineId)
    .maybeSingle()
  if (fetchError || !pipeline?.reservation_usage_log_id) {
    // No reservation to refund — pipeline either never reserved or already refunded.
    return
  }
  const usageLogId = pipeline.reservation_usage_log_id
  // billing-payer-ok: the RPC reads the payer from the usage_logs row (mig 351); this site only relays the stored reservation log id
  const { error } = await args.supabase.rpc("refund_credits", { p_usage_log_id: usageLogId })
  if (error) {
    console.error(`[pipelines/credits] refund_credits failed (${args.reason}):`, error.message)
    return
  }
  // Track A (D12 rider). This lane calls the RPC directly, so it does not
  // inherit CreditsService.refundCredits's invalidation. Under a payer the
  // refund just handed the requester's ALLOWANCE back, and a 15-second stale
  // sidebar shows them less than they have — which can talk them out of the
  // retry the refund exists to make possible. The requester is already in
  // hand, so this costs no read; `deploymentPayerActive()` is false on every
  // deployment with no `billing.payerAccount`, so mainline imports nothing.
  if (deploymentPayerActive()) {
    const { invalidateBalanceCache } = await import("../billing/balance-cache.js")
    invalidateBalanceCache(args.userId)
  }
  // Clear the link so a future refund call is a fast no-op.
  const { error: clearError } = await args.supabase
    .from("pipelines")
    .update({ reservation_usage_log_id: null })
    .eq("id", args.pipelineId)
  if (clearError) {
    console.error(
      `[pipelines/credits] Failed to clear reservation_usage_log_id after refund:`,
      clearError.message,
    )
  }
}

// ============================================================
// Seeded-run credit estimator (Task A2)
// ============================================================

export type SeededPipelineEstimateInput = Pick<SeededPipelineInput, "plan" | "scenes" | "config">

export interface SeededPipelineCreditEstimate {
  totalCredits: number
  breakdown: Record<string, number>
}

/**
 * Keyframe image-gen default when `config.image_model` is unset. Matches
 * `pipelineGenerateImage`'s own fallback (services/pipeline-generate-image.ts)
 * so the estimate agrees with what an un-pinned seeded run actually reserves.
 */
const DEFAULT_KEYFRAME_IMAGE_MODEL = IMAGE_MODEL_ROLE_DEFAULTS.general

/**
 * Per-shot video-gen default when `config.video_model` is unset. No
 * pipeline-wide default exists elsewhere — an un-pinned run normally lets the
 * Scene Director pick per shot, which doesn't exist yet at estimate time (the
 * Director runs after Stage 1, seeded runs only carry the plan). "kling-turbo"
 * is the cheapest well-supported i2v model and is called out as the go-to
 * cheap default elsewhere in the catalog (see `OBJECT_MOTION_PROVIDERS` in
 * model-constants.ts). Picking it here keeps the pre-Director estimate a
 * concrete number instead of an unpriced "TBD".
 */
export const DEFAULT_SHOT_VIDEO_MODEL = "kling-turbo"

/**
 * Per-dialogue-line speech credit identifier. Matches the default `provider`
 * `pipelineGenerateSpeech` uses (services/pipeline-generate-speech.ts).
 * `PipelineConfigSchema` has no `speech_model`/`tts_model` override field, so
 * every seeded run's dialogue synthesis reserves against this exact identifier.
 */
const DIALOGUE_TTS_CREDIT_IDENTIFIER = "elevenlabs-turbo"

/**
 * Pipeline-level music credit identifier. `runMusicTimeline` (music-timeline.ts)
 * always calls `pipelineGenerateMusic({ provider: "suno" })` without a
 * `modelVersion`, which defaults to DEFAULT_SUNO_MODEL (Suno V6 → credit id "suno-v6")
 * (services/pipeline-generate-music.ts). `config.music_model` is accepted by
 * `PipelineConfigSchema` but isn't wired into that call path today — honoring
 * it here would overstate precision the runtime doesn't have, so this
 * constant matches what actually gets reserved.
 */
const PIPELINE_MUSIC_CREDIT_IDENTIFIER = sunoCreditType(DEFAULT_SUNO_MODEL, "suno-generate")

/**
 * The length each shot of a planned scene is asked for (`shot_count_hint` at
 * least 1). Rounding mirrors pipelineAnimateShot.ts's own
 * `Math.max(1, Math.round(duration))` before it builds the same composite
 * identifier for the real reservation.
 */
function plannedShotSeconds(scene: { duration_seconds: number; shot_count_hint: number }): number {
  return Math.max(1, Math.round(scene.duration_seconds / scene.shot_count_hint))
}

/**
 * One scene's contribution to the `animation` breakdown line: one video-gen
 * credit per anticipated shot, priced at that shot's approximate duration
 * (`duration_seconds / shot_count_hint`, snapped to the model's nearest
 * priced tier by `buildVideoCreditModelIdentifier` — see the `animation`
 * bullet on `estimateSeededPipelineCredits` below for the full rationale,
 * including the unpinned-`video_model` FLOOR caveat).
 *
 * `shot_count_hint` is `z.number().int().min(1).max(8)` on `SceneSpecSchema`
 * (packages/shared/src/pipeline-types.ts) today, so a scene with 0 shouldn't
 * reach here via the validated `plan` path in `estimateSeededPipelineCredits`
 * (`ShowrunnerPlanSchema.parse` rejects it first). The guard below is
 * unconditional defense-in-depth regardless of what the schema allows —
 * dividing by a 0 shot count is `Infinity`, and `buildVideoCreditModelIdentifier`'s
 * duration-tier lookup doesn't throw on that: it silently falls back to the
 * model's MOST EXPENSIVE priced tier (`tiers.find(...) ?? tiers[last]`),
 * which would silently overcharge a scene that should cost 0 rather than
 * fail loudly. Confirmed empirically while fixing this: removing the guard
 * makes a 0-shot scene price as `kling-turbo`'s `:10s` tier, not throw and
 * not 0.
 *
 * Exported for direct testability of that guard, independent of
 * `ShowrunnerPlanSchema`'s current validation — mirrors `estimateShotCount`'s
 * own "exported for testability" precedent above.
 */
export async function estimateSceneAnimationCredits(
  scene: { duration_seconds: number; shot_count_hint: number },
  videoModel: string,
): Promise<number> {
  if (scene.shot_count_hint <= 0) return 0
  const identifier = buildVideoCreditModelIdentifier(
    videoModel,
    plannedShotSeconds(scene),
    /* sound */ undefined,
    "image-to-video",
    /* mode/videoSize */ undefined,
    /* resolution */ undefined,
    /* hasVideoRef */ false,
    // A shot starts from its frame, with the pictures of its cast and its place beside it.
    /* framesWithReferences */ pricesFramesWithReferencesApart(videoModel),
  )
  const pricing = await getModelCreditCostFromDB(identifier)
  return pricing.creditCost * scene.shot_count_hint
}

/**
 * The ready scenes a film is started from, by scene index: each is made with
 * its own model, whatever the film's is. A scene that cannot be made as it is
 * set (`sceneContinuationProblem`: it is refused before anything is charged)
 * and one `createSeededPipeline` would not take are left to the plan.
 */
function readyScenes(scenes: SeededPipelineEstimateInput["scenes"]): ReadonlyMap<number, SceneNodeData> {
  const byIndex = new Map<number, SceneNodeData>()
  for (const { sceneIndex, sceneNodeData } of scenes ?? []) {
    const parsed = SceneNodeDataSchema.safeParse(sceneNodeData)
    if (parsed.success && !sceneContinuationProblem(parsed.data)) byIndex.set(sceneIndex, parsed.data)
  }
  return byIndex
}

/**
 * The `animation` of a scene that continues its shots, from the shots
 * themselves, on the scene's own model: a shot made from an earlier one's clip
 * holds that clip's seconds beside its own (`continuedShotCredits`), and any
 * other what it holds in every scene (services/pipeline-animate-shot.ts).
 */
async function estimateContinuingSceneCredits(scene: SceneNodeData): Promise<number> {
  const model = canonicalVideoProvider(scene.video_model)
  const clipSecById = new Map<string, number>()
  let credits = 0
  for (const shot of scene.shots) {
    const durationSec = Math.max(1, Math.round(shot.duration_seconds))
    const from = continuedShotId(scene, shot)
    credits +=
      from === undefined
        ? (await getModelCreditCostFromDB(buildVideoCreditModelIdentifier(model, durationSec, /* sound */ undefined, "image-to-video"))).creditCost
        : await continuedShotCredits({ videoModel: model, durationSec, clipSec: clipSecById.get(from) ?? Number.NaN })
    // What the model renders for it, which is what the next shot goes on from.
    clipSecById.set(shot.shot_id, pricedOutputDurationSec(model, durationSec))
  }
  return credits
}

/**
 * One scene's contribution to the `lipSync` breakdown line: one run of the
 * film's Lip Sync model per line scene-internal-pipeline.ts runs the step for.
 * A `videoModel` that speaks says every line itself. One that is given the voice
 * moves the lips to it, which leaves the lines of the characters who have no
 * voice to give (`voiced`: those who have one). On any other model it is every
 * line. A run is held at the length of the audio it sends
 * (`shotLipSyncAudioSec`): the time the line takes to say
 * (`generatedVoiceLength`), or the length the model renders for the shot.
 */
async function estimateSceneLipSyncCredits(
  scene: { duration_seconds: number; shot_count_hint: number; dialogue: ReadonlyArray<PlannedLine> },
  videoModel: string,
  voiced: ReadonlySet<string>,
): Promise<number> {
  const mode = filmAudioMode(videoModel)
  if (scene.shot_count_hint <= 0 || mode === "native_speech") return 0
  const clipSec = pricedOutputDurationSec(videoModel, plannedShotSeconds(scene))
  let credits = 0
  for (const { cast_key: speaker, line } of scene.dialogue) {
    if (mode === "audio_driven" && voiced.has(speaker)) continue
    const speechSec = generatedVoiceLength({ chars: line.length, exact: true, cap: Infinity, slowChars: slowScriptChars(line) })?.fixedSec ?? 0
    const { modelIdentifier } = pipelineLipSyncPricing(PIPELINE_LIP_SYNC_PROVIDER, undefined, shotLipSyncAudioSec({ speechSec, clipSec }))
    credits += (await getModelCreditCostFromDB(modelIdentifier)).creditCost
  }
  return credits
}

/**
 * Upfront credit ESTIMATE for a seeded pipeline run — the server-side number
 * shown to a caller BEFORE it calls `createSeededPipeline` (seed-pipeline.ts)
 * with the same `plan`/`scenes`/`config` triple. A3 exposes this as
 * `tk.pipelines.estimateSeeded`.
 *
 * Breakdown keys:
 *   - `pipelineUpfront` — the same pipeline-level reservation
 *     `createSeededPipeline` computes via `estimateUpfrontCredits`, with
 *     `mode` hardcoded to `"auto"` (seeded runs always run unattended — see
 *     `createSeededPipeline` in seed-pipeline.ts).
 *   - `keyframes` — one image-gen credit per anticipated shot
 *     (`plan.scenes[].shot_count_hint` summed), priced by `config.image_model`
 *     (default: the platform's general image model, IMAGE_MODEL_ROLE_DEFAULTS).
 *   - `animation` — one video-gen credit per anticipated shot, priced by
 *     `config.video_model` (default "kling-turbo") at that shot's
 *     approximate duration (`scene.duration_seconds / scene.shot_count_hint`
 *     — real per-shot durations don't exist until the Scene Director runs).
 *     `buildVideoCreditModelIdentifier` snaps that duration to the model's
 *     nearest priced tier, exactly like the real per-shot animate call does
 *     (services/pipeline-animate-shot.ts). A scene in `input.scenes` is priced
 *     on its own model, and one that continues its shots from those shots: each
 *     one made from an earlier shot's clip pays that clip's seconds too.
 *   - `speech` — one TTS job (`elevenlabs-turbo`) per planned dialogue line
 *     (`plan.scenes[].dialogue.length` summed): the flat row per line, or —
 *     while length pricing is on — each line's own price on the model's unit
 *     row (`speechLineEstimate`), summed.
 *   - `lipSync` — with `config.lipsync_enabled` on, one Lip Sync run per
 *     planned dialogue line, unless the scene's model speaks the line or is
 *     given the character's voice (then 0, as with it off or not named): the
 *     film's own Lip Sync model (`PIPELINE_LIP_SYNC_PROVIDER`) at the length of
 *     the shot, or of the line when it takes longer to say. A character the
 *     plan does not mark as speaking has no voice to give.
 *   - `music` — one Suno credit (the default version's key) when `config.music_enabled` is
 *     not `false`, else 0.
 *
 * Every per-item cost is resolved via `getModelCreditCostFromDB` — the SAME
 * post-markup resolver `CreditsService.reserveCredits` calls for every real
 * child job (services/_run-worker-job.ts) — so a `model_pricing` row edit OR
 * an admin markup change flows through automatically. Nothing here is a
 * hand-written credit number.
 *
 * **This is an ESTIMATE, not a quote.** With BOTH `config.image_model` AND
 * `config.video_model` pinned, it's accurate to roughly ±20% — real per-shot
 * durations and dialogue counts are the only things left to finalize once
 * the Scene Director and each per-shot job actually run.
 *
 * When `config.video_model` is left unpinned, `animation` is NOT a ±20%
 * point estimate — it's a FLOOR, not a midpoint. The real (unpinned) Scene
 * Director picks freely from the eligible video-model set per shot once it
 * actually runs (Stage 5+), which this function has no visibility into at
 * estimate time; every anticipated shot is priced at
 * `DEFAULT_SHOT_VIDEO_MODEL`, the cheapest well-supported eligible model. A
 * pricier eligible model can cost roughly 6-8x that floor per shot, so an
 * unpinned run's real `animation` spend can land well above this number —
 * pin `video_model` in `config` for a tighter upfront number. `lipSync` is
 * estimated on that same model, which makes no speech of its own: a shot the
 * Director gives to a model that does is not lip-synced.
 *
 * Either way, every child job re-reserves its OWN real cost at run time (this
 * function never reserves or spends anything itself — it's a pure read).
 *
 * `input.scenes` (pre-built SceneNodeData, when the caller already has a full
 * shot list) is read for each scene's own video model, and for the shots of a
 * scene that continues them; the rest is estimated from `plan` + `config`. A
 * future refinement could prefer real per-shot durations/dialogue from `scenes`
 * when present for a tighter number.
 *
 * @param _supabase Accepted for signature parity with `reservePipelineCredits`/
 *   `refundPipelineCredits` and so A3 can wire every `tk.pipelines.*` method
 *   the same way. Currently unused — `getModelCreditCostFromDB` resolves
 *   pricing through `ee/billing/credits.ts`'s own `supabase` singleton, and
 *   this function makes no other DB calls.
 */
export async function estimateSeededPipelineCredits(
  _supabase: SupabaseClient,
  input: SeededPipelineEstimateInput,
): Promise<SeededPipelineCreditEstimate> {
  const plan = ShowrunnerPlanSchema.parse(input.plan)
  const config = (input.config ?? {}) as Record<string, unknown>
  const musicEnabled = (config.music_enabled as boolean | undefined) ?? true
  const lipsyncEnabled = filmLipSyncEnabled(config)

  const shotCount = plan.scenes.reduce((sum, scene) => sum + scene.shot_count_hint, 0)
  const dialogueLineCount = plan.scenes.reduce((sum, scene) => sum + scene.dialogue.length, 0)

  const pipelineUpfront = estimateUpfrontCredits({
    targetDurationSeconds: plan.target_duration_seconds,
    format: plan.format,
    mode: "auto", // seeded pipelines always run auto (seed-pipeline.ts hardcodes this)
    musicEnabled,
    narrationEnabled: (config.narration_enabled as boolean | undefined) ?? true,
    lipsyncEnabled,
    videoCriticFrameCount: config.video_critic_frame_count as VideoCriticFrameMode | undefined,
  })

  const imageModel = (config.image_model as string | undefined) ?? DEFAULT_KEYFRAME_IMAGE_MODEL
  const videoModel = (config.video_model as string | undefined) ?? DEFAULT_SHOT_VIDEO_MODEL

  const imagePricing = await getModelCreditCostFromDB(imageModel)
  const keyframes = shotCount * imagePricing.creditCost

  // A ready scene is made with its own model, the rest with the film's; a retired
  // one with the model that took its place.
  const ready = readyScenes(input.scenes)
  const modelOf = (sceneIndex: number) => canonicalVideoProvider(ready.get(sceneIndex)?.video_model ?? videoModel)

  // One video-credit lookup per scene (shots within a scene share the same
  // approximate duration), summed by that scene's shot count — or, for a scene
  // that continues its shots, one per shot.
  const perSceneAnimationCredits = await Promise.all(
    plan.scenes.map((scene) => {
      const made = ready.get(scene.scene_index)
      return made && sceneContinuesShots(made)
        ? estimateContinuingSceneCredits(made)
        : estimateSceneAnimationCredits(scene, modelOf(scene.scene_index))
    }),
  )
  const animation = perSceneAnimationCredits.reduce((sum, credits) => sum + credits, 0)

  let speech = 0
  if (dialogueLineCount > 0) {
    if (speechLengthPricingEnabled()) {
      // One text-to-speech job per line (scene-internal-pipeline.ts), each at
      // its own floor — so the estimate is the SUM of per-line prices on the
      // model's unit row, never the price of the joined text (decided
      // 2026-10-06). A LITERAL line as its own job through `speechLineEstimate`,
      // never the node-shaped estimator: an LLM-written `{` is text here.
      const prices = await getChargedPriceTable()
      for (const scene of plan.scenes) {
        for (const d of scene.dialogue) {
          const { id, units } = speechLineEstimate(DIALOGUE_TTS_CREDIT_IDENTIFIER, d.line)
          speech += chargedCredits(prices, id, units) ?? 0
        }
      }
    } else {
      // Flag off: the flat row per line, today's arithmetic byte for byte.
      const speechPricing = await getModelCreditCostFromDB(DIALOGUE_TTS_CREDIT_IDENTIFIER)
      speech = dialogueLineCount * speechPricing.creditCost
    }
  }

  // Who has a voice: Stage 2 matches one for the characters the plan marks as speaking.
  const voiced = new Set(plan.cast.filter((c) => c.has_dialogue).map((c) => c.key))
  const perSceneLipSyncCredits = lipsyncEnabled
    ? await Promise.all(plan.scenes.map((scene) => estimateSceneLipSyncCredits(scene, modelOf(scene.scene_index), voiced)))
    : []
  const lipSync = perSceneLipSyncCredits.reduce((sum, credits) => sum + credits, 0)

  let music = 0
  if (musicEnabled) {
    const musicPricing = await getModelCreditCostFromDB(PIPELINE_MUSIC_CREDIT_IDENTIFIER)
    music = musicPricing.creditCost
  }

  const breakdown: Record<string, number> = { pipelineUpfront, keyframes, animation, speech, lipSync, music }
  const totalCredits = Object.values(breakdown).reduce((sum, credits) => sum + credits, 0)
  return { totalCredits, breakdown }
}
