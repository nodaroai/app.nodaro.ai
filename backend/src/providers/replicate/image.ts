/**
 * Replicate Image Provider
 *
 * Currently scoped to a handful of "Open" (uncensored) models that are only
 * available on Replicate — not KIE.ai. The router in `providers/router.ts`
 * walks the chain `["kie", "replicate"]`; KIE doesn't declare these model
 * ids in its `supportedModels`, so requests for them fall through here.
 */

import type {
  ImageGenerationProvider,
  ImageEditingProvider,
  ProviderResult,
  ReconcileOpts,
} from "../provider.interface.js"
import { extractUrl, runReplicatePrediction } from "./client.js"
import type { SendCheckFields } from "../../lib/content-check-send.js"
import { runTopazImageUpscale } from "./topaz.js"
import { translateToEnglish } from "../../lib/translate.js"
import { isFlux2Model } from "@nodaro/shared/model-catalog"
import { flux2CostUsd } from "../../lib/pricing/flux2-cost.js"
import { applyProviderSafety } from "../../lib/provider-safety.js"
import { confirmedByRun, DISABLE_SAFETY_CHECKER_LEVER, type SafetyLever } from "../safety-levers.js"
import type { ProviderSafetyEntry } from "../kie/models.js"

const DEFAULT_ASPECT_RATIO = "1:1"

interface CommonExtras {
  aspectRatio: string
  seed?: number
}

function readCommon(extraParams: Record<string, unknown> | undefined): CommonExtras {
  return {
    aspectRatio:
      (extraParams?.aspect_ratio as string | undefined) ?? DEFAULT_ASPECT_RATIO,
    seed: extraParams?.seed as number | undefined,
  }
}

/** Parse the resolution extraParam ("2 MP") to megapixels. Absent → 1 MP
 *  (legacy nodes predate the selector; see TASK 9). */
function resolutionMp(extraParams: Record<string, unknown> | undefined): number {
  const raw = extraParams?.resolution
  if (typeof raw !== "string") return 1
  const n = parseFloat(raw) // "2 MP" -> 2, "0.5 MP" -> 0.5, "2" -> 2
  return Number.isFinite(n) && n > 0 ? n : 1
}

interface ReplicateModelSpec {
  /**
   * Static `owner/name` Replicate model identifier, OR `null` for synthetic
   * ids whose model+version are resolved per-request from
   * `extraParams.lora_version` (used by `flux-lora-character`).
   */
  model: `${string}/${string}` | null
  buildInput: (
    prompt: string,
    referenceImageUrls: string[] | undefined,
    extraParams: Record<string, unknown> | undefined,
  ) => Record<string, unknown>
  /** The model's content-filter settings, as its schema exposes them (https://replicate.com/<model>/api/schema). */
  safetyLevers?: readonly SafetyLever[]
}

const IMAGE_MODELS: Record<string, ReplicateModelSpec> = {
  // BFL Flux 2 9B Klein — small, fast, no KIE safety filter.
  "flux-2-klein": {
    model: "black-forest-labs/flux-2-klein-9b",
    safetyLevers: [confirmedByRun(DISABLE_SAFETY_CHECKER_LEVER)],
    buildInput: (prompt, referenceImageUrls, extraParams) => {
      const { aspectRatio, seed } = readCommon(extraParams)
      const input: Record<string, unknown> = {
        prompt,
        aspect_ratio: aspectRatio,
        megapixels: String(resolutionMp(extraParams)),
      }
      if (seed != null) input.seed = seed
      // Schema field is `images` (array, max 5) — NOT a single `image` string.
      // Replicate silently drops unknown input fields, so the wrong name means
      // the reference is ignored and the model runs as pure text-to-image.
      if (referenceImageUrls?.length) input.images = referenceImageUrls.slice(0, 5)
      return input
    },
  },
  // Synthetic id — selected internally by payload-builder.ts when a single
  // trained @character mention is detected. NEVER appears in dropdowns.
  // The actual Replicate model+version comes from extraParams.lora_version
  // at request time (the character's stored lora_replicate_version, e.g.
  // "nodaroai/char-<uuid>:abc123...").
  "flux-lora-character": {
    model: null,
    // A trained character is a real person's look: this is never loosened.
    safetyLevers: [{ ...DISABLE_SAFETY_CHECKER_LEVER, neverLoosen: true }],
    buildInput: (prompt, _refs, extraParams) => {
      const { aspectRatio, seed } = readCommon(extraParams)
      const triggerWord = (extraParams?.lora_trigger as string | undefined) ?? ""
      const input: Record<string, unknown> = {
        prompt: triggerWord ? `${triggerWord}, ${prompt}` : prompt,
        aspect_ratio: aspectRatio,
        lora_scale: 1.0,
        num_inference_steps: 28,
      }
      if (seed != null) input.seed = seed
      return input
    },
  },
  // Multi-image Flux Kontext Pro — no KIE safety filter. The
  // `multi-image-kontext-pro` schema exposes ONLY input_image_1 + input_image_2
  // (it is a two-image combiner), so the ref cap is 2 (see REF_IMAGE_MAX_LIMITS).
  "kontext-multi": {
    model: "flux-kontext-apps/multi-image-kontext-pro",
    // Always takes input images, so never loosened.
    safetyLevers: [{ kind: "scale", param: "safety_tolerance", min: 0, max: 2, strictest: 0, shipped: null, providerDefault: 2, neverLoosen: true }],
    buildInput: (prompt, referenceImageUrls, extraParams) => {
      const { aspectRatio, seed } = readCommon(extraParams)
      const refs = referenceImageUrls ?? []
      const input: Record<string, unknown> = {
        prompt,
        aspect_ratio: aspectRatio,
        output_format: "png",
      }
      if (refs[0]) input.input_image_1 = refs[0]
      if (refs[1]) input.input_image_2 = refs[1]
      if (seed != null) input.seed = seed
      return input
    },
  },
  // BFL FLUX Fill Pro — dedicated inpainting: repaints ONLY the mask's white
  // region of the source image (white = edit, matching the painter /
  // generate-mask convention). The i2i lane delivers the source image as
  // refs[0] (image-ai.ts allImages) and the painted mask via
  // extraParams.mask_url (set for every provider). Output size follows the
  // input image — no aspect_ratio param in this schema.
  "flux-fill": {
    model: "black-forest-labs/flux-fill-pro",
    // Always takes an input image and mask, so never loosened (the schema's looser 6 stays out of reach).
    safetyLevers: [{ kind: "scale", param: "safety_tolerance", min: 1, max: 6, strictest: 1, shipped: 5, providerDefault: 2, neverLoosen: true }],
    buildInput: (prompt, referenceImageUrls, extraParams) => {
      const input: Record<string, unknown> = {
        prompt,
        output_format: "png",
        safety_tolerance: 5,
      }
      const refs = referenceImageUrls ?? []
      if (refs[0]) input.image = refs[0]
      const maskUrl = extraParams?.mask_url as string | undefined
      if (maskUrl) input.mask = maskUrl
      const seed = extraParams?.seed as number | undefined
      if (seed != null) input.seed = seed
      return input
    },
  },
  // BFL Flux 2 Max — even larger sibling of Pro. Same safety_tolerance
  // lever pinned to 5 (the max for the family). Variable pricing: base
  // + per ref image (handled via composite identifiers in
  // `buildCreditModelIdentifier`). Supports up to 8 reference images.
  "flux-2-max": {
    model: "black-forest-labs/flux-2-max",
    safetyLevers: [{ kind: "scale", param: "safety_tolerance", min: 1, max: 5, strictest: 1, shipped: 5, providerDefault: 2 }],
    buildInput: (prompt, referenceImageUrls, extraParams) => {
      const { aspectRatio, seed } = readCommon(extraParams)
      const refs = referenceImageUrls ?? []
      const input: Record<string, unknown> = {
        prompt,
        aspect_ratio: aspectRatio,
        output_format: "png",
        safety_tolerance: 5,
        resolution: `${resolutionMp(extraParams)} MP`,
      }
      // Schema field is a single `input_images` array (max 8) — NOT
      // image_prompt_1..N. flux-2-max charges per ref, so the count is
      // also gated at the frontend (REF_IMAGE_MAX_LIMITS) and route pricing.
      if (refs.length) input.input_images = refs.slice(0, 8)
      if (seed != null) input.seed = seed
      return input
    },
  },
  // BFL Flux 2 Pro — flagship Flux 2 with `safety_tolerance` (0-5) lever.
  // We pin it to 5 (the max — Replicate caps Pro at 5, NOT 6). KIE's safety
  // filter never sees the request. Shares Max's schema: a single
  // `input_images` array (the model accepts up to 8; frontend caps at 4).
  "flux-2-pro": {
    model: "black-forest-labs/flux-2-pro",
    safetyLevers: [{ kind: "scale", param: "safety_tolerance", min: 1, max: 5, strictest: 1, shipped: 5, providerDefault: 2 }],
    buildInput: (prompt, referenceImageUrls, extraParams) => {
      const { aspectRatio, seed } = readCommon(extraParams)
      const refs = referenceImageUrls ?? []
      const input: Record<string, unknown> = {
        prompt,
        aspect_ratio: aspectRatio,
        output_format: "png",
        safety_tolerance: 5,
        resolution: `${resolutionMp(extraParams)} MP`,
      }
      // Schema field is a single `input_images` array — NOT image_prompt_1..N.
      if (refs.length) input.input_images = refs.slice(0, 8)
      if (seed != null) input.seed = seed
      return input
    },
  },
}

// Both new models are reached via the `image-generation` router capability
// (image-to-image route invokes `generateImage` with refs, not `editImage`).
// The `editImage` router function is only used by the edit-image route, which
// has its own provider enum and doesn't dispatch to Replicate.
export const REPLICATE_IMAGE_MODEL_IDS = Object.keys(IMAGE_MODELS)

/**
 * What the content check reads of an image request, across every spec above:
 * its prompt, and every input picture under whichever field its schema names.
 * Never the inpainting mask (`mask`): it marks where to paint, not what.
 */
export const REPLICATE_IMAGE_CHECK_FIELDS = {
  texts: ["prompt", "negative_prompt"],
  images: ["images", "input_images", "input_image_1", "input_image_2", "image"],
} as const satisfies SendCheckFields

async function runImagePrediction(
  prompt: string,
  model: string,
  referenceImageUrls?: string[],
  extraParams?: Record<string, unknown>,
  reconcileOpts?: ReconcileOpts,
): Promise<ProviderResult> {
  const spec = IMAGE_MODELS[model]
  if (!spec) {
    throw new Error(`[Replicate:image] Unknown model: ${model}`)
  }

  const englishPrompt = await translateToEnglish(prompt)
  console.log(
    `[Replicate:image] model=${model} (${spec.model}) prompt="${englishPrompt}" refs=${referenceImageUrls?.length ?? 0}`,
  )

  const built = spec.buildInput(englishPrompt, referenceImageUrls, extraParams)
  const input = await applyProviderSafety(replicateSafetyEntry(model), built)

  // Resolve dynamic model (flux-lora-character) per-request from extraParams.
  // Versioned references contain ":" (owner/name:hash) and use the `version`
  // field on predictions.create; static specs use the `model` field.
  let dispatchTarget: { version: string } | { model: string }
  if (spec.model === null) {
    const loraVersion = extraParams?.lora_version as string | undefined
    if (!loraVersion) {
      throw new Error(
        `[Replicate:image] model=${model} requires extraParams.lora_version`,
      )
    }
    const versionHash = loraVersion.includes(":")
      ? loraVersion.split(":").pop()!
      : loraVersion
    dispatchTarget = { version: versionHash }
  } else {
    dispatchTarget = { model: spec.model }
  }

  const { output, cost } = await runReplicatePrediction({
    ...dispatchTarget,
    input,
    label: "[replicate:image]",
    reconcileOpts,
    contentCheck: { check: REPLICATE_IMAGE_CHECK_FIELDS, model },
  })

  const raw =
    typeof output === "string"
      ? output
      : Array.isArray(output) && output.length > 0
        ? output[0]
        : output
  const resultUrl = extractUrl(raw)

  // For Flux 2 models, replace GPU-time cost with the real per-MP formula cost
  // and mark non-metered so commitJobCredits charges the reserved tier only.
  // Replicate bills BFL Flux 2 at a fixed per-MP rate, not GPU time, so the
  // predict-time figure is wrong for provider_cost / anomaly tracking.
  let finalCost = cost
  let metered: boolean | undefined = undefined
  if (isFlux2Model(model)) {
    finalCost = flux2CostUsd(model, resolutionMp(extraParams), referenceImageUrls?.length ?? 0)
    metered = false
  }

  return {
    url: resultUrl,
    cost: finalCost,
    ...(metered !== undefined ? { meteredCost: metered } : {}),
  }
}

/** Image-editing ids served on Replicate (the router's walker reads these). */
export const REPLICATE_IMAGE_EDIT_MODEL_IDS = ["topaz-image-upscale"] as const

export class ReplicateImageProvider implements ImageGenerationProvider, ImageEditingProvider {
  async editImage(
    imageUrl: string,
    _prompt?: string,
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    if (model !== "topaz-image-upscale") {
      throw new Error(`Replicate does not support image-editing model: ${model ?? "(none)"}`)
    }
    return runTopazImageUpscale(imageUrl, extraParams, reconcileOpts)
  }

  async generateImage(
    prompt: string,
    referenceImageUrls?: string[],
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const resolved = model ?? REPLICATE_IMAGE_MODEL_IDS[0]
    return runImagePrediction(prompt, resolved, referenceImageUrls, extraParams, reconcileOpts)
  }
}

/** Replicate's image models with a content-filter lever, as the admin page and the chokepoint read them. */
export function replicateSafetyEntries(): readonly ProviderSafetyEntry[] {
  return Object.entries(IMAGE_MODELS).flatMap(([modelId, spec]) =>
    spec.safetyLevers?.length ? [{ modelId, wireModel: spec.model ?? modelId, levers: spec.safetyLevers }] : [],
  )
}

function replicateSafetyEntry(modelId: string): ProviderSafetyEntry | null {
  return replicateSafetyEntries().find((e) => e.modelId === modelId) ?? null
}
