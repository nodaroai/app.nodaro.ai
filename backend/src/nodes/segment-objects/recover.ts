// The ONE delivery of a finished segmentation (tools/units/README.md, "A worker
// unit's recovery"): from the task's cutouts and the run's settings to
// finalizeJobWithMedia — the first cutout as the run's image, the others stored
// beside it, all of them filed in the Library and listed in order on
// `objects`, settled on the cutouts stored. The worker (worker.ts) calls it
// after its provider call; the reconcile (`recover`, below — the cron and the
// worker's stall re-pick, lib/reconcile/kie.ts) calls it with the same inputs,
// read back from the job's saved task and `input_data`, so a recovered job is
// delivered and charged exactly as the worker would have delivered it.
import { objectSegmentImagesHeld, objectSegmentObjects, objectSegmentResolution, objectSegmentSettledCreditId } from "@nodaro/render-rules"
import { creditIdBaseCredits } from "../../lib/credit-id-base.js"
import { finalizeJobWithMedia, type FinalizeClaimant, type FinalizeOutcome } from "../../lib/job-finalize.js"
import { isPostProcessingError } from "../../lib/post-processing-error.js"
import { kieRecoveredCostUsd } from "../../providers/kie/billed-cost.js"
import { nb3SegmentCostUsd } from "../../providers/kie/image-cost.js"
import { NB3_SEGMENT_MODEL_KEY } from "../../providers/kie/models.js"
import { nb3SegmentResultOf, type Nb3SegmentResult } from "../../providers/kie/nb3-segment.js"
import type { UnitRecover } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

/** How many times each cutout is tried before it counts as not saved. */
export const OBJECT_STORE_ATTEMPTS = 3

/**
 * A run's settings as its job carries them, unread: `objects`, `resolution`
 * (and `placement`, `prompt`, `markedImageUrl`, which the delivery does not
 * need), off the worker's queue payload or off `jobs.input_data` (the route
 * and the workflow payload write them, normalized). `deliverSegmentObjects`
 * reads them — one reading for both callers — so the settle reads the cutouts
 * held from the same names the hold was named from.
 */
export type SegmentObjectsSettings = {
  readonly objects?: unknown
  readonly resolution?: unknown
}

/** The settings a job carries, picked off its payload or its `input_data`. */
export function segmentObjectsSettingsOf(source: Readonly<Record<string, unknown>>): SegmentObjectsSettings {
  return {
    ...(source.objects !== undefined ? { objects: source.objects } : {}),
    ...(source.resolution !== undefined ? { resolution: source.resolution } : {}),
  }
}

/** What the one delivery is handed — the same on the worker's path and the reconcile's. */
export interface SegmentObjectsDelivery {
  readonly jobId: string
  /** The finished task's result (`nb3SegmentResultOf`). */
  readonly result: Nb3SegmentResult
  readonly settings: SegmentObjectsSettings
  /** Who finalizes: the worker (its run, or its stall re-pick), or the reconcile cron. */
  readonly claimant: FinalizeClaimant
}

/**
 * The cutouts a run delivers, each with its object's name: at most the run's
 * hold (its names, else 6), the first ones in the model's order. A name is
 * attached only when the model returned exactly one cutout per name — counted
 * on what it RETURNED, before the extras past the hold are dropped — then the
 * n-th cutout is the n-th name's; otherwise no cutout is named (a guess could
 * file a picture under the wrong object: two names and four cutouts back says
 * nothing about which two are the named ones).
 */
export function segmentObjectsDelivered(urls: readonly string[], settings: SegmentObjectsSettings): Array<{ url: string; name?: string }> {
  const names = objectSegmentObjects(settings.objects)
  const named = names !== undefined && names.length === urls.length
  return urls.slice(0, objectSegmentImagesHeld(settings)).map((url, i) => ({ url, ...(named && names[i] ? { name: names[i] } : {}) }))
}

/**
 * The finalize's outcome, a store failure made REFUNDABLE. Every cutout after
 * the first that cannot be stored is dropped rather than failing the run, so a
 * post-processing error out of the finalize is the FIRST cutout's (the run's
 * own image): the run delivered nothing it could stand on, so it fails as a
 * plain error — never the post-processing kind that keeps the charge. A
 * `{ ok: false }` outcome is returned as it is.
 */
async function firstStoreRefundable(finalize: Promise<FinalizeOutcome>): Promise<FinalizeOutcome> {
  try {
    return await finalize
  } catch (err) {
    if (isPostProcessingError(err)) {
      throw new Error(`Segment Objects: the first cutout could not be saved (${err instanceof Error ? err.message : String(err)})`, { cause: err })
    }
    throw err
  }
}

/**
 * Finalize a finished segmentation. Each cutout is tried
 * `OBJECT_STORE_ATTEMPTS` times; one after the first that still cannot be
 * stored is dropped and the run completes with the rest, charged for the
 * cutouts really stored, never above the hold. `objects` lists every stored
 * cutout in order, the first (the run's own image) included;
 * `objectsNotSaved` counts the ones dropped; `objectsReturned` is how many the
 * model returned, before the extras past the hold are dropped — what the
 * Library's names were judged on (one cutout per name), recorded so a reader
 * never takes the count from the names when the model returned another number.
 */
export async function deliverSegmentObjects(d: SegmentObjectsDelivery): Promise<FinalizeOutcome> {
  const settings = d.settings
  // The cutouts returned, never more than the run was held for (decided
  // 2026-12-19): one per name, else 6; extras are neither delivered nor charged.
  const [first, ...rest] = segmentObjectsDelivered(d.result.urls, settings)
  if (!first) throw new Error("Segment Objects: the model returned no cutout")
  // Recorded only (jobs.provider_cost): the task's own bill, else the per-image
  // figure at the resolution sent for every image the model returned.
  const cost = kieRecoveredCostUsd(d.result.kieCredits) ?? nb3SegmentCostUsd(objectSegmentResolution(settings.resolution), d.result.urls.length)
  return firstStoreRefundable(finalizeJobWithMedia({
    jobId: d.jobId,
    jobType: "edit-image",
    claimant: d.claimant,
    result: {
      url: first.url,
      // Recorded only (jobs.provider_cost): the settlement reads the row of the cutouts stored.
      cost,
      providerUsed: NB3_SEGMENT_MODEL_KEY,
      kieTaskId: d.result.taskId,
      ...(d.result.providerMs !== undefined ? { providerMs: d.result.providerMs } : {}),
    },
    storeAttempts: OBJECT_STORE_ATTEMPTS,
    // The first cutout is the run's own image (stored, and filed in the Library, as every result is); the others beside it, each under its name.
    extraImageSets: [{ key: "objects", images: rest, library: true, dropUnstorable: true }],
    // `firstUrl`: the first cutout exactly as this finalize stored it (output_data.imageUrl), at the head of the list.
    extraOutputData: (stored, dropped, firstUrl) => ({
      objects: [firstUrl, ...(stored.objects ?? [])],
      objectsNotSaved: (dropped.objects ?? []).length,
      objectsReturned: d.result.urls.length,
    }),
    // The row of the cutouts stored (the first and each stored other), never above the hold's.
    meteredBaseCredits: async (stored) => creditIdBaseCredits(objectSegmentSettledCreditId(descriptor.type, settings, (stored.objects?.length ?? 0) + 1)),
  }))
}

/**
 * The reconcile's recovery (backend/src/nodes/kit.ts `UnitRecover`): the saved
 * task's cutouts, read back exactly as the worker's run reads them, and the
 * settings off the job's `input_data`, through the one delivery. A result with
 * no cutout throws (the parser's error), and so does a first cutout that cannot
 * be stored: the reconcile fails the job and refunds it.
 */
export const recover: UnitRecover = async (task) =>
  deliverSegmentObjects({
    jobId: task.jobId,
    result: nb3SegmentResultOf({ taskId: task.taskId, resultJson: task.result, kieCredits: task.providerCredits, providerMs: task.providerMs }),
    settings: segmentObjectsSettingsOf(task.input),
    claimant: task.claimant,
  })
