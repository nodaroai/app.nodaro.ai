import { dirname } from "node:path"
import { LAYER_MERGE_MAX_LAYERS, layerMergeFormat, type LayerMergeLayer } from "@nodaro/render-rules"
import { createLayerMerge } from "../../providers/image/merge-layers.js"
import { uploadFileToR2 } from "../../lib/storage.js"
import { cleanupWorkDir } from "../../providers/video/ffmpeg-utils.js"
import { commitJobCredits, markJobCompleted, setJobProgress, shouldSaveJobResult } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

// The video-queue handler: download the base and the layers, draw each layer on
// the base at its box, bottom to top (providers/image/merge-layers.ts, Image
// Overlay's compositor at pixel boxes; a layer an edit turned is turned about
// its box's centre, and a run whose edit hides the base draws on a clear
// canvas), upload, complete, commit. A layer that
// cannot be read throws a sentence naming it: the job fails and is refunded,
// never completed with a layer missing.
export const worker: UnitWorker = async function handleMergeLayers(job, ctx) {
  const { imageUrl, layers, format, backgroundHidden } = job.data as { jobId: string; imageUrl: string; layers?: readonly LayerMergeLayer[]; format?: string; backgroundHidden?: boolean }
  const list = Array.isArray(layers) ? layers : []
  if (list.length > LAYER_MERGE_MAX_LAYERS) throw new Error(`Merge Layers: one run merges at most ${LAYER_MERGE_MAX_LAYERS} layers`)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: ${list.length} layer(s), ${layerMergeFormat(format)}`)
  await setJobProgress(job, ctx.jobId, 3)

  // createLayerMerge removes its work dir itself on failure; this finally
  // covers the upload so a failed store cannot leak the rendered file.
  const render = await createLayerMerge({ imageUrl, layers: list, format: layerMergeFormat(format), ...(backgroundHidden === true ? { backgroundHidden: true } : {}), workDirPrefix: descriptor.type })
  await setJobProgress(job, ctx.jobId, 80)
  let r2Url: string
  try {
    r2Url = await uploadFileToR2(render.outputPath, ctx.jobId, "image", ctx.jobUserId)
  } finally {
    await cleanupWorkDir(dirname(render.outputPath))
  }
  await setJobProgress(job, ctx.jobId, 100)

  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: {
      imageUrl: r2Url,
      ...(render.width > 0 && render.height > 0 ? { width: render.width, height: render.height } : {}),
      layersMerged: render.drawn,
      ...(render.skipped.length > 0 ? { layersSkipped: render.skipped } : {}),
    },
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
}
