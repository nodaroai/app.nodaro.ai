import type { SupabaseClient } from "@supabase/supabase-js"
import { CallLLMRefusalError, CallLLMTruncatedError, CallLLMValidationError } from "./llms/call-llm.js"

/**
 * A scene whose shot plan could not be made (Stage 5), and the retry of it.
 *
 * The stage plans every scene that is neither approved nor waiting for
 * approval, so a failed scene is planned again by the next drive. Nothing
 * starts that drive by itself: the film waits beside its planned scenes, and
 * the reconcile leaves a film that waits for a person alone.
 */

/** Why a scene has no plan, as stored on it (`metadata.plan_error`) and named to the person. */
export type ScenePlanErrorCode = "invalid_plan" | "refused" | "failed"

export function scenePlanErrorCode(err: unknown): ScenePlanErrorCode {
  if (err instanceof CallLLMRefusalError) return "refused"
  if (err instanceof CallLLMValidationError || err instanceof CallLLMTruncatedError) return "invalid_plan"
  return "failed"
}

/** The scene's metadata without the reason of an earlier failure. */
export function withoutPlanError(metadata: Record<string, unknown> | null): Record<string, unknown> {
  const { plan_error: _dropped, ...rest } = metadata ?? {}
  return rest
}

export type ScenePlanRetryResult = { ok: true } | { ok: false; status: 404 | 409; code: string }

/**
 * Put a failed scene back in line for planning and start the drive. The status
 * is part of the write's condition, so of two presses only one starts it. A
 * drive that could not be queued leaves the scene failed, with its retry.
 */
export async function retryFailedScenePlan(
  supabase: SupabaseClient,
  pipelineId: string,
  entityId: string,
  startDrive: () => Promise<void>,
): Promise<ScenePlanRetryResult> {
  const { data: entity } = await supabase
    .from("pipeline_entities")
    .select("id, entity_type, status, metadata")
    .eq("id", entityId)
    .eq("pipeline_id", pipelineId)
    .maybeSingle()
  if (!entity) return { ok: false, status: 404, code: "not_found" }
  if (entity.entity_type !== "scene") return { ok: false, status: 409, code: "entity_not_scene" }
  if (entity.status !== "failed") return { ok: false, status: 409, code: "entity_not_failed" }

  const metadata = entity.metadata as Record<string, unknown> | null
  const { data: reset, error } = await supabase
    .from("pipeline_entities")
    .update({ status: "pending", metadata: withoutPlanError(metadata) })
    .eq("id", entityId)
    .eq("status", "failed")
    .select("id")
  if (error) throw new Error(`Resetting the scene failed: ${error.message}`)
  if (!reset?.length) return { ok: false, status: 409, code: "entity_not_failed" }

  try {
    await startDrive()
  } catch (err) {
    await supabase
      .from("pipeline_entities")
      .update({ status: "failed", metadata })
      .eq("id", entityId)
      .eq("status", "pending")
    throw err
  }
  return { ok: true }
}
