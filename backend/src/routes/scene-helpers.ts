import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify"
import type { ZodSchema } from "zod"
import { z } from "zod"
import { BridgeToNextSceneInputSchema, FixContinuityInputSchema, GenerateMotionInputSchema, ImprovePromptInputSchema, OptimizeForModelInputSchema, ValidateMatchCutInputSchema, type ImprovePromptInput, type SceneHelperName, type SceneNodeData, type ShowrunnerPlan, type ShotSpec } from "@nodaro/shared/pipeline"
import { hasCredits } from "../lib/config.js"
import { walletRefusalFields } from "../lib/reserve-errors.js"
import { paygSurfaceSpendHook } from "../middleware/credit-guard.js"
import { filmPipelineAvailabilityHook } from "../lib/film-pipeline-availability.js"
import { requireScope, type Scope } from "../lib/scopes.js"
import { supabase } from "../lib/supabase.js"
import { ownedSceneNodeData } from "../lib/pipeline-asset-ownership.js"

/**
 * Scene-Context helper routes — Phase 1B.3.
 *
 * 7 POST endpoints under `/v1/pipelines/:id/entities/:sceneId/helpers/<name>`.
 * Each handler runs the same gate sequence (edition → scope → auth → body
 * parse → context load → reserve credits → run → refund-on-failure); the
 * per-helper logic is captured in the {@link HELPERS} registry and dispatched
 * through {@link registerHelperRoute}.
 *
 * Phase 1B.4: every successful helper run writes a `pipeline_stage_attempts`
 * row with `trigger='scene_helper:<name>'`. Migration 132 extended the trigger
 * CHECK to allow this. The row is the audit trail for the "undo" affordance
 * and complements the per-LLM-call audit in `llm_calls`.
 */

function gateEdition(reply: FastifyReply): boolean {
  if (hasCredits()) return true
  void reply
    .status(403)
    .send({ error: { code: "edition_required", required_edition: "cloud", message: "This feature runs on Nodaro Cloud only \u2014 it isn't available on a self-hosted install." } })
  return false
}

// Scopes are only enforced for the OAuth dev-app path (mirrors `pipelines.ts`).
function gateScope(req: FastifyRequest, reply: FastifyReply, scope: Scope): boolean {
  if (!req.appAuthorization) return true
  const err = requireScope(req.appAuthorization.scopes ?? [], scope)
  if (!err) return true
  void reply.status(err.statusCode).send(err.body)
  return false
}

function gateAuth(req: FastifyRequest, reply: FastifyReply): string | null {
  if (req.userId) return req.userId
  void reply.status(401).send({ error: { code: "unauthorized" } })
  return null
}

type HelperContextOk = {
  ok: true
  plan: ShowrunnerPlan
  scene: SceneNodeData
  pipelineEntityId: string
  stageId: string
}
type HelperContextErr = { ok: false; status: number; code: string }

/**
 * Loads pipeline ownership + scene entity + Stage 1 plan. The three reads are
 * independent so they run in parallel; ownership is enforced on the fan-in.
 * Cross-user lookups return 404 `not_found` (not 403) to avoid leaking
 * existence.
 */
async function loadHelperContext(
  pipelineId: string,
  sceneEntityId: string,
  userId: string,
): Promise<HelperContextOk | HelperContextErr> {
  const [pipelineRes, entityRes, scriptRes] = await Promise.all([
    supabase.from("pipelines").select("id, user_id").eq("id", pipelineId).maybeSingle(),
    supabase
      .from("pipeline_entities")
      .select("id, stage_id, metadata, entity_type")
      .eq("id", sceneEntityId)
      .eq("pipeline_id", pipelineId)
      .eq("entity_type", "scene")
      .maybeSingle(),
    supabase
      .from("pipeline_stages")
      .select("output")
      .eq("pipeline_id", pipelineId)
      .eq("stage_name", "script")
      .maybeSingle(),
  ])

  const pipeline = pipelineRes.data
  if (!pipeline || pipeline.user_id !== userId) {
    return { ok: false, status: 404, code: "not_found" }
  }
  const entity = entityRes.data
  if (!entity) return { ok: false, status: 404, code: "scene_not_found" }
  const sceneNodeData = (entity.metadata as Record<string, unknown> | null)
    ?.scene_node_data as SceneNodeData | undefined
  if (!sceneNodeData) return { ok: false, status: 409, code: "scene_not_planned" }
  const plan = (scriptRes.data?.output as { plan?: ShowrunnerPlan } | undefined)?.plan
  if (!plan) return { ok: false, status: 409, code: "showrunner_plan_missing" }

  // Every helper is handed the owner-checked copy (decided 2026-10-07;
  // migration 482): the vision helpers send keyframes and last frames to a
  // critic and to image regeneration, so a url on our storage another user
  // made or holds is dropped here. No helper writes the scene back.
  let ownedScene: SceneNodeData
  try {
    ownedScene = await ownedSceneNodeData(supabase, userId, sceneNodeData)
  } catch {
    return { ok: false, status: 503, code: "scene_url_ownership_unavailable" }
  }

  return {
    ok: true,
    plan,
    scene: ownedScene,
    pipelineEntityId: entity.id,
    stageId: (entity.stage_id as string | undefined) ?? "",
  }
}

interface HelperRunCtx {
  pipelineId: string
  pipelineEntityId: string
  stageId: string
  userId: string
  plan: ShowrunnerPlan
  scene: SceneNodeData
}

// Common kwargs every helper LLM accepts. Helpers that don't declare `plan` in
// their args interface silently ignore it (TS excess-property checks are
// suppressed via the spread at the call site).
function commonArgs(ctx: HelperRunCtx) {
  return {
    supabase,
    pipelineId: ctx.pipelineId,
    stageId: ctx.stageId,
    sceneId: ctx.pipelineEntityId,
    userId: ctx.userId,
    plan: ctx.plan,
    scene: ctx.scene,
  }
}

interface HelperConfig<TBody> {
  name: SceneHelperName
  body?: ZodSchema<TBody>
  /**
   * Optional pre-flight check that runs AFTER body parse + context load but
   * BEFORE credit reservation. Returns null to proceed, or a `{status, code}`
   * pair to short-circuit with a non-200 response. The use case is
   * `validate_match_cut`: the helper only runs on shots flagged
   * `is_match_cut=true`, and we should not reserve credits on a request that
   * will fail validation.
   */
  validate?: (ctx: HelperRunCtx, body: TBody) => { status: number; code: string } | null
  run: (ctx: HelperRunCtx, body: TBody) => Promise<unknown>
}

// The `as HelperConfig<unknown>` cast lets each entry narrow its generic
// TBody while keeping the iteration site uniform.
const HELPERS: ReadonlyArray<HelperConfig<unknown>> = [
  {
    name: "audit_prompt",
    run: async (ctx) =>
      (await import("../ee/pipelines/llms/helpers/audit-prompt.js"))
        .runAuditPrompt(commonArgs(ctx)),
  } as HelperConfig<unknown>,
  {
    name: "improve_prompt",
    body: ImprovePromptInputSchema,
    run: async (ctx, body) =>
      (await import("../ee/pipelines/llms/helpers/improve-prompt.js"))
        .runImprovePrompt({ ...commonArgs(ctx), input: body as ImprovePromptInput }),
  } as HelperConfig<unknown>,
  {
    name: "generate_motion",
    body: GenerateMotionInputSchema,
    run: async (ctx, body) =>
      (await import("../ee/pipelines/llms/helpers/generate-motion.js"))
        .runGenerateMotion({
          ...commonArgs(ctx),
          shotIds: (body as { shot_ids: string[] }).shot_ids,
        }),
  } as HelperConfig<unknown>,
  {
    name: "optimize_for_model",
    body: OptimizeForModelInputSchema,
    run: async (ctx, body) =>
      (await import("../ee/pipelines/llms/helpers/optimize-for-model.js"))
        .runOptimizeForModel({
          ...commonArgs(ctx),
          targetModel: (body as { target_model: string }).target_model,
        }),
  } as HelperConfig<unknown>,
  {
    name: "add_broll",
    run: async (ctx) =>
      (await import("../ee/pipelines/llms/helpers/add-broll.js"))
        .runAddBRoll(commonArgs(ctx)),
  } as HelperConfig<unknown>,
  {
    name: "bridge_to_next_scene",
    body: BridgeToNextSceneInputSchema,
    run: async (ctx, body) =>
      (await import("../ee/pipelines/llms/helpers/bridge-to-next-scene.js"))
        .runBridgeToNextScene({
          ...commonArgs(ctx),
          targetShotId: (body as { target_shot_id: string }).target_shot_id,
        }),
  } as HelperConfig<unknown>,
  {
    // Uses `pipelineEntityId` instead of `sceneId` so it can link the
    // generated asset back to the scene entity.
    name: "anchor_scene_style",
    run: async (ctx) =>
      (await import("../ee/pipelines/llms/helpers/anchor-scene-style.js"))
        .runAnchorSceneStyle({ ...commonArgs(ctx), pipelineEntityId: ctx.pipelineEntityId }),
  } as HelperConfig<unknown>,
  // ─── Phase 1C.1 vision-keyframe helpers (active 2026-05-19) ──────────────
  {
    name: "audit_images",
    run: async (ctx) =>
      (await import("../ee/pipelines/llms/helpers/audit-images.js"))
        .runAuditImages(commonArgs(ctx)),
  } as HelperConfig<unknown>,
  {
    name: "fix_continuity",
    body: FixContinuityInputSchema,
    run: async (ctx, body) =>
      (await import("../ee/pipelines/llms/helpers/fix-continuity.js"))
        .runFixContinuity({
          ...commonArgs(ctx),
          targetShotId: (body as { target_shot_id: string }).target_shot_id,
        }),
  } as HelperConfig<unknown>,
  {
    name: "validate_match_cut",
    body: ValidateMatchCutInputSchema,
    // Pre-flight: refuse the request (no credit reservation) when the target
    // shot doesn't have shot_intent.is_match_cut=true. Cheaper than reserving
    // + refunding and gives the user a clearer error code.
    validate: (ctx, body) => {
      const targetShotId = (body as { target_shot_id: string }).target_shot_id
      const shotIdx = ctx.scene.shots.findIndex((s) => s.shot_id === targetShotId)
      if (shotIdx < 0) return { status: 400, code: "shot_not_found" }
      const shot = ctx.scene.shots[shotIdx]!
      if (!shot.shot_intent?.is_match_cut) {
        return { status: 400, code: "not_a_match_cut" }
      }
      // Match-cut compares shot N against shot N+1 (the cut between them).
      // The final shot has no successor — reject pre-credit so the user
      // gets a clear error instead of a refund cycle from the runtime throw.
      if (shotIdx === ctx.scene.shots.length - 1) {
        return { status: 400, code: "last_shot_no_match_target" }
      }
      return null
    },
    run: async (ctx, body) =>
      (await import("../ee/pipelines/llms/helpers/validate-match-cut.js"))
        .runValidateMatchCut({
          ...commonArgs(ctx),
          targetShotId: (body as { target_shot_id: string }).target_shot_id,
        }),
  } as HelperConfig<unknown>,
]

// Dynamic imports of the EE credit module stay inside the handler so
// `check-ee-imports` stays clean — core code must not statically import from
// `ee/`. The convention from `routes/pipelines.ts` is per-request dynamic.
function registerHelperRoute(app: FastifyInstance, cfg: HelperConfig<unknown>) {
  app.post<{ Params: { id: string; sceneId: string } }>(
    `/v1/pipelines/:id/entities/:sceneId/helpers/${cfg.name}`,
    // A helper's model call runs in the request (lib/slow-route.ts).
    { config: { slowRoute: true } },
    async (req, reply) => {
      if (!gateEdition(reply)) return
      if (!gateScope(req, reply, "pipelines:approve")) return
      const userId = gateAuth(req, reply)
      if (!userId) return

      let parsedBody: unknown
      if (cfg.body) {
        const parsed = cfg.body.safeParse(req.body)
        if (!parsed.success) {
          return reply.status(400).send({
            error: { code: "validation_error", issues: parsed.error.issues },
          })
        }
        parsedBody = parsed.data
      }

      const ctx = await loadHelperContext(req.params.id, req.params.sceneId, userId)
      if (!ctx.ok) return reply.status(ctx.status).send({ error: { code: ctx.code } })

      // Pre-flight validation runs BEFORE credit reservation — refuse the
      // request with the helper-specific code (e.g. validate_match_cut →
      // not_a_match_cut) without spending a reservation we'd have to refund.
      if (cfg.validate) {
        const runCtx: HelperRunCtx = {
          pipelineId: req.params.id,
          pipelineEntityId: ctx.pipelineEntityId,
          stageId: ctx.stageId,
          userId,
          plan: ctx.plan,
          scene: ctx.scene,
        }
        const validation = cfg.validate(runCtx, parsedBody)
        if (validation) {
          return reply
            .status(validation.status)
            .send({ error: { code: validation.code } })
        }
      }

      const { reserveHelperCredits, refundHelperCredits } = await import(
        "../ee/pipelines/scene-helper-credits.js"
      )
      // P14: every spend ATTRIBUTED TO A PIPELINE reads the pipeline's own
      // durable payer stamp — never the request's context, which is decided
      // independently (the UI's active-workspace header is a global
      // selection, not this pipeline's home; an SDK caller sends no header
      // at all). Ownership was already verified by loadHelperContext above.
      const { getPipelineBillingContext } = await import("../ee/pipelines/pipeline-payer.js")
      const reservation = await reserveHelperCredits({
        billingContext: await getPipelineBillingContext(supabase, req.params.id, userId),
        supabase,
        userId,
        helperName: cfg.name,
      })
      if (!reservation.ok) {
        // `allowance_unconfigured` is an operator fault, not a business
        // refusal (D9): enforcement was requested on a deployment whose
        // settings row names no payer. A 402 would send the user to buy
        // credits that cannot help them.
        const status =
          reservation.reason === "price_not_configured"
            ? 503
            : reservation.reason === "allowance_unconfigured"
              ? 500
              : 402
        // A deployment wallet's reason and offer ride beside the code.
        return reply.status(status).send({ error: { code: reservation.reason, ...walletRefusalFields(reservation.walletRefusal) } })
      }

      try {
        const result = await cfg.run(
          {
            pipelineId: req.params.id,
            pipelineEntityId: ctx.pipelineEntityId,
            stageId: ctx.stageId,
            userId,
            plan: ctx.plan,
            scene: ctx.scene,
          },
          parsedBody,
        )
        // Audit-trail row — feeds the future "undo" affordance + provides a
        // per-helper history for the panel. Migration 132 extends the trigger
        // CHECK to allow `scene_helper:<name>`. Non-fatal: a failed insert
        // logs but doesn't unwind the successful helper call.
        if (ctx.stageId) {
          const { error: auditError } = await supabase
            .from("pipeline_stage_attempts")
            .insert({
              pipeline_stage_id: ctx.stageId,
              attempt_n: 0,
              trigger: `scene_helper:${cfg.name}`,
              output: result as Record<string, unknown>,
            })
          if (auditError) {
            // eslint-disable-next-line no-console -- audit-row failure must not be silently swallowed
            console.error(
              `[scene-helpers] Failed to write pipeline_stage_attempts row for ${cfg.name}:`,
              auditError.message,
            )
          }
        }
        return reply.send(result)
      } catch (err) {
        await refundHelperCredits(supabase, reservation.usageLogId)
        return reply.status(500).send({
          error: {
            code: "helper_failed",
            detail: err instanceof Error ? err.message : "unknown",
          },
        })
      }
    },
  )
}

export async function sceneHelpersRoutes(app: FastifyInstance) {
  // A scene helper works on a pipeline: the film pipeline's availability door
  // (`film-pipeline`), FIRST, as on pipelinesRoutes — before anything is reserved.
  app.addHook("preHandler", filmPipelineAvailabilityHook())
  // Same spend-surface gate as pipelinesRoutes — helper runs reserve credits
  // via the direct RPC path, so the block must sit at the route entry.
  app.addHook("preHandler", paygSurfaceSpendHook())

  for (const cfg of HELPERS) registerHelperRoute(app, cfg)
  registerAcceptMatchCutBreakRoute(app)
}

// ── POST /v1/pipelines/:id/entities/:sceneId/helpers/accept_match_cut_break ──
//
// Phase 1D.1 — Zero-credit state-mutation action. Flips
// `accepted_match_cut_break=true` on the target shot, removes the shot_id from
// `match_cut_break_pending` in the Stage 6 output, and (when the list empties)
// clears the `match_cut_break_pending` sub-gate so the pipeline can resume
// Stage 6's final awaiting_approval transition.
//
// Not wired through the HELPERS credit-reservation path (cost=0 and the action
// is a flag flip, not an LLM call). Auth + edition + scope gates mirror the
// existing helpers.

const AcceptMatchCutBreakBodySchema = z.object({ shotId: z.string().min(1) })

function registerAcceptMatchCutBreakRoute(app: FastifyInstance) {
  app.post<{
    Params: { id: string; sceneId: string }
    Body: { shotId: string }
  }>(
    "/v1/pipelines/:id/entities/:sceneId/helpers/accept_match_cut_break",
    async (req, reply) => {
      if (!gateEdition(reply)) return
      if (!gateScope(req, reply, "pipelines:approve")) return
      const userId = gateAuth(req, reply)
      if (!userId) return

      const parsed = AcceptMatchCutBreakBodySchema.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", issues: parsed.error.issues },
        })
      }
      const { shotId } = parsed.data

      // Load pipeline ownership + scene entity in parallel.
      const [pipelineRes, entityRes] = await Promise.all([
        supabase
          .from("pipelines")
          .select("id, user_id")
          .eq("id", req.params.id)
          .maybeSingle(),
        supabase
          .from("pipeline_entities")
          .select("id, metadata")
          .eq("id", req.params.sceneId)
          .eq("pipeline_id", req.params.id)
          .eq("entity_type", "scene")
          .maybeSingle(),
      ])

      const pipeline = pipelineRes.data
      if (!pipeline || pipeline.user_id !== userId) {
        return reply.status(404).send({ error: { code: "not_found" } })
      }
      const entity = entityRes.data
      if (!entity) {
        return reply.status(404).send({ error: { code: "scene_not_found" } })
      }

      const sceneNodeData = (entity.metadata as Record<string, unknown> | null)
        ?.scene_node_data as SceneNodeData | undefined
      if (!sceneNodeData) {
        return reply.status(409).send({ error: { code: "scene_not_planned" } })
      }

      // 1. Locate the target shot and validate it is a match-cut shot.
      const shots = sceneNodeData.shots as ShotSpec[]
      const shotIdx = shots.findIndex((s) => s.shot_id === shotId)
      if (shotIdx < 0) {
        return reply.status(400).send({ error: { code: "shot_not_found" } })
      }
      const shot = shots[shotIdx]!
      if (!shot.shot_intent?.is_match_cut) {
        return reply.status(400).send({ error: { code: "not_a_match_cut" } })
      }

      // 2. Flip accepted_match_cut_break=true on the target shot and persist.
      const nextShots = shots.map((s, i) =>
        i === shotIdx ? { ...s, accepted_match_cut_break: true } : s,
      )
      const nextSceneNodeData: SceneNodeData = { ...sceneNodeData, shots: nextShots }
      const { error: entityUpdateErr } = await supabase
        .from("pipeline_entities")
        .update({
          metadata: {
            ...((entity.metadata as Record<string, unknown>) ?? {}),
            scene_node_data: nextSceneNodeData,
          },
        })
        .eq("id", entity.id)
      if (entityUpdateErr) {
        return reply.status(500).send({
          error: { code: "db_error", detail: entityUpdateErr.message },
        })
      }

      // 3. Fetch Stage 6 output to update match_cut_break_pending.
      const { data: stageRow } = await supabase
        .from("pipeline_stages")
        .select("id, status, output")
        .eq("pipeline_id", req.params.id)
        .eq("stage_name", "scene_images")
        .maybeSingle()
      if (!stageRow) {
        // Scene entity updated successfully even if stage row is missing.
        return reply.send({ ok: true, pendingRemaining: 0 })
      }

      const stageOutput = (stageRow.output as Record<string, unknown> | null) ?? {}
      const pendingList = Array.isArray(stageOutput.match_cut_break_pending)
        ? (stageOutput.match_cut_break_pending as string[])
        : []
      const newPendingList = pendingList.filter((id) => id !== shotId)

      // 4. If all breaks are now accepted, clear the sub-gate and set stage
      //    back to "running" so the engine re-invokes Stage 6's final
      //    awaiting_approval transition on the next enqueue.
      const nextOutput: Record<string, unknown> = {
        ...stageOutput,
        match_cut_break_pending: newPendingList,
      }
      let statusUpdate: string | undefined
      if (
        newPendingList.length === 0 &&
        stageOutput.current_sub_gate === "match_cut_break_pending"
      ) {
        delete nextOutput.current_sub_gate
        statusUpdate = "running"
      }

      const { error: stageUpdateErr } = await supabase
        .from("pipeline_stages")
        .update({
          output: nextOutput,
          ...(statusUpdate ? { status: statusUpdate } : {}),
        })
        .eq("id", stageRow.id)
      if (stageUpdateErr) {
        return reply.status(500).send({
          error: { code: "db_error", detail: stageUpdateErr.message },
        })
      }

      // 5. Re-enqueue the pipeline so Stage 6 can complete to awaiting_approval.
      if (statusUpdate === "running") {
        const { enqueuePipelineRun } = await import("../ee/pipelines/queue.js")
        await enqueuePipelineRun({
          pipelineId: req.params.id,
          userId,
          reason: "stage_advance",
        })
      }

      return reply.send({ ok: true, pendingRemaining: newPendingList.length })
    },
  )
}
