import { kling45Problem, type Kling45RunFacts } from "./kling45-inputs.js"
import { uiAspectRatioFill, uiResolutionFill } from "@nodaro/shared/video"
import { isSeedanceDraftCapable } from "@nodaro/shared/model-catalog"
import { isSeedanceLipSyncProvider, seedanceLipSyncResolution, seedanceVideoEditCreditId, tailExtendResolution } from "@nodaro/shared/credits"
import {
  applyDefaultVideoSelection,
  canonicalVideoProvider,
  isSeedanceVideoEditProvider,
  isTailExtendProvider,
  kling3SettingsAsRun,
  listedSeedanceTaskType,
  resolveVideoModeForInputs,
  resolveVideoProviderForMode,
  SEEDANCE_VIDEO_EDIT_SHAPE,
  SEEDANCE_VIDEO_EDIT_TASK_TYPE,
  videoProviderTakesLoneEndFrame,
  videoToVideoProviderOf,
} from "@nodaro/shared/models"
import { EXTEND_VIDEO_DEFAULT_PROVIDER } from "@nodaro/render-rules"
import { tailRecipeSeconds } from "./extend-recipe.js"
import { LEGACY_VIDEO_NODE_DEFAULT_PROVIDER } from "./generated-video-length.js"
import { resolveVideoRequestNorm, type VideoRequestNorm } from "./video-request-norm.js"

/**
 * The levers a video node's run SENDS, shaped from the node's settings alone:
 * ONE builder per lane, read by the workflow run's payload
 * (services/workflow-engine/payload-builder.ts) and by every server estimate
 * of that run that must price exactly what the run sends (a routed node's
 * estimate asks its route for this very request, ee/billing/video-route-admission.ts).
 * Everything here is a pure function of the node's data: the media a run sends
 * (frames, reference clips, the prompt it composes) is the builder's to add.
 */

/**
 * The `draft` key a Seedance generation payload carries: `{ draft: true }` only
 * for a draft-capable model whose node asks for a draft (the worker sets the
 * provider flag, and the finalize gate reads `input_data.draft` off the job);
 * nothing otherwise, so every other payload is byte-identical.
 */
export function seedanceDraftField(provider: string | undefined, draft: unknown): { draft?: true } {
  return draft === true && isSeedanceDraftCapable(provider) ? { draft: true } : {}
}

/**
 * A generation lane's request (Generate Video, Image to Video, Text to Video),
 * normalized as the run sends it: an omitted ratio or resolution is the
 * model's UI fill (what an untouched node shows), snapped onto the model's
 * own lists with the priced fills (`resolveVideoRequestNorm`). `pictured`: the
 * run sends a picture (`videoRunSendsPicture`); undefined where its wiring is
 * not known, which keeps a ratio its model renders only from one.
 * `run`: what the caller knows of the run beside the node's settings: how
 * many reference pictures its wiring sends and the prompt it composed (a
 * lever a model does not take beside pictures, and pictures with no prompt on
 * a model whose reference request needs one, are refused here,
 * `kling45Problem`). Left out, the pictures are read off `data` and nothing
 * is said about the prompt.
 */
export function videoGenerationRunNorm(provider: string, data: Readonly<Record<string, unknown>>, pictured?: boolean, run?: Kling45RunFacts): VideoRequestNorm {
  // `kling3Sound` is the older name of `sound`, under which the run sends it.
  const problem = kling45Problem(provider, { ...data, sound: data.sound ?? data.kling3Sound }, run)
  if (problem) throw new Error(problem)
  return resolveVideoRequestNorm({
    provider,
    aspectRatio: (data.aspectRatio as string | undefined) ?? uiAspectRatioFill(provider),
    resolution: (data.resolution as string | undefined) ?? uiResolutionFill(provider),
    // A Kling 3.0 multi-shot run renders its shots' total (`kling3SettingsAsRun`).
    duration: kling3SettingsAsRun(provider, data).duration as number | string | undefined,
    draft: data.draft === true,
    // The frame rate (LTX 2.5; nothing for a model without the setting): the
    // same reading the routes and the KIE runner take, so the length its cap
    // allows is the one priced and sent.
    fps: data.fps,
    ...(pictured !== undefined ? { pictured } : {}),
  })
}

/**
 * The workflow log line naming what a generation lane's normalization moved
 * (`videoGenerationRunNorm`), as `field "from" → to` pairs. A node that
 * declares an Edit or an Extend has its ratio settled only once its clips are
 * measured (`stampSeedanceReferenceTaskType`): when the declaration holds the
 * clip's own shape is sent, so a ratio move here (Seedance 2.6's "adaptive"
 * with no picture → 16:9) is named as applying only if it does not. The log
 * alone: nothing sent, held or charged reads it.
 */
export function videoGenerationRunNormLog(
  provider: string,
  adjustments: VideoRequestNorm["adjustments"],
  referenceTaskType: unknown,
): string {
  const declared = listedSeedanceTaskType(provider, referenceTaskType)
  const kept = declared === "edit" || declared === "extend" ? declared : undefined
  return adjustments
    .map((a) => {
      const move = `${a.field} "${a.from}" → ${a.to ?? "removed"}`
      return kept && a.field === "aspectRatio" ? `${move} (unless its ${kept} holds: an ${kept} keeps its clip's shape)` : move
    })
    .join("; ")
}

/** The levers a generation lane's payload carries, from its normalized request (`videoGenerationRunNorm`). */
export function videoGenerationRunLevers(
  provider: string,
  data: Readonly<Record<string, unknown>>,
  norm: VideoRequestNorm = videoGenerationRunNorm(provider, data),
): Record<string, unknown> {
  // The clip a Kling 3.0 multi-shot run renders: its shots' total, with sound.
  const clip = kling3SettingsAsRun(provider, data)
  return {
    duration: norm.duration ?? clip.duration,
    sound: clip.sound ?? data.kling3Sound,
    generateAudio: data.generateAudio,
    // Seedance 2 / MiniMax H3 config pickers render defaults in the UI without
    // persisting them to data until the user explicitly picks: the fills make
    // the request match what the node shows.
    aspectRatio: norm.aspectRatio,
    resolution: norm.resolution,
    ...(norm.fps !== undefined ? { fps: norm.fps } : {}),
    ...seedanceDraftField(provider, data.draft),
    seed: data.seed,
    webSearch: data.webSearch,
    nsfwChecker: data.nsfwChecker,
  }
}

/** What Video to Video's Seedance edit lane sends, and the id it is priced at. */
export interface SeedanceVideoEditRun {
  readonly provider: string
  readonly modelIdentifier: string
  readonly norm: VideoRequestNorm
  /** The payload's levers: the edit shape (Auto length, adaptive ratio), the node's one resolution field and its draft toggle. */
  readonly levers: Record<string, unknown>
}

/**
 * Video to Video's Seedance edit lane: a `text-to-video` job in the edit's
 * shape, the source clip as reference video 1. Undefined for a node whose
 * model is not a Seedance edit model (a node that stores none runs the
 * default, Seedance 2.5 edit). The reference task type is REQUESTED here: the
 * executor resolves it once the clip is measured (lib/seedance-task-type-stamp.ts).
 */
export function seedanceVideoEditRun(data: Readonly<Record<string, unknown>>): SeedanceVideoEditRun | undefined {
  const provider = videoToVideoProviderOf(data.provider)
  if (!isSeedanceVideoEditProvider(provider)) return undefined
  const norm = resolveVideoRequestNorm({
    provider,
    aspectRatio: SEEDANCE_VIDEO_EDIT_SHAPE.aspectRatio,
    // The node's one resolution field (`v2vResolution`) serves every provider.
    resolution: (data.v2vResolution as string | undefined) ?? uiResolutionFill(provider),
    duration: SEEDANCE_VIDEO_EDIT_SHAPE.duration,
    draft: data.draft === true,
  })
  return {
    provider,
    modelIdentifier: seedanceVideoEditCreditId(provider, norm.resolution),
    norm,
    levers: {
      provider,
      duration: SEEDANCE_VIDEO_EDIT_SHAPE.duration,
      aspectRatio: SEEDANCE_VIDEO_EDIT_SHAPE.aspectRatio,
      resolution: norm.resolution,
      ...seedanceDraftField(provider, data.draft),
      generateAudio: data.generateAudio as boolean | undefined,
      seed: data.seed as number | undefined,
      referenceTaskType: SEEDANCE_VIDEO_EDIT_TASK_TYPE,
    },
  }
}

/**
 * Extend Video on a tail-recipe model (Seedance 2.5 / 2.0, Kling 4, Gemini
 * Omni Flash 1.2): the model it runs as (a retired id runs as the one it
 * became), the length and the resolution the row is priced at, never the
 * node's raw values. Undefined for any other extend model.
 */
export function tailExtendRunLevers(data: Readonly<Record<string, unknown>>): Record<string, unknown> & { provider: string } | undefined {
  const provider = canonicalVideoProvider(String((data.provider as string | undefined) ?? EXTEND_VIDEO_DEFAULT_PROVIDER))
  if (!isTailExtendProvider(provider)) return undefined
  const duration = typeof data.duration === "number" || typeof data.duration === "string" ? data.duration : undefined
  const resolution = typeof data.resolution === "string" ? data.resolution : undefined
  return {
    provider,
    duration: tailRecipeSeconds(provider, duration),
    resolution: tailExtendResolution(provider, resolution),
    generateAudio: data.generateAudio,
  }
}

/** A Lip Sync run's resolution: a Seedance 2 model's sent resolution (`seedanceLipSyncResolution`), every other model's as the node names it. */
export function lipSyncRunResolution(provider: string, resolution: unknown): unknown {
  return isSeedanceLipSyncProvider(provider) ? seedanceLipSyncResolution(provider, resolution) : resolution
}

/**
 * A node as the model its run renders on: a Generate Video that names none runs
 * the default model at the length paired with it (`applyDefaultVideoSelection`),
 * an older Image to Video or Text to Video its own default, and a node saved on
 * a replaced model the one it runs as now. Any other node as it is. For the
 * estimates, which read the node before the payload builder fills it.
 */
export function videoNodeAsRun<N extends { readonly type: string; readonly data?: Record<string, unknown> }>(node: N): N {
  const data = node.data ?? {}
  if (node.type === "generate-video" && !data.provider) {
    return { ...node, data: { ...data, ...applyDefaultVideoSelection({ duration: data.duration as number | string | undefined }) } }
  }
  const named = data.provider ?? (node.type === "image-to-video" || node.type === "text-to-video" ? LEGACY_VIDEO_NODE_DEFAULT_PROVIDER : undefined)
  const runsAs = canonicalVideoProvider(named)
  return runsAs === data.provider ? node : { ...node, data: { ...data, provider: runsAs } }
}

/** The frames a run seats, from what is wired into the node (an estimate's structural reading). */
export interface VideoRunFrames {
  readonly hasStartFrame: boolean
  readonly hasEndFrame: boolean
  /** Reference images wired into the node (they pick the image-to-video lane on a model whose t2v twin cannot carry them). */
  readonly hasImageRefs: boolean
  /** The run sends a picture (`videoRunSendsPicture`); undefined: its wiring is not known (a ratio its model renders only from one is then left to the run). */
  readonly sendsPicture?: boolean
}

/** A video node's run as an estimate knows it: the job type it is held under, and the levers its payload sends. */
export interface VideoNodeRun {
  readonly jobType: "image-to-video" | "text-to-video" | "extend-video" | "lip-sync"
  readonly provider: string
  readonly levers: Readonly<Record<string, unknown>>
  /** The frames the run sends, after a lone end frame moves to the start (a model that takes one alone keeps it). */
  readonly startFrame: boolean
  readonly endFrame: boolean
}

/**
 * The run a video node makes, by its type, from its settings and the frames
 * wired into it — the lanes the workflow run builds with the functions above:
 *   - Generate Video (and the legacy Image / Text to Video nodes): its mode's
 *     job, the mode-resolved model, {@link videoGenerationRunLevers} and the
 *     reference task type the node requests (one the model lists);
 *   - Video to Video's Seedance edit: {@link seedanceVideoEditRun};
 *   - Extend Video on a tail-recipe model: {@link tailExtendRunLevers};
 *   - Lip Sync: its model and {@link lipSyncRunResolution}.
 * Undefined for every other node, and for Generate Video's LTX exit (it builds
 * a request of its own, on no model a route takes).
 */
export function videoNodeRunOf(nodeType: string, data: Readonly<Record<string, unknown>>, frames: VideoRunFrames): VideoNodeRun | undefined {
  switch (nodeType) {
    case "generate-video": {
      // A node naming no model runs the default one at its paired length.
      const { provider: selected, duration } = applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined })
      if (selected === "ltx-2.3-pro" || selected === "ltx-2.3-fast") return undefined
      // A lone end frame moves to the start, except on a model that takes one alone (payload-builder's swap).
      const keepsLoneEnd = videoProviderTakesLoneEndFrame(selected)
      const startFrame = frames.hasStartFrame || (!keepsLoneEnd && frames.hasEndFrame)
      const mode = resolveVideoModeForInputs(selected, { hasStartFrame: startFrame || (keepsLoneEnd && frames.hasEndFrame), hasImageRefs: frames.hasImageRefs })
      return generationRun(mode, resolveVideoProviderForMode(selected, mode), { ...data, duration }, startFrame, frames.hasEndFrame && (frames.hasStartFrame || keepsLoneEnd), frames.sendsPicture)
    }
    case "image-to-video":
      return generationRun("image-to-video", (data.provider as string | undefined) ?? LEGACY_VIDEO_NODE_DEFAULT_PROVIDER, data, frames.hasStartFrame, frames.hasEndFrame, frames.sendsPicture)
    case "text-to-video":
      return generationRun("text-to-video", (data.provider as string | undefined) ?? LEGACY_VIDEO_NODE_DEFAULT_PROVIDER, data, false, false, frames.sendsPicture)
    case "video-to-video": {
      const run = seedanceVideoEditRun(data)
      return run ? { jobType: "text-to-video", provider: run.provider, levers: run.levers, startFrame: false, endFrame: false } : undefined
    }
    case "extend-video": {
      const levers = tailExtendRunLevers(data)
      return levers ? { jobType: "extend-video", provider: levers.provider, levers, startFrame: false, endFrame: false } : undefined
    }
    case "lip-sync": {
      const provider = (data.provider as string | undefined) ?? "kling-avatar"
      return { jobType: "lip-sync", provider, levers: { provider, resolution: lipSyncRunResolution(provider, data.resolution), seed: data.seed }, startFrame: false, endFrame: false }
    }
    default:
      return undefined
  }
}

function generationRun(
  jobType: "image-to-video" | "text-to-video",
  provider: string,
  data: Readonly<Record<string, unknown>>,
  startFrame: boolean,
  endFrame: boolean,
  sendsPicture: boolean | undefined,
): VideoNodeRun {
  const taskType = listedSeedanceTaskType(provider, data.referenceTaskType)
  return {
    jobType,
    provider,
    levers: {
      provider,
      ...videoGenerationRunLevers(provider, data, videoGenerationRunNorm(provider, data, sendsPicture)),
      ...(taskType ? { referenceTaskType: taskType } : {}),
      // The loop-cut add-on a routed run's hold carries (lib/loop-trim-addon.ts).
      loopTrim: data.loopTrim,
    },
    startFrame,
    endFrame,
  }
}
