import type { SupabaseClient } from "@supabase/supabase-js"
import type { BillingContext } from "../../lib/billing-context.js"
import { type PipelineInput, filmLipSyncEnabled, validateDurationForFormat, validateModeActivation } from "@nodaro/shared/pipeline"
import { resolveEffectiveTier } from "@nodaro/shared/credits"
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { coverageOf, payerCoverage } from "../../lib/deployment-payer.js"

/**
 * Phase 2 — shared "create + reserve + enqueue a pipeline" service.
 *
 * Extracted from `POST /v1/pipelines` so both the HTTP route and the MCP
 * `start_pipeline` tool drive the engine through ONE path — same tier guard,
 * credit reservation, and BullMQ enqueue. Returns a discriminated result the
 * caller maps onto its transport (HTTP status / MCP error).
 *
 * `input` must already be schema-valid (callers parse via `PipelineInputSchema`).
 * Activation is always "interactive" — pure-programmatic activation (no user)
 * is a future internal path; every current caller has a `userId`.
 */
export type CreatePipelineResult =
  | { ok: true; pipelineId: string }
  | {
      ok: false
      status: number
      code: string
      message?: string
      detail?: string
      model?: string
      /** `external_wallet_denied`: what the deployment's wallet said (its reason and offer), when it did. */
      walletRefusal?: ExternalWalletRefusal
    }

/** What a caller answers when the queue refused a new pipeline's first drive (`500 internal_error`). */
export const UNQUEUED_PIPELINE_CLIENT_MESSAGE = "The pipeline could not be started. Please try again."

export interface CreatePipelineArgs {
  supabase: SupabaseClient
  userId: string
  input: PipelineInput
  /** The creating lane's resolved payer (P14) — stamped durably into
   *  pipelines.config; one payer per pipeline. Absent = personal. */
  billingContext?: BillingContext
}

export async function createPipeline(
  args: CreatePipelineArgs,
): Promise<CreatePipelineResult> {
  const { supabase, userId, input, billingContext } = args

  // S9 fast-fail — the FIRST check, before any other work (duration
  // validation, DB row, credit reservation). This is the single funnel both
  // POST /v1/pipelines and the MCP start_pipeline tool use, so gating here
  // covers both callers. Without this, a cloud deployment whose
  // film-studio-prompts plugin failed to load (or PRIVATE_MODULES=optional)
  // would create a `pipelines` row + reserve credits + enqueue a BullMQ job
  // only to fail asynchronously at Stage 1 when the first run*() wrapper
  // calls getPipelinePrompt() against an empty registry.
  const { pipelinePromptsAvailable } = await import("./llms/prompt-registry.js")
  if (!pipelinePromptsAvailable()) {
    return {
      ok: false,
      status: 503,
      code: "pipeline_engine_unavailable",
      message: "The film-studio pipeline is temporarily unavailable in this deployment.",
    }
  }

  const mode = input.mode ?? (input.auto_mode ? "auto" : "manual")
  const activation = "interactive"

  const dv = validateDurationForFormat(input.format, input.target_duration_seconds)
  if (!dv.ok) {
    return {
      ok: false,
      status: 400,
      code: "duration_out_of_bounds",
      message: dv.reason,
    }
  }
  const mv = validateModeActivation(mode, activation)
  if (!mv.ok) {
    return {
      ok: false,
      status: 400,
      code: "mode_incompatible_with_activation",
      message: mv.reason,
    }
  }

  const { estimateUpfrontCredits, reservePipelineCredits, resolveMaxCostCredits } =
    await import("./credits.js")
  const { enqueuePipelineRun } = await import("./queue.js")

  const { data: profileRow } = await supabase
    .from("profiles")
    .select(
      "tier, subscription_tier, lifetime_topup_credits, subscription_credits, topup_credits, " +
        "daily_spent_credits, last_daily_reset, app_credits_allowance",
    )
    .eq("id", userId)
    .single()
    .then((r) => ({
      data: r.data as {
        tier?: string | null
        subscription_tier?: string | null
        lifetime_topup_credits: number
        subscription_credits?: number | null
        topup_credits?: number | null
        daily_spent_credits?: number | null
        last_daily_reset?: string | null
        app_credits_allowance?: number | null
      } | null,
    }))
  // Effective tier: payg users get basic-equivalent pipeline entitlements.
  const userTier = profileRow
    ? resolveEffectiveTier({
        tier: profileRow.tier ?? null,
        subscription_tier: profileRow.subscription_tier ?? null,
        lifetime_topup_credits: profileRow.lifetime_topup_credits,
      })
    : "free"

  // P14: one payer per pipeline — strip-then-stamp via the ONE rule
  // (pipeline-payer.ts), read back by every reserve site.
  const { stampPipelineConfig } = await import("./pipeline-payer.js")
  const config = stampPipelineConfig(input.config, billingContext) as NonNullable<PipelineInput["config"]>

  // Tier-restriction guard for user-pinned model picks (image/video/script/
  // per-stage). The Zod schema constrains values to the pinnable allowlists,
  // but tier-gated models (e.g. veo3 blocked for free) still need a runtime
  // check. Reject BEFORE creating the pipeline row so the caller gets a fast
  // 403 instead of a stuck `failed` row + refund cycle.
  const pinnedRaw: ReadonlyArray<string | undefined> = [
    config.image_model,
    config.video_model,
    config.script_llm,
    ...(config.stage_models ? Object.values(config.stage_models) : []),
  ]
  const pinnedModels = Array.from(
    new Set(pinnedRaw.filter((m): m is string => typeof m === "string" && m.length > 0)),
  )
  if (pinnedModels.length > 0) {
    const { CreditsService } = await import("../billing/credits.js")
    const profile = (profileRow ?? { tier: userTier, subscription_tier: null, lifetime_topup_credits: 0 }) as Parameters<
      typeof CreditsService.checkCreditsWithProfile
    >[1]
    for (const modelId of pinnedModels) {
      const check = await CreditsService.checkCreditsWithProfile(userId, profile, modelId, false, undefined, { billingContext })
      if (!check.allowed) {
        return {
          ok: false,
          status: 403,
          // A model an admin switched off keeps the guard's own code (a client
          // shows its own sentence for it); a plan restriction is the pin refusal.
          code: check.code === "model_disabled" ? "model_disabled" : "model_pin_forbidden",
          model: modelId,
          message:
            check.error ??
            `You can't pin '${modelId}' on this plan. Upgrade your subscription or pick a different model.`,
        }
      }
    }
  }

  // An unpinned video model is the director's default (Kling): the free-credit
  // video limits refuse it here, before anything is spent. Only that refusal —
  // the balance and other checks stay where they always were. A fast fail, not
  // the enforcement: every shot is judged again before it reserves
  // (`_run-worker-job.ts`), so a check that cannot run here lets the create on.
  const defaultVideoCheck = config.video_model ? null : await checkDefaultVideoModel(userId, profileRow, userTier, billingContext)
  if (defaultVideoCheck) {
    const { check, DEFAULT_SHOT_VIDEO_MODEL } = defaultVideoCheck
    if (!check.allowed && check.code === "free_video_limit") {
      return {
        ok: false,
        status: 403,
        code: "model_pin_forbidden",
        model: DEFAULT_SHOT_VIDEO_MODEL,
        message: check.error ?? "Not available on free credits.",
      }
    }
    // The default shot model switched off by an admin: refused up front with
    // the guard's code — every shot would be refused at its reservation anyway.
    if (!check.allowed && check.code === "model_disabled") {
      return {
        ok: false,
        status: 403,
        code: "model_disabled",
        model: DEFAULT_SHOT_VIDEO_MODEL,
        message: check.error ?? "This model is currently disabled",
      }
    }
  }

  const upfront = estimateUpfrontCredits({
    targetDurationSeconds: input.target_duration_seconds,
    format: input.format,
    mode,
    musicEnabled: config.music_enabled ?? true,
    narrationEnabled: config.narration_enabled ?? true,
    lipsyncEnabled: filmLipSyncEnabled(config),
    videoCriticFrameCount: input.video_critic_frame_count,
  })
  // Under a deployment payer the ladder runs at the payer account's grade
  // (`coverageOf` the resolved payer, decided 2026-11-08).
  const maxCost = resolveMaxCostCredits({
    requested: input.max_cost_credits,
    tier: (coverageOf(billingContext) ?? payerCoverage())?.tier ?? userTier,
  })

  // 1. Insert pipeline row.
  const { data: pipeline, error: insertErr } = await supabase
    .from("pipelines")
    .insert({
      user_id: userId,
      workflow_id: input.workflow_id ?? null,
      root_node_id: input.root_node_id,
      pipeline_type: input.pipeline_type,
      activation_mode: activation,
      mode,
      input_prompt: input.story_prompt,
      target_duration_seconds: input.target_duration_seconds,
      format: input.format,
      output_resolution: input.output_resolution,
      language: input.language,
      style_directives: input.style_directives ?? null,
      config,
      upfront_credit_estimate: upfront,
      reserved_credits: upfront,
      max_cost_credits: maxCost,
    })
    .select("id")
    .single()
  if (insertErr || !pipeline) {
    return { ok: false, status: 500, code: "db_error", detail: insertErr?.message }
  }

  // 2. Reserve credits.
  const reservation = await reservePipelineCredits({
    supabase,
    userId,
    pipelineId: pipeline.id,
    credits: upfront,
    billingContext,
  })
  if (!reservation.ok) {
    // Roll back the pipeline row — cheaper than carrying a dead 'queued' row.
    await supabase.from("pipelines").delete().eq("id", pipeline.id)
    return { ok: false, status: 402, code: reservation.reason, ...(reservation.walletRefusal ? { walletRefusal: reservation.walletRefusal } : {}) }
  }

  // 3. Enqueue. A first drive the queue refuses is never left `queued` with
  // its reservation held (no sweep would end it): failed from `queued` and
  // refunded at once, and the caller answers 500 (queue-failure.ts). One a
  // drive claimed meanwhile runs: answered as created.
  try {
    await enqueuePipelineRun({ pipelineId: pipeline.id, userId, reason: "initial" })
  } catch (err) {
    const { settleUnqueuedPipeline } = await import("./queue-failure.js")
    const outcome = await settleUnqueuedPipeline({ supabase, pipelineId: pipeline.id, userId, err })
    if (outcome !== "moved-on") {
      return { ok: false, status: 500, code: "internal_error", message: UNQUEUED_PIPELINE_CLIENT_MESSAGE }
    }
  }

  return { ok: true, pipelineId: pipeline.id }
}

async function checkDefaultVideoModel(
  userId: string,
  profileRow: unknown,
  userTier: string,
  billingContext: BillingContext | undefined,
) {
  try {
    const { DEFAULT_SHOT_VIDEO_MODEL } = await import("./credits.js")
    if (!DEFAULT_SHOT_VIDEO_MODEL) return null
    const { CreditsService } = await import("../billing/credits.js")
    const profile = (profileRow ?? { tier: userTier, subscription_tier: null, lifetime_topup_credits: 0 }) as Parameters<
      typeof CreditsService.checkCreditsWithProfile
    >[1]
    const check = await CreditsService.checkCreditsWithProfile(userId, profile, DEFAULT_SHOT_VIDEO_MODEL, false, undefined, { billingContext })
    return { check, DEFAULT_SHOT_VIDEO_MODEL }
  } catch {
    return null
  }
}
