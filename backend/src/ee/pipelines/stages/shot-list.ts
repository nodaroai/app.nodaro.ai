import type { SupabaseClient } from "@supabase/supabase-js"
import {
  resolvePipelineModel,
  type PipelineConfig,
  type SceneNodeData,
  type ShowrunnerPlan
} from "@nodaro/shared/pipeline"
import { preferredInputModeForModel, type SceneInputMode } from "@nodaro/shared/models"
import { bulkApproveStageEntities, ensureStageRow, failStage } from "../stage-utils.js"
import { pipelineEvents } from "../events.js"
import { runSceneDirector } from "../llms/scene-director.js"
import { runShotListCritic, type ShotListCriticVerdict } from "../llms/shot-list-critic.js"
import { settledWithLimit } from "../../../lib/settled-with-limit.js"
import { ownedSceneNodeData } from "../../../lib/pipeline-asset-ownership.js"
import { sceneFromDirectorPlan } from "../llms/scene-director-plan.js"
import { scenePlanErrorCode, withoutPlanError } from "../scene-plan-retry.js"
import {
  resolveEntityKeysToIds,
  setEntityDepends,
  transitionEntityNodeAndEmit,
  transitionStageEntityNodesAndEmit,
} from "../depends-on.js"

export interface RunShotListStageArgs {
  supabase: SupabaseClient
  pipelineId: string
  userId: string
  userTier: string
  /**
   * Phase 1D.2a §4.1 (H1): when `"auto"`, after every scene reaches
   * `awaiting_approval` the stage bulk-flips them to `approved`, batches the
   * matching `pipeline_entity_nodes` rows from
   * `pipeline_owned_awaiting_approval` → `pipeline_owned_approved`, marks the
   * stage row `approved`, emits the `stage:status approved` SSE, and
   * re-enqueues the orchestrator with `reason: "stage_advance"` so Stage 6
   * (scene_images) picks up. Defaults to `"manual"`, preserving the prior
   * pause-for-user behavior.
   */
  mode?: "manual" | "auto" | "guided"
  /**
   * Pipeline-level config from `pipelines.config`. Forwarded to runOneScene
   * → runSceneDirector so user image/video model overrides constrain the LLM's
   * per-shot picks. Absent → Scene Director picks freely from the full
   * capability registry (today's behavior).
   */
  config?: Partial<PipelineConfig> | null
}

const MAX_CRITIC_RETRIES_PER_SCENE = 2

// Each runOneScene issues 2-6 Sonnet calls (Scene Director + retries + critic).
// Cap fan-out so >6 scenes don't exceed Anthropic tier-1 rate limits (50 RPM).
const SCENE_CONCURRENCY_LIMIT = 5

export async function runShotListStage(args: RunShotListStageArgs): Promise<void> {
  const { supabase, pipelineId, userId } = args

  const stageId = await ensureStageRow(supabase, pipelineId, "shot_list", 5)

  // Load ShowrunnerPlan from Stage 1.
  const { data: scriptStage } = await supabase
    .from("pipeline_stages")
    .select("output")
    .eq("pipeline_id", pipelineId)
    .eq("stage_name", "script")
    .single()
  const plan: ShowrunnerPlan | undefined = (scriptStage?.output as { plan?: ShowrunnerPlan })?.plan
  if (!plan) {
    await failStage(supabase, stageId, "showrunner_plan_missing")
    return
  }

  // Resolve the user's model overrides once for the whole stage (config is the
  // same for every scene). `undefined` = let the Scene Director pick freely.
  const imageModelOverride = resolvePipelineModel(args.config, "scene_keyframes_image")
  const videoModelOverride = resolvePipelineModel(args.config, "shots_video")

  // Adapt the shot input mode to the chosen video model: a ref_images model
  // (Seedance 2 / Kling Omni) feeds the character + location reference portraits
  // straight into the video model for the strongest identity lock; every other
  // model anchors on the per-scene keyframe (`first_frame`). No pin → keep
  // `first_frame` (the Scene Director then picks a compatible model itself).
  const shotInputMode: SceneInputMode =
    preferredInputModeForModel(videoModelOverride) ?? "first_frame"

  // Materialize one pipeline_entities row per scene (entity_type='scene', idempotent).
  // Batched into a single upsert so we don't pay N round-trips for N scenes.
  const sceneRows = plan.scenes.map((scene) => ({
    pipeline_id: pipelineId,
    stage_id: stageId,
    entity_type: "scene",
    entity_key: `scene_${String(scene.scene_index).padStart(2, "0")}`,
    status: "pending",
    metadata: {
      entity_type: "scene",
      scene_id: `scene_${String(scene.scene_index).padStart(2, "0")}`,
      scene_index: scene.scene_index, // avoids parseInt round-trip in runOneScene
      shot_ids: [],
      emotional_beat: scene.emotional_beat,
      scene_node_id: "", // set when canvas materializer runs (Section M)
      exploded_to_workflow_id: null,
      // scene_node_data lands after Scene Director succeeds
    },
  }))
  await supabase
    .from("pipeline_entities")
    .upsert(sceneRows, {
      onConflict: "pipeline_id,entity_type,entity_key",
      ignoreDuplicates: true,
    })

  // Load all scene entities for this pipeline.
  const { data: entities } = await supabase
    .from("pipeline_entities")
    .select("id, entity_key, status, metadata")
    .eq("pipeline_id", pipelineId)
    .eq("entity_type", "scene")
    .order("entity_key", { ascending: true })

  // Process scenes in parallel — only those still needing generation.
  const todo = (entities ?? []).filter(
    (e) => e.status !== "approved" && e.status !== "awaiting_approval",
  )

  if (todo.length > 0) {
    // Pre-build ref lookup Maps once for the whole stage so each scene's
    // runSceneDirector skips O(N) find() scans over cast/locations/objects.
    const castByKey = new Map(plan.cast.map((c) => [c.key, c]))
    const locationsByKey = new Map(plan.locations.map((l) => [l.key, l]))
    const objectsByKey = new Map(plan.objects.map((o) => [o.key, o]))

    // Bounded concurrency — each runOneScene issues 2-6 Sonnet calls. Without a
    // cap, >6 scenes blows past Anthropic tier-1 rate limits. runOneScene catches
    // its own errors and never throws, so failFast=false is safe here.
    await settledWithLimit(
      todo.map(
        (entity) => () =>
          runOneScene({
            supabase,
            pipelineId,
            stageId,
            userId,
            entity,
            plan,
            shotInputMode,
            castByKey,
            locationsByKey,
            objectsByKey,
            imageModelOverride,
            videoModelOverride,
          }),
      ),
      SCENE_CONCURRENCY_LIMIT,
      undefined,
      false,
    )
  }

  // Auto-force `shot_generation_mode='sequential'` when ANY shot has
  // `continuity_with_previous` set. Per spec §5.13.4, sequential mode is the
  // only mode that honors continuity — parallel mode fans shots out without
  // a chained last_frame, so a shot's `continuity_with_previous` directive
  // would be silently ignored. Flip the pipeline config preemptively here
  // (Stage 5 is the first point at which continuity is known) so Stage 7
  // picks up the corrected mode without user intervention.
  await maybeForceSequentialMode(supabase, pipelineId)

  // Check end-of-stage condition: all scenes reach awaiting_approval or approved.
  const { data: refreshed } = await supabase
    .from("pipeline_entities")
    .select("status")
    .eq("pipeline_id", pipelineId)
    .eq("entity_type", "scene")

  const anyFailed = (refreshed ?? []).some((e) => e.status === "failed")
  if (anyFailed) {
    // Some scenes failed permanently — surface to user; stage stays running so the user can retry per scene.
    return
  }

  const allApproved = (refreshed ?? []).every((e) => e.status === "approved")
  if (allApproved) {
    await supabase
      .from("pipeline_stages")
      .update({ status: "approved", completed_at: new Date().toISOString() })
      .eq("id", stageId)
    pipelineEvents.publish({
      type: "stage:status",
      pipelineId,
      stageName: "shot_list",
      status: "approved",
    })
    // Drive the next stage (see objects.ts) — manual completion previously
    // returned here without re-enqueueing, stalling shot_list → scene_images.
    const { enqueuePipelineRun } = await import("../queue.js")
    await enqueuePipelineRun({ pipelineId, userId, reason: "stage_advance" })
    return
  }

  // Phase 1D.2a §4.1 (H1): auto-mode short-circuits the per-scene approval
  // gate once every scene reached `awaiting_approval` (and none failed). The
  // bulk-flip mirrors G1/G2/G3 in `characters.ts`/`objects.ts`/`locations.ts`
  // — UPDATE every awaiting-approval scene to `approved`, batch-flip the
  // matching canvas nodes, mark the stage row `approved`, emit the SSE, and
  // re-enqueue the orchestrator with `reason: "stage_advance"` so Stage 6
  // (scene_images) picks up. Manual/guided modes fall through to the existing
  // "stage stays running, per-scene awaiting_approval gates surface in the
  // panel" behavior — no stage-level update fires until the user approves
  // every scene individually.
  const allAwaitingOrApproved =
    (refreshed ?? []).length > 0 &&
    (refreshed ?? []).every(
      (e) => e.status === "awaiting_approval" || e.status === "approved",
    )
  // Studio `auto_advance_production` advances the per-scene shot-plan gate the
  // same way auto-mode does — the studio's control is the creative entities,
  // not reviewing each scene's shot list. (post_merge still pauses for the
  // final cut.)
  const autoAdvanceProduction =
    args.mode === "auto" || !!args.config?.auto_advance_production
  if (autoAdvanceProduction && allAwaitingOrApproved) {
    await bulkApproveStageEntities(supabase, pipelineId, "scene", "shot-list")
    await supabase
      .from("pipeline_stages")
      .update({ status: "approved", completed_at: new Date().toISOString() })
      .eq("id", stageId)
    pipelineEvents.publish({
      type: "stage:status",
      pipelineId,
      stageName: "shot_list",
      status: "approved",
    })
    const { enqueuePipelineRun } = await import("../queue.js")
    await enqueuePipelineRun({ pipelineId, userId, reason: "stage_advance" })
  }
}

interface RunOneSceneArgs {
  supabase: SupabaseClient
  pipelineId: string
  stageId: string
  userId: string
  entity: { id: string; entity_key: string; status: string; metadata: Record<string, unknown> | null }
  plan: ShowrunnerPlan
  shotInputMode: SceneInputMode
  castByKey?: Map<string, ShowrunnerPlan["cast"][number]>
  locationsByKey?: Map<string, ShowrunnerPlan["locations"][number]>
  objectsByKey?: Map<string, ShowrunnerPlan["objects"][number]>
  imageModelOverride?: string
  videoModelOverride?: string
}

async function runOneScene(args: RunOneSceneArgs): Promise<void> {
  const {
    supabase,
    pipelineId,
    stageId,
    userId,
    entity,
    plan,
    shotInputMode,
    castByKey,
    locationsByKey,
    objectsByKey,
    imageModelOverride,
    videoModelOverride,
  } = args

  await supabase
    .from("pipeline_entities")
    .update({ status: "generating" })
    .eq("id", entity.id)

  // Prefer scene_index from metadata (written at upsert time); fall back to parsing
  // the entity_key for rows that pre-date this change.
  const metadata = (entity.metadata ?? {}) as Record<string, unknown>
  const sceneIndex =
    (metadata.scene_index as number | undefined) ??
    parseInt(entity.entity_key.replace("scene_", ""), 10)

  // A failed scene keeps why, and waits for the person's retry (scene-plan-retry.ts).
  const failScene = async (what: string, err: unknown): Promise<void> => {
    await supabase
      .from("pipeline_entities")
      .update({ status: "failed", metadata: { ...metadata, plan_error: scenePlanErrorCode(err) } })
      .eq("id", entity.id)
    pipelineEvents.publish({
      type: "scene:status",
      pipelineId,
      sceneEntityId: entity.id,
      sceneIndex,
      status: "failed",
    })
    console.error(`[shot-list] ${what} for ${entity.entity_key}:`, err)
  }

  let sceneNodeData: SceneNodeData | undefined
  let criticVerdict: ShotListCriticVerdict | undefined
  let retries = 0

  while (retries <= MAX_CRITIC_RETRIES_PER_SCENE) {
    try {
      // The Director plans a scene; it never produces an asset. Its output
      // schema is plan-only (decided 2026-10-07): it carries no url field and
      // no asset id. A re-planned scene renders fresh (decided 2026-10-07):
      // the stored scene's urls, ids and asset refs from an earlier render are
      // cleared, not carried over, so Stage 6/7 regenerate rather than reuse
      // a composite, keyframe or clip made for the previous plan.
      const directorPlan = await runSceneDirector({
        supabase,
        pipelineId,
        stageId,
        userId,
        sceneId: entity.id,
        plan,
        sceneIndex,
        shotInputMode,
        criticFeedback: retries > 0 ? criticVerdict : undefined,
        castByKey,
        locationsByKey,
        objectsByKey,
        imageModelOverride,
        videoModelOverride,
      })
      // The fresh scene carries no url, so the owner check below has nothing
      // to judge today; it stays so a url that ever reaches this write is
      // judged as 482's trigger judges it (a lookup that fails fails the
      // scene: fail closed, decided 2026-10-07).
      sceneNodeData = await ownedSceneNodeData(
        supabase,
        userId,
        sceneFromDirectorPlan(directorPlan),
        { forWrite: true },
      )
    } catch (err) {
      return failScene("Scene Director failed", err)
    }

    try {
      criticVerdict = await runShotListCritic({
        supabase,
        pipelineId,
        stageId,
        sceneId: entity.id,
        userId,
        sceneNodeData,
      })
    } catch (err) {
      // Left to escape, this would keep the scene in 'generating' with nobody working on it.
      return failScene("Shot-list critic failed", err)
    }

    const hasBlocking = criticVerdict.issues.some((i) => i.severity === "blocking")
    if (criticVerdict.verdict === "pass" || !hasBlocking) break

    retries++
    if (retries > MAX_CRITIC_RETRIES_PER_SCENE) {
      console.warn(
        `[shot-list] Scene ${entity.entity_key} exhausted critic retries (${retries}); keeping last attempt with warnings`,
      )
      break
    }
  }

  if (!sceneNodeData) return failScene("No plan", new Error("the planning loop ended without a scene"))

  // Resolve scene's character/location/object refs into pipeline_entities.ids
  // and record the dependency tree BEFORE flipping to awaiting_approval. Stage
  // 6+ cascade-staleness logic walks this tree, so it must be in place by the
  // time the user can interact with the scene.
  const depKeys: string[] = [
    ...sceneNodeData.cast_keys,
    sceneNodeData.location_key,
    ...sceneNodeData.object_keys,
  ].filter((k): k is string => Boolean(k))
  const depIds = await resolveEntityKeysToIds(supabase, pipelineId, depKeys)
  await setEntityDepends(supabase, entity.id, depIds)

  // Persist scene_node_data + transition to awaiting_approval. A refused write
  // fails the scene, as a Director throw does; ignored, it would leave the row
  // in 'generating' while the canvas is told the scene awaits approval.
  const { error: persistErr } = await supabase
    .from("pipeline_entities")
    .update({
      status: "awaiting_approval",
      metadata: {
        ...withoutPlanError(metadata),
        shot_ids: sceneNodeData.shots.map((s) => s.shot_id),
        scene_node_data: sceneNodeData,
        shot_list_critic: criticVerdict,
      },
    })
    .eq("id", entity.id)
  if (persistErr) return failScene("Persisting the plan failed", persistErr)

  // Phase 1B.4 (D1): SceneNode → awaiting_approval. No-op when no canvas node
  // exists yet (Phase 1B.1: SceneNodes materialize on user approve).
  await transitionEntityNodeAndEmit(
    supabase,
    pipelineId,
    entity.id,
    "pipeline_owned_awaiting_approval",
    "shot-list",
  )

  pipelineEvents.publish({
    type: "scene:status",
    pipelineId,
    sceneEntityId: entity.id,
    sceneIndex,
    status: "awaiting_approval",
    shotCount: sceneNodeData.shots.length,
  })
}

/**
 * Inspects every scene's `scene_node_data.shots[].continuity_with_previous`.
 * When at least one shot opts into a continuity link AND the pipeline isn't
 * already in `sequential` mode, flips `pipelines.config.shot_generation_mode`
 * to `"sequential"` and emits a `pipeline:warning` event so the UI can surface
 * the auto-correction. No-op when:
 *
 *   - No shot has continuity_with_previous set (parallel mode is fine), OR
 *   - The pipeline is already in sequential mode.
 *
 * Per spec §5.13.4: "Sequential mode is the only mode that honors continuity."
 */
async function maybeForceSequentialMode(
  supabase: SupabaseClient,
  pipelineId: string,
): Promise<void> {
  const { data: scenes } = await supabase
    .from("pipeline_entities")
    .select("metadata")
    .eq("pipeline_id", pipelineId)
    .eq("entity_type", "scene")

  const anyContinuity = (scenes ?? []).some((s) => {
    const data = (s.metadata as Record<string, unknown> | null)
      ?.scene_node_data as
      | { shots?: ReadonlyArray<{ continuity_with_previous?: string | null }> }
      | undefined
    return data?.shots?.some((shot) => shot.continuity_with_previous != null) ?? false
  })
  if (!anyContinuity) return

  const { data: pipeline } = await supabase
    .from("pipelines")
    .select("config")
    .eq("id", pipelineId)
    .single()
  const currentConfig = (pipeline?.config as Record<string, unknown> | null) ?? {}
  // Studio speed: when the user opts into parallel animation, do NOT auto-force
  // sequential for continuity. Parallel renders every shot at once (~minutes
  // instead of ~an hour for a multi-shot reel); continuity chaining is traded
  // for speed, and each shot's keyframe still carries the identity.
  if ((currentConfig as { force_parallel_animate?: boolean }).force_parallel_animate) {
    return
  }
  const currentMode = (currentConfig as { shot_generation_mode?: string })
    .shot_generation_mode
  if (currentMode === "sequential") return

  // Why: this is a read-modify-write on `pipelines.config` (select then
  // update) — a lost-update race window. It is bounded to Stage 5 only — no
  // other backend writer touches `config` at this point in the lifecycle
  // (Stage 6+ only reads; user config edits arrive before Stage 5 starts;
  // migration 359 removed the browser's direct write path entirely). NOTE
  // (P14): `config` now also carries the pipeline's payer stamp
  // (`billingContext`), so a lost update here would DROP the payer, not just
  // a mode flag — the fresh select immediately above is what preserves it on
  // the normal path. If any second backend writer of `config` ever appears,
  // switch this to a JSONB merge UPDATE (`config = config ||
  // '{"shot_generation_mode":"sequential"}'::jsonb` via an RPC) FIRST.
  await supabase
    .from("pipelines")
    .update({
      config: { ...currentConfig, shot_generation_mode: "sequential" },
    })
    .eq("id", pipelineId)
  pipelineEvents.publish({
    type: "pipeline:warning",
    pipelineId,
    code: "auto_forced_sequential_mode",
    message:
      "Auto-forced shot_generation_mode='sequential' because continuity_with_previous is set on at least one shot. See spec §5.13.4.",
  })
}
