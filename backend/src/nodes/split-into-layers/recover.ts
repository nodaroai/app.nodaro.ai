// The ONE delivery of a finished split (tools/units/README.md, "A worker unit's
// recovery"): from the decomposition's result and the run's settings to
// finalizeJobWithMedia — the base as the run's image, every layer stored beside
// it and filed in the Library under its name, each layer's data on `layerData`,
// settled on the images stored. A layer's name and description are delivered
// in English where they could be translated (`layersInEnglish`), before
// anything is stored. The worker (worker.ts) calls it after its
// provider call; the reconcile (`recover`, below — the cron and the worker's
// stall re-pick, lib/reconcile/kie.ts) calls it with the same inputs, read
// back from the job's saved task and `input_data`, so a recovered job is
// delivered and charged exactly as the worker would have delivered it.
import { layerSplitModel, layerSplitNb3Resolution, layerSplitRunLayersDelivered, layerSplitSettledCreditId } from "@nodaro/render-rules"
import { creditIdBaseCredits } from "../../lib/credit-id-base.js"
import { englishLabels, type EnglishLabel } from "../../lib/english-labels.js"
import { finalizeJobWithMedia, type FinalizeClaimant, type FinalizeOutcome } from "../../lib/job-finalize.js"
import { LIBRARY_FILE_STEM_MAX } from "../../lib/library-filing.js"
import { isPostProcessingError } from "../../lib/post-processing-error.js"
import { layerDecompositionResultOf, type DecomposedLayer, type LayerDecompositionResult } from "../../providers/kie/layer-decomposition.js"
import { kieRecoveredCostUsd } from "../../providers/kie/billed-cost.js"
import { nb3LayersCostUsd } from "../../providers/kie/image-cost.js"
import { LAYER_DECOMPOSITION_MODEL_KEY, NB3_LAYER_DECOMPOSITION_MODEL_KEY } from "../../providers/kie/models.js"
import { nb3LayerDecompositionResultOf } from "../../providers/kie/nb3-layer-decomposition.js"
import type { UnitRecover } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

/** How many times each image (the base and every layer) is tried before it counts as not saved. */
export const LAYER_STORE_ATTEMPTS = 3

/**
 * A run's settings as its job carries them, unread: `provider` (absent on a
 * Seedream run), `maxLayers` and `size` (Seedream) or `resolution`,
 * `numLayers` and `layerPrompts` (Nano Banana 3, each absent when not set),
 * off the worker's queue payload or off `jobs.input_data` (the route and the
 * workflow payload write them, normalized). An `aspectRatio` a job queued
 * before 2026-12-21 carries is not picked: it is never sent. `deliverLayerSplit`
 * reads them — one reading for both callers — so the settle reads the images
 * held from the same layer count the hold was named from.
 */
export type LayerSplitSettings = {
  readonly provider?: unknown
  readonly maxLayers: unknown
  readonly size: unknown
  readonly resolution?: unknown
  readonly numLayers?: unknown
  readonly layerPrompts?: unknown
}

/** The settings a job carries, picked off its payload or its `input_data`. */
export function layerSplitSettingsOf(source: Readonly<Record<string, unknown>>): LayerSplitSettings {
  return {
    maxLayers: source.maxLayers,
    size: source.size,
    ...(source.provider !== undefined ? { provider: source.provider } : {}),
    ...(source.resolution !== undefined ? { resolution: source.resolution } : {}),
    ...(source.numLayers !== undefined ? { numLayers: source.numLayers } : {}),
    ...(source.layerPrompts !== undefined ? { layerPrompts: source.layerPrompts } : {}),
  }
}

/** Whether a run's settings name Nano Banana 3 (else Seedream 5.5, the default). */
export function isNb3LayerSplit(settings: Readonly<Record<string, unknown>>): boolean {
  return layerSplitModel(settings.provider) === "nano-banana-3"
}

/** The provider model key a run of these settings calls: what its job's `model` names to the pickup's safety check, and its `providerUsed`. */
export function layerSplitProviderModelKey(settings: Readonly<Record<string, unknown>>): string {
  return isNb3LayerSplit(settings) ? NB3_LAYER_DECOMPOSITION_MODEL_KEY : LAYER_DECOMPOSITION_MODEL_KEY
}

/** What the one delivery is handed — the same on the worker's path and the reconcile's. */
export interface LayerSplitDelivery {
  readonly jobId: string
  /** The finished task's result (`layerDecompositionResultOf`). */
  readonly result: LayerDecompositionResult
  readonly settings: LayerSplitSettings
  /** Who finalizes: the worker (its run, or its stall re-pick), or the reconcile cron. */
  readonly claimant: FinalizeClaimant
}

/** The longest layer name a translation may give: what the Library keeps of a name in a filename. */
export const LAYER_NAME_MAX = LIBRARY_FILE_STEM_MAX
/** The longest layer description a translation may give: a longer one is cut to it at a word. */
export const LAYER_DESCRIPTION_MAX = 500
/** The most of the model's own words kept beside a translation (`nameOriginal`, `descriptionOriginal`). */
export const LAYER_ORIGINAL_MAX = 2_000

/**
 * A layer as it is delivered: its name and description in English, with the
 * model's own words beside them (`nameOriginal`, `descriptionOriginal`) only
 * where a translation replaced them.
 */
export type DeliveredLayer = DecomposedLayer & { readonly nameOriginal?: string; readonly descriptionOriginal?: string }

/**
 * The layers with their names and descriptions in English where they could be
 * translated (decided 2026-12-28): the ones the model wrote in another language
 * go to a small text model (lib/english-labels.ts), the names in a call of
 * their own and the descriptions in chunks, all inside one time limit. The
 * run's user is not charged for it and it never fails or re-prices the run: a
 * label it could not translate keeps the model's words. Layers already in
 * English, and layers with no name or description (Nano Banana 3), make no
 * call. The model's words kept beside a translation are as it wrote them, cut
 * at `LAYER_ORIGINAL_MAX`.
 */
export async function layersInEnglish(layers: readonly DecomposedLayer[]): Promise<DeliveredLayer[]> {
  const labels: EnglishLabel[] = []
  const slots = layers.map((layer) => ({
    name: layer.name !== undefined ? labels.push({ text: layer.name, maxLength: LAYER_NAME_MAX, singleLine: true }) - 1 : -1,
    description: layer.description !== undefined ? labels.push({ text: layer.description, maxLength: LAYER_DESCRIPTION_MAX }) - 1 : -1,
  }))
  const english = await englishLabels(labels)
  return layers.map((layer, i) => {
    const name = english[slots[i]!.name]
    const description = english[slots[i]!.description]
    return {
      ...layer,
      ...(name !== undefined ? { name, nameOriginal: layer.name?.slice(0, LAYER_ORIGINAL_MAX) } : {}),
      ...(description !== undefined ? { description, descriptionOriginal: layer.description?.slice(0, LAYER_ORIGINAL_MAX) } : {}),
    }
  })
}

/**
 * One layer's public data (the Layer data output): its stored file as `url`,
 * and the stored base picture it was cut from as `baseUrl` — the job's own
 * `imageUrl`. After a run once per picture, a layer is paired with its base by
 * `baseUrl`, never by its `row`: Base lists only the pictures that produced a
 * result, so a picture that failed shifts every later base's place.
 */
export function layerDataOf(layer: DeliveredLayer, storedUrl: string | undefined, baseUrl: string): Record<string, unknown> {
  return {
    ...(layer.name ? { name: layer.name } : {}),
    ...(layer.description ? { description: layer.description } : {}),
    ...(layer.nameOriginal ? { nameOriginal: layer.nameOriginal } : {}),
    ...(layer.descriptionOriginal ? { descriptionOriginal: layer.descriptionOriginal } : {}),
    zIndex: layer.zIndex,
    ...(layer.width !== undefined ? { width: layer.width } : {}),
    ...(layer.height !== undefined ? { height: layer.height } : {}),
    ...(layer.box ? { box: layer.box } : {}),
    ...(layer.boxNormalized ? { boxNormalized: layer.boxNormalized } : {}),
    url: storedUrl ?? layer.url,
    baseUrl,
  }
}

/**
 * The job's side output data: each stored layer's data (its stored file as
 * `url`, the stored base as `baseUrl`), how many layers were saved, and how
 * many the model returned that could not be saved.
 */
export function splitOutputData(layers: readonly DeliveredLayer[], storedUrls: readonly string[], droppedIndices: readonly number[], baseUrl: string): Record<string, unknown> {
  const gone = new Set(droppedIndices)
  const kept = layers.filter((_, i) => !gone.has(i))
  return {
    layerData: kept.map((l, i) => layerDataOf(l, storedUrls[i], baseUrl)),
    layerCount: kept.length,
    layersNotSaved: layers.length - kept.length,
  }
}

/**
 * The finalize's outcome, a store failure made REFUNDABLE. Every layer that
 * cannot be stored is dropped rather than failing the run, so a post-processing
 * error out of the finalize is the BASE picture's: the run delivered nothing
 * usable, so it fails as a plain error — never the post-processing kind that
 * keeps the charge. A `{ ok: false }` outcome is returned as it is.
 */
async function baseStoreRefundable(finalize: Promise<FinalizeOutcome>): Promise<FinalizeOutcome> {
  try {
    return await finalize
  } catch (err) {
    if (isPostProcessingError(err)) {
      throw new Error(`Split into Layers: the base picture could not be saved (${err instanceof Error ? err.message : String(err)})`, { cause: err })
    }
    throw err
  }
}

/**
 * Finalize a finished split. Each image is tried `LAYER_STORE_ATTEMPTS` times;
 * a layer that still cannot be stored is dropped and the run completes with the
 * rest, charged for the images really stored (the base and each stored layer),
 * never above the hold. A base that cannot be stored throws a plain,
 * refundable error (`baseStoreRefundable`).
 *
 * The names are put in English before the finalize, which is what makes a
 * delivery happen once: it claims the job and answers `{ ok: false }` for a job
 * already delivered, so a second delivery of the same task stores nothing and
 * the names the first one stored stand. Nothing on this path reads the job
 * before that claim, so a delivery that reaches a job already finished still
 * asks for its translation, and drops it.
 */
export async function deliverLayerSplit(d: LayerSplitDelivery): Promise<FinalizeOutcome> {
  const settings = d.settings
  const nb3 = isNb3LayerSplit(settings)
  // The layers returned, never more than the run was held for (decided
  // 2026-12-21: layerSplitRunLayersDelivered, the images delivered less the
  // base; the run estimate counts an Each wire from Layers by the same rule)
  // — Seedream's Max layers, or the
  // layers a Nano Banana 3 run names (its layer count, else its number of layer
  // descriptions), the first ones in the model's order; extras are neither
  // delivered nor charged. When Nano Banana 3 decides the count itself, every
  // layer it returns is delivered (up to the node's 99) and the charge stops at
  // its hold of 10. A run that found no element completes with its base alone,
  // at the one-image row.
  const layers = await layersInEnglish(d.result.layers.slice(0, layerSplitRunLayersDelivered(settings)))
  // Recorded only (jobs.provider_cost): the task's own bill, else (Nano Banana
  // 3, billed per image returned) its per-image figure for every image returned.
  const recorded = kieRecoveredCostUsd(d.result.kieCredits)
  const cost = recorded ?? (nb3 ? nb3LayersCostUsd(layerSplitNb3Resolution(d.settings.resolution), d.result.layers.length + 1) : null)
  return baseStoreRefundable(finalizeJobWithMedia({
    jobId: d.jobId,
    jobType: "edit-image",
    claimant: d.claimant,
    result: {
      url: d.result.baseUrl,
      // Recorded only (jobs.provider_cost): the settlement reads the row of the images stored.
      cost,
      providerUsed: layerSplitProviderModelKey(d.settings),
      kieTaskId: d.result.taskId,
      ...(d.result.providerMs !== undefined ? { providerMs: d.result.providerMs } : {}),
    },
    storeAttempts: LAYER_STORE_ATTEMPTS,
    extraImageSets: [{ key: "layers", images: layers.map((l) => ({ url: l.url, ...(l.name ? { name: l.name } : {}) })), library: true, dropUnstorable: true }],
    // `baseUrl`: the base exactly as this finalize stored it (output_data.imageUrl).
    extraOutputData: (stored, dropped, baseUrl) => splitOutputData(layers, stored.layers ?? [], dropped.layers ?? [], baseUrl),
    // The row of the images stored (the base and each stored layer), never above the hold's.
    meteredBaseCredits: async (stored) => creditIdBaseCredits(layerSplitSettledCreditId(descriptor.type, settings, (stored.layers?.length ?? 0) + 1)),
  }))
}

/**
 * The reconcile's recovery (backend/src/nodes/kit.ts `UnitRecover`): the saved
 * task's result, read back exactly as the worker's run assembles it, and the
 * settings off the job's `input_data`, through the one delivery. A result with
 * no base throws (the parser's error), and so does a base that cannot be
 * stored: the reconcile fails the job and refunds it.
 */
export const recover: UnitRecover = async (task) => {
  const settings = layerSplitSettingsOf(task.input)
  const finished = { taskId: task.taskId, resultJson: task.result, kieCredits: task.providerCredits, providerMs: task.providerMs }
  return deliverLayerSplit({
    jobId: task.jobId,
    result: isNb3LayerSplit(settings) ? await nb3LayerDecompositionResultOf(finished) : layerDecompositionResultOf(finished),
    settings,
    claimant: task.claimant,
  })
}
