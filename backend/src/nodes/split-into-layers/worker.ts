// The video-queue handler: split one image into a base picture and its layers
// (Seedream 5.5, providers/kie/layer-decomposition.ts, or Nano Banana 3,
// providers/kie/nb3-layer-decomposition.ts, by the run's `provider`), then deliver it through the one
// delivery (recover.ts `deliverLayerSplit`) — the base as the run's image, every
// layer stored beside it and filed in the Library under its name, each layer's
// data on `layerData` — settled on the images stored. A job whose delivery
// failed, or whose worker died after the provider finished, is finished from
// its saved task by the reconcile through that same delivery (recover.ts).
import {
  layerSplitImagesHeld,
  layerSplitNb3ImagesHeld,
  layerSplitNb3Resolution,
  layerSplitPrompt,
  layerSplitRunSettings,
  layerSplitSize,
} from "@nodaro/render-rules"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { runLayerDecomposition, type LayerDecompositionResult } from "../../providers/kie/layer-decomposition.js"
import { runNb3LayerDecomposition } from "../../providers/kie/nb3-layer-decomposition.js"
import { ensureImageForProvider } from "../../providers/kie/video.js"
import { setJobProgress, startProgressRamp } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { deliverLayerSplit, isNb3LayerSplit, layerSplitProviderModelKey, layerSplitSettingsOf, type LayerSplitSettings } from "./recover.js"

interface SplitIntoLayersJob {
  readonly jobId: string
  readonly imageUrl: string
  readonly maxLayers?: number
  readonly size?: string
  readonly prompt?: string
}

/** Nano Banana 3 takes a PNG or JPEG of at most 50 MB: anything else is converted first. */
const NB3_INPUT = { acceptedFormats: new Set(["png", "jpeg"]), maxBytes: 50 * 1024 * 1024 } as const

/** The provider call of a run's model, with the image it is sent. Nano Banana 3's layer count and layer descriptions go only when set; an aspect ratio never (a job queued with one included). */
async function decompose(settings: LayerSplitSettings, imageUrl: string, prompt: string | undefined, reconcile: Parameters<typeof runLayerDecomposition>[1]): Promise<LayerDecompositionResult> {
  // Nano Banana 3's controls as the route and the workflow payload send them
  // (layerSplitRunSettings): the count is the one set, else the number of
  // descriptions, so what is asked for is what was held.
  const run = isNb3LayerSplit(settings) ? layerSplitRunSettings(settings) : undefined
  if (run && "provider" in run) {
    return runNb3LayerDecomposition({
      imageUrl,
      resolution: run.resolution,
      ...(prompt ? { prompt } : {}),
      ...(run.numLayers !== undefined ? { numLayers: run.numLayers } : {}),
      ...(run.layerPrompts ? { layerPrompts: run.layerPrompts } : {}),
    }, reconcile)
  }
  return runLayerDecomposition({ imageUrl, maxImages: layerSplitImagesHeld(settings.maxLayers), size: layerSplitSize(settings.size), ...(prompt ? { prompt } : {}) }, reconcile)
}

export const worker: UnitWorker = async function handleSplitIntoLayers(job, ctx) {
  const d = job.data as SplitIntoLayersJob
  const settings = layerSplitSettingsOf(job.data as Record<string, unknown>)
  const nb3 = isNb3LayerSplit(settings)
  const modelKey = layerSplitProviderModelKey(settings)
  console.log(nb3
    ? `[worker] ${descriptor.type} ${ctx.jobId} (Nano Banana 3, ${layerSplitNb3Resolution(settings.resolution)}, up to ${layerSplitNb3ImagesHeld(settings)} images charged)`
    : `[worker] ${descriptor.type} ${ctx.jobId} (size ${layerSplitSize(settings.size)}, up to ${layerSplitImagesHeld(settings.maxLayers)} images)`)

  await setJobProgress(job, ctx.jobId, 5)
  // A format, size or file the model refuses is fixed (or refused by name) before the call.
  const imageUrl = await ensureImageForProvider(d.imageUrl, modelKey, { context: "Split into Layers", inputLabel: "image", ...(nb3 ? NB3_INPUT : {}) })
  await setJobProgress(job, ctx.jobId, 10)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 80 })
  let result
  try {
    result = await decompose(settings, imageUrl, layerSplitPrompt(d.prompt), { onTaskCreated: makeOnTaskCreated(ctx.jobId, "kie-standard"), modelKey })
  } finally {
    ramp.stop()
  }
  await setJobProgress(job, ctx.jobId, 85)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: ${result.layers.length} layer(s) returned${result.kieCredits !== undefined ? ` (task: ${result.kieCredits} KIE credits)` : ""}`)

  // A base picture that cannot be stored throws a refundable error here; on a
  // retry the stall re-pick finishes the job from the saved task (recover.ts).
  // The picture as the job names it (what a recovery reads too): Nano Banana 3's layers are fitted to it.
  const outcome = await deliverLayerSplit({ jobId: ctx.jobId, result, settings, claimant: "worker", ...(d.imageUrl ? { pictureUrl: d.imageUrl } : {}) })
  if (!outcome.ok) return
  await setJobProgress(job, ctx.jobId, 100)
}
