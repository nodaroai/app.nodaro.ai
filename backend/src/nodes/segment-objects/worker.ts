// The video-queue handler: cut the named (or marked) objects out of one picture
// (Nano Banana 3 Segment, providers/kie/nb3-segment.ts), then deliver them
// through the one delivery (recover.ts `deliverSegmentObjects`) — the first
// cutout as the run's image, every other one stored beside it, all filed in the
// Library under their names and listed on `objects` — settled on the cutouts
// stored. A job whose delivery failed, or whose worker died after the provider
// finished, is finished from its saved task by the reconcile through that same
// delivery (recover.ts).
import { objectSegmentImagesHeld, objectSegmentRunSettings } from "@nodaro/render-rules"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { NB3_SEGMENT_MODEL_KEY } from "../../providers/kie/models.js"
import { runNb3Segment } from "../../providers/kie/nb3-segment.js"
import { ensureImageForProvider } from "../../providers/kie/video.js"
import { setJobProgress, startProgressRamp } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { deliverSegmentObjects, segmentObjectsSettingsOf } from "./recover.js"

interface SegmentObjectsJob {
  readonly jobId: string
  readonly imageUrl: string
  readonly markedImageUrl?: string
}

/**
 * The model takes a PNG or JPEG of at most 50 MB: anything else is converted
 * first, losslessly where it fits. The pixel grid is never changed on our own
 * initiative (`preserveGeometry`): a marked copy must stay the picture's exact
 * size, so neither is scaled down to fit (an oversized file is refused by the
 * model rather than quietly made smaller than its pair).
 */
const SEGMENT_INPUT = { acceptedFormats: new Set(["png", "jpeg"]), maxBytes: 50 * 1024 * 1024, preferLossless: true, preserveGeometry: true } as const

export const worker: UnitWorker = async function handleSegmentObjects(job, ctx) {
  const d = job.data as SegmentObjectsJob
  const source = job.data as Record<string, unknown>
  const settings = segmentObjectsSettingsOf(source)
  // The settings as the route and the workflow payload sent them (objectSegmentRunSettings), so what is asked for is what was held.
  const run = objectSegmentRunSettings(source)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId} (${run.resolution}, ${run.placement}, up to ${objectSegmentImagesHeld(settings)} cutouts charged${d.markedImageUrl ? ", marked copy" : ""})`)

  await setJobProgress(job, ctx.jobId, 5)
  // A format, size or file the model refuses is fixed (or refused by name) before the call.
  const imageUrl = await ensureImageForProvider(d.imageUrl, NB3_SEGMENT_MODEL_KEY, { context: "Segment Objects", inputLabel: "image", ...SEGMENT_INPUT })
  const markedImageUrl = d.markedImageUrl
    ? await ensureImageForProvider(d.markedImageUrl, NB3_SEGMENT_MODEL_KEY, { context: "Segment Objects", inputLabel: "marked image", ...SEGMENT_INPUT })
    : undefined
  await setJobProgress(job, ctx.jobId, 10)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 80 })
  let result
  try {
    result = await runNb3Segment({
      imageUrl,
      ...(run.objects ? { objects: run.objects } : {}),
      ...(markedImageUrl ? { markedImageUrl } : {}),
      placement: run.placement,
      resolution: run.resolution,
      ...(run.prompt ? { prompt: run.prompt } : {}),
    }, { onTaskCreated: makeOnTaskCreated(ctx.jobId, "kie-standard"), modelKey: NB3_SEGMENT_MODEL_KEY })
  } finally {
    ramp.stop()
  }
  await setJobProgress(job, ctx.jobId, 85)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: ${result.urls.length} cutout(s) returned${result.kieCredits !== undefined ? ` (task: ${result.kieCredits} KIE credits)` : ""}`)

  // A first cutout that cannot be stored throws a refundable error here; on a
  // retry the stall re-pick finishes the job from the saved task (recover.ts).
  const outcome = await deliverSegmentObjects({ jobId: ctx.jobId, result, settings, claimant: "worker" })
  if (!outcome.ok) return
  await setJobProgress(job, ctx.jobId, 100)
}
