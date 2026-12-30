/**
 * A scene that continues its shots (`shot_input_mode: "video_continuation"`,
 * Method 3): a shot that names an earlier one (`extends_shot_id`) is made from
 * that shot's clip, and a shot that names none starts fresh, from its own
 * keyframe — the first shot of the scene always does.
 *
 * The one place that says which shots send a clip. The scene runner (order,
 * start frame), the animate service, the redo of one shot and the film's
 * estimate all read it, so what is estimated is what is made.
 */
import { canonicalVideoProvider, isSeedance2Provider } from "@nodaro/shared/models"
import type { SceneNodeData, ShotSpec } from "@nodaro/shared/pipeline"

/** What the rules below read of a scene. */
type ContinuingScene = Pick<SceneNodeData, "shot_input_mode" | "video_model"> & {
  shots: ReadonlyArray<Pick<ShotSpec, "shot_id" | "extends_shot_id">>
}

/** Why a shot cannot go on from the clip it names. */
export type ShotContinuationProblem = "video_model_cannot_continue_a_clip" | "continues_no_earlier_shot"

/** The id of the shot whose clip `shot` goes on from; undefined when it starts fresh, and in every other mode. */
export function continuedShotId(
  scene: Pick<ContinuingScene, "shot_input_mode">,
  shot: Pick<ShotSpec, "extends_shot_id">,
): string | undefined {
  return scene.shot_input_mode === "video_continuation" ? shot.extends_shot_id || undefined : undefined
}

/** True when a shot of the scene is made from an earlier one's clip: such a scene is made shot by shot, never side by side. */
export function sceneContinuesShots(scene: ContinuingScene): boolean {
  return scene.shots.some((shot) => continuedShotId(scene, shot) !== undefined)
}

/**
 * Why the shot at `index` cannot go on from the clip it names; undefined when
 * it can, and when it names none.
 *
 * - The model has to take the clip. The Seedance 2 family does, as a reference
 *   video (`pipelineExtendVideo`). VEO's own extend is not offered to a film
 *   (`veo3_lite` in VIDEO_MODEL_CAPS says why), and no other model goes on from
 *   a clip.
 * - The shot it names has to come before it, or there is no clip yet.
 */
export function shotContinuationProblem(scene: ContinuingScene, index: number): ShotContinuationProblem | undefined {
  const shot = scene.shots[index]
  const from = shot && continuedShotId(scene, shot)
  if (from === undefined) return undefined
  if (!isSeedance2Provider(canonicalVideoProvider(scene.video_model))) return "video_model_cannot_continue_a_clip"
  return scene.shots.slice(0, index).some((earlier) => earlier.shot_id === from) ? undefined : "continues_no_earlier_shot"
}

/**
 * The first shot of the scene that cannot go on from the clip it names, and
 * why; undefined when the scene can be made as it is set. Asked before anything
 * of the scene is made: found later, the shots before it would be paid for and
 * thrown away.
 */
export function sceneContinuationProblem(scene: ContinuingScene): { shotId: string; problem: ShotContinuationProblem } | undefined {
  for (const [index, shot] of scene.shots.entries()) {
    const problem = shotContinuationProblem(scene, index)
    if (problem) return { shotId: shot.shot_id, problem }
  }
  return undefined
}
