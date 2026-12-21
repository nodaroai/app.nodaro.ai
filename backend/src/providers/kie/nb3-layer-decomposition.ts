/**
 * Nano Banana 3 layer decomposition on KIE's market lane (Split into Layers'
 * second model): one image in, a background and its layers out.
 *
 *   input = { image_url, resolution?, prompt?, aspect_ratio?, num_layers?, layer_prompts? }
 *   poll  → JSON.parse(resultJson) = { resultUrls: [...] }
 *
 * `image_url` is one public PNG or JPEG of at most 50 MB (the worker converts
 * anything else first). `prompt` (at most 2,000 characters) names the elements
 * to separate; without it every element gets its own layer. `resolution`
 * (1K, 2K, 4K or 8K; KIE's default 1K) applies to every output image, and
 * `aspect_ratio` (KIE's default `auto`, which usually follows the input) to
 * every output image too. `num_layers` (3 to 6, or `auto`, the default) is the
 * TOTAL count, the background included; `layer_prompts` (3 to 6 items of 1 to
 * 500 characters) describes each layer, the background first; with both,
 * `num_layers` is `auto` or the number of items. Each of the three is sent only
 * when set (`auto` is never sent), so a run that sets none sends the request
 * it always did; with neither a count nor descriptions, the model decides how
 * many layers it returns (decided 2026-12-19).
 *
 * `resultUrls[0]` is the background with the elements removed (usually a JPEG;
 * the store keys every image by its own bytes, never its extension), then one
 * transparent PNG per element. Each layer is the WHOLE canvas with its element
 * at its original place, so no box, name or stacking order is returned: the
 * order of the list is the stacking order (the first layer sits on the
 * background), and each layer's box is the whole canvas.
 *
 * KIE bills every returned image at the resolution sent (image-cost.ts
 * `nb3LayersCostUsd`).
 */
import { LAYER_SPLIT_NB3_LAYER_PROMPTS } from "@nodaro/render-rules"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import { probeImageDisplaySize } from "../../lib/image-source-size.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { createKieTask, createSanitizedError, pollKieTask, retryOnProviderTaskTimeout } from "./client.js"
import { CHECKED_BY_CALLER_SEND, kieSendContext, type KieSendCheck } from "./content-check-fields.js"
import { checkKieSend, kieSendInert } from "../../lib/content-check-send.js"
import { kieTaskCreditsConsumed } from "./image-cost.js"
import type { DecomposedLayer, LayerDecompositionResult } from "./layer-decomposition.js"
import { NB3_LAYER_DECOMPOSITION_MODEL_KEY, NB3_LAYER_DECOMPOSITION_WIRE_MODEL } from "./models.js"

/** What one Nano Banana 3 run asks for. */
export interface Nb3LayerDecompositionRequest {
  readonly imageUrl: string
  readonly resolution: "1K" | "2K" | "4K" | "8K"
  /** Which elements to separate; absent = every element on its own layer. */
  readonly prompt?: string
  /** Every output image's aspect ratio; absent (or `auto`) = the model's default, `auto`. */
  readonly aspectRatio?: string
  /** The total layer count, the background included (3 to 6); absent = auto, the model decides. */
  readonly numLayers?: number
  /** One description per layer, the background's first (3 to 6); absent = none. */
  readonly layerPrompts?: readonly string[]
}

/** The request body's `input` (pure): the prompt, the aspect ratio, the layer count and the layer descriptions only when set. */
export function nb3LayerDecompositionInput(req: Nb3LayerDecompositionRequest): Record<string, unknown> {
  return {
    image_url: req.imageUrl,
    resolution: req.resolution,
    ...(req.prompt ? { prompt: req.prompt } : {}),
    ...(req.aspectRatio && req.aspectRatio !== "auto" ? { aspect_ratio: req.aspectRatio } : {}),
    ...(req.numLayers !== undefined ? { num_layers: req.numLayers } : {}),
    ...(req.layerPrompts && req.layerPrompts.length > 0 ? { layer_prompts: [...req.layerPrompts] } : {}),
  }
}

/**
 * What a decomposition sends: the picture it splits, its prompt and its layer
 * descriptions, a list of strings, one text per item of at most 500
 * characters (the content check's request hook).
 */
const NB3_LAYER_DECOMPOSITION_SEND: KieSendCheck = {
  check: { texts: ["prompt", "layer_prompts"], images: ["image_url"], maxChars: { layer_prompts: LAYER_SPLIT_NB3_LAYER_PROMPTS.maxChars } },
}

/** Decompose one image and poll the task to its end. Every failure is the client's sanitized error (refunded by the worker's failure path). */
export async function runNb3LayerDecomposition(req: Nb3LayerDecompositionRequest, reconcileOpts?: ReconcileOpts): Promise<LayerDecompositionResult> {
  const input = nb3LayerDecompositionInput(req)
  // Checked once, before the first send: a resend after a task KIE timed out sends the same request.
  const sendInput = kieSendInert(NB3_LAYER_DECOMPOSITION_SEND) ? input : await checkKieSend(input, NB3_LAYER_DECOMPOSITION_SEND, kieSendContext(NB3_LAYER_DECOMPOSITION_MODEL_KEY, NB3_LAYER_DECOMPOSITION_WIRE_MODEL, { reconcileOpts }))
  return retryOnProviderTaskTimeout("Layer decomposition", async () => {
    const { taskId } = await createKieTask(NB3_LAYER_DECOMPOSITION_WIRE_MODEL, sendInput, CHECKED_BY_CALLER_SEND, {
      modelKey: NB3_LAYER_DECOMPOSITION_MODEL_KEY,
      dimensions: { resolution: req.resolution, ...reconcileOpts?.dimensions },
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai NB3 layer decomposition]")
    const { resultJson, providerMs, rawRecordInfo } = await pollKieTask(taskId)
    return nb3LayerDecompositionResultOf({ taskId, resultJson, kieCredits: kieTaskCreditsConsumed(rawRecordInfo), providerMs })
  })
}

/** A finished task as its poll read it (the same shape as the Seedream lane's). */
export interface Nb3LayerDecompositionTask {
  readonly taskId: string
  readonly resultJson: unknown
  readonly kieCredits?: number
  readonly providerMs?: number
}

/** The canvas the layers cover: the background's pixel size. */
export interface LayerCanvas {
  readonly width: number
  readonly height: number
}

/**
 * The run's result from its finished task: the background and layers of its
 * `resultJson`, each layer's box the whole canvas, sized from the background's
 * header (read fail-open: without it the layers carry the 0–1000 box alone).
 * The ONE assembly for the worker's run and a recovery of the same task.
 */
export async function nb3LayerDecompositionResultOf(task: Nb3LayerDecompositionTask): Promise<LayerDecompositionResult> {
  const urls = nb3ResultUrls(task.resultJson)
  const canvas = urls[0] ? await probeImageDisplaySize(urls[0]) : undefined
  const parsed = parseNb3LayerDecompositionResult(task.resultJson, task.taskId, canvas)
  return {
    ...parsed,
    ...(task.kieCredits !== undefined ? { kieCredits: task.kieCredits } : {}),
    ...(task.providerMs !== undefined ? { providerMs: task.providerMs } : {}),
  }
}

// =============================================================================
// RESULT PARSER (pure)
// =============================================================================

const urlOf = (v: unknown): string | undefined => (typeof v === "string" && /^https?:\/\//i.test(v.trim()) ? v.trim() : undefined)

/** The task's `resultUrls`, in order, each once; `resultJson` parsed or still its JSON string. */
export function nb3ResultUrls(resultJson: unknown): string[] {
  let root: unknown = resultJson
  if (typeof root === "string") {
    try {
      root = JSON.parse(root)
    } catch {
      return []
    }
  }
  const list = typeof root === "object" && root !== null && Array.isArray((root as Record<string, unknown>).resultUrls) ? ((root as Record<string, unknown>).resultUrls as unknown[]) : []
  const seen = new Set<string>()
  return list.map(urlOf).filter((u): u is string => u !== undefined && !seen.has(u) && (seen.add(u), true))
}

/** The 0–1000 box of the whole canvas. */
export const FULL_CANVAS_NORMALIZED = { x1: 0, y1: 0, x2: 1000, y2: 1000 } as const

/**
 * The background and layers of a finished task's `resultJson`: the first url
 * is the background, every other one a layer, stacked in list order (zIndex
 * from 1). Every layer covers the whole canvas: with the canvas known, its
 * size and box are the canvas's. A task with no image fails — never an empty
 * success; one with the background alone is a base-only result.
 */
export function parseNb3LayerDecompositionResult(
  resultJson: unknown,
  taskId: string,
  canvas?: LayerCanvas,
): Omit<LayerDecompositionResult, "kieCredits" | "providerMs"> {
  const [baseUrl, ...layerUrls] = nb3ResultUrls(resultJson)
  if (!baseUrl) throw createSanitizedError("layer decomposition succeeded but returned no image", "Layer split")
  const layers: DecomposedLayer[] = layerUrls.map((url, i) => ({
    url,
    zIndex: i + 1,
    ...(canvas ? { width: canvas.width, height: canvas.height, box: { x1: 0, y1: 0, x2: canvas.width, y2: canvas.height } } : {}),
    boxNormalized: FULL_CANVAS_NORMALIZED,
  }))
  return {
    taskId,
    baseUrl,
    ...(canvas ? { baseWidth: canvas.width, baseHeight: canvas.height } : {}),
    layers,
  }
}
