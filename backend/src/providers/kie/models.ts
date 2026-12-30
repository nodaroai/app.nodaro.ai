/**
 * KIE.ai Model Mapping
 *
 * Maps Nodaro provider names to KIE.ai model identifiers and costs.
 * Used only in cloud edition when ai_provider=kie.
 *
 * Cost source: KIE.ai pricing page (https://kie.ai/pricing)
 * KIE.ai uses credits: 1 credit = $0.005 (KIE_CREDIT_USD)
 *
 * Model catalog: https://kie.ai/market
 *
 * NOTE: This is a copy of services/model-mapping.ts for the new provider
 * structure. The original file is kept for backward compatibility until
 * the migration is complete.
 */

import { GROK_EXTEND_PROVIDER, MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER, PIXVERSE_V6_EXTEND_PROVIDER, requestImageLimit, videoDefaultResolution } from "@nodaro/shared/models"
import { FLUX_3_KLEIN_DEFAULT_RESOLUTION, KLING_IMAGE_4_DEFAULT_RESOLUTION, SEEDREAM_5_5_DEFAULT_RESOLUTION, type Flux3KleinResolution, type Ideogram46DevResolution, type KlingImage4Resolution, type Seedream55Resolution } from "@nodaro/shared/model-catalog"
import { confirmedByRun, ENABLE_SAFETY_CHECKER_LEVER, NSFW_CHECKER_LEVER, NSFW_CHECKER_SENT_FALSE_LEVER, type SafetyLever, MODERATION_LEVER } from "../safety-levers.js"
import { GEMINI_TTS_WIRE_MODELS } from "./gemini-tts-models.js"
import type { ImageInputLimits } from "./image-input-limits.js"
import { KLING_AVATAR_KIE_TENTHS_PER_SEC, kling3OmniKieCredits } from "./kling-cost.js"

/** 1 KIE credit = $0.005 USD */
export const KIE_CREDIT_USD = 0.005

/**
 * What KIE bills for one GPT Image 2 picture, text-to-image and image-to-image
 * alike, in KIE credits, by the resolution sent. The `gpt-image-2` entries below
 * state the 1K figure; `kieImageCostUsd` (image-cost.ts) records the one sent.
 */
export const GPT_IMAGE_2_KIE_CREDITS: Readonly<Record<"1K" | "2K" | "4K", number>> = {
  "1K": 6,
  "2K": 10,
  "4K": 16,
}

/**
 * What KIE bills for one MiniMax H3 Image picture, in hundredths of a KIE
 * credit so sums are exact: 1.8 at 1K or 2K (up to 4.5 MP), 5.5 at 4K (up to
 * 20 MP), and on an edit 0.5 more for each reference image, the first
 * included (kie.ai/minimax-h3-image and KIE's price list, read 2026-11-11).
 * `kieImageCostUsd` (image-cost.ts) records it as the job's provider cost; the
 * credit rows are built from it (ee/billing/minimax-h3-image-pricing.ts).
 */
export const MINIMAX_H3_IMAGE_KIE_HUNDREDTHS: Readonly<Record<"1K" | "2K" | "4K", number>> = {
  "1K": 180,
  "2K": 180,
  "4K": 550,
}
export const MINIMAX_H3_IMAGE_REFERENCE_KIE_HUNDREDTHS = 50

/**
 * What KIE bills for one Kling Image 4.0 picture, in hundredths of a KIE credit
 * so sums are exact: 11.3 at 2K, 17 at 4K, 28.3 at 8K, and 0.5 more for each
 * input item, a reference image or a named subject (kie.ai/kling-image-4-0 and
 * KIE's price list, read 2026-11-22; a measured 8K task consumed 28.3). A set
 * bills each image it returns. `kieImageCostUsd` (image-cost.ts) records it as
 * the job's provider cost when the task record carries no figure; the credit
 * rows are built from it (ee/billing/kling-image-4-pricing.ts).
 */
export const KLING_IMAGE_4_KIE_HUNDREDTHS: Readonly<Record<KlingImage4Resolution, number>> = {
  "2K": 1130,
  "4K": 1700,
  "8K": 2830,
}
export const KLING_IMAGE_4_INPUT_ITEM_KIE_HUNDREDTHS = 50

/**
 * What KIE bills for one Seedream 5.5 picture, in hundredths of a KIE credit so
 * sums are exact: 3.6 at 1K or 1.5K, 6.3 at 2K, 14.2 at 3K (the size sent as
 * `size`), and on an edit 1.44 more for each input image (kie.ai/seedream-5-5
 * and KIE's price list, read 2026-11-11; 3K read 2026-12-19).
 * `kieImageCostUsd` (image-cost.ts) records it as the job's provider cost; the
 * credit rows are built from it (ee/billing/seedream-5-5-pricing.ts).
 */
export const SEEDREAM_5_5_KIE_HUNDREDTHS: Readonly<Record<Seedream55Resolution, number>> = {
  "1K": 360,
  "1.5K": 360,
  "2K": 630,
  "3K": 1420,
}
export const SEEDREAM_5_5_INPUT_IMAGE_KIE_HUNDREDTHS = 144

/**
 * What KIE bills for one Ideogram 4.6 Dev picture, in hundredths of a KIE
 * credit: 5 for a picture of at most 2048 x 2048 pixels (the 1K and 2K sizes
 * here), 10 above that (4K), the same from a prompt and from an edit, with
 * nothing per input image. The figures are KIE's price list rows for the
 * model (the "model-pricing" list its pricing page reads: text to image and
 * image edit, each "2K (≤2048×2048)" at 5 and "4K (>2048×2048)" at 10, per
 * image; read 2026-12-27); the docs pages
 * (docs.kie.ai/market/ideogram/v4-6-dev-text-to-image.md and v4-6-dev-edit.md)
 * state only the 2048 x 2048 line. `kieImageCostUsd` (image-cost.ts)
 * records it as the job's provider cost; the credit rows are built from it
 * (ee/billing/ideogram-4-6-dev-pricing.ts).
 */
export const IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS: Readonly<Record<Ideogram46DevResolution, number>> = {
  "1K": 500,
  "2K": 500,
  "4K": 1000,
}
/** Seedream 5.5's sizes never offered to an image route: 3K (`routeExcludedResolutions`). */
const SEEDREAM_5_5_ROUTE_EXCLUDED_RESOLUTIONS: readonly Seedream55Resolution[] = ["3K"]

/**
 * What KIE bills for one FLUX 3 Klein picture, in hundredths of a KIE credit:
 * 1.6 at 1K, 2.5 at 2K, 6.5 at 4K, the same from a prompt and from an edit,
 * with nothing per reference image (kie.ai/flux-3, KIE's price list and the
 * schemas' `creditsConsumed` note, read 2026-11-11 and 2026-11-12).
 * `kieImageCostUsd` (image-cost.ts) records it as the job's provider cost; the
 * credit rows are built from it (ee/billing/flux-3-klein-pricing.ts).
 */
export const FLUX_3_KLEIN_KIE_HUNDREDTHS: Readonly<Record<Flux3KleinResolution, number>> = {
  "1K": 160,
  "2K": 250,
  "4K": 650,
}

/**
 * What KIE bills for one second of Kling 4.5 Preview, in tenths of a KIE
 * credit, by output size: 11.8 at 480p and 44.2 at 1080p, the same from text,
 * from a frame and for a draft's 1080p finish (KIE's price list, read
 * 2026-12-23). `kling45CostUsd` (default-send-cost.ts) records it as the job's
 * provider cost, the `kling-4-5-preview` entries below state its 5 s 1080p
 * figure, and the credit rows are built from it
 * (ee/billing/kling-45-preview-pricing.ts): a rate change is this one edit
 * plus the migration that reprices the rows.
 */
export const KLING_45_PREVIEW_KIE_TENTHS_PER_SEC: Readonly<Record<"480p" | "1080p", number>> = {
  "480p": 118,
  "1080p": 442,
}

/**
 * What KIE bills for one Nano Banana 2.1 or Nano Banana 3 picture, or one Nano
 * Banana 3 upscale, in KIE credits, by the resolution sent
 * (docs.kie.ai/market/google/nanobanana-2-1, docs.kie.ai/market/google/nano-banana-3,
 * docs.kie.ai/market/google/nano-banana-3-upscale: by its target size, no 1K).
 * The entries below state the default size's figure; `kieImageCostUsd`
 * (image-cost.ts) records the one sent.
 */
export const NANO_BANANA_KIE_CREDITS: Readonly<Record<"nano-banana-2-1" | "nano-banana-3" | "nano-banana-3-upscale", Readonly<Record<string, number>>>> = {
  "nano-banana-2-1": { "1K": 4, "2K": 6, "4K": 9 },
  "nano-banana-3": { "1K": 4, "2K": 6, "4K": 9, "8K": 18 },
  "nano-banana-3-upscale": { "2K": 6, "4K": 9, "8K": 18 },
}

/** Vidu Q4's second KIE endpoint — `runViduQ4` swaps to it whenever a reference
 *  image or reference audio is wired (the `vidu-q4` config's own model is the
 *  image-to-video endpoint). Exported so every reverse map of KIE ids (the
 *  admin credit audit) resolves it back to `vidu-q4`. */
export const VIDU_Q4_REFERENCE_MODEL = "vidu-q4/reference-to-video"

/** Kling 3 Omni's two KIE endpoints under ONE Nodaro id (`kling-3-omni`): the
 *  config's own model runs a clip from its frames, the second one a clip from
 *  reference images alone (kling3-omni.ts picks). Exported so every reverse map
 *  of KIE ids (the admin credit audit) resolves both back to `kling-3-omni`. */
export const KLING_3_OMNI_IMAGE_MODEL = "kling-3.0-omni/image-to-video"
export const KLING_3_OMNI_REFERENCE_MODEL = "kling-3.0-omni/reference-to-video"

/** Kling 4.0's two KIE endpoints, one Nodaro id each (`kling-4`,
 *  `kling-4-keyframes`). Exported for the request builder (kling4.ts) and every
 *  reverse map of KIE ids (the admin credit audit). */
export const KLING_4_REFERENCE_MODEL = "kling-4.0/reference-to-video"
export const KLING_4_KEYFRAME_MODEL = "kling-4.0/keyframe-to-video"

/** Kling 4.5 Preview's third KIE endpoint (`kling-4-5-preview`, decided
 *  2026-12-27): the request builder (kling45.ts) swaps to it whenever a
 *  reference picture is sent (the configs' own models are the frame and the
 *  text endpoints). Exported so every reverse map of KIE ids (the admin credit
 *  audit) resolves it back to `kling-4-5-preview`. */
export const KLING_45_PREVIEW_REFERENCE_MODEL = "kling-4.5-preview/reference-to-video"

/** Kling 4.0 Flash's two KIE endpoints under ONE Nodaro id (`kling-4-flash`):
 *  the config's own model is the reference endpoint, and the request builder
 *  (kling4.ts) swaps to the keyframe endpoint for a start frame alone. Exported
 *  so every reverse map of KIE ids (the admin credit audit) resolves both back
 *  to `kling-4-flash`. */
export const KLING_4_FLASH_REFERENCE_MODEL = "kling-4.0/flash-reference-to-video"
export const KLING_4_FLASH_KEYFRAME_MODEL = "kling-4.0/flash-keyframe-to-video"

/** PixVerse V6 Max's two KIE endpoints under ONE Nodaro id (`pixverse-v6-max`):
 *  the image-to-video config carries the first, the text-to-video config the
 *  second, and the request builder (pixverse-v6-max.ts) names the one a run
 *  uses. Exported so every reverse map of KIE ids (the admin credit audit)
 *  resolves both back to `pixverse-v6-max`. */
export const PIXVERSE_V6_MAX_IMAGE_TO_VIDEO_MODEL = "pixverse-v6-max/image-to-video"
export const PIXVERSE_V6_MAX_TEXT_TO_VIDEO_MODEL = "pixverse-v6-max/text-to-video"

/** LTX 2.5's KIE endpoints, two per Nodaro id (`ltx-2.5-fast`, `ltx-2.5-pro`):
 *  each image-to-video config carries the first, each text-to-video config the
 *  second, and the request builder (ltx-2-5.ts) names the one a run uses.
 *  Exported so every reverse map of KIE ids (the admin credit audit) resolves
 *  them back to their Nodaro id. Docs: docs.kie.ai/market/ltx/2-5-fast-text-to-video,
 *  2-5-fast-image-to-video, 2-5-pro-text-to-video, 2-5-pro-image-to-video (read 2026-11-22). */
export const LTX_2_5_FAST_TEXT_TO_VIDEO_MODEL = "ltx/2-5-fast-text-to-video"
export const LTX_2_5_FAST_IMAGE_TO_VIDEO_MODEL = "ltx/2-5-fast-image-to-video"
export const LTX_2_5_PRO_TEXT_TO_VIDEO_MODEL = "ltx/2-5-pro-text-to-video"
export const LTX_2_5_PRO_IMAGE_TO_VIDEO_MODEL = "ltx/2-5-pro-image-to-video"
/** LTX 2.5 Fast's audio-to-video endpoint (docs.kie.ai/market/ltx/2-5-fast-audio-to-video, read
 *  2026-11-23): a run of `ltx-2.5-fast` with an audio clip takes it (ltx-2-5.ts); Pro has none.
 *  No routing config of its own — the request builder names it — and the admin credit audit maps it
 *  back to `ltx-2.5-fast` by an alias. */
export const LTX_2_5_FAST_AUDIO_TO_VIDEO_MODEL = "ltx/2-5-fast-audio-to-video"

/** MAGI-2's three KIE task models under ONE Nodaro id (`magi-2`): the image-to-
 *  video config carries the first, the text-to-video config the second, and the
 *  request builder (magi-2.ts) names the one a run uses — the reference model
 *  whenever a reference image, video or audio clip is wired. Exported so every
 *  reverse map of KIE ids (the admin credit audit) resolves them back to
 *  `magi-2`. Docs: docs.kie.ai MAGI-2 text-to-video, image-to-video and
 *  reference-to-video (read 2026-11-26). */
export const MAGI_2_TEXT_TO_VIDEO_MODEL = "magi-2/text-to-video"
export const MAGI_2_IMAGE_TO_VIDEO_MODEL = "magi-2/image-to-video"
export const MAGI_2_REFERENCE_TO_VIDEO_MODEL = "magi-2/reference-to-video"

/** Muse Video 2.0's one KIE task model (`muse-video-2`, both maps): text and
 *  references alike, a start frame riding as a reference image. Exported so
 *  every reverse map of KIE ids (the admin credit audit) resolves it back.
 *  Docs: docs.kie.ai/market/muse/video-2-0 (read 2026-12-19). */
export const MUSE_VIDEO_2_TASK_MODEL = "muse/video-2-0"

/** PixVerse V6's extend endpoint: any clip by `video_url`, returned whole with
 *  the new seconds joined on. No routing config of its own — pixverse-extend.ts
 *  sends it directly — so no generation menu offers it (its KIE_SPECIAL_MODELS
 *  entry is the credit audit's). Its model key (the Extend Video provider id)
 *  names it to the egress seam and a job's `model`.
 *  Doc: https://docs.kie.ai/market/pixverse/extend (read 2026-11-13). */
export const PIXVERSE_V6_EXTEND_WIRE_MODEL = "pixverse-v6/extend"
export const PIXVERSE_V6_EXTEND_MODEL_KEY = PIXVERSE_V6_EXTEND_PROVIDER

/** Grok Imagine's extend endpoint: Grok's OWN clips only — a successful
 *  `grok-imagine/text-to-video` or `image-to-video` task of this account, by
 *  `task_id` (no URL form: "external videos are not supported") — returned
 *  with the new seconds joined on. No routing config of its own: grok-extend.ts
 *  sends it directly. Its model key (the Extend Video provider id) names it to
 *  the egress seam and a job's `model`.
 *  Doc: https://docs.kie.ai/market/grok-imagine/extend (read 2026-11-13). */
export const GROK_EXTEND_WIRE_MODEL = "grok-imagine/extend"
export const GROK_EXTEND_MODEL_KEY = GROK_EXTEND_PROVIDER

export interface KieModelConfig {
  model: string           // KIE.ai model identifier
  cost: number            // Cost in USD per generation
  credits: number         // Credits consumed per generation
  inputType?: string      // Some models have different input types
  inputKind?: "image" | "video"  // Lip-sync input shape: "image" (image+audio, default) vs "video" (video+audio dubbing, e.g. volcengine). Drives the KIE lipSync vs lipSyncVideo dispatch.
  imageParam?: string     // Parameter name for input image (default: "image", some use "input_urls")
  /**
   * Image formats this SKU's API accepts, as `sharp` spells them ("jpeg",
   * "png", "webp", …). Read by the shared `ensureImageForProvider` chokepoint,
   * which re-encodes anything outside the set to JPEG before the call. Declare
   * it where the SKU's documented set differs from — or is worth pinning
   * against drift in — the `jpeg/png/webp` default. Each declaration carries
   * its doc URL and fetch date.
   */
  acceptedImageFormats?: readonly string[]
  /**
   * The longest side, in pixels, of an input picture this SKU is sent. A larger
   * one is scaled down to it first, its shape kept (`ensureImageForProvider`'s
   * `maxDimension`), unless the request carries a mask drawn to the picture's
   * own size. Declare it only from a measured run, with the date.
   */
  maxInputImageSide?: number
  /**
   * The largest input picture file, in bytes, this SKU's API takes: a file up
   * to it is sent as it is, a larger one re-encoded down to it
   * (`ensureImageForProvider`'s `maxBytes`). Default 10 MB. Declare it from
   * the SKU's doc, with its URL and fetch date.
   */
  maxInputImageBytes?: number
  /**
   * The sides, pixel count and shape this SKU's API takes an input picture at
   * (image-input-limits.ts): a picture over the longest side or the pixel
   * count, or outside the shape, fails before it is sent, with a sentence
   * naming the limit, and is never shrunk to fit; one under the shortest side
   * is enlarged to it. Declare it from the SKU's doc, with its URL and fetch date.
   */
  inputImageLimits?: ImageInputLimits
  /** The content-filter settings this SKU exposes (lib/provider-safety.ts applies them; docs/nodes/ states the page). */
  safetyLevers?: readonly SafetyLever[]
  aspectRatioParam?: string    // Non-standard aspect ratio param name (default: "aspect_ratio"; e.g., "ratio")
  maxRefImages?: number        // If set, merges primary + referenceImageUrls into imageParam array up to this cap
  extraParams?: Record<string, unknown>  // Default extra parameters
  allowedDurations?: number[]  // Video models: allowed duration values in seconds
  // SCHEMA FACT, not a default: this video SKU's KIE request schema declares a
  // `resolution` property, but we pin no value for it (the request omits the key
  // unless the caller asked for a band). Read by `kieModelAcceptsResolution` so
  // an explicit user choice still reaches the wire. A SKU that also wants a
  // pinned default expresses that with `extraParams.resolution` instead.
  acceptsResolution?: true
  supportsEndFrame?: boolean   // Video models: supports start + end frame (2 images -> video)
  endFrameParam?: string       // Parameter name for end frame (e.g., "tail_image_url", "end_image_url")
  // Lip-sync param mapping (per-model overrides for the generic lipSync dispatch).
  // `resolutionParam` is also read by the KIE IMAGE lanes (generateImage /
  // editImage in kie/image.ts): our `resolution` is sent under this key instead
  // (seedream-5-flash: `size`).
  resolutionParam?: string                 // KIE input key for resolution (default "resolution")
  /**
   * Image sizes (our `resolution` spelling, any case) this model renders on
   * this provider only: a job at one of them is never offered to an image
   * route (`imageRouteSizeSendable` in image-route-scope.ts, read at the
   * admission), whatever the route answers. Seedream 5.5's 3K (decided
   * 2026-12-19): the alternate route serves it at 1K and 2K only.
   */
  routeExcludedResolutions?: readonly string[]
  /**
   * Output formats (the request's `outputFormat`) this model writes on this
   * provider only: a job asking for one is never offered to an image route
   * (`imageRouteFormatSendable` in image-route-scope.ts, read at the
   * admission). Nano Banana 3's PNG and WebP (decided 2026-12-19): the
   * alternate route writes a JPEG and takes no format.
   */
  routeExcludedOutputFormats?: readonly string[]
  resolutionMap?: Record<string, string>   // our enum (480p/720p/1080p) → KIE value
  defaultResolution?: string               // KIE resolution value when none supplied
  supportsFastMode?: boolean               // emit pe_fast_mode from options
  supportsSeed?: boolean                   // emit seed from options
  omitSeed?: boolean                       // NEVER send seed — the model's schema has none and KIE rejects it
  /**
   * SCHEMA FACT: the JSON type this SKU's KIE request schema gives `seed`.
   * Absent ⇒ integer, which is what our API, MCP and editor carry and what
   * almost every seeded KIE schema declares. `"string"` ⇒ the seed is sent as
   * its decimal string: KIE checks the type at createTask and refuses a number
   * with `{"code":500,"msg":"seed must be a string"}`, so the job fails.
   *
   * Read through `kieSeedForWire` by the KIE IMAGE lanes only (`generateImage`
   * and `editImage` in kie/image.ts). The video and audio seed writes do not
   * consult it, and `__tests__/models.test.ts` fails if a non-image SKU
   * declares it. Each declaration cites its doc URL and fetch date.
   */
  seedType?: "string"
  /**
   * SCHEMA FACT: the seeds this SKU's KIE schema accepts (`minimum` /
   * `maximum`). Our API and MCP take any whole number ≥ 0 and a workflow
   * passes along what a node carries, while KIE refuses a seed outside the
   * range after the credits are reserved. A seed outside it is dropped before
   * the request is sent (the run goes ahead unseeded), through `kieSeedForWire`
   * on the image lanes. Each declaration cites its doc URL and fetch date.
   */
  seedRange?: { readonly min: number; readonly max: number }
  /**
   * SCHEMA FACT: which colour of an inpainting `mask_url` marks the area to
   * change. Absent ⇒ white, the platform's one convention (Mask Painter,
   * Generate Mask, every API caller). `"black"` ⇒ the model reads a mask the
   * other way round (the Ideogram family), so `generateImage` in kie/image.ts
   * inverts a caller's mask before sending it.
   */
  maskEditColor?: "black"
  /**
   * SCHEMA FACT: the file an inpainting `mask_url` must be, when it is not a
   * plain grey image. `"alpha-transparent-edits"` ⇒ a PNG with an alpha
   * channel, the size of the source image, fully transparent where the picture
   * should change and opaque where it is kept (an opaque white-on-black mask
   * is refused). `generateImage` in kie/image.ts converts a caller's mask
   * (white = change) into it, a grey level becoming a partial transparency.
   * The mask is sent only with the output formats whose field list names
   * `mask_url` (`inputFieldsByFormat`).
   * `"white-edits-png"` ⇒ a PNG, white = the area to change, black = kept, the
   * DISPLAYED size of the first input image (its EXIF orientation applied):
   * a caller's mask is always re-encoded as an opaque grey PNG at that size,
   * whatever file it came as (Generate Mask can hand back a JPEG).
   * With either, what the model takes beside a mask (a ratio, a background, a
   * count of images) is its catalog entry's `maskedEdit`, which the provider
   * holds the request to before sending it.
   */
  maskFormat?: "alpha-transparent-edits" | "white-edits-png"
  /**
   * An inpainting mask on this model is sent to this provider only: a job
   * carrying one is never offered to an image route (`imageRouteMaskSendable`
   * in image-route-scope.ts, read at the admission). Nano Banana 3 (decided
   * 2026-12-19): its mask edit runs on KIE only.
   */
  routeExcludesMask?: true
  /**
   * MODEL FACT: a masked edit redraws the whole picture, outside the mask too
   * (closely, but not the source's own pixels). A run that sent a caller's
   * mask says so on its result (`maskEditSourceUrl`), and the image-to-image
   * handler pastes the source back everywhere outside the mask.
   */
  maskEditRedrawsOutside?: true
  /**
   * KIE bills this model by what each run used, so a job records the task's own
   * `creditsConsumed` as its cost. `credits` / `cost` stay the listed figure,
   * used only when a record does not carry one.
   */
  costFromTaskRecord?: true
  /**
   * The only `input` keys this model is ever sent. Its KIE schema refuses
   * anything else (`additionalProperties: false`), and a worker passes along
   * whatever a node carries, such as a seed left from another model.
   */
  inputFields?: readonly string[]
  /**
   * `inputFields` per output format, for a model that writes several (GPT
   * Image 2.6): the request's `output_format` (none is `png`) picks its list.
   * A format with no list is not written by this model; its request keeps the
   * `png` list. Declaring it also lets the provider shape a GIF's and an SVG's
   * levers (`applyOutputFormat` in kie/image.ts).
   */
  inputFieldsByFormat?: Readonly<Record<string, readonly string[]>>
  /** The GIF frame count is a string enum on this schema (`"4"`, `"9"`, …), not an integer (GPT Image 2.6 Economy). */
  gifFrameCountAsString?: true
  /** The most `input_urls` this model accepts: what a request holds past it is not sent. */
  maxInputImages?: number
  requiresDuration?: boolean             // Model schema lists `duration` as REQUIRED — bespoke runners must emit it even in modes where it is ignored (gemini-omni-flash)
  /** Lip-sync: the image goes under `imageParam` as a one-element array (OmniHuman 2.0's `image_urls`), not a string. */
  imageAsList?: true
  /** Lip-sync: the most prompt characters (code points) the schema takes; a longer prompt is cut to it before the request. */
  maxPromptChars?: number
  /**
   * Lip-sync charged per second of audio: what KIE bills per second of the
   * output, in KIE credits. The job's provider cost is this × the run's billed
   * seconds × `KIE_CREDIT_USD`, not the flat `cost`.
   */
  lowResolutionCreditsPerAudioSecond?: number
  optionalLipSyncPrompt?: boolean
  kieCreditsPerAudioSecond?: number
  /**
   * RENDER-SPEED FACT: how slowly this video model renders, where a run may take
   * longer than the standard poll ceiling (`MAX_POLL_ATTEMPTS_VIDEO`, about
   * 19 minutes). Read by `longRenderPollAttempts` / `isLongKieVideoRender`
   * (long-render.ts) for every image-to-video and text-to-video run of a model
   * in KIE_VIDEO_MODELS or KIE_TEXT_TO_VIDEO_MODELS. Absent ⇒ the standard
   * ceiling and the `kie-standard` reconcile kind. Declare it only from a
   * measured render, named in `measured`; a model in both maps declares the
   * same budget in each (`__tests__/render-budgets.test.ts`).
   */
  renderBudget?: KieRenderBudget
}

/**
 * A video model's poll budget, from a measured render: a run is polled for
 * `margin` × `secPerOutputSec` over the seconds it renders, never less than
 * the standard ceiling.
 */
export interface KieRenderBudget {
  /** Seconds the measured render took per second of output. */
  readonly secPerOutputSec: number
  /** How many times that measure a run is polled for. */
  readonly margin: number
  /**
   * The runs that render this slowly. Absent ⇒ every run. Otherwise a run at
   * 4K (`fourK`; for an explicit-4K-only model any of its 4K spellings) and/or
   * a run in HDR (`hdr`); every other run keeps the standard budget.
   */
  readonly slowAt?: { readonly fourK?: true; readonly hdr?: true }
  /**
   * Which covered runs are recorded under the reconcile kind `kie-long-video`
   * (75 min) instead of `kie-standard`, so the reconcile cron never polls a
   * live render: `every-covered-run`, or only a run whose budget passes the
   * standard ceiling (`past-standard-ceiling`).
   */
  readonly longKind: "every-covered-run" | "past-standard-ceiling"
  /** The render the rate was measured on, and when. */
  readonly measured: string
  /**
   * An edit's own budget, where edits render on another curve than the rate
   * above (an edit: the declared `edit` task type, or the edit-mode re-send).
   * Absent ⇒ an edit is polled like any other run of its length.
   */
  readonly edit?: KieEditRenderBudget
  /**
   * A 4K run's own rate, where a model renders 4K far slower than its other
   * sizes (HappyWan Prime, decided 2026-12-19): a run at 4K is polled for
   * `margin` × this rate over the seconds it renders, never past
   * `EDIT_WAIT_CAP_MS` (long-render.ts), and never for less than its
   * generation sizing or the standard ceiling. A render that outlasts its
   * wait is delivered by the reconcile inside its recovery window.
   */
  readonly fourK?: KieFourKRenderBudget
}

/** A model's 4K rate (`KieRenderBudget.fourK`), from measured 4K renders. */
export interface KieFourKRenderBudget {
  /** Seconds the slowest measured 4K render took per second of output. */
  readonly secPerOutputSec: number
  /** How many times that measure a 4K run is polled for. */
  readonly margin: number
  /** The 4K renders measured, and when. */
  readonly measured: string
}

/**
 * The poll budget of a model's edits, from measured edit renders: an edit is
 * polled for `margin` × the render time `renders` gives for the seconds it
 * renders — the first render's time at or below its length, a straight line
 * between two renders, and the last two renders' slope past the last — never
 * past `EDIT_WAIT_CAP_MS` (long-render.ts: the long kind's staleness threshold
 * less the reconcile's recovery window), and never for less than the edit
 * waited before it had this budget (its generation sizing) or the standard
 * ceiling.
 */
export interface KieEditRenderBudget {
  /** The longest edit render measured at each output length, by length, ascending (at least two). */
  readonly renders: readonly { readonly outputSec: number; readonly renderSec: number }[]
  /** How many times that render time an edit is polled for. */
  readonly margin: number
  /** The edit renders measured, and when; what is derived and not measured. */
  readonly measured: string
}

/** Seedance 2.5 at 4K (decided 2026-11-25). A 30 s render is not measured. */
export const SEEDANCE_2_5_RENDER_BUDGET: KieRenderBudget = {
  secPerOutputSec: 56,
  margin: 2,
  slowAt: { fourK: true },
  longKind: "every-covered-run",
  measured: "a 4 s text-to-video probe at 4K rendered in 222 s (2026-11-22)",
}

/** Kling 4.0 at 4K or in HDR. A 30 s render is not measured. */
export const KLING_4_RENDER_BUDGET: KieRenderBudget = {
  secPerOutputSec: 45,
  margin: 2,
  slowAt: { fourK: true, hdr: true },
  longKind: "every-covered-run",
  measured: "the provider's own measure (read 2026-11-22): a 5 s clip took about 164 s at 4K, 156 s at 1080p HDR and 226 s at 4K HDR",
}

/** MAGI-2 at its one size, 1080p (decided 2026-11-27). One long run measured. */
export const MAGI_2_RENDER_BUDGET: KieRenderBudget = {
  secPerOutputSec: 46,
  margin: 2,
  longKind: "past-standard-ceiling",
  measured: "a 30 s clip rendered in 22 min 42 s on staging (2026-11-27)",
}

/**
 * HappyWan and HappyWan Prime at every size (decided 2026-12-10). Up to 45 s
 * of output, so a long run passes the standard ceiling: a 45 s run is polled
 * for 30 minutes (2 × the measured run), and a run whose budget passes the
 * standard ceiling (longer than 28 s, an Auto run or an edit) is recorded as
 * `kie-long-video`. Measured on HappyWan only; Prime's render time is not
 * measured and is given the same rate.
 *
 * An edit renders far slower than a generation of its length, so it has a
 * budget of its own (`edit`): no edit is cut off before 1.5 × the longest
 * edit render measured for its length, up to `EDIT_WAIT_CAP_MS`
 * (long-render.ts). A 6 s HappyWan edit is polled 187 times (30.03 min), a
 * 30 s one 250 times (40.53 min), and one of 40 s or more, or of a length not
 * known, 276 times (44.87 min, the cap). Prime's edit curve stays below its
 * Auto run's sizing, so a Prime edit is polled a flat 187 times (30.03 min)
 * at every length.
 */
export const HAPPYWAN_RENDER_BUDGET: KieRenderBudget = {
  secPerOutputSec: 20,
  margin: 2,
  longKind: "past-standard-ceiling",
  measured: "a 45 s 1080p HappyWan text-to-video run took 885 s from its creation to its completion on staging (2026-12-10)",
  edit: {
    renders: [{ outputSec: 6, renderSec: 1194 }, { outputSec: 40, renderSec: 1794 }],
    margin: 1.5,
    measured: "HappyWan edits (read 2026-12-14): 4 to 6 s clips took 5.6 to 19.9 min, a 40 s clip 29.9 min",
  },
}

/** HappyWan Prime: HappyWan's rate, and edits on HappyWan's curve scaled by Prime's one measured edit. */
export const HAPPYWAN_PRIME_RENDER_BUDGET: KieRenderBudget = {
  ...HAPPYWAN_RENDER_BUDGET,
  // 4K (decided 2026-12-19): about twice HappyWan's rate. A 5 s 4K run keeps
  // the standard ceiling; a 12 s one about 19 min; 29 s and longer, or an Auto
  // run, 45 min (the cap).
  fourK: {
    secPerOutputSec: 47,
    margin: 2,
    measured: "2 s HappyWan Prime runs at 4K took 77 to 94 s on the provider (2026-12-19); no longer 4K run measured",
  },
  edit: {
    // 1194 × 306 / 1194 at 6 s; 1794 × 306 / 1194 at 40 s (not measured).
    renders: [{ outputSec: 6, renderSec: 306 }, { outputSec: 40, renderSec: 1794 * 306 / 1194 }],
    margin: 1.5,
    measured: "a 6 s HappyWan Prime edit took 5.1 min (read 2026-12-14); its 40 s point is HappyWan's scaled by that edit, not measured",
  },
}

/**
 * Grok Imagine Image 2.0's TASK-CHAINED edit: `{ prompt, task_id, mask_indexs? }`,
 * where `task_id` is a prior grok-2 t2i or segment-map task. Both entries that
 * call it (`grok-2-edit`, and `grok-2-i2i`'s second step) read this one id.
 *
 * KIE renamed it (seen 2026-09-27). It used to be `.../image-edit`; that id is
 * now a DIRECT image-to-image endpoint (`prompt` + `aspect_ratio` +
 * `image_urls`), and it refuses a task-chained body at createTask with
 * `{"code":500,"msg":"This field is required"}`. Every grok-2 run with a
 * reference image failed that way. Doc: docs.kie.ai/market/grok-imagine-image-2-0/image-edit.md
 * (the page kept its old name and now documents `segment-edit`).
 */
const GROK_2_SEGMENT_EDIT_MODEL = "grok-imagine-image-2-0/segment-edit"

// =============================================================================
// IMAGE GENERATION MODELS
// =============================================================================
// MiniMax H3 Image: what this release sends of each schema, by output format.
// The schemas are not `additionalProperties: false`, but a worker passes along
// whatever a node carries, so the body is still an explicit list: never
// `expand_prompt` (KIE's default, on, applies), never `width` / `height` (a
// custom size, not offered), never a lever of another model. PNG sends no
// `output_format` (KIE's default); JPEG sends it.
const MINIMAX_H3_IMAGE_FIELDS = ["prompt", "aspect_ratio", "resolution", "seed"] as const
// `seed` is an integer from 0 to 2147483647 on both schemas (fetched 2026-11-11).
const MINIMAX_H3_IMAGE_SEED_RANGE = { min: 0, max: 2147483647 } as const
const MINIMAX_H3_IMAGE_FIELDS_I2I = [...MINIMAX_H3_IMAGE_FIELDS, "image_urls"] as const
const MINIMAX_H3_IMAGE_FORMAT_FIELDS = {
  png: MINIMAX_H3_IMAGE_FIELDS,
  jpeg: [...MINIMAX_H3_IMAGE_FIELDS, "output_format"],
} as const satisfies Record<string, readonly string[]>
const MINIMAX_H3_IMAGE_FORMAT_FIELDS_I2I = {
  png: MINIMAX_H3_IMAGE_FIELDS_I2I,
  jpeg: [...MINIMAX_H3_IMAGE_FIELDS_I2I, "output_format"],
} as const satisfies Record<string, readonly string[]>
// Seedream 5.5: what this release sends of each schema, by output format, in
// KIE's own names (`size` is our `resolution`, renamed before this list is
// applied). The schemas are not `additionalProperties: false`, but a worker
// passes along whatever a node carries, so the body is an explicit list: never
// a `seed` (neither schema has one), a `strength`, a `guidance_scale` or a
// `mask_url`. PNG sends no `output_format` (KIE's default); JPEG sends it.
// `nsfw_checker` is not sent; an admin's Provider Safety setting adds it after
// this list, at the client.
// Nano Banana 3: its schema's fields, by output format. `auto` (its default)
// sends no `output_format`; PNG, JPEG and WebP send theirs (decided 2026-12-19).
// `mask_url` with every format: a caller's mask, converted (`maskFormat`), and
// never sent beside a `background` or a ratio other than "auto" (`maskedEdit`).
// `video_url`: the one video a run sends as a reference (the catalog's
// `videoReference`, decided 2026-12-23), a link to the file itself, never
// beside `mask_url` (`maskedEdit.noVideo`).
const NANO_BANANA_3_FIELDS = ["prompt", "image_input", "aspect_ratio", "resolution", "background", "mask_url", "video_url"] as const
const NANO_BANANA_3_FORMAT_FIELDS = {
  auto: NANO_BANANA_3_FIELDS,
  png: [...NANO_BANANA_3_FIELDS, "output_format"],
  jpeg: [...NANO_BANANA_3_FIELDS, "output_format"],
  webp: [...NANO_BANANA_3_FIELDS, "output_format"],
} as const satisfies Record<string, readonly string[]>
const SEEDREAM_5_5_FIELDS = ["prompt", "aspect_ratio", "size", "background"] as const
const SEEDREAM_5_5_FIELDS_I2I = [...SEEDREAM_5_5_FIELDS, "image_urls"] as const
const SEEDREAM_5_5_FORMAT_FIELDS = {
  png: SEEDREAM_5_5_FIELDS,
  jpeg: [...SEEDREAM_5_5_FIELDS, "output_format"],
} as const satisfies Record<string, readonly string[]>
const SEEDREAM_5_5_FORMAT_FIELDS_I2I = {
  png: SEEDREAM_5_5_FIELDS_I2I,
  jpeg: [...SEEDREAM_5_5_FIELDS_I2I, "output_format"],
} as const satisfies Record<string, readonly string[]>
// FLUX 3 Klein: what this release sends of each schema, by output format
// (decided 2026-11-11 and 2026-11-12). The schemas are not
// `additionalProperties: false`, but a worker passes along whatever a node
// carries, so the body is an explicit list: never `enhance_prompt` (KIE's
// default, on, applies), never `width` / `height` (a custom size, not offered),
// never `num_images` (KIE's default, one picture), never a lever of another
// model. PNG sends no `output_format` (KIE's default); JPEG sends it; WebP is
// not offered. `nsfw_checker` is not in the list: nothing sends it today, and
// an admin's Provider Safety setting adds it at the client, after this list.
const FLUX_3_KLEIN_FIELDS = ["prompt", "aspect_ratio", "resolution", "seed"] as const
const FLUX_3_KLEIN_FIELDS_I2I = [...FLUX_3_KLEIN_FIELDS, "image_urls"] as const
const FLUX_3_KLEIN_FORMAT_FIELDS = {
  png: FLUX_3_KLEIN_FIELDS,
  jpeg: [...FLUX_3_KLEIN_FIELDS, "output_format"],
} as const satisfies Record<string, readonly string[]>
const FLUX_3_KLEIN_FORMAT_FIELDS_I2I = {
  png: FLUX_3_KLEIN_FIELDS_I2I,
  jpeg: [...FLUX_3_KLEIN_FIELDS_I2I, "output_format"],
} as const satisfies Record<string, readonly string[]>
// `seed` is an integer from 0 to 2147483647 on both schemas (fetched 2026-11-12).
const FLUX_3_KLEIN_SEED_RANGE = { min: 0, max: 2147483647 } as const
// Ideogram 4.6 Dev: every field each endpoint takes (decided 2026-12-27). KIE
// answers 422 for any other (a count of pictures, a quality, a mask, a
// background, its content-filter switch among them), and a worker passes
// along whatever a node carries, so the body is this explicit list. The size
// is a pixel size or "auto" in `image_size`, built by ideogram-4-6-dev.ts.
// Prompt expansion is text to image's alone: the edit refuses it.
const IDEOGRAM_4_6_DEV_FIELDS = ["prompt", "image_size", "enable_prompt_expansion", "seed"] as const
const IDEOGRAM_4_6_DEV_FIELDS_I2I = ["prompt", "image_url", "reference_image_urls", "image_size", "seed"] as const
// `seed` is an integer from 0 to 2147483647 on both schemas (read 2026-12-27).
const IDEOGRAM_4_6_DEV_SEED_RANGE = { min: 0, max: 2147483647 } as const
const GPT_IMAGE_2_6_FIELDS = ["prompt", "aspect_ratio", "resolution", "quality", "background", "moderation"] as const
/**
 * GPT Image 2.6 Flare and Sunburst fail an edit at 4K whose input picture is
 * very large: "[400] Invalid image file or unsupported format", about a minute
 * in, uncharged. Measured 2026-12-14 on Sunburst with one picture, only its
 * size changed: 5910x8865 and 5461x8192 failed (the first also as a 1.9 MB
 * file, so the limit is on pixels, not bytes), 2730x4096 rendered; the 5910x8865
 * picture rendered at 1K and failed on Flare at 4K too. The schemas state no
 * limit. 4096 is the size that rendered, above the longest side of any output
 * (3840); raise it only with a run.
 */
const GPT_IMAGE_2_6_MAX_INPUT_SIDE = 4096
const GPT_IMAGE_2_6_FIELDS_I2I = [...GPT_IMAGE_2_6_FIELDS, "input_urls"] as const
const GPT_IMAGE_2_6_ECONOMY_FIELDS = ["prompt", "aspect_ratio", "background"] as const
const GPT_IMAGE_2_6_ECONOMY_FIELDS_I2I = [...GPT_IMAGE_2_6_ECONOMY_FIELDS, "input_urls"] as const

/**
 * What each output format of GPT Image 2.6 Flare and Sunburst may send, per the
 * KIE schemas (docs.kie.ai/market/gpt/gpt-image-2-6-{flare,sunburst}-{text,image}-to-image,
 * fetched 2026-11-10; `additionalProperties: false`). PNG sends no format at all
 * (KIE's default), so a PNG request is the request it always was. JPEG and WebP
 * add the format and never `output_compression`. A GIF takes no ratio or size:
 * from a prompt its frame `size` is sent as 512x512; the edit schema has no
 * `size`, so an edit sends none. An SVG sends `svg.model` and no background.
 * An edit's PNG, JPEG and WebP also send `mask_url` when the caller gave a
 * mask (fetched 2026-11-11: the schema refuses it with a GIF, an SVG or
 * `markup`, so neither list names it and no request sends `markup`).
 */
const GPT_IMAGE_2_6_FORMAT_FIELDS = {
  png: GPT_IMAGE_2_6_FIELDS,
  jpeg: [...GPT_IMAGE_2_6_FIELDS, "output_format"],
  webp: [...GPT_IMAGE_2_6_FIELDS, "output_format"],
  gif: ["prompt", "quality", "background", "moderation", "output_format", "frame_count", "frame_duration_ms", "size"],
  svg: ["prompt", "aspect_ratio", "resolution", "quality", "moderation", "output_format", "svg"],
} as const satisfies Record<string, readonly string[]>
const GPT_IMAGE_2_6_FORMAT_FIELDS_I2I = {
  png: [...GPT_IMAGE_2_6_FIELDS_I2I, "mask_url"],
  jpeg: [...GPT_IMAGE_2_6_FIELDS_I2I, "output_format", "mask_url"],
  webp: [...GPT_IMAGE_2_6_FIELDS_I2I, "output_format", "mask_url"],
  gif: ["prompt", "input_urls", "quality", "background", "moderation", "output_format", "frame_count", "frame_duration_ms"],
  svg: ["prompt", "input_urls", "aspect_ratio", "resolution", "quality", "moderation", "output_format", "svg"],
} as const satisfies Record<string, readonly string[]>
/** Economy writes a PNG or a GIF from a prompt (its GIF takes no ratio), a PNG from an edit. */
const GPT_IMAGE_2_6_ECONOMY_FORMAT_FIELDS = {
  png: GPT_IMAGE_2_6_ECONOMY_FIELDS,
  gif: ["prompt", "background", "output_format", "frame_count", "frame_duration_ms"],
} as const satisfies Record<string, readonly string[]>
const GPT_IMAGE_2_6_ECONOMY_FORMAT_FIELDS_I2I = {
  png: GPT_IMAGE_2_6_ECONOMY_FIELDS_I2I,
} as const satisfies Record<string, readonly string[]>

/**
 * The model KIE has write an SVG, per level of detail (the `svg.model` enum of
 * the same schemas): Standard is Luna, Detailed Terra, Max Sol.
 */
export const GPT_IMAGE_2_6_SVG_AUTHOR_MODELS: Readonly<Record<string, string>> = {
  standard: "gpt-5.6-luna",
  detailed: "gpt-5.6-terra",
  max: "gpt-6-sol",
}

export const KIE_IMAGE_MODELS: Record<string, KieModelConfig> = {
  // Google Nano Banana family
  // Routed to KIE's `nano-banana-pro` model id (NOT base nano-banana) so we get
  // `image_input` reference-image support. The Pro endpoint uses `aspect_ratio`
  // (NOT `image_size`) — see docs.kie.ai/market/google/pro-image-to-image.md.
  // We strip `resolution` in image.ts so KIE defaults to 1K and the cheaper
  // 4-KIE-credit price stays accurate (2K/4K live under `nano-banana-pro`).
  "nano-banana": {
    model: "nano-banana-pro",
    credits: 4,
    cost: 0.02,
    // Accepts multiple reference images via `image_input` (sent by image.ts).
    // Cap the identity reference set so multi-ref character-asset generations
    // stay within the sweet-spot (portrait + up to 5 supporting refs).
    maxRefImages: 6,
    extraParams: { aspect_ratio: "16:9" },
  },
  "nano-banana-pro": {
    model: "nano-banana-pro",
    credits: 18,
    cost: 0.09,  // (1K/2K default)
    // Pro uses `aspect_ratio` (NOT `image_size`) and supports `resolution` (1K/2K/4K)
    // See: docs.kie.ai/market/google/pro-image-to-image.md
    // NOTE: 4K resolution costs — handled via composite identifier "nano-banana-pro:4K"
    maxRefImages: 6,
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  // Nano Banana 2 (latest version, uses native aspect_ratio, supports resolution + google_search)
  // See: docs.kie.ai/market/google/nano-banana-2.md
  "nano-banana-2": {
    model: "nano-banana-2",
    credits: 8,
    cost: 0.04,  // (1K default)
    // NOTE: 2K, 4K = — handled via composite identifiers
    // Uses native aspect_ratio (NOT image_size like v1), supports resolution (1K/2K/4K)
    extraParams: { aspect_ratio: "16:9", resolution: "1K", output_format: "jpg" },
  },

  // Nano Banana 2.1 — same request shape as nano-banana-2: native aspect_ratio
  // (incl. `auto` + banner ratios), resolution 1K/2K/4K, output_format jpg|png,
  // input images via the family's `image_input` (up to 10).
  // 4 / 6 / 9 KIE credits at 1K / 2K / 4K — 2K and 4K via composite identifiers.
  // See: docs.kie.ai/market/google/nanobanana-2-1.md
  "nano-banana-2-1": {
    model: "nano-banana-2-1",
    credits: 4,
    cost: 0.02,  // (1K default)
    extraParams: { aspect_ratio: "16:9", resolution: "1K", output_format: "jpg" },
  },

  // Nano Banana 3 — one id for t2i and edit: native aspect_ratio (incl. `auto`
  // and banner ratios), resolution 1K/2K/4K/8K, background auto|opaque|
  // transparent, input images via the family's `image_input` (up to 14), and
  // `output_format` auto|png|jpeg|webp (`auto`, its default, writes a JPEG, or
  // a PNG with a transparent background; WebP keeps transparency too). No seed
  // in its schema, so the request is held to its own fields, by format
  // (NANO_BANANA_3_FORMAT_FIELDS): `auto` is sent as no format at all, the
  // request every run made before the setting existed (decided 2026-12-19).
  // 4 / 6 / 9 / 18 KIE credits at 1K / 2K / 4K / 8K — the larger sizes via
  // composite identifiers; the format costs nothing more.
  // See: docs.kie.ai/market/google/nano-banana-3.md (fetched 2026-12-19)
  "nano-banana-3": {
    model: "nano-banana-3",
    credits: 4,
    cost: 0.02,  // (1K default)
    inputFields: NANO_BANANA_3_FIELDS,
    inputFieldsByFormat: NANO_BANANA_3_FORMAT_FIELDS,
    // The alternate route writes a JPEG and takes no format: a run asking for
    // a PNG or a WebP stays here (decided 2026-12-19).
    routeExcludedOutputFormats: ["png", "webp"],
    // JPEG, PNG or WEBP, but WEBP is refused with an explicit background; the
    // two formats it always takes keep a converted input valid either way.
    acceptedImageFormats: ["jpeg", "png"],
    // Its input images, the edited one first: where a mask is sized from, and
    // what the request counts as sent.
    imageParam: "image_input",
    // An edit's inpainting mask as its own `mask_url` (docs fetched
    // 2026-12-19): a PNG, white = the area to change, at the first image's
    // displayed size. Beside it the request sends "auto" and no background,
    // and at most 13 images (the catalog's `maskedEdit`).
    maskFormat: "white-edits-png",
    // A masked edit runs on KIE only (decided 2026-12-19).
    routeExcludesMask: true,
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // Nano Banana 2 Lite (Gemini 3.1 Flash-Lite Image) — fast, low-cost, 1K ONLY.
  // Single-id t2i+i2i like nano-banana-2, but input images go via `image_urls`
  // (array, up to 10) — NOT the family's `image_input`. No resolution, quality,
  // or output_format params in its schema.
  // See: docs.kie.ai/market/google/nano-banana-2-lite.md
  "nano-banana-2-lite": {
    model: "nano-banana-2-lite",
    credits: 4,
    cost: 0.02,
    imageParam: "image_urls",
    extraParams: { aspect_ratio: "16:9" },
  },

  "nano-banana-edit": {
    model: "google/nano-banana-edit",
    credits: 4,
    cost: 0.02,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Nano Banana Edit uses image_urls array
    extraParams: { image_size: "16:9" },
  },

  // Wan 2.7 Image — T2I with optional ref images (up to 9 via input_urls)
  // See: docs.kie.ai/market/wan/2-7-image.md
  // Resolution 1K/2K/4K; ref images are optional (acts as pure T2I when omitted)
  "wan-2.7": {
    model: "wan/2-7-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 4.8,
    cost: 0.024,  // (flat per image, 1K to 4K)
    imageParam: "input_urls",  // optional array of ref image URLs
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // Wan 2.7 Image Pro — higher quality T2I, no image input
  // See: docs.kie.ai/market/wan/2-7-image-pro.md
  "wan-2.7-pro": {
    model: "wan/2-7-image-pro",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 12,
    cost: 0.060,  // (flat per image, 1K to 4K)
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // Flux family
  "flux": {
    model: "flux-2/pro-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 5,
    cost: 0.025,  // (1K default)
    // NOTE: 2K resolution costs — handled via composite identifier "flux:2K"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  "flux-i2i": {
    model: "flux-2/flex-image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 14,
    cost: 0.07,  // (1K default, same as flex T2I)
    // NOTE: 2K resolution costs — handled via composite identifier "flux-i2i:2K"
    inputType: "image-to-image",
    imageParam: "input_urls",  // Flux uses input_urls array, not "image"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  "flux-pro-i2i": {
    model: "flux-2/pro-image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 5,
    cost: 0.025,  // (1K default, same as pro T2I)
    // NOTE: 2K resolution costs — handled via composite identifier "flux-pro-i2i:2K"
    inputType: "image-to-image",
    imageParam: "input_urls",  // Flux uses input_urls array, not "image"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // Grok family
  "grok": {
    model: "grok-imagine/text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 4,
    cost: 0.02,
    extraParams: { aspect_ratio: "16:9" },
  },
  "grok-i2i": {
    model: "grok-imagine/image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 4,
    cost: 0.02,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Grok uses image_urls array, not "image"
    extraParams: {},
  },
  // Grok Imagine Image 2.0 family — t2i plus task-chained edit + FREE segment
  // map. See docs.kie.ai/market/grok-imagine-image-2-0/{text-to-image,image-edit,segment-map}.md
  // (the edit is GROK_2_SEGMENT_EDIT_MODEL above — read its rename note).
  // The edit + segment endpoints take a PRIOR grok-2 generation's task_id
  // (NOT an image URL): the worker passes the taskId through editImage's
  // imageUrl arg and `imageParam: "task_id"` places it in the request body. grok-2-edit additionally accepts `mask_indexs`
  // (segment indexes from grok-2-segment) via extraParams for region edits.
  "grok-2": {
    model: "grok-imagine-image-2-0/text-to-image",
    credits: 4,
    cost: 0.02,
    extraParams: { aspect_ratio: "16:9" },
  },
  "grok-2-edit": {
    model: GROK_2_SEGMENT_EDIT_MODEL,
    credits: 4,
    cost: 0.02,
    inputType: "image-to-image",
    imageParam: "task_id",
    extraParams: {},
  },
  // Segment map is FREE on KIE. Results come back as resultObject.segments
  // (named masks + indexes), NOT resultUrls — mapped in image.ts::editImage.
  "grok-2-segment": {
    model: "grok-imagine-image-2-0/segment-map",
    credits: 0,
    cost: 0,
    inputType: "image-to-image",
    imageParam: "task_id",
    extraParams: {},
  },
  // grok-2's de-facto i2i: the grok-imagine-2 family has NO image input on
  // its t2i endpoint (schema-verified 2026-08-19), but segment-map ALSO
  // accepts an arbitrary `image_url` and mints a task id that the segment
  // edit consumes — a two-step reference chain (segment is FREE, so the total
  // is the edit's 4 KIE credits). Reached via the T2I_TO_I2I_VARIANT auto-route
  // when refs are attached to grok-2; the chain lives in
  // image.ts::grok2ReferenceChain. Single reference only.
  // NB: deliberately NO imageParam — the caller-facing input is an image
  // URL (the chain mints its own task id internally), so it must NOT join
  // TASK_CHAINED_EDIT_PROVIDERS' imageParam:"task_id" invariant.
  "grok-2-i2i": {
    model: GROK_2_SEGMENT_EDIT_MODEL,
    credits: 4,
    cost: 0.02,
    inputType: "image-to-image",
    extraParams: {},
  },

  // GPT Image family
  // GPT Image 1.5 — Supported aspect_ratio: "1:1", "3:2", "2:3" ONLY. Quality: "medium", "high"
  "gpt-image": {
    model: "gpt-image/1.5-text-to-image",
    credits: 4,
    cost: 0.02,  // (medium quality default)
    // NOTE: High quality costs — handled via composite identifier "gpt-image:high"
    extraParams: { aspect_ratio: "3:2", quality: "medium" },
  },
  "gpt-image-i2i": {
    model: "gpt-image/1.5-image-to-image",
    credits: 4,
    cost: 0.02,  // (medium quality default)
    // NOTE: High quality costs — handled via composite identifier "gpt-image-i2i:high"
    inputType: "image-to-image",
    imageParam: "input_urls",  // GPT Image uses input_urls array, not "image"
    extraParams: { aspect_ratio: "3:2", quality: "medium" },
  },
  // GPT Image 2 — newer family. Resolution-based pricing (NOT quality), aspect_ratio includes 16:9/9:16/4:3/3:4
  // See: docs.kie.ai/market/gpt/gpt-image-2-text-to-image.md, gpt-image-2-image-to-image.md
  // Every ratio offered (auto, 1:1, 16:9, 9:16, 4:3, 3:4) renders at 1K, 2K and
  // 4K, so the catalog entries declare no `resolutionsByAspectRatio`: a run is
  // sent, and priced, at the size it asks for. The edit's own `auto` does not
  // keep every photo's shape (a phone screenshot, about 9:19.5, came back 3:4),
  // so "auto" with a photo reaches this provider already resolved to the nearest
  // of the schema's fifteen ratios that renders at the size sent
  // (`autoAspectRatios` on the catalog entry: 9:21 renders at 1K only, so the
  // same screenshot goes 1:2 at 2K and 4K).
  "gpt-image-2": {
    model: "gpt-image-2-text-to-image",
    credits: 6,
    cost: 0.03,  // 1K. KIE: 6 cr @1K / 10 cr @2K / 16 cr @4K
    // NOTE: 2K, 4K = — handled via composite identifiers "gpt-image-2:2K" and "gpt-image-2:4K"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  "gpt-image-2-i2i": {
    model: "gpt-image-2-image-to-image",
    credits: 6,
    cost: 0.03,  // 1K. KIE: 6 cr @1K / 10 cr @2K / 16 cr @4K
    // NOTE: 2K, 4K = — handled via composite identifiers "gpt-image-2-i2i:2K" and "gpt-image-2-i2i:4K"
    inputType: "image-to-image",
    imageParam: "input_urls",  // Array, max 16
    // The 16:9 default is never what /v1/image-to-image sends: a request naming
    // no ratio goes as "auto" (`imageToImageAspectRatio`, lib/image-auto-aspect.ts),
    // resolved from the photo as above. It still applies to a Generate Image run
    // whose references move `gpt-image-2` onto this id with no ratio.
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // GPT Image 2.5 — Flare + Sunburst. Same resolution-based pricing as GPT
  // Image 2, and a wider 13-ratio set (adds 3:2/2:3, 21:9, 27:16, 16:27, 9:8,
  // 8:9). The 2.5 docs render 27:16, 16:27, 9:8 and 8:9 at 1K only (2K and 4K
  // are for the other ratios): `resolutionsByAspectRatio` on the catalog
  // entries, which `normalizeModelInput` applies before a run is priced.
  // See: docs.kie.ai/market/gpt/gpt-image-2-5-{flare,sunburst}-{text,image}-to-image.md
  // The edit ids' 16:9 default is never what /v1/image-to-image sends: a
  // request naming no ratio goes as "auto" (`imageToImageAspectRatio`,
  // lib/image-auto-aspect.ts). It still applies to a Generate Image run whose
  // references move a text-to-image id onto its edit sibling with no ratio.
  "gpt-image-2-5-flare": {
    model: "gpt-image-2-5-flare-text-to-image",
    credits: 6,
    cost: 0.03,  // 1K. KIE: 6 cr @1K / 10 cr @2K / 16 cr @4K (docs.kie.ai)
    // NOTE: 2K, 4K — composite identifiers "gpt-image-2-5-flare:2K" and "gpt-image-2-5-flare:4K"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  "gpt-image-2-5-flare-i2i": {
    model: "gpt-image-2-5-flare-image-to-image",
    credits: 6,
    cost: 0.03,  // 1K. KIE: 6 cr @1K / 10 cr @2K / 16 cr @4K (docs.kie.ai)
    // NOTE: 2K, 4K — composite identifiers "gpt-image-2-5-flare-i2i:2K" and "gpt-image-2-5-flare-i2i:4K"
    inputType: "image-to-image",
    imageParam: "input_urls",  // Array, max 16
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  "gpt-image-2-5-sunburst": {
    model: "gpt-image-2-5-sunburst-text-to-image",
    credits: 6,
    cost: 0.03,  // 1K. KIE: 6 cr @1K / 10 cr @2K / 16 cr @4K (docs.kie.ai)
    // NOTE: 2K, 4K — composite identifiers "gpt-image-2-5-sunburst:2K" and "gpt-image-2-5-sunburst:4K"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },
  "gpt-image-2-5-sunburst-i2i": {
    model: "gpt-image-2-5-sunburst-image-to-image",
    credits: 6,
    cost: 0.03,  // 1K. KIE: 6 cr @1K / 10 cr @2K / 16 cr @4K (docs.kie.ai)
    // NOTE: 2K, 4K — composite identifiers "gpt-image-2-5-sunburst-i2i:2K" and "gpt-image-2-5-sunburst-i2i:4K"
    inputType: "image-to-image",
    imageParam: "input_urls",  // Array, max 16
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // GPT Image 2.6 — Flare (fast) and Sunburst (precision), billed by tokens, and
  // Economy, flat per image at 1K with no quality, size or moderation input.
  // `moderation` (auto, low) is a content-filter setting; nothing is sent, so
  // KIE's default of low applies. Quality low, medium, high (default medium).
  // Prices were measured on 2026-11-09 against real runs.
  // See: docs.kie.ai/market/gpt/gpt-image-2-6-{flare,sunburst,economy}-{text,image}-to-image.md
  // `inputFields` is what this release sends of each schema, by output format
  // (`inputFieldsByFormat`). Flare's and Sunburst's edits take an inpainting
  // mask (`maskFormat`, `maskEditRedrawsOutside`); Economy's takes none. The edit ids' 16:9 default is not
  // what /v1/image-to-image sends with no ratio named (see the GPT Image 2.5
  // note above). KIE's own `auto` renders 2.6 square whatever the photo, so
  // "auto" with a photo reaches this provider already resolved to the ratio
  // nearest it (`autoAspectFromSourceImage` on the catalog entries).
  "gpt-image-2-6-flare": {
    model: "gpt-image-2-6/flare-text-to-image",
    inputFields: GPT_IMAGE_2_6_FIELDS,
    inputFieldsByFormat: GPT_IMAGE_2_6_FORMAT_FIELDS,
    safetyLevers: [MODERATION_LEVER],
    credits: 7.82,
    cost: 0.0391,  // medium 1K, 1:1. KIE bills by tokens; the job records the real figure
    costFromTaskRecord: true,
    extraParams: { aspect_ratio: "16:9", resolution: "1K", quality: "medium" },
  },
  "gpt-image-2-6-flare-i2i": {
    model: "gpt-image-2-6/flare-image-to-image",
    inputFields: GPT_IMAGE_2_6_FIELDS_I2I,
    inputFieldsByFormat: GPT_IMAGE_2_6_FORMAT_FIELDS_I2I,
    maxInputImages: requestImageLimit("gpt-image-2-6-flare-i2i"),
    maxInputImageSide: GPT_IMAGE_2_6_MAX_INPUT_SIDE,
    safetyLevers: [MODERATION_LEVER],
    credits: 7.82,
    cost: 0.0391,  // medium 1K, 1:1. KIE bills by tokens; the job records the real figure
    costFromTaskRecord: true,
    inputType: "image-to-image",
    imageParam: "input_urls",  // Array, max 16
    // A live masked run (2026-11-11): an opaque mask is refused; a transparent
    // area is where it changes, and outside it the picture is redrawn closely.
    maskFormat: "alpha-transparent-edits",
    maskEditRedrawsOutside: true,
    extraParams: { aspect_ratio: "16:9", resolution: "1K", quality: "medium" },
  },
  "gpt-image-2-6-sunburst": {
    model: "gpt-image-2-6/sunburst-text-to-image",
    inputFields: GPT_IMAGE_2_6_FIELDS,
    inputFieldsByFormat: GPT_IMAGE_2_6_FORMAT_FIELDS,
    safetyLevers: [MODERATION_LEVER],
    credits: 7.82,
    cost: 0.0391,  // medium 1K, 1:1. KIE bills by tokens; the job records the real figure
    costFromTaskRecord: true,
    extraParams: { aspect_ratio: "16:9", resolution: "1K", quality: "medium" },
  },
  "gpt-image-2-6-sunburst-i2i": {
    model: "gpt-image-2-6/sunburst-image-to-image",
    inputFields: GPT_IMAGE_2_6_FIELDS_I2I,
    inputFieldsByFormat: GPT_IMAGE_2_6_FORMAT_FIELDS_I2I,
    maxInputImages: requestImageLimit("gpt-image-2-6-sunburst-i2i"),
    maxInputImageSide: GPT_IMAGE_2_6_MAX_INPUT_SIDE,
    safetyLevers: [MODERATION_LEVER],
    credits: 7.82,
    cost: 0.0391,  // medium 1K, 1:1. KIE bills by tokens; the job records the real figure
    costFromTaskRecord: true,
    inputType: "image-to-image",
    imageParam: "input_urls",  // Array, max 16
    maskFormat: "alpha-transparent-edits",
    maskEditRedrawsOutside: true,
    extraParams: { aspect_ratio: "16:9", resolution: "1K", quality: "medium" },
  },
  "gpt-image-2-6-economy": {
    model: "gpt-image-2-6/economy-text-to-image",
    inputFields: GPT_IMAGE_2_6_ECONOMY_FIELDS,
    // A GIF: never run yet. Check its schema, its output and what it costs on a
    // real run before Economy is switched back on (it is off since migration 611).
    inputFieldsByFormat: GPT_IMAGE_2_6_ECONOMY_FORMAT_FIELDS,
    gifFrameCountAsString: true,
    credits: 5,
    cost: 0.025,  // flat, 1K
    costFromTaskRecord: true,
    extraParams: { aspect_ratio: "16:9" },
  },
  "gpt-image-2-6-economy-i2i": {
    model: "gpt-image-2-6/economy-image-to-image",
    inputFields: GPT_IMAGE_2_6_ECONOMY_FIELDS_I2I,
    inputFieldsByFormat: GPT_IMAGE_2_6_ECONOMY_FORMAT_FIELDS_I2I,
    credits: 5,
    cost: 0.025,  // flat, 1K
    costFromTaskRecord: true,
    inputType: "image-to-image",
    imageParam: "input_urls",  // Array, max 16
    extraParams: { aspect_ratio: "16:9" },
  },

  // Google Imagen4 family
  // See: docs.kie.ai/market/google/imagen4.md
  // The three tiers do NOT share a seed type, so declare it per SKU, never by
  // family: imagen4 and imagen4-ultra take a string, imagen4-fast an integer.
  "imagen4": {
    model: "google/imagen4",
    credits: 8,
    cost: 0.04,
    // docs.kie.ai/market/google/imagen4.md (fetched 2026-10-04): seed is
    // `type: string, maxLength: 500` — a number fails "seed must be a string".
    seedType: "string",
    extraParams: { aspect_ratio: "16:9" },
  },
  "imagen4-fast": {
    model: "google/imagen4-fast",
    credits: 4,
    cost: 0.02,
    // docs.kie.ai/market/google/imagen4-fast.md (fetched 2026-10-04): seed is
    // `type: integer`, unlike its siblings — so no seedType here.
    extraParams: { aspect_ratio: "16:9" },
  },
  "imagen4-ultra": {
    model: "google/imagen4-ultra",
    credits: 12,
    cost: 0.06,
    // docs.kie.ai/market/google/imagen4-ultra.md (fetched 2026-10-04): seed is
    // `type: string, maxLength: 500` — a number fails "seed must be a string".
    seedType: "string",
    extraParams: { aspect_ratio: "16:9" },
  },

  // Ideogram family
  // NOTE: ideogram/character (v2) removed — unreliable, requires reference_image_urls.
  // Use ideogram-v3 for text-to-image instead.
  // NOTE: Ideogram uses `image_size` with named values (square, square_hd, portrait_4_3, etc.)
  "ideogram-edit": {
    model: "ideogram/character-edit",
    credits: 18,
    cost: 0.09,  // (BALANCED default)
    inputType: "image-to-image",
    imageParam: "image_url",  // Single URL string + mask_url required
    // Ideogram reads a mask black = edit, white = keep: the reverse of ours.
    // Production 2026-10-19: a white-painted mask repainted everything BUT the
    // painted area, while the same mask on flux-fill changed only that area.
    maskEditColor: "black",
    extraParams: { style: "AUTO", rendering_speed: "BALANCED" },
  },
  "ideogram-remix": {
    model: "ideogram/character-remix",
    credits: 18,
    cost: 0.09,  // (BALANCED default)
    inputType: "image-to-image",
    imageParam: "image_url",  // Single URL string
    extraParams: { image_size: "landscape_16_9", style: "AUTO", rendering_speed: "BALANCED", strength: 0.8 },
  },
  // `ideogram-reframe` (`ideogram/v3-reframe`) was retired 2026-09-15: KIE no
  // longer documents the model and every task fails upstream with
  // "[500] internal error" — verified with the minimal documented payload
  // (#1331). Re-add here + the Provider Enum Sync table if it returns.
  // Ideogram V3 Base (text-to-image, no character consistency)
  // See: docs.kie.ai/market/ideogram/v3-text-to-image.md
  "ideogram-v3": {
    model: "ideogram/v3-text-to-image",
    credits: 7,
    cost: 0.035,  // (BALANCED default)
    // NOTE: TURBO = 3.5 credits, QUALITY = 10 credits
    // Handled via composite identifiers "ideogram-v3:TURBO", "ideogram-v3:QUALITY"
    extraParams: { image_size: "landscape_16_9", style_type: "AUTO", rendering_speed: "BALANCED" },
  },

  // Qwen family
  // See: docs.kie.ai/market/qwen/text-to-image.md
  // NOTE: Qwen uses `image_size` with named values (square, square_hd, portrait_4_3, etc.)
  "qwen": {
    model: "qwen/text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER, confirmedByRun(ENABLE_SAFETY_CHECKER_LEVER)],
    credits: 4,
    cost: 0.02,
    extraParams: { image_size: "landscape_16_9", output_format: "png" },
  },
  "qwen-i2i": {
    model: "qwen/image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER, ENABLE_SAFETY_CHECKER_LEVER],
    credits: 4,
    cost: 0.02,
    inputType: "image-to-image",
    imageParam: "image_url",  // Single URL string
    extraParams: { output_format: "png", strength: 0.8 },
  },
  "qwen-edit": {
    model: "qwen/image-edit",
    safetyLevers: [NSFW_CHECKER_LEVER, ENABLE_SAFETY_CHECKER_LEVER],
    credits: 5,
    cost: 0.025,
    inputType: "image-to-image",
    imageParam: "image_url",  // Single URL string
    extraParams: { image_size: "landscape_4_3", output_format: "png" },
  },

  // Seedream family (Bytedance)
  // See: docs.kie.ai/market/seedream/4.5-text-to-image.md
  "seedream": {
    model: "seedream/4.5-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 6.5,
    cost: 0.032,
    extraParams: { aspect_ratio: "16:9", quality: "basic" },
  },
  "seedream-edit": {
    model: "seedream/4.5-edit",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 6.5,
    cost: 0.032,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array of URLs
    extraParams: { aspect_ratio: "16:9", quality: "basic" },
  },
  // Seedream 5 Lite (latest Bytedance model)
  // See: docs.kie.ai/market/seedream/5-lite-text-to-image.md
  "seedream-5-lite": {
    model: "seedream/5-lite-text-to-image",
    safetyLevers: [confirmedByRun(NSFW_CHECKER_LEVER)],
    credits: 5.5,
    cost: 0.0275,
    // NOTE: High quality (4K) may cost more — handled via composite identifier "seedream-5-lite:high"
    extraParams: { aspect_ratio: "16:9", quality: "basic" },
  },
  "seedream-5-lite-i2i": {
    model: "seedream/5-lite-image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 5.5,
    cost: 0.0275,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array of URLs (like seedream-edit)
    extraParams: { aspect_ratio: "16:9", quality: "basic" },
  },
  // Seedream 5 Pro (flagship Bytedance model). Quality basic = 1K, high = 2K
  // (list price doubles at high — 14 KIE credits — handled via composite
  // identifier "seedream-5-pro:high"). I2I adds 0.5 KIE credits per input
  // image (absorbed in the flat tier price, same as the rest of the family).
  // See: docs.kie.ai/market/seedream/5-pro-text-to-image.md
  "seedream-5-pro": {
    model: "seedream/5-pro-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 7,
    cost: 0.035,
    extraParams: { aspect_ratio: "16:9", quality: "basic" },
  },
  "seedream-5-pro-i2i": {
    model: "seedream/5-pro-image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 7,
    cost: 0.035,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array of URLs (like seedream-edit)
    extraParams: { aspect_ratio: "16:9", quality: "basic" },
  },
  // Seedream 5 Flash (fast, low-cost Bytedance model). Unlike the rest of the
  // family it has NO `quality` input: the lever is `size` (1K / 1.5K / 2K,
  // default 1K), carried as our `resolution` and renamed on the wire by
  // `resolutionParam` (image.ts). `aspect_ratio` is REQUIRED; the doc says to
  // set `output_format` (png | jpeg) explicitly. 3.24 KIE credits per image,
  // the same at 1K and 2K — flat, no composite identifiers. I2I takes up to
  // 10 `image_urls` (jpeg/png/webp, 30 MB each).
  // See: docs.kie.ai/market/seedream/5-flash-text-to-image.md
  //      docs.kie.ai/market/seedream/5-flash-image-to-image.md
  "seedream-5-flash": {
    model: "seedream/5-flash-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 3.24,
    cost: 0.0162,
    resolutionParam: "size",
    extraParams: { aspect_ratio: "16:9", resolution: "1K", output_format: "png" },
  },
  "seedream-5-flash-i2i": {
    model: "seedream/5-flash-image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 3.24,
    cost: 0.0162,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array of URLs, max 10
    resolutionParam: "size",
    extraParams: { aspect_ratio: "16:9", resolution: "1K", output_format: "png" },
  },
  // Seedream 5.5 — a different model from 5 Lite, Pro and Flash. Like Flash its
  // size lever is KIE's `size` (1K / 1.5K / 2K / 3K, KIE default 2K), carried as
  // our `resolution` and renamed by `resolutionParam`. 3K (decided 2026-12-19)
  // runs here only (`routeExcludedResolutions`), and the edit refuses "auto" or
  // no ratio at 3K. Billed per image by size plus
  // a fixed amount for each input image of an edit (SEEDREAM_5_5_KIE_HUNDREDTHS
  // above; `kieImageCostUsd` records it). The text-to-image `aspect_ratio` is
  // REQUIRED and has no `auto`, so its default is a real ratio; the edit's own
  // default is `auto`. `output_format` is `png` (KIE's default, sent as
  // nothing) or `jpeg`; `background` is `auto`, `opaque` or `transparent` (PNG
  // only: the catalog moves it to `auto` with JPEG). Prompts 5–5000 characters
  // (the minimum is refused before a run is reserved). The edit takes 1–10
  // `image_urls` (JPEG, PNG, WebP, ≤10 MB each): `maxInputImages` keeps a
  // request at 10, the most its price counts. Neither schema has a seed.
  // `nsfw_checker` (default false) is not sent, as on the other Seedream
  // models; an admin's Provider Safety setting adds it at the client.
  // The body is an explicit field list (SEEDREAM_5_5_FORMAT_FIELDS), by format.
  // See: docs.kie.ai/market/seedream/5-5-text-to-image.md
  //      docs.kie.ai/market/seedream/5-5-image-to-image.md
  "seedream-5-5": {
    model: "seedream/5-5-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    inputFields: SEEDREAM_5_5_FIELDS,
    inputFieldsByFormat: SEEDREAM_5_5_FORMAT_FIELDS,
    credits: SEEDREAM_5_5_KIE_HUNDREDTHS["2K"] / 100,
    cost: (SEEDREAM_5_5_KIE_HUNDREDTHS["2K"] / 100) * KIE_CREDIT_USD,  // 2K default; kieImageCostUsd records the size sent
    resolutionParam: "size",
    routeExcludedResolutions: SEEDREAM_5_5_ROUTE_EXCLUDED_RESOLUTIONS,
    extraParams: { aspect_ratio: "16:9", resolution: SEEDREAM_5_5_DEFAULT_RESOLUTION },
  },
  "seedream-5-5-i2i": {
    model: "seedream/5-5-image-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    inputFields: SEEDREAM_5_5_FIELDS_I2I,
    inputFieldsByFormat: SEEDREAM_5_5_FORMAT_FIELDS_I2I,
    credits: (SEEDREAM_5_5_KIE_HUNDREDTHS["2K"] + SEEDREAM_5_5_INPUT_IMAGE_KIE_HUNDREDTHS) / 100,
    cost: ((SEEDREAM_5_5_KIE_HUNDREDTHS["2K"] + SEEDREAM_5_5_INPUT_IMAGE_KIE_HUNDREDTHS) / 100) * KIE_CREDIT_USD,  // 2K, one input image
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array of URLs, 1–10
    maxInputImages: requestImageLimit("seedream-5-5-i2i"),
    resolutionParam: "size",
    routeExcludedResolutions: SEEDREAM_5_5_ROUTE_EXCLUDED_RESOLUTIONS,
    // "auto" is KIE's default here, and refused at 3K: a 3K edit still "auto"
    // at the send goes as its first image's nearest ratio (native-auto-aspect.ts).
    extraParams: { aspect_ratio: "auto", resolution: SEEDREAM_5_5_DEFAULT_RESOLUTION },
  },

  // MiniMax H3 Image (NOT the H3 video model `minimax-h3`). The text-to-image
  // endpoint takes no image: with references the provider moves the run to the
  // edit id (GPT_IMAGE_T2I_TO_I2I, image-edit-sibling.ts). An edit takes 1 to 16
  // `image_urls` (each up to 20 MB and 64 MP), named <Picture 1>, <Picture 2>,
  // ... in `image_urls` order. Ratios auto, 1:1, 5:4, 4:3, 3:2, 16:9, 21:9, 4:5,
  // 3:4, 2:3, 9:16 at every size; `resolution` 1K / 2K (KIE's default) / 4K;
  // `seed` an integer 0 to 2147483647; `output_format` png (default) or jpeg.
  // No content-filter field in either schema. Priced per picture by size and
  // per reference image (MINIMAX_H3_IMAGE_KIE_HUNDREDTHS above). `credits` /
  // `cost` state the 2K figure (an edit's with one reference); the job records
  // the size and the references sent (image-cost.ts).
  // See: docs.kie.ai/market/minimax-h3/text-to-image.md (fetched 2026-11-11)
  //      docs.kie.ai/market/minimax-h3/image-edit.md (fetched 2026-11-11)
  "minimax-h3-image": {
    model: "minimax-h3/text-to-image",
    seedRange: MINIMAX_H3_IMAGE_SEED_RANGE,
    inputFields: MINIMAX_H3_IMAGE_FIELDS,
    inputFieldsByFormat: MINIMAX_H3_IMAGE_FORMAT_FIELDS,
    credits: 1.8,
    cost: 0.009,
    extraParams: { aspect_ratio: "16:9", resolution: "2K" },
  },
  "minimax-h3-image-i2i": {
    model: "minimax-h3/image-edit",
    seedRange: MINIMAX_H3_IMAGE_SEED_RANGE,
    inputFields: MINIMAX_H3_IMAGE_FIELDS_I2I,
    inputFieldsByFormat: MINIMAX_H3_IMAGE_FORMAT_FIELDS_I2I,
    maxInputImages: requestImageLimit("minimax-h3-image-i2i"),
    credits: 2.3,
    cost: 0.0115,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array, 1 to 16
    extraParams: { aspect_ratio: "16:9", resolution: "2K" },
  },

  // Kling Image 4.0 — ONE KIE endpoint (`kling-4-0/image`) for both ids: no
  // `image_urls` is text to image, images make it image to image. The body is
  // built whole by `buildKlingImage4Request` (kling-image-4.ts), an explicit
  // allow-list (the schema is `additionalProperties: false`): `prompt` (max
  // 20,000), `image_urls` and `elements` (named subjects of 2 to 4 views; the
  // two together at most 10), `mode` (`default` | `series`), `count`,
  // `resolution` (lowercase `2k` | `4k` | `8k`, no 1K) and `aspect_ratio`
  // (auto + 8). No seed, no output format, no negative prompt, and no
  // content-filter field, so no `safetyLevers`. Inputs are jpg/jpeg/png up to
  // 20 MB each (`acceptedImageFormats`; `ensureImageForProvider` converts
  // anything else and keeps each file under 10 MB). KIE returns PNG at 2K/4K
  // and JPEG at 8K. Billed by what the task used (`costFromTaskRecord`; the
  // listed figure is KLING_IMAGE_4_KIE_HUNDREDTHS above).
  // See: docs.kie.ai/market/kling-4-0/image (fetched 2026-11-22)
  "kling-image-4": {
    model: "kling-4-0/image",
    credits: KLING_IMAGE_4_KIE_HUNDREDTHS[KLING_IMAGE_4_DEFAULT_RESOLUTION] / 100,
    cost: (KLING_IMAGE_4_KIE_HUNDREDTHS[KLING_IMAGE_4_DEFAULT_RESOLUTION] / 100) * KIE_CREDIT_USD,  // 2K, one image; kieImageCostUsd records what was sent
    costFromTaskRecord: true,
    acceptedImageFormats: ["jpeg", "png"],
    imageParam: "image_urls",
    maxInputImages: requestImageLimit("kling-image-4-i2i"),
    extraParams: { resolution: KLING_IMAGE_4_DEFAULT_RESOLUTION },
  },
  "kling-image-4-i2i": {
    model: "kling-4-0/image",
    credits: (KLING_IMAGE_4_KIE_HUNDREDTHS[KLING_IMAGE_4_DEFAULT_RESOLUTION] + KLING_IMAGE_4_INPUT_ITEM_KIE_HUNDREDTHS) / 100,
    cost: ((KLING_IMAGE_4_KIE_HUNDREDTHS[KLING_IMAGE_4_DEFAULT_RESOLUTION] + KLING_IMAGE_4_INPUT_ITEM_KIE_HUNDREDTHS) / 100) * KIE_CREDIT_USD,  // 2K, one input item
    costFromTaskRecord: true,
    acceptedImageFormats: ["jpeg", "png"],
    inputType: "image-to-image",
    imageParam: "image_urls",
    maxInputImages: requestImageLimit("kling-image-4-i2i"),
    extraParams: { resolution: KLING_IMAGE_4_DEFAULT_RESOLUTION },
  },

  // FLUX 3 Klein, the light FLUX 3 model (NOT FLUX 2 Klein, `flux-2-klein`,
  // which runs on Replicate). The text-to-image endpoint takes no image: with
  // references the provider moves the run to the edit id (GPT_IMAGE_T2I_TO_I2I,
  // image-edit-sibling.ts). Ratios 1:1 (text to image's default), 4:3, 3:4,
  // 3:2, 2:3, 16:9, 9:16, 21:9, 9:21, and on the edit `auto` too (its default:
  // the first image's shape); `resolution` 1K (KIE's default) / 2K / 4K; `seed`
  // an integer 0 to 2147483647. The edit takes 1 to 10 `image_urls` (JPEG, PNG,
  // WebP, up to 30 MB each). `nsfw_checker` (default false) is declared as
  // NSFW_CHECKER_LEVER and not sent. `output_format` png (default, sent as
  // nothing) or jpeg. Priced per picture by size alone, the same on both
  // endpoints and formats (FLUX_3_KLEIN_KIE_HUNDREDTHS above); `credits` /
  // `cost` state the 1K figure, and the job records the size sent (image-cost.ts).
  // The body is an explicit field list, by format (FLUX_3_KLEIN_FORMAT_FIELDS).
  // See: docs.kie.ai/market/flux3/klein-text-to-image.md (fetched 2026-11-12)
  //      docs.kie.ai/market/flux3/klein-edit-image.md (fetched 2026-11-12)
  "flux-3-klein": {
    model: "flux-3/klein-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    seedRange: FLUX_3_KLEIN_SEED_RANGE,
    inputFields: FLUX_3_KLEIN_FIELDS,
    inputFieldsByFormat: FLUX_3_KLEIN_FORMAT_FIELDS,
    credits: FLUX_3_KLEIN_KIE_HUNDREDTHS["1K"] / 100,
    cost: (FLUX_3_KLEIN_KIE_HUNDREDTHS["1K"] / 100) * KIE_CREDIT_USD,
    extraParams: { aspect_ratio: "1:1", resolution: FLUX_3_KLEIN_DEFAULT_RESOLUTION },
  },
  "flux-3-klein-i2i": {
    model: "flux-3/klein-edit-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    seedRange: FLUX_3_KLEIN_SEED_RANGE,
    inputFields: FLUX_3_KLEIN_FIELDS_I2I,
    inputFieldsByFormat: FLUX_3_KLEIN_FORMAT_FIELDS_I2I,
    maxInputImages: requestImageLimit("flux-3-klein-i2i"),
    credits: FLUX_3_KLEIN_KIE_HUNDREDTHS["1K"] / 100,
    cost: (FLUX_3_KLEIN_KIE_HUNDREDTHS["1K"] / 100) * KIE_CREDIT_USD,
    inputType: "image-to-image",
    imageParam: "image_urls",  // Array of URLs, 1 to 10
    extraParams: { aspect_ratio: "auto", resolution: FLUX_3_KLEIN_DEFAULT_RESOLUTION },
  },

  // Ideogram 4.6 Dev (NOT Ideogram V3 or the character models above, which
  // stay as they are). The text-to-image endpoint takes no image: with images
  // the provider moves the run to the edit id (GPT_IMAGE_T2I_TO_I2I,
  // image-edit-sibling.ts). `image_size` is a pixel size (each side 256 to
  // 4096, a multiple of 32, at most 6:1) or, on the edit, `auto`: the source
  // image's own size, the one setting that keeps what was not asked to change.
  // The body is built by ideogram-4-6-dev.ts from the ratio and size the run
  // was priced at, so `extraParams` names none. `seed` an integer 0 to
  // 2147483647. The edit takes one `image_url` and 0 to 4
  // `reference_image_urls` (JPEG, PNG, WebP, up to 30 MB each, at most 6:1).
  // Text to image's `enable_prompt_expansion` (KIE's default: on) is sent only
  // when the run chose. KIE refuses its content-filter switch on this model,
  // so no `safetyLevers` is declared and none is sent. Priced per picture by
  // its pixels (IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS above); `credits` / `cost`
  // state the 2K figure, and the job records the size sent (image-cost.ts).
  // See: docs.kie.ai/market/ideogram/v4-6-dev-text-to-image.md (read 2026-12-27)
  //      docs.kie.ai/market/ideogram/v4-6-dev-edit.md (read 2026-12-27)
  "ideogram-4-6-dev": {
    model: "ideogram/v4-6-dev-text-to-image",
    seedRange: IDEOGRAM_4_6_DEV_SEED_RANGE,
    inputFields: IDEOGRAM_4_6_DEV_FIELDS,
    credits: IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS["2K"] / 100,
    cost: (IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS["2K"] / 100) * KIE_CREDIT_USD,
  },
  "ideogram-4-6-dev-i2i": {
    model: "ideogram/v4-6-dev-edit",
    seedRange: IDEOGRAM_4_6_DEV_SEED_RANGE,
    inputFields: IDEOGRAM_4_6_DEV_FIELDS_I2I,
    credits: IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS["2K"] / 100,
    cost: (IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS["2K"] / 100) * KIE_CREDIT_USD,
    inputType: "image-to-image",
    imageParam: "image_url",  // The image edited; references go in `reference_image_urls`
    acceptedImageFormats: ["jpeg", "png", "webp"],
    maxInputImageBytes: 30 * 1024 * 1024,
  },
  // Flux-2 Flex text-to-image (we already have Flex I2I but were missing T2I)
  // See: docs.kie.ai/market/flux2/flex-text-to-image.md
  "flux-flex": {
    model: "flux-2/flex-text-to-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 14,
    cost: 0.07,  // (1K default)
    // NOTE: 2K resolution costs — handled via composite identifier "flux-flex:2K"
    extraParams: { aspect_ratio: "16:9", resolution: "1K" },
  },

  // Z-Image
  // See: docs.kie.ai/market/z-image/z-image.md
  "z-image": {
    model: "z-image",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 0.8,
    cost: 0.004,
    extraParams: { aspect_ratio: "16:9" },
  },

  // Recraft utilities
  "recraft-remove-bg": {
    model: "recraft/remove-background",
    credits: 1,
    cost: 0.005,
    inputType: "image-to-image",
  },
  "recraft-upscale": {
    model: "recraft/crisp-upscale",
    credits: 0.5,
    cost: 0.0025,
    inputType: "image-to-image",
    // "Accepted types: image/jpeg, image/png, image/webp. Max size: 10.0MB"
    // — docs.kie.ai/market/recraft/crisp-upscale.md (fetched 2026-09-02).
    // Handed anything else — an AVIF or HEIC photo (both reported by sharp as
    // "heif"), or any other non-accepted upload — this SKU answers "image file
    // type not supported" (app-reports §11.3, P5).
    acceptedImageFormats: ["jpeg", "png", "webp"],
  },

  // Nano Banana 3 Upscale — one PNG or JPEG (`image_url`, up to 50 MB) to a
  // target `resolution` of 2K, 4K or 8K by pixel area, its composition and
  // aspect ratio kept. No prompt. The Upscale Image node's `targetResolution`
  // is sent as its `resolution`, 2K by default (`nanoBanana3UpscaleResolution`).
  // Its `output_format` is not sent: the provider's `auto` writes a JPEG
  // (decided 2026-12-19). 6 / 9 / 18 KIE credits at 2K / 4K / 8K
  // (NANO_BANANA_KIE_CREDITS); no content-filter parameter.
  // See: docs.kie.ai/market/google/nano-banana-3-upscale.md (fetched 2026-12-19)
  "nano-banana-3-upscale": {
    model: "nano-banana-3-upscale",
    credits: 6,
    cost: 6 * KIE_CREDIT_USD,  // (2K default)
    inputType: "image-to-image",
    imageParam: "image_url",
    inputFields: ["image_url", "resolution"],
    // docs.kie.ai/market/google/nano-banana-3-upscale (fetched 2026-12-21):
    // "Accepted types: PNG, JPEG; max 50 MB" — anything else is re-encoded
    // first; "Each side 16 to 16,384 px; total pixels at most 8192×8192;
    // aspect ratio between 1:8 and 8:1" — a picture outside them is refused
    // before it is sent (decided 2026-12-19).
    acceptedImageFormats: ["jpeg", "png"],
    maxInputImageBytes: 50 * 1024 * 1024,
    inputImageLimits: { minSide: 16, maxSide: 16_384, maxPixels: 8192 * 8192, minAspectRatio: 1 / 8, maxAspectRatio: 8 },
    extraParams: { resolution: "2K" },
  },

  // Topaz image upscale — RETIRED from routing 2026-10-25 (runs on Replicate:
  // providers/replicate/topaz.ts). Kept for the admin credit audit of past
  // KIE bills only; KIE_RETIRED_MODEL_KEYS (index.ts) keeps it out of the chain.
  // See: docs.kie.ai/market/topaz/image-upscale.md
  "topaz-image-upscale": {
    model: "topaz/image-upscale",
    credits: 10,
    cost: 0.05,  // (2K default)
    // NOTE: 4K, 8K = — handled via composite identifiers
    inputType: "image-to-image",
    imageParam: "image_url",  // Single URL string
    // "Accepted types: image/jpeg, image/png, image/webp. Max size: 10.0MB"
    // — docs.kie.ai/market/topaz/image-upscale.md (fetched 2026-09-02).
    // Handed anything else — an AVIF or HEIC photo (both reported by sharp as
    // "heif"), or any other non-accepted upload — this SKU answers "image_url
    // file type not supported" (app-reports §11.3, P5).
    acceptedImageFormats: ["jpeg", "png", "webp"],
    extraParams: { upscale_factor: "2" },
  },

  // `grok-upscale` (KIE `grok-imagine/upscale`) was retired 2026-10-29: that
  // endpoint upscales a Grok VIDEO task — its task_id "must be a successful
  // grok-imagine/text-to-video or image-to-video task" (docs.kie.ai/market/
  // grok-imagine/upscale.md, read 2026-10-29) — and KIE lists no Grok image
  // upscale, so every run with an image task's id was refused at createTask
  // (422 "record result error"). A Grok video upscale would be a video-upscale
  // provider with that config, not an image edit.

  // Flux Kontext (special endpoint: /api/v1/flux/kontext/generate)
  // See: docs.kie.ai/flux-kontext-api/generate-or-edit-image.md
  // Uses inputImage param for I2I editing mode, pure T2I without it
  "flux-kontext": {
    model: "flux-kontext-pro",
    safetyLevers: [{ kind: "scale", param: "safetyTolerance", min: 0, max: 6, strictest: 0, shipped: null, providerDefault: 2 }],
    credits: 5,
    cost: 0.025,
    extraParams: { aspectRatio: "16:9", outputFormat: "jpeg" },
  },
  "flux-kontext-max": {
    model: "flux-kontext-max",
    safetyLevers: [{ kind: "scale", param: "safetyTolerance", min: 0, max: 6, strictest: 0, shipped: null, providerDefault: 2, wireUnconfirmed: true }],
    credits: 10,
    cost: 0.05,
    extraParams: { aspectRatio: "16:9", outputFormat: "jpeg" },
  },
}

// =============================================================================
// VIDEO GENERATION MODELS (Image-to-Video)
// Verified against docs.kie.ai - 2024
//
// The Seedance entries' `cost` (2.0, 2.0 Fast, 2.0 Mini, 2.5, 2.5 Flash, in
// both maps) is a floor, not a run's cost: two seconds at 720p with no
// reference video, and on 2.0 Fast and 2.0 Mini, whose shortest 480p clip costs
// less than that, a round figure below the cheapest run
// (ee/billing/__tests__/seedance-2-pricing.test.ts). These models bill per
// second; the charge is the per-second composite (credits.ts), never this
// figure. It is only the provider cost an adapter reports when the task record
// names no credits, and:
//  - Seedance 2.5 and 2.5 Flash: the worker replaces it with the figure for the
//    seconds it measured (`withMeasuredRenderCost`, video-ai.ts), and the row's
//    display cost follows (lib/job-cost-columns.ts). An unmeasured run keeps it.
//  - Seedance 2.0 / Fast / Mini have no cost helper yet: their runs record it.
// It stays a floor on purpose. The cost-shortfall check (ee/billing/
// cost-shortfall.ts) reads `provider_cost` against the charge and pauses a
// model after repeated losses, so a fallback above what a short or 480p run
// costs would read those runs as losses. Raising it waits on a per-second cost
// helper for each model, as 2.5 has.
// =============================================================================
export const KIE_VIDEO_MODELS: Record<string, KieModelConfig> = {
  // Hailuo/MiniMax - VERIFIED: docs.kie.ai/market/hailuo/02-image-to-video-pro
  // Uses single image_url, NOT array!
  "minimax": {
    model: "hailuo/02-image-to-video-pro",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 57,
    cost: 0.285,  // (6s, 1080p)
    imageParam: "image_url",  // single URL (NOT array!)
    extraParams: { prompt_optimizer: false },
    allowedDurations: [5],  // the length its request names; the clip it renders is 6 s
    supportsEndFrame: true,
    endFrameParam: "end_image_url",  // Optional end frame parameter
  },

  // VEO 3.1 Lite - Uses SPECIAL API endpoint: /api/v1/veo/generate (client.ts::runVeoTask).
  // Duration: 4 / 6 / 8 seconds (KIE 2026-05-26 — pricing flat per generation across durations).
  // `veo3` (KIE `veo3`, VEO 3.1 Quality) and `veo3.1` (KIE `veo3_fast`, VEO 3.1
  // Fast) were retired by KIE on 2026-12-09 ("no longer available ... please
  // use veo3_lite"). A stored "veo3" / "veo3.1" runs as veo3_lite
  // (RETIRED_VIDEO_PROVIDERS in @nodaro/shared).
  "veo3_lite": {
    model: "veo3_lite",  // VEO 3.1 Lite — cheapest tier; KIE pricing @ 720p, 35 cr / @ 1080p
    credits: 30,
    cost: 0.15,  // VEO 3.1 Lite @ 720p (1080p costs 35 cr / — composite identifier "veo3_lite:1080p")
    imageParam: "imageUrls",
    extraParams: { generationType: "FIRST_AND_LAST_FRAMES_2_VIDEO" },
    allowedDurations: [4, 6, 8],
    supportsEndFrame: true,  // Pass 2 images in imageUrls array for start+end frame (no separate endFrameParam)
  },

  // Kling family - VERIFIED: docs.kie.ai/market/kling/image-to-video
  "kling": {
    model: "kling-2.6/image-to-video",
    credits: 63,
    cost: 0.315,  // (5s, no audio default) — a run's own length and sound: kling-cost.ts
    imageParam: "image_urls",  // array format (maxItems: 1, no end frame support)
    extraParams: { sound: false, duration: "5" },
    allowedDurations: [5, 10],  // Kling supports 5 or 10 second videos
    supportsEndFrame: false,  // Kling 2.6 only accepts 1 image (no end frame)
  },
  // VERIFIED: docs.kie.ai/market/kling/v2-5-turbo-image-to-video-pro
  "kling-turbo": {
    model: "kling/v2-5-turbo-image-to-video-pro",
    credits: 63,
    cost: 0.315,  // (5s default) — a run's own length: kling-cost.ts
    imageParam: "image_url",  // single URL for start frame
    extraParams: { duration: "5", cfg_scale: 0.5 },
    allowedDurations: [5, 10],  // Kling Turbo supports 5 or 10 second videos
    supportsEndFrame: true,
    endFrameParam: "tail_image_url",  // End frame parameter
  },

  // Kling 3.0 - uses unified createTask/getTaskDetail (NOT recordInfo)
  // Per-second pricing: 20-40 cr/sec depending on audio + resolution
  // 720P no audio: 20/sec, 720P+audio: 30/sec, 1080P no audio: 27/sec, 1080P+audio: 40/sec
  "kling-3.0": {
    model: "kling-3.0/video",
    credits: 200,
    cost: 1.00,  // 40 cr/sec * 5s default (1080P, audio on)
    imageParam: "image_urls",
    extraParams: { sound: true, duration: "5", mode: "pro", multi_shots: false },
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    supportsEndFrame: true,
  },

  // Grok - VERIFIED: docs.kie.ai/market/grok-imagine/image-to-video
  // That page lists `resolution` among the accepted input params (and
  // MODEL_CATALOG["grok-i2v"].resolutions exposes it as a user lever), hence
  // acceptsResolution. The runner always names the size it is priced at
  // (grokImagineResolution): 480p, KIE's own default, when the run names none.
  "grok-i2v": {
    model: "grok-imagine/image-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 14.4,
    cost: 0.072,  // the default render: 6s 480p (grok-imagine-cost.ts has the rates)
    imageParam: "image_urls",  // array format
    maxRefImages: 7,           // up to 7 images total (primary + refs)
    acceptsResolution: true,
    extraParams: { mode: "normal", duration: "6" },
    allowedDurations: [6, 10],  // Grok supports 6 or 10 second videos
    supportsEndFrame: false,
  },

  // Grok Imagine Video 1.5 — VERIFIED: docs.kie.ai/market/grok-imagine/1-5-preview
  // (schema read 2026-11-11). Image to video with an exact first frame, an
  // optional last frame (or one picture as both: `loop_url`) and up to 4
  // in-between frames (`keyframes`). Bespoke runner (`runGrokVideo15`, body from
  // grok-video-15.ts): the input is `additionalProperties: false`, so nothing
  // here is spread onto the wire. True per-second billing by resolution, with
  // no per-image part. The Nodaro charge is seeded per (duration × resolution)
  // in STATIC_CREDIT_COSTS + model_pricing; `credits`/`cost` below are the
  // KIE-side default tier (8s @480p) for audit logging, and the runner reports
  // each tier's cost.
  "grok-imagine-video-1.5": {
    model: "grok-imagine-video-1-5-preview",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 19.2,          // KIE: 2.4 cr/s × 8 (8s @480p default tier)
    cost: 0.096,
    omitSeed: true,           // no `seed` in the schema
    acceptsResolution: true,  // `resolution` 480p | 720p | 1080p
    allowedDurations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // `seedance` (Seedance 1.5 Pro, `bytedance/seedance-1.5-pro`) was retired
  // upstream 2026-10-25 — KIE answers 410. A stored "seedance" runs as
  // seedance-2-mini (RETIRED_VIDEO_PROVIDERS in @nodaro/shared).

  // Seedance 2.0 — docs.kie.ai/market/bytedance/seedance-2
  // Per-second pricing: 480p no-ref 19 cr/s, 480p ref 11.5 cr/s, 720p no-ref 41 cr/s, 720p ref 25 cr/s
  "seedance-2": {
    model: "bytedance/seedance-2",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 82,
    cost: 0.41,  // a FLOOR, not 8 s: 2 s @720p with no reference video (41 KIE cr/s × 2). See the Seedance note above KIE_VIDEO_MODELS
    imageParam: "first_frame_url",
    extraParams: {
      resolution: videoDefaultResolution("seedance-2"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // Seedance 2.0 Fast — docs.kie.ai/market/bytedance/seedance-2-fast
  // Billed per second, by resolution and reference video. Per-second composites in credits.ts are authoritative.
  "seedance-2-fast": {
    model: "bytedance/seedance-2-fast",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 40,
    cost: 0.2,  // a FLOOR, not 8 s: below the cheapest run. See the Seedance note above KIE_VIDEO_MODELS
    imageParam: "first_frame_url",
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-fast"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // Seedance 2.0 Mini — docs.kie.ai/market/bytedance/seedance-2-mini
  // Budget tier, 480p/720p only. Billed per second, by resolution and reference video.
  // Per-second composites in credits.ts are authoritative.
  "seedance-2-mini": {
    model: "bytedance/seedance-2-mini",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 14,
    cost: 0.07,  // a FLOOR, not 8 s: below the cheapest run. See the Seedance note above KIE_VIDEO_MODELS
    imageParam: "first_frame_url",
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-mini"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // Seedance 2.5 — docs.kie.ai/market/bytedance/seedance-2-5
  // Next generation, NOT a tier of the 2.0 ladder. Per-second pricing:
  // 480p no-ref 28 cr/s, 480p ref 17 cr/s; 720p 63 / 38; 1080p 158 / 95;
  // 4k 251 / 155. Per-second composites in credits.ts are authoritative.
  //
  // Live-probe findings vs. the published schema (api.kie.ai, 2026-08-08;
  // re-probed 2026-08-17 for the 1080P release and 2026-11-22 for 4K):
  //  - resolution is 480p/720p/1080p/4k. 1080p is accepted since 2026-08-17
  //    and native 4K (`resolution: "4k"`) since KIE's 2026-11-19 release: a
  //    4 s text-to-video probe rendered 3840x2160 HEVC Main 10 (yuv420p10le,
  //    BT.709 SDR) in 222 s; the August probes had refused it. A Seedance
  //    extension (`reference_video_urls` declared as extending) took a 4K
  //    HEVC source as it is, at `aspect_ratio: "adaptive"` — any other ratio
  //    is refused after about five minutes. 2k / 1440p were refused in August
  //    and are not offered; do not add tiers here without re-probing.
  //  - duration accepts 1-30; 31+ is rejected (re-confirmed 2026-08-17), so
  //    the "ultra-long 180s" mode is likewise not exposed. We expose 4-30
  //    (the documented floor is 4).
  //  - a start frame forces aspect_ratio "adaptive" — see
  //    FRAME_MODE_ADAPTIVE_ONLY_ASPECT, applied in video.ts.
  //  - the schema has no `seed`, and createTask refuses one with a 422
  //    ("seed is not supported by Seedance 2.5", observed 2026-10-12), hence
  //    omitSeed — a seeded run otherwise fails before it generates.
  "seedance-2-5": {
    model: "bytedance/seedance-2-5",
    renderBudget: SEEDANCE_2_5_RENDER_BUDGET,
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 126,
    cost: 0.63,  // a FLOOR, not 8 s: 2 s @720p with no reference video (63 KIE cr/s × 2). See the Seedance note above KIE_VIDEO_MODELS
    imageParam: "first_frame_url",
    omitSeed: true,
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-5"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // Seedance 2.5 Flash — docs.kie.ai/market/bytedance/seedance-2-5-flash.
  // The fast tier of Seedance 2.5 on the same request shape, with its own
  // limits: resolution 480p/720p (default 720p, no 1080p), duration 4-30s
  // (the schema has NO default — an omitted duration lets the model pick and
  // bill the real length, so `duration: 8` is always sent and every run names
  // its length), 10 images / 5 videos / 5 audio references, reference audio
  // WAV/MP3 only, and no `draft` field (never sent: the draft path is keyed
  // to SEEDANCE_DRAFT_MODELS, which Flash is not in). First-frame and
  // first+last-frame requests take `adaptive` only (documented; see
  // FRAME_MODE_ADAPTIVE_ONLY_ASPECT). KIE rates, KIE cr/s: 480p 18.5 no-ref /
  // 11.5 with a reference video; 720p 41 / 25.5. Per-second composites in
  // credits.ts are authoritative.
  "seedance-2-5-flash": {
    model: "bytedance/seedance-2-5-flash",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 82,
    cost: 0.41,  // a FLOOR, not 8 s: 2 s @720p with no reference video (41 KIE cr/s × 2). See the Seedance note above KIE_VIDEO_MODELS
    imageParam: "first_frame_url",
    omitSeed: true,
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-5-flash"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // MiniMax Hailuo 3 — docs.kie.ai/market/minimax-h3/image-to-video (+
  // reference-to-video / text-to-video siblings; video.ts swaps the task model
  // per input mode via minimaxH3TaskModel). Resolution enum 768P | 2K
  // (default 2K; lever added 2026-08-03) — applyMinimaxH3Params normalizes
  // and always sends it. Per-second pricing at the selected tier: 13 KIE
  // cr/s @2K, 8 @768P × (output + input-video seconds); input images
  // beyond the first 5 add 4 KIE cr each; reference audio free.
  // Per-second composites in credits.ts are authoritative.
  "minimax-h3": {
    model: "minimax-h3/image-to-video",
    credits: 78,
    cost: 0.39,  // 6s default @2K (13 KIE cr/s; 768P = 8); composites override
    imageParam: "first_frame_url",
    extraParams: { duration: 6 },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
  },

  // Wan 2.6 I2V - docs.kie.ai/market/wan/2-6-image-to-video
  "wan-i2v": {
    model: "wan/2-6-image-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 70,
    cost: 0.35,  // (5s, 720p default)
    // By length and resolution: wan-cost.ts.
    imageParam: "image_urls",  // Array format (max 1)
    extraParams: { resolution: "720p" },
    allowedDurations: [5, 10, 15],
    supportsEndFrame: false,
  },

  // Wan 2.2 Turbo I2V - docs.kie.ai/market/wan/2-2-a14b-image-to-video-turbo
  "wan-turbo": {
    model: "wan/2-2-a14b-image-to-video-turbo",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 40,
    cost: 0.20,
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "480p" },
    allowedDurations: [5],
    supportsEndFrame: false,
  },

  // Wan 2.7 I2V — 2–15s, 720p/1080p, supports start+end frame
  // See: docs.kie.ai/market/wan/2-7-image-to-video.md
  // KIE params: first_frame_url (string) + last_frame_url (string) for end frame
  // docs.kie.ai/market/wan/2-7-image-to-video.md lists `resolution` among the
  // accepted input params, hence acceptsResolution. The runner always sends one
  // (wan-2-7-video.ts): 1080p, KIE's own default, unless the run asks for 720p.
  // `credits` / `cost` are that default render's (5s 1080p); a run records its bill.
  "wan-2.7-i2v": {
    model: "wan/2-7-image-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 120,
    cost: 0.6,  // (5s 1080p)
    imageParam: "first_frame_url",  // single string; end frame goes to last_frame_url
    supportsEndFrame: true,
    acceptsResolution: true,
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // HappyHorse 1.1 I2V — image_urls array (single-element), 3–15s, AR inferred from image.
  // Per-second billing: KIE 22.5 cr/s @720p, 29 cr/s @1080p (published). The Nodaro
  // charge is seeded per (duration × resolution) in STATIC_CREDIT_COSTS + model_pricing;
  // `credits`/`cost` below are the KIE-side default tier (5s @720p) for audit logging.
  // resolution is pinned so the render default matches the billing default (KIE would
  // otherwise default to 1080p). 1.1 removed `seed` (additionalProperties: false).
  // See: docs.kie.ai/market/happyhorse-1-1/image-to-video.md
  "happyhorse-i2v": {
    model: "happyhorse-1-1/image-to-video",
    credits: 112.5,          // KIE: 22.5 × 5 (5s @720p default tier)
    cost: 0.5625,
    imageParam: "image_urls",  // array format (single-element)
    extraParams: { resolution: "720p" },
    omitSeed: true,
    supportsEndFrame: false,
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // HappyHorse 1.1 Ref2V — reference_image array (1–9 ref images), 3–15s.
  // Billing identical to happyhorse-i2v (see above). Prompt can address refs as
  // "[Image 1]"…"[Image 9]" in media-array order.
  // See: docs.kie.ai/market/happyhorse-1-1/reference-to-video.md
  "happyhorse-ref2v": {
    model: "happyhorse-1-1/reference-to-video",
    credits: 112.5,          // KIE: 22.5 × 5 (5s @720p default tier)
    cost: 0.5625,
    imageParam: "reference_image",  // array of up to 9 ref image URLs
    maxRefImages: 9,
    extraParams: { resolution: "720p" },
    omitSeed: true,
    supportsEndFrame: false,
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Hailuo 2.3 Pro I2V - docs.kie.ai/market/hailuo/2-3-image-to-video-pro
  "hailuo-2.3-pro": {
    model: "hailuo/2-3-image-to-video-pro",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 45,
    cost: 0.225,  // (6s, 768p default)
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "768P" },
    allowedDurations: [6, 10],
    supportsEndFrame: false,
  },

  // Hailuo 2.3 Standard I2V - docs.kie.ai/market/hailuo/2-3-image-to-video-standard
  "hailuo-2.3": {
    model: "hailuo/2-3-image-to-video-standard",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 30,
    cost: 0.15,  // (6s, 768p default)
    // NOTE: 6s-1080p=50, 10s-768p=50
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "768P" },
    allowedDurations: [6, 10],
    supportsEndFrame: false,
  },

  // Hailuo Standard (02) I2V - docs.kie.ai/market/hailuo/02-image-to-video-standard
  "hailuo-standard": {
    model: "hailuo/02-image-to-video-standard",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 30,
    cost: 0.15,  // (6s, 768p default)
    imageParam: "image_url",  // Single URL string
    extraParams: { prompt_optimizer: false, resolution: "768P" },
    allowedDurations: [6, 10],
    supportsEndFrame: true,
    endFrameParam: "end_image_url",
  },

  // Bytedance V1 Lite I2V - docs.kie.ai/market/bytedance/v1-lite-image-to-video
  "bytedance-lite": {
    model: "bytedance/v1-lite-image-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER, ENABLE_SAFETY_CHECKER_LEVER],
    credits: 10,
    cost: 0.05,  // default render (5s 480p); a run records its own (seedance-v1.ts)
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "480p" },
    allowedDurations: [5, 10],
    supportsEndFrame: true,
    endFrameParam: "end_image_url",
  },

  // Bytedance V1 Pro I2V - docs.kie.ai/market/bytedance/v1-pro-image-to-video
  "bytedance-pro": {
    model: "bytedance/v1-pro-image-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER, ENABLE_SAFETY_CHECKER_LEVER],
    credits: 23.1,
    cost: 0.1155,  // default render (5s 480p); a run records its own (seedance-v1.ts)
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "480p" },
    allowedDurations: [5, 10],
    supportsEndFrame: false,
  },

  // Bytedance V1 Pro Fast I2V - docs.kie.ai/market/bytedance/v1-pro-fast-image-to-video
  "bytedance-pro-fast": {
    model: "bytedance/v1-pro-fast-image-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 20.52,
    cost: 0.1026,  // default render (5s 720p); a run records its own (seedance-v1.ts)
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "720p" },
    allowedDurations: [5, 10],
    supportsEndFrame: false,
  },

  // Kling V2.1 Master I2V - docs.kie.ai/market/kling/v2-1-master-image-to-video
  "kling-master": {
    model: "kling/v2-1-master-image-to-video",
    credits: 160,
    cost: 0.80,  // (Master 5s)
    // NOTE: 10s
    imageParam: "image_url",  // Single URL string
    extraParams: { duration: "5", cfg_scale: 0.5 },
    allowedDurations: [5, 10],
    supportsEndFrame: false,
  },

  // Runway (KIE) - special endpoint: /api/v1/runway/generate
  // See: docs.kie.ai/runway-api/generate-ai-video.md
  "runway-kie": {
    model: "runway",
    credits: 12,
    cost: 0.06,  // (5s, 720p default)
    // NOTE: 10s-720p=30, 5s-1080p=30
    imageParam: "imageUrl",  // Single URL string (top-level body param)
    extraParams: { duration: 5, quality: "720p" },
    allowedDurations: [5, 10],
    supportsEndFrame: false,
  },

  // Gemini Omni Video — multimodal I2V/V2V/T2V via standard market endpoint.
  // See: docs.kie.ai (gemini-omni-video)
  "gemini-omni-video": {
    model: "gemini-omni-video",
    credits: 72,               // KIE credits for the default 8s 720p render (audit display)
    cost: 0.36,                // USD display fallback only — real cost from the per-second rate
    allowedDurations: [4, 6, 8, 10],
  },

  // Wan 3.0 — Alibaba's multimodal Wan generation. Two mutually-exclusive input
  // families (docs.kie.ai/market/wan/3-0-video): first/last FRAME, or the
  // all-purpose REFERENCE mode (10 images / 5 videos / 5 audio clips, each clip
  // 1-15s and ≤15s combined). Native audio, 2-30s, 480P/720P/1080P.
  //
  // Dispatched through the bespoke `runWan3` in video.ts, NOT the generic
  // createTask builder — Wan wants an INTEGER duration and an UPPERCASE
  // resolution, and its audio lever is `audio` (not `sound`/`generate_audio`).
  // `extraParams` below is therefore DECLARATIVE ONLY (documentation + the
  // `audio` cross-check in video-audio-capability.test.ts): the generic builder
  // is the only thing that spreads it, and runWan3 is dispatched before it.
  // runWan3's own 720P/5s/adaptive defaults are the real mechanism.
  //
  // Per-second billing (KIE): 8 / 16 / 32 cr/s at 480P / 720P / 1080P. The
  // Nodaro charge is seeded per (duration × resolution) in STATIC_CREDIT_COSTS
  // + model_pricing; `credits`/`cost` here are the KIE-side DEFAULT tier
  // (5s @720P) for audit logging only.
  "wan-3": {
    model: "wan/3-0-video",
    safetyLevers: [confirmedByRun(NSFW_CHECKER_LEVER)],
    credits: 80,             // KIE: 16 cr/s × 5 (5s @720P default tier)
    cost: 0.40,
    imageParam: "first_frame_url",
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Vidu Q4 — ONE Nodaro id over two KIE endpoints, picked by the inputs: this
  // image-to-video id for a start frame alone, VIDU_Q4_REFERENCE_MODEL as soon
  // as a reference image or reference audio is wired. No text-to-video and no
  // start/end mode exist for Q4 (both 404), so there is no t2v entry and no
  // end frame. 3-16s, 540p/720p/1080p/2k/4k (lowercase on the wire), boolean
  // native-audio lever, no seed.
  //
  // Dispatched through the bespoke `runViduQ4` in video.ts — both schemas are
  // `additionalProperties: false` and want an INTEGER duration, so the generic
  // builder (which spreads extraParams and stringifies duration) never runs.
  // `extraParams` is therefore DECLARATIVE ONLY (the `audio` cross-check in
  // video-audio-capability.test.ts); runViduQ4's 720p/5s defaults are the real
  // mechanism. `credits`/`cost` are the KIE-side DEFAULT tier (5s @720p) for
  // audit logging only; the per-tier cost is reported by runViduQ4.
  // See: docs.kie.ai/market/vidu-q4/image-to-video.md + reference-to-video.md
  "vidu-q4": {
    model: "vidu-q4/image-to-video",
    credits: 76,
    cost: 0.38,
    imageParam: "image_url",
    supportsEndFrame: false,
    omitSeed: true,
    extraParams: { resolution: "720p", duration: 5, audio: true },
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  },

  // MAGI-2 — ONE Nodaro id over three KIE task models, registered in BOTH maps
  // under that id: this image-to-video config serves a run with frames, the
  // KIE_TEXT_TO_VIDEO_MODELS one a run without, and the request builder
  // (magi-2.ts) swaps to MAGI_2_REFERENCE_TO_VIDEO_MODEL whenever a reference is
  // wired. Dispatched through the bespoke `runMagi2` in video.ts: every body is
  // an explicit allow-list with an INTEGER duration, so the generic builder
  // never runs and `extraParams` is DECLARATIVE ONLY (the `generate_audio`
  // cross-check in video-audio-capability.test.ts). 4-30s, 1080p only, seed
  // 0-2147483647, `generate_audio` (default true, the same price). KIE bills
  // 17.6 cr/s on all three task models. `credits`/`cost` are the default tier
  // (5s @1080p) for audit logging only; the runner reports each run's cost.
  // No content-filter parameter in any of the three schemas (no safetyLevers).
  "magi-2": {
    model: MAGI_2_IMAGE_TO_VIDEO_MODEL,
    renderBudget: MAGI_2_RENDER_BUDGET,
    credits: 88,              // KIE: 17.6 cr/s × 5 (5s @1080p)
    cost: 0.44,
    imageParam: "first_frame_url",
    acceptsResolution: true,  // `resolution` 1080p (every MAGI-2 schema; the only value)
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
    extraParams: { generate_audio: true },
    omitSeed: true,           // offered without a seed (catalog `noSeed`, decided 2026-11-30): a seed is never sent
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Muse Video 2.0 — ONE KIE task model (`muse/video-2-0`) under one Nodaro id,
  // registered in BOTH maps (decided 2026-12-19). Dispatched through the
  // bespoke `runMuseVideo2` in video.ts: the schema is `additionalProperties:
  // false` with an INTEGER duration, so the body is an explicit allow-list
  // (muse-video-2.ts) and these configs carry no extraParams. No frame field: a
  // start frame rides as a reference image named in the prompt. 4-30s or `-1`
  // (the model picks), 720p only, sound always on (no lever), no seed. KIE
  // bills 6 cr/s; `credits`/`cost` are the default tier (10s) for audit logging
  // only, the runner reports each run's cost. `nsfw_checker` (default false)
  // is declared, never sent.
  "muse-video-2": {
    model: MUSE_VIDEO_2_TASK_MODEL,
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 60,              // KIE: 6 cr/s × 10 (10s @720p)
    cost: 0.3,
    imageParam: "reference_images",
    acceptsResolution: true,  // `resolution` 720p (the only value)
    supportsEndFrame: false,  // no end frame: the schema has no frame field at all
    omitSeed: true,           // no seed in the schema (catalog `noSeed`)
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Kling 3 Omni — ONE Nodaro id over two KIE endpoints, picked by the run's
  // pictures: this image-to-video id for its frames (a start frame, or a start
  // and an end frame), KLING_3_OMNI_REFERENCE_MODEL for reference images alone.
  // A run with both together is not made here (`takesRun`, kie/index.ts).
  // Dispatched through the bespoke `runKling3Omni` in video.ts (bodies built by
  // kling3-omni.ts): both schemas are `additionalProperties: false` with an
  // INTEGER duration, so the generic builder never runs and `extraParams` is
  // DECLARATIVE ONLY (the `audio` cross-check in video-audio-capability.test.ts).
  // 3-15s, 720p/1080p (4K exists there and is not offered), `audio` on or off,
  // no seed. No content-filter parameter in either schema (no safetyLevers). The
  // text-only and the transformation endpoints are not offered on this id.
  // `credits`/`cost` are the default tier (5s @720p with audio) for audit
  // logging only; the runner reports each run's cost (kling-cost.ts).
  // See: docs.kie.ai/market/kling/v3-omni-image-to-video.md + v3-omni-reference-to-video.md
  "kling-3-omni": {
    model: KLING_3_OMNI_IMAGE_MODEL,
    credits: kling3OmniKieCredits("720p", true, 5),
    cost: kling3OmniKieCredits("720p", true, 5) * KIE_CREDIT_USD,
    imageParam: "image_urls",
    acceptsResolution: true,  // `resolution` 720p | 1080p (both schemas)
    supportsEndFrame: true,
    extraParams: { resolution: "720p", duration: 5, audio: true },
    omitSeed: true,           // no seed in either schema (catalog `noSeed`)
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Kling 4.0 — two KIE endpoints, two Nodaro ids, each registered in BOTH
  // maps (each endpoint also runs with no image, like wan-3). Dispatched
  // through the bespoke `runKling4` in video.ts (bodies built by kling4.ts):
  // both schemas are `additionalProperties: false` with an INTEGER duration,
  // so the generic builder never runs and these configs carry no extraParams.
  // 3-30s, 720p/1080p, native audio always on (no lever), no seed.
  // `credits`/`cost` are the KIE-side default tier (5s @720p: 28.5 KIE cr/s)
  // for audit logging only; runKling4 reports the per-tier cost.
  // See: docs.kie.ai/market/kling/v4-reference-to-video.md + v4-keyframe-to-video.md
  "kling-4": {
    model: KLING_4_REFERENCE_MODEL,
    renderBudget: KLING_4_RENDER_BUDGET,
    credits: 142.5,
    cost: 0.7125,
    omitSeed: true,
    acceptsResolution: true,  // `resolution` 720p | 1080p (both Kling 4.0 schemas)
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },
  "kling-4-keyframes": {
    model: KLING_4_KEYFRAME_MODEL,
    renderBudget: KLING_4_RENDER_BUDGET,
    credits: 142.5,
    cost: 0.7125,
    omitSeed: true,
    acceptsResolution: true,  // `resolution` 720p | 1080p (both Kling 4.0 schemas)
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  "kling-4-5-preview": {
    model: "kling-4.5-preview/image-to-video",
    // 5 s at 1080p (KLING_45_PREVIEW_KIE_TENTHS_PER_SEC above); runKling45 records the run's own length and size.
    credits: (5 * KLING_45_PREVIEW_KIE_TENTHS_PER_SEC["1080p"]) / 10,
    cost: ((5 * KLING_45_PREVIEW_KIE_TENTHS_PER_SEC["1080p"]) / 10) * KIE_CREDIT_USD,
    // Declarative defaults only. The runner sends audio intent only to a route with a sound switch.
    extraParams: { duration: 5, resolution: "1080p", aspect_ratio: "16:9", generate_audio: true },
    omitSeed: true,
    acceptsResolution: true,
    allowedDurations: Array.from({ length: 43 }, (_, i) => i + 3),
  },
  // Kling 4.0 Flash — ONE Nodaro id over two KIE endpoints, registered in BOTH
  // maps (both endpoints also run with no image). Dispatched through the same
  // bespoke `runKling4` (bodies built by kling4.ts, which picks the endpoint:
  // keyframe-to-video for a start frame alone, reference-to-video otherwise).
  // Both schemas are `additionalProperties: false` with an INTEGER duration, so
  // the generic builder never runs and these configs carry no extraParams.
  // 3-20s, 720p only, native audio always on (no lever), no seed, no end frame.
  // `credits`/`cost` are the KIE-side default tier (5s @720p: 17 KIE cr/s) for
  // audit logging only; runKling4 reports the per-tier cost.
  // See: docs.kie.ai/market/kling/v4-flash-reference-to-video.md + v4-flash-keyframe-to-video.md
  "kling-4-flash": {
    model: KLING_4_FLASH_REFERENCE_MODEL,
    credits: 85,
    cost: 0.425,
    omitSeed: true,
    acceptsResolution: true,  // `resolution` 720p (both Flash schemas; the only value)
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
  },

  "pixverse-v7": {
    omitSeed: true,
    model: "pixverse-v7/image-to-video",
    credits: 284,
    cost: 1.42,
    acceptsResolution: true,
    imageParam: "image_urls", supportsEndFrame: false,
    extraParams: { generate_audio_switch: true },
    allowedDurations: Array.from({ length: 58 }, (_, i) => i + 3),
  },

  // PixVerse V6 Max — ONE Nodaro id over two KIE endpoints, registered in BOTH
  // maps under that id: this image-to-video config serves a run with a start
  // frame, the KIE_TEXT_TO_VIDEO_MODELS one a run without. Dispatched through
  // the bespoke `runPixverseV6Max` in video.ts (bodies built by
  // pixverse-v6-max.ts): an explicit allow-list with an INTEGER duration and
  // `quality` (our `resolution`), so the generic builder never runs and
  // `extraParams` is DECLARATIVE ONLY — the `generate_audio_switch` cross-check
  // in video-audio-capability.test.ts; the builder sends the switch on every
  // run. 1-15s, 360p/540p/720p/1080p, seed 0-2147483647, no end frame, no
  // references. KIE per second, both endpoints: 4.8 / 7.2 / 8.8 / 17.6 cr/s
  // without audio and 7.2 / 8.8 / 12 / 22.4 cr/s with it, at 360p / 540p /
  // 720p / 1080p. `credits`/`cost` are the default tier (5s @720p with audio)
  // for audit logging only; the runner reports each tier's cost.
  // See: docs.kie.ai/market/pixverse/v6-max-image-to-video.md + v6-max-text-to-video.md
  "pixverse-v6-max": {
    model: PIXVERSE_V6_MAX_IMAGE_TO_VIDEO_MODEL,
    credits: 60,              // KIE: 12 cr/s × 5 (5s @720p with audio)
    cost: 0.3,
    imageParam: "image_urls",
    acceptsResolution: true,  // the lever exists (KIE `quality`, sent by the bespoke builder)
    supportsEndFrame: false,
    extraParams: { generate_audio_switch: true },
    allowedDurations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // LTX 2.5 Fast / Pro — ONE Nodaro id per tier over two KIE endpoints,
  // registered in BOTH maps under that id: these image-to-video configs serve a
  // run with a start frame, the KIE_TEXT_TO_VIDEO_MODELS ones a run without.
  // Dispatched through the bespoke `runLtx25` in video.ts (bodies built by
  // ltx-2-5.ts): an explicit allow-list with an INTEGER duration and `fps`, so
  // the generic builder never runs. Sound is always generated (no switch in any
  // schema). No end frame, no aspect ratio on the image endpoints (the frame
  // sets it), seed 0-2147483647. KIE per second, both endpoints and every
  // frame rate: Fast 10.8 / 15.6 / 22.8 cr/s at 720p / 1080p / 1440p, Pro
  // 14.4 / 20.4 cr/s at 720p / 1080p. `credits`/`cost` are the default tier
  // (10s @1080p) for audit logging only; the runner reports each tier's cost.
  "ltx-2.5-fast": {
    model: LTX_2_5_FAST_IMAGE_TO_VIDEO_MODEL,
    credits: 156,             // KIE: 15.6 cr/s × 10 (10s @1080p)
    cost: 0.78,
    imageParam: "image_url",
    acceptsResolution: true,  // the lever exists (sent by the bespoke builder)
    supportsEndFrame: false,
    allowedDurations: [6, 8, 10, 12, 14, 16, 18, 20],
  },
  "ltx-2.5-pro": {
    model: LTX_2_5_PRO_IMAGE_TO_VIDEO_MODEL,
    credits: 204,             // KIE: 20.4 cr/s × 10 (10s @1080p)
    cost: 1.02,
    imageParam: "image_url",
    acceptsResolution: true,
    supportsEndFrame: false,
    allowedDurations: [6, 8, 10],
  },

  // Wan 3.0 Prime — KIE's HIGH-SPEED Wan 3.0 tier (faster turnaround at a higher
  // per-second rate, NOT a higher-quality tier). Identical request surface to
  // wan-3; same bespoke runWan3 dispatch and the same declarative-only
  // extraParams. KIE per-second: 12.2 / 25.2 / 50.4 cr/s at 480P / 720P / 1080P.
  // See: docs.kie.ai/market/wan/3-0-video-prime.md
  "wan-3-prime": {
    model: "wan/3-0-video-prime",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 126,            // KIE: 25.2 cr/s × 5 (5s @720P default tier)
    cost: 0.63,
    imageParam: "first_frame_url",
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // HappyWan / HappyWan Prime — Alibaba's HappyWan video model, a DIFFERENT
  // model from Wan 3.0 that speaks the same request shape (integer duration,
  // UPPERCASE resolution, the boolean `audio` lever, frames or reference
  // lists, never both), so it is dispatched through the same bespoke
  // `runWan3` (`speaksWan3Request`) and `extraParams` is DECLARATIVE ONLY,
  // as on wan-3. Against Wan 3.0: 2-45s or a length the model picks
  // (`duration: -1`), a lone last frame, 50 images / 10 videos / 10 audio
  // clips, `reference_task_type: "reference"` on a reference run, and NO seed.
  // An edit (`edit`) and Extend Video's extension (`extend`) send their own
  // task type (`buildWan3Request`; see the KIE CLAUDE.md HappyWan notes).
  //
  // Per-second billing (KIE): HappyWan 10 / 20 / 40 cr/s at 480P / 720P /
  // 1080P (its reference clips at the same rate); Prime 13.6 / 28 / 56 cr/s
  // (its clips at 8.16 / 16.8 / 33.6). `credits`/`cost` are the KIE-side
  // DEFAULT tier (5s @720P) for audit logging only; the runner reports each
  // run's cost (`happywanSendCostUsd`).
  // See: docs.kie.ai/market/happywan/video and /video-prime (read 2026-12-09).
  "happywan": {
    model: "happywan/video",
    renderBudget: HAPPYWAN_RENDER_BUDGET,
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 100,            // KIE: 20 cr/s × 5 (5s @720P default tier)
    cost: 0.50,
    imageParam: "first_frame_url",
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
    omitSeed: true,          // no seed in the schema (catalog `noSeed`)
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
  },
  "happywan-prime": {
    model: "happywan/video-prime",
    renderBudget: HAPPYWAN_PRIME_RENDER_BUDGET,
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 140,            // KIE: 28 cr/s × 5 (5s @720P default tier)
    cost: 0.70,
    imageParam: "first_frame_url",
    supportsEndFrame: true,
    endFrameParam: "last_frame_url",
    omitSeed: true,
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
  },

  // Gemini Omni Flash 1.1 — the faster Omni tier. Same multimodal
  // request shape as gemini-omni-video (runGeminiOmni builds `image_urls` +
  // `video_list` itself, so no imageParam), but note the KIE id carries the
  // `google/` prefix where the pro sibling's is the bare `gemini-omni-video`.
  // `duration` is REQUIRED on this schema (the pro sibling's is optional), so
  // requiresDuration pins it into every body — including the V2V one, where KIE
  // documents it as ignored.
  // See: docs.kie.ai/market/google/gemini-omni-flash-1-1.md
  "gemini-omni-flash": {
    model: "google/gemini-omni-flash-1-1",
    credits: 72,               // KIE credits for the default 8s 720p render (audit display)
    cost: 0.36,                // USD display fallback only — real cost from the per-second rate
    allowedDurations: [4, 6, 8, 10],
    requiresDuration: true,
  },

  // Gemini Omni Flash 1.2 — one KIE id, four modes picked by the inputs. Bespoke
  // request builder (gemini-omni-12.ts). See: docs.kie.ai/market/google/gemini-omni-flash-1-2.md
  "gemini-omni-flash-1-2": {
    model: "google/gemini-omni-flash-1-2",
    credits: 72,               // KIE credits for the default 8s 720p render (audit display)
    cost: 0.36,                // USD display fallback only — real cost from the per-second rate
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },
}

// =============================================================================
// TEXT-TO-VIDEO MODELS
// Verified against docs.kie.ai - 2024
// =============================================================================
export const KIE_TEXT_TO_VIDEO_MODELS: Record<string, KieModelConfig> = {
  // Hailuo/MiniMax - VERIFIED: docs.kie.ai/market/hailuo/02-text-to-video-pro
  "minimax": {
    model: "hailuo/02-text-to-video-pro",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 57,
    cost: 0.285,  // (6s, 1080p)
    extraParams: { prompt_optimizer: false },
    allowedDurations: [5],  // the length its request names; the clip it renders is 6 s
  },

  // VEO 3.1 Lite T2V - Uses SPECIAL API endpoint: /api/v1/veo/generate
  // (`veo3` and `veo3.1` retired 2026-12-09: they run as veo3_lite).
  "veo3_lite": {
    model: "veo3_lite",  // VEO 3.1 Lite
    credits: 30,
    cost: 0.15,  // @ 720p (1080p costs 35 cr / — composite "veo3_lite:1080p")
    extraParams: { generationType: "TEXT_2_VIDEO" },
    allowedDurations: [4, 6, 8],
  },

  // Kling family - VERIFIED: docs.kie.ai/market/kling/text-to-video
  "kling": {
    model: "kling-2.6/text-to-video",
    credits: 63,
    cost: 0.315,  // (5s, no audio default) — a run's own length and sound: kling-cost.ts
    extraParams: { sound: false, aspect_ratio: "16:9", duration: "5" },
    allowedDurations: [5, 10],  // Kling supports 5 or 10 second videos
  },
  "kling-turbo": {
    model: "kling/v2-5-turbo-text-to-video-pro",
    credits: 63,
    cost: 0.315,  // (5s default) — a run's own length: kling-cost.ts
    extraParams: { duration: "5", cfg_scale: 0.5 },
    allowedDurations: [5, 10],  // Kling Turbo supports 5 or 10 second videos
  },

  // Grok
  "grok": {
    model: "grok-imagine/text-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 27,
    cost: 0.135,  // the default render: 6s 720p (grok-imagine-cost.ts has the rates)
    extraParams: { aspect_ratio: "16:9", mode: "normal", duration: "6", resolution: "720p" },
    allowedDurations: [6, 10],  // Grok supports 6 or 10 second videos
  },

  // Kling 3.0 - uses kling3-client.ts (unified createTask endpoint)
  // Per-second pricing: 20-40 cr/sec depending on audio + resolution
  "kling-3.0": {
    model: "kling-3.0/video",
    credits: 200,
    cost: 1.00,  // 40 cr/sec * 5s default (1080P, audio on)
    extraParams: { sound: true, duration: "5", mode: "pro", multi_shots: false },
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },


  // Seedance 2.0 T2V — docs.kie.ai/market/bytedance/seedance-2
  "seedance-2": {
    model: "bytedance/seedance-2",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 82,
    cost: 0.41,  // a FLOOR, not 8 s: 2 s @720p with no reference video (41 KIE cr/s × 2). See the Seedance note above KIE_VIDEO_MODELS
    extraParams: {
      resolution: videoDefaultResolution("seedance-2"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Seedance 2.0 Fast T2V - docs.kie.ai/market/bytedance/seedance-2-fast
  "seedance-2-fast": {
    model: "bytedance/seedance-2-fast",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 40,
    cost: 0.2,  // a FLOOR, not 8 s: below the cheapest run. See the Seedance note above KIE_VIDEO_MODELS
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-fast"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Seedance 2.0 Mini T2V — docs.kie.ai/market/bytedance/seedance-2-mini
  "seedance-2-mini": {
    model: "bytedance/seedance-2-mini",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 14,
    cost: 0.07,  // a FLOOR, not 8 s: below the cheapest run. See the Seedance note above KIE_VIDEO_MODELS
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-mini"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Seedance 2.5 T2V — docs.kie.ai/market/bytedance/seedance-2-5
  // 480p/720p/1080p (1080p since the 2026-08-17 re-probe) and 4-30s — see the
  // i2v entry above for the full probe findings. The adaptive-aspect
  // restriction is frame-mode only, so t2v keeps the full ratio enum. No
  // `seed` either (see the i2v entry), hence omitSeed.
  "seedance-2-5": {
    model: "bytedance/seedance-2-5",
    renderBudget: SEEDANCE_2_5_RENDER_BUDGET,
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 126,
    cost: 0.63,  // a FLOOR, not 8 s: 2 s @720p with no reference video (63 KIE cr/s × 2). See the Seedance note above KIE_VIDEO_MODELS
    omitSeed: true,
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-5"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Seedance 2.5 Flash T2V — docs.kie.ai/market/bytedance/seedance-2-5-flash;
  // see the i2v entry above. One KIE model for every mode; t2v keeps the full
  // ratio enum. `duration: 8` is always sent (the schema has no default).
  "seedance-2-5-flash": {
    model: "bytedance/seedance-2-5-flash",
    safetyLevers: [NSFW_CHECKER_SENT_FALSE_LEVER],
    credits: 82,
    cost: 0.41,  // a FLOOR, not 8 s: 2 s @720p with no reference video (41 KIE cr/s × 2). See the Seedance note above KIE_VIDEO_MODELS
    omitSeed: true,
    extraParams: {
      resolution: videoDefaultResolution("seedance-2-5-flash"),
      aspect_ratio: "adaptive",
      duration: 8,
      generate_audio: true,
      web_search: false,
      nsfw_checker: false,
    },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // MiniMax Hailuo 3 T2V — docs.kie.ai/market/minimax-h3/text-to-video.
  // aspect_ratio is REQUIRED here (enum only — NO adaptive; adaptive is
  // r2v-only). applyMinimaxH3Params coerces adaptive/missing → 16:9 for the
  // pure-t2v endpoint and swaps to reference-to-video when refs are wired.
  "minimax-h3": {
    model: "minimax-h3/text-to-video",
    credits: 78,
    cost: 0.39,  // 6s default @2K (13 KIE cr/s; 768P = 8); composites override
    extraParams: { duration: 6 },
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Wan 2.6 T2V - docs.kie.ai/market/wan/2-6-text-to-video
  "wan": {
    model: "wan/2-6-text-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 105,
    cost: 0.525,  // (5s, 1080p default); by length and resolution: wan-cost.ts
    extraParams: { resolution: "1080p" },
    allowedDurations: [5, 10, 15],
  },

  // Hailuo Standard (02) T2V - docs.kie.ai/market/hailuo/02-text-to-video-standard
  "hailuo-standard": {
    model: "hailuo/02-text-to-video-standard",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 30,
    cost: 0.15,  // (6s, 768p default)
    extraParams: { prompt_optimizer: false },
    allowedDurations: [6, 10],
  },

  // Bytedance V1 Lite T2V - docs.kie.ai/market/bytedance/v1-lite-text-to-video
  "bytedance-lite": {
    model: "bytedance/v1-lite-text-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER, ENABLE_SAFETY_CHECKER_LEVER],
    credits: 22.5,
    cost: 0.1125,  // default render (5s 720p); a run records its own (seedance-v1.ts)
    extraParams: { aspect_ratio: "16:9", resolution: "720p" },
    allowedDurations: [5, 10],
  },

  // Bytedance V1 Pro T2V - docs.kie.ai/market/bytedance/v1-pro-text-to-video
  "bytedance-pro": {
    model: "bytedance/v1-pro-text-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER, ENABLE_SAFETY_CHECKER_LEVER],
    credits: 51.3,
    cost: 0.2565,  // default render (5s 720p); a run records its own (seedance-v1.ts)
    extraParams: { aspect_ratio: "16:9", resolution: "720p" },
    allowedDurations: [5, 10],
  },

  // Wan 2.2 Turbo T2V - docs.kie.ai/market/wan/2-2-a14b-text-to-video-turbo
  "wan-turbo": {
    model: "wan/2-2-a14b-text-to-video-turbo",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 80,
    cost: 0.40,  // (5s, 720p default)
    // By resolution: wan-cost.ts (480p is half).
    extraParams: { aspect_ratio: "16:9", resolution: "720p" },
    allowedDurations: [5],
  },

  // Runway (KIE) T2V - special endpoint: /api/v1/runway/generate
  "runway-kie": {
    model: "runway",
    credits: 12,
    cost: 0.06,  // (5s, 720p default)
    extraParams: { duration: 5, quality: "720p", aspectRatio: "16:9" },
    allowedDurations: [5, 10],
  },

  // Gemini Omni Video T2V — multimodal text-to-video via standard market endpoint.
  "gemini-omni-video": {
    model: "gemini-omni-video",
    credits: 72,               // KIE credits for the default 8s 720p render (audit display)
    cost: 0.36,                // USD display fallback only — real cost from the per-second rate
    allowedDurations: [4, 6, 8, 10],
  },

  // Gemini Omni Flash 1.1 T2V — see the i2v entry above for the id/`duration`
  // notes. One KIE id serves every mode, so the key is the same in both maps.
  "gemini-omni-flash": {
    model: "google/gemini-omni-flash-1-1",
    credits: 72,               // KIE credits for the default 8s 720p render (audit display)
    cost: 0.36,                // USD display fallback only — real cost from the per-second rate
    allowedDurations: [4, 6, 8, 10],
    requiresDuration: true,
  },

  // Gemini Omni Flash 1.2 — one KIE id, four modes picked by the inputs. Bespoke
  // request builder (gemini-omni-12.ts). See: docs.kie.ai/market/google/gemini-omni-flash-1-2.md
  "gemini-omni-flash-1-2": {
    model: "google/gemini-omni-flash-1-2",
    credits: 72,               // KIE credits for the default 8s 720p render (audit display)
    cost: 0.36,                // USD display fallback only — real cost from the per-second rate
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // Wan 3.0 T2V — ONE KIE id serves every mode (unlike wan-2.7, whose split
  // t2v/i2v ids needed a VIDEO_MODE_ALIASES entry), so the same Nodaro key is
  // registered in both maps. Dispatched through the bespoke runWan3; see the
  // i2v entry above for why extraParams here is declarative only.
  "wan-3": {
    model: "wan/3-0-video",
    safetyLevers: [confirmedByRun(NSFW_CHECKER_LEVER)],
    credits: 80,             // KIE: 16 cr/s × 5 (5s @720P default tier)
    cost: 0.40,
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Kling 4.0 — two KIE endpoints, two Nodaro ids, the t2v twins of the i2v
  // entries (each endpoint also runs with no image, like wan-3). Dispatched
  // through the bespoke `runKling4` in video.ts (bodies built by kling4.ts):
  // both schemas are `additionalProperties: false` with an INTEGER duration,
  // so the generic builder never runs and these configs carry no extraParams.
  // 3-30s, 720p/1080p, native audio always on (no lever), no seed.
  // `credits`/`cost` are the KIE-side default tier (5s @720p: 28.5 KIE cr/s)
  // for audit logging only; runKling4 reports the per-tier cost.
  // See: docs.kie.ai/market/kling/v4-reference-to-video.md + v4-keyframe-to-video.md
  "kling-4": {
    model: KLING_4_REFERENCE_MODEL,
    renderBudget: KLING_4_RENDER_BUDGET,
    credits: 142.5,
    cost: 0.7125,
    omitSeed: true,
    acceptsResolution: true,  // `resolution` 720p | 1080p (both Kling 4.0 schemas)
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },
  "kling-4-keyframes": {
    model: KLING_4_KEYFRAME_MODEL,
    renderBudget: KLING_4_RENDER_BUDGET,
    credits: 142.5,
    cost: 0.7125,
    omitSeed: true,
    acceptsResolution: true,  // `resolution` 720p | 1080p (both Kling 4.0 schemas)
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  "kling-4-5-preview": {
    model: "kling-4.5-preview/text-to-video",
    // 5 s at 1080p (KLING_45_PREVIEW_KIE_TENTHS_PER_SEC above); runKling45 records the run's own length and size.
    credits: (5 * KLING_45_PREVIEW_KIE_TENTHS_PER_SEC["1080p"]) / 10,
    cost: ((5 * KLING_45_PREVIEW_KIE_TENTHS_PER_SEC["1080p"]) / 10) * KIE_CREDIT_USD,
    // Declarative defaults only. The runner sends audio intent only to a route with a sound switch.
    extraParams: { duration: 5, resolution: "1080p", aspect_ratio: "16:9", generate_audio: true },
    omitSeed: true,
    acceptsResolution: true,
    allowedDurations: Array.from({ length: 43 }, (_, i) => i + 3),
  },
  // Kling 4.0 Flash — the t2v twin of the i2v entry (same id, same bespoke
  // runKling4). Text-only runs take the reference endpoint with no materials.
  // `credits`/`cost`: 5s @720p at 17 KIE cr/s, audit logging only.
  "kling-4-flash": {
    model: KLING_4_FLASH_REFERENCE_MODEL,
    credits: 85,
    cost: 0.425,
    omitSeed: true,
    acceptsResolution: true,  // `resolution` 720p (both Flash schemas; the only value)
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
  },

  "pixverse-v7": {
    omitSeed: true,
    model: "pixverse-v7/text-to-video",
    credits: 284,
    cost: 1.42,
    acceptsResolution: true,
    extraParams: { generate_audio_switch: true },
    allowedDurations: Array.from({ length: 58 }, (_, i) => i + 3),
  },

  // PixVerse V6 Max — the t2v twin of the i2v entry (same id, same bespoke
  // runPixverseV6Max), on KIE's text-to-video endpoint: `aspect_ratio` is
  // required here and never sent on the image endpoint. Same rates on both.
  "pixverse-v6-max": {
    model: PIXVERSE_V6_MAX_TEXT_TO_VIDEO_MODEL,
    credits: 60,              // KIE: 12 cr/s × 5 (5s @720p with audio)
    cost: 0.3,
    acceptsResolution: true,  // the lever exists (KIE `quality`, sent by the bespoke builder)
    extraParams: { generate_audio_switch: true },
    allowedDurations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // LTX 2.5 Fast / Pro — the t2v twins of the i2v entries (same ids, same
  // bespoke runLtx25), on KIE's text-to-video endpoints: `aspect_ratio` is sent
  // here and never on the image endpoints. Same rates on both.
  "ltx-2.5-fast": {
    model: LTX_2_5_FAST_TEXT_TO_VIDEO_MODEL,
    credits: 156,             // KIE: 15.6 cr/s × 10 (10s @1080p)
    cost: 0.78,
    acceptsResolution: true,
    allowedDurations: [6, 8, 10, 12, 14, 16, 18, 20],
  },
  "ltx-2.5-pro": {
    model: LTX_2_5_PRO_TEXT_TO_VIDEO_MODEL,
    credits: 204,             // KIE: 20.4 cr/s × 10 (10s @1080p)
    cost: 1.02,
    acceptsResolution: true,
    allowedDurations: [6, 8, 10],
  },

  // MAGI-2 — the t2v twin of the i2v entry (same id, same bespoke runMagi2), on
  // KIE's text-to-video task model; the builder swaps to the reference model
  // when references are wired. Same rate on every task model.
  "magi-2": {
    model: MAGI_2_TEXT_TO_VIDEO_MODEL,
    renderBudget: MAGI_2_RENDER_BUDGET,
    credits: 88,              // KIE: 17.6 cr/s × 5 (5s @1080p)
    cost: 0.44,
    acceptsResolution: true,
    extraParams: { generate_audio: true },
    omitSeed: true,           // offered without a seed (catalog `noSeed`): a seed is never sent
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Muse Video 2.0 — the t2v twin of the i2v entry (same id, same task model,
  // same bespoke runMuseVideo2).
  "muse-video-2": {
    model: MUSE_VIDEO_2_TASK_MODEL,
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 60,              // KIE: 6 cr/s × 10 (10s @720p)
    cost: 0.3,
    acceptsResolution: true,
    omitSeed: true,
    allowedDurations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // Wan 3.0 Prime T2V — the high-speed tier (faster, higher per-second rate).
  "wan-3-prime": {
    model: "wan/3-0-video-prime",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 126,            // KIE: 25.2 cr/s × 5 (5s @720P default tier)
    cost: 0.63,
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },

  // HappyWan / Prime T2V — ONE KIE id per SKU serves every mode, registered
  // in both maps like wan-3 (see the i2v entries above).
  "happywan": {
    model: "happywan/video",
    renderBudget: HAPPYWAN_RENDER_BUDGET,
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 100,            // KIE: 20 cr/s × 5 (5s @720P default tier)
    cost: 0.50,
    omitSeed: true,
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
  },
  "happywan-prime": {
    model: "happywan/video-prime",
    renderBudget: HAPPYWAN_PRIME_RENDER_BUDGET,
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 140,            // KIE: 28 cr/s × 5 (5s @720P default tier)
    cost: 0.70,
    omitSeed: true,
    extraParams: { resolution: "720p", aspect_ratio: "adaptive", duration: 5, audio: true },
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
  },

  // Wan 2.7 T2V — 2–15s, 720p/1080p
  // See: docs.kie.ai/market/wan/2-7-text-to-video.md
  // docs.kie.ai/market/wan/2-7-text-to-video.md lists `resolution` among the
  // accepted input params — same schema fact as the wan-2.7-i2v sibling, sent
  // the same way.
  "wan-2.7-t2v": {
    model: "wan/2-7-text-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 120,
    cost: 0.6,  // (5s 1080p)
    aspectRatioParam: "ratio",  // KIE uses "ratio" not "aspect_ratio" for this model
    acceptsResolution: true,
    allowedDurations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },

  // HappyHorse 1.1 T2V — 3–15s, 720p/1080p, 9 aspect ratios (incl. 4:5/5:4/21:9/9:21).
  // Per-second billing: KIE 22.5 cr/s @720p, 29 cr/s @1080p (published); Nodaro charge
  // seeded per (duration × resolution) — `credits`/`cost` are the 5s @720p default tier
  // for audit logging. resolution pinned to keep render = billed default; `seed` was
  // removed in 1.1 (additionalProperties: false), hence omitSeed.
  // See: docs.kie.ai/market/happyhorse-1-1/text-to-video.md
  "happyhorse": {
    model: "happyhorse-1-1/text-to-video",
    credits: 112.5,          // KIE: 22.5 × 5 (5s @720p default tier)
    cost: 0.5625,
    extraParams: { resolution: "720p" },
    omitSeed: true,
    allowedDurations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },
}

// =============================================================================
// VIDEO-TO-VIDEO MODELS (Video input -> Video output)
// =============================================================================
export const KIE_VIDEO_TO_VIDEO_MODELS: Record<string, KieModelConfig> = {
  // Wan 2.6 - Standard createTask endpoint, input: video_urls array
  // See: docs.kie.ai/market/wan/2-6-video-to-video.md
  // Reference-to-video, not an edit: "Generates a new video featuring the
  // subject of the reference video(s); the scene is described by your prompt."
  // The input clip is not restyled or edited (that is wan-videoedit, below).
  // Takes: duration (5/10s, default 5), resolution (720p/1080p), multi_shots (bool)
  "wan": {
    model: "wan/2-6-video-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 105,
    cost: 0.525,  // (5s, 1080p default); by length and resolution: wan-cost.ts
    imageParam: "video_urls",  // Array format: ["video_url"]
    extraParams: {},
  },

  // Wan 2.6 Flash - faster variant of the same reference-to-video model (a new
  // clip featuring the input video's subject; not an edit of the clip), with
  // audio + multi-shot support
  // See: docs.kie.ai/market/wan/2-6-flash-video-to-video.md
  // Supports: duration (5/10s, default 5), resolution (720p/1080p), audio (bool), multi_shots (bool)
  // Prompt max 1500 chars (vs 5000 for standard)
  "wan-flash": {
    model: "wan/2-6-flash-video-to-video",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 30,
    cost: 0.15,  // (5s, 1080p default, no audio); by length, resolution and audio: wan-cost.ts
    imageParam: "video_urls",
    extraParams: {},
  },

  // Wan 2.7 VideoEdit — guided video editing with optional reference image
  // See: docs.kie.ai/market/wan/2-7-videoedit
  // Supports: video_url, prompt, negative_prompt, resolution (720p/1080p),
  //   aspect_ratio, duration (0=auto or 2-10s), audio_setting (auto/origin),
  //   prompt_extend (bool), seed, reference_image (optional single URL)
  // Cost: per generation
  "wan-videoedit": {
    model: "wan/2-7-videoedit",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 100,
    cost: 0.50,
    imageParam: "reference_image",
    extraParams: {},
  },

  // Luma Modify - special endpoint: /api/v1/modify/generate
  // See: docs.kie.ai/luma-api/generate-luma-modify-video.md
  // English prompts only, input video max 500MB/10s
  // NOTE: Not in KIE pricing data — keeping estimated cost
  "luma-modify": {
    model: "luma-modify",
    credits: 100,
    cost: 0.50,
    extraParams: {},
  },

  // Runway Aleph - special endpoint: /api/v1/aleph/generate
  // See: docs.kie.ai/runway-api/generate-aleph-video.md
  // V2V conversion — takes reference video + prompt → AI-generated video
  "runway-aleph": {
    model: "runway-aleph",
    credits: 110,
    cost: 0.55,
    extraParams: {},
  },

  // HappyHorse Video Edit — video-to-video, up to 60s input, 720p/1080p.
  // Stays on the 1.0 endpoint: the 1.1 release has NO video-edit mode. KIE bills
  // per second (published: 28 cr/s @720p, 48 cr/s @1080p); we charge a flat
  // 5s-@720p-equivalent because the input clip's duration isn't known at credit
  // reservation time (see STATIC_CREDIT_COSTS note). resolution pinned to 720p
  // so the render default matches the billed assumption.
  // See: docs.kie.ai/market/happyhorse/video-edit.md
  "happyhorse-edit": {
    model: "happyhorse/video-edit",
    credits: 140,            // KIE: 28 × 5 (5s @720p equivalent)
    cost: 0.700,
    imageParam: "video_url",  // input video URL (single string)
    extraParams: { resolution: "720p" },
  },
}

// =============================================================================
// MOTION TRANSFER MODELS (Image + Video -> Motion-Applied Video)
// Uses character from image and applies motion from video
// =============================================================================
export const KIE_MOTION_TRANSFER_MODELS: Record<string, KieModelConfig> = {
  // Kling 2.6 Motion Control - VERIFIED: docs.kie.ai/market/kling/motion-control
  // input_urls: array of image URLs (character reference)
  // video_urls: array of video URLs (motion source)
  // character_orientation: "image" (max 10s) or "video" (max 30s)
  // Per-second pricing: /sec (720p), /sec (1080p)
  "kling": {
    model: "kling-2.6/motion-control",
    credits: 60,
    cost: 0.30,  // 6 cr/sec * 10s default = (720p)
    imageParam: "input_urls",  // Array format for input images
    extraParams: { character_orientation: "image", resolution: "720p" },
  },

  // Kling 3.0 Motion Control - uses createTask endpoint
  // character_orientation: "image" or "video"
  // mode: "720p" or "1080p" (same as kling-2.6/motion-control, NOT "std"/"pro")
  // background_source: "input_video" or "input_image" (default: input_video)
  // Per-second pricing: /sec (720p), /sec (1080p)
  "kling-3.0": {
    model: "kling-3.0/motion-control",
    credits: 120,
    cost: 0.60,  // 12 cr/sec * 10s default = (720p)
    imageParam: "input_urls",
    extraParams: { character_orientation: "video", mode: "720p" },
  },

  // Wan 2.2 Animate Move - standard createTask endpoint
  // See: docs.kie.ai/market/wan/2-2-animate-move.md
  // Moves character from image within the video scene (~1s output)
  "wan-animate-move": {
    model: "wan/2-2-animate-move",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 102,
    cost: 0.51,  // (480p actual from audit)
    // NOTE: 580p, 720p = (actual from audit)
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "480p" },
  },

  // Wan 2.2 Animate Replace - standard createTask endpoint
  // See: docs.kie.ai/market/wan/2-2-animate-replace.md
  // Replaces character in video with character from image (~1s output)
  "wan-animate-replace": {
    model: "wan/2-2-animate-replace",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 102,
    cost: 0.51,  // (480p, same as move)
    // NOTE: 580p, 720p = (same as move)
    imageParam: "image_url",  // Single URL string
    extraParams: { resolution: "480p" },
  },
}

// =============================================================================
// VIDEO UPSCALE MODELS (Video -> Upscaled Video)
// =============================================================================
export const KIE_VIDEO_UPSCALE_MODELS: Record<string, KieModelConfig> = {
  // Topaz Video Upscaler — RETIRED from routing 2026-10-25 (runs on Replicate:
  // providers/replicate/topaz.ts). Kept for the admin credit audit of past
  // KIE bills only. docs.kie.ai/market/topaz/video-upscale
  // video_url: STRING (NOT array!), max 50MB input
  // upscale_factor: "1", "2", or "4"
  "topaz": {
    model: "topaz/video-upscale",
    credits: 60,
    cost: 0.30,
    imageParam: "video_url",  // Single URL string (NOT array!)
    extraParams: { upscale_factor: "2" },
  },
}

// =============================================================================
// LIP SYNC / AI AVATAR MODELS (Image + Audio -> Talking Video)
// =============================================================================
export const KIE_LIP_SYNC_MODELS: Record<string, KieModelConfig> = {
  // Kling AI Avatar
  "kling-avatar": {
    model: "kling/ai-avatar-standard",
    credits: 151.5,
    cost: 0.7575,  // 15 s of audio (720p)
    kieCreditsPerAudioSecond: KLING_AVATAR_KIE_TENTHS_PER_SEC["kling-avatar"] / 10,
    imageParam: "image_url",
    extraParams: {},
  },
  "kling-avatar-pro": {
    model: "kling/ai-avatar-pro",
    credits: 303,
    cost: 1.515,  // 15 s of audio (1080p)
    kieCreditsPerAudioSecond: KLING_AVATAR_KIE_TENTHS_PER_SEC["kling-avatar-pro"] / 10,
    imageParam: "image_url",
    extraParams: {},
  },

  // Infinitalk (up to 15 sec audio), billed per second of its audio at its resolution
  "infinitalk": {
    model: "infinitalk/from-audio",
    credits: 180,
    cost: 0.9,  // 15 s of audio at 720p, its largest
    kieCreditsPerAudioSecond: 12,
    lowResolutionCreditsPerAudioSecond: 3,
    imageParam: "image_url",
    extraParams: { resolution: "720p" },
  },

  // OmniHuman 1.5 (ByteDance) — image+audio → prompt-directed avatar.
  // Per-second (/sec); resolution is a quality lever, not a price lever.
  // Distinct param names vs other avatars: output_resolution ("720"|"1080"),
  // pe_fast_mode, seed — mapped by the generic lipSync() dispatch.
  "omnihuman-1-5": {
    model: "omnihuman-1-5",
    credits: 405,            // 15s display anchor (27 cr/sec × 15s); real charge is per-second bucket
    cost: 2.025,             // USD display anchor
    imageParam: "image_url",
    resolutionParam: "output_resolution",
    resolutionMap: { "480p": "720", "720p": "720", "1080p": "1080" },
    defaultResolution: "1080",
    supportsFastMode: true,
    supportsSeed: true,
    extraParams: {},
  },

  "longcat-avatar-1-6": {
    model: "longcat/avatar-1-6",
    credits: 180,
    cost: 0.9,
    kieCreditsPerAudioSecond: 12,
    lowResolutionCreditsPerAudioSecond: 6,
    optionalLipSyncPrompt: true,
    maxPromptChars: MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER["longcat-avatar-1-6"],
    supportsSeed: true,
    resolutionParam: "resolution",
    resolutionMap: { "480p": "480p", "720p": "720p" },
    defaultResolution: "720p",
    inputFields: ["image_url", "audio_url", "resolution", "prompt", "seed", "nsfw_checker"],
    extraParams: { nsfw_checker: true },
    safetyLevers: [{ ...NSFW_CHECKER_LEVER, shipped: true }],
  },

  // OmniHuman 2.0 (ByteDance) — a different model from 1.5, offered beside it.
  // docs: docs.kie.ai/market/omnihuman-2-0 (schema read 2026-11-11).
  // input: image_urls (exactly ONE image, as a one-element array), audio_url
  // (wav/mp3, 4–300 s, < 15 MB), prompt (optional, ≤ 300 chars),
  // enable_watermark (defaults to TRUE upstream — always sent false). No
  // mask_url, output_resolution, pe_fast_mode or seed: the body is exactly
  // those four keys (`inputFields`). Output: a 720p MP4 as long as the audio.
  // KIE bills 14 credits per second of output. The run is charged per second
  // of its audio at the `omnihuman-2-0:per-second` row (LIP_SYNC_AUDIO_RATES);
  // `credits` / `cost` below are a 15 s display anchor only.
  "omnihuman-2-0": {
    model: "omnihuman-2-0",
    credits: 210,
    cost: 1.05,
    imageParam: "image_urls",
    imageAsList: true,
    maxPromptChars: MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER["omnihuman-2-0"],
    kieCreditsPerAudioSecond: 14,
    inputFields: ["image_urls", "audio_url", "prompt", "enable_watermark"],
    extraParams: { enable_watermark: false },
  },

  // Volcengine video-to-video lip sync (AI dubbing). VIDEO input (video_url +
  // audio_url) — routed through the KIE `lipSyncVideo` path, NOT the image+prompt
  // `lipSync` path. A run is charged for each second of its audio (the
  // volcengine-lipsync:<N>s rows, built from the per-second rate here);
  // `credits` / `cost` are a 15 s display anchor only.
  "volcengine-lipsync": {
    model: "volcengine/video-to-video-lip-sync",
    inputKind: "video",
    credits: 120,
    cost: 0.6,
    kieCreditsPerAudioSecond: 8,
    extraParams: {},
  },
}

// =============================================================================
// MUSIC GENERATION MODELS
// =============================================================================
export const KIE_MUSIC_MODELS: Record<string, KieModelConfig> = {
  "suno": {
    model: "suno/v4",
    credits: 12,
    cost: 0.06,  // (per generation, same price for v4/v5)
  },
  "suno-v5": {
    model: "suno/v5",
    credits: 12,
    cost: 0.06,  // (per generation)
  },
  "suno-v5_5": {
    model: "suno/v5_5",
    credits: 12,
    cost: 0.06,  // (per generation)
  },
  // V6 family (2026-09): 12 KIE credits per generate request, same as every
  // prior version (kie.ai/suno-api "Generate Music costs 12 credits per request").
  "suno-v6_1": { model: "suno/v6_1", credits: 12, cost: 0.06 },
  "suno-v6_1_wild": { model: "suno/v6_1_wild", credits: 12, cost: 0.06 },
  "suno-v6": {
    model: "suno/v6",
    credits: 12,
    cost: 0.06,  // (per generation)
  },
  "suno-v6_wild": {
    model: "suno/v6_wild",
    credits: 12,
    cost: 0.06,  // (per generation)
  },
  "suno-v6_mini": {
    model: "suno/v6_mini",
    credits: 12,
    cost: 0.06,  // (per generation)
  },
}

// =============================================================================
// TEXT-TO-SPEECH MODELS
// Verified against docs.kie.ai - 2024
// =============================================================================
export const KIE_TTS_MODELS: Record<string, KieModelConfig> = {
  "elevenlabs-turbo": {
    model: "elevenlabs/text-to-speech-turbo-2-5",
    credits: 6,
    cost: 0.03,  // per 1K chars
  },
  "elevenlabs-multilingual": {
    model: "elevenlabs/text-to-speech-multilingual-v2",
    credits: 12,
    cost: 0.06,  // per 1K chars
  },
  // Legacy alias — maps to turbo at runtime in audio.ts
  "elevenlabs": {
    model: "elevenlabs/text-to-speech-turbo-2-5",
    credits: 6,
    cost: 0.03,
  },
  // Google's Gemini speech (one speaker; kie/gemini-tts.ts sends it). KIE bills
  // by the tokens a run used, so a job records its task's `creditsConsumed`;
  // `credits` / `cost` are the measured KIE credits per 1,000 characters of a
  // calm narration (2026-11-12 probes), used only when a record carries none.
  "gemini-3-8-flash-lite-tts": {
    model: GEMINI_TTS_WIRE_MODELS["gemini-3-8-flash-lite-tts"]!,
    credits: 1.46,
    cost: 0.0073, // per 1K chars, measured
    costFromTaskRecord: true,
  },
  "gemini-3-8-flash-tts": {
    model: GEMINI_TTS_WIRE_MODELS["gemini-3-8-flash-tts"]!,
    credits: 2.13,
    cost: 0.01065, // per 1K chars, measured
    costFromTaskRecord: true,
  },
  "gemini-3-1-flash-tts": {
    model: GEMINI_TTS_WIRE_MODELS["gemini-3-1-flash-tts"]!,
    credits: 5.05,
    cost: 0.02525, // per 1K chars, measured
    costFromTaskRecord: true,
  },
  "gemini-2-5-pro-tts": {
    model: GEMINI_TTS_WIRE_MODELS["gemini-2-5-pro-tts"]!,
    credits: 6.27,
    cost: 0.03135, // per 1K chars, measured
    costFromTaskRecord: true,
  },
}

// =============================================================================
// AUDIO ISOLATION MODELS
// =============================================================================
// No lane calls this since 2026-11-18: Audio Isolation runs on ElevenLabs' own
// API (providers/elevenlabs/audio-isolation.ts). Kept for the credit audit.
export const KIE_AUDIO_ISOLATION_MODELS: Record<string, KieModelConfig> = {
  "elevenlabs-isolation": {
    model: "elevenlabs/audio-isolation",
    credits: 29.6,
    cost: 0.148,  // /sec, variable; ~148s avg = (actual from audit)
  },
}

// =============================================================================
// SPEECH-TO-TEXT MODELS
// =============================================================================
export const KIE_STT_MODELS: Record<string, KieModelConfig> = {
  "elevenlabs-stt": {
    model: "elevenlabs/speech-to-text",
    credits: 8.58,
    cost: 0.0429,  // avg (actual from audit), variable by audio length
  },
  // NVIDIA Nemotron 3.5 Transcribe — bespoke runner (`nemotron-transcribe.ts`):
  // its answer is a resultObject plus a JSON result file, not resultUrls.
  // Per MINUTE of the decoded audio, billed by the second, any option
  // (transcript, word timings, translation): 0.3 KIE credits = $0.0015 a
  // minute. The job's provider_cost is that rate × the audio's length.
  "nemotron-3-5-transcribe": {
    model: "nvidia/nemotron-3-5-transcribe",
    credits: 0.3,
    cost: 0.0015,  // per minute of the file
  },
}

/**
 * The KIE_STT_MODELS that run on their own runner, NOT through
 * `KieAudioProvider.speechToText` (which always runs Scribe): Nemotron 3.5
 * Transcribe runs from `transcribe()` through `nemotron-transcribe.ts`. They
 * are kept off the provider's `transcription` capability (`index.ts`), so no
 * capability lookup can ever run Scribe while the job bills Nemotron.
 */
export const KIE_STT_BESPOKE_RUNNER_KEYS: ReadonlySet<string> = new Set(["nemotron-3-5-transcribe"])

// =============================================================================
// SPEECH-TO-VIDEO MODELS
// =============================================================================
export const KIE_SPEECH_TO_VIDEO_MODELS: Record<string, KieModelConfig> = {
  "wan-s2v": {
    model: "wan/2-2-a14b-speech-to-video-turbo",
    safetyLevers: [NSFW_CHECKER_LEVER],
    credits: 60,
    cost: 0.3,  // the default run: 12 cr/sec * 5s at 480p (580p 18, 720p 24 cr/sec)
    imageParam: "image_url",
    extraParams: { resolution: "480p" },
  },
}

// =============================================================================
// SPECIAL MODELS
// =============================================================================
export const KIE_SPECIAL_MODELS: Record<string, KieModelConfig> = {
  // Image + Audio -> Talking Video
  "infinitalk": {
    model: "infinitalk/image-to-video",
    credits: 168,
    cost: 0.84,  // 12 cr/sec * ~14s (720p)
  },

  // PixVerse V6 Extend: any clip by `video_url`, returned whole with the new
  // seconds joined on. Never routed through this table (pixverse-extend.ts
  // sends it directly); listed so the admin credit audit maps KIE's
  // `pixverse-v6/extend` records to `pixverse-v6-extend`. `credits`/`cost` are
  // its default run (5 s @720p with sound), for audit logging only; a run is
  // priced on its own rows (`pixverseExtendCreditId`).
  "pixverse-v6-extend": {
    model: PIXVERSE_V6_EXTEND_WIRE_MODEL,
    credits: 48,
    cost: 0.24,
  },

  // Grok Extend: one of Grok's own clips by `task_id`, returned whole with the
  // new seconds joined on. Never routed through this table (grok-extend.ts
  // sends it directly); listed so the admin credit audit maps KIE's
  // `grok-imagine/extend` records to `grok-extend`. `credits`/`cost` are a 6 s
  // extension of a 720p source, for audit logging only; a run is priced on its
  // own rows (`grokExtendCreditId`, at the source's resolution).
  "grok-extend": {
    model: GROK_EXTEND_WIRE_MODEL,
    credits: 27,
    cost: 0.135,
  },

}

// =============================================================================
// RESOLUTION LEVER
// =============================================================================

/**
 * Providers whose params adapter reads `input.resolution` rather than
 * `options.resolution`, and therefore DEPEND on the generic forwarder writing
 * it — even though their KIE config declares no `resolution` in `extraParams`.
 *
 * minimax-h3: `applyMinimaxH3Params` (kie/minimax-h3-request.ts) normalises
 * `input.resolution` and always sends the result, which is what pins the render
 * to the tier billing collapsed to. Strip the assignment and every H3 run
 * silently renders the 2K default while being billed off the request's 768P
 * anchor (app-reports triage, ruling R2). The membership is checked against
 * `MINIMAX_H3_PROVIDERS` in `__tests__/kie-resolution-lever.test.ts`, so a
 * future H3 SKU cannot re-open that hole.
 *
 * The seedance family is the MIRROR case and is deliberately absent: it reads
 * `options.resolution` itself, which is why the generic forwarder already
 * excludes it via `isSeedance2Provider`.
 */
export const RESOLUTION_CONSUMING_PARAM_ADAPTERS: ReadonlySet<string> = new Set(["minimax-h3"])

/**
 * True when this KIE video SKU may receive a `resolution` in its request body.
 *
 * KIE resolves a market operation as `Market_<model>_<resolution>_<duration>`,
 * so injecting a resolution into a SKU that has none produces
 * "Operation not found: Market_kling_v2-5-turbo-text-to-video-pro_480p_10"
 * (app-reports 11.3, 2 rows) — a client-side bug, not a KIE registry gap.
 *
 * This asks "does the SKU's SCHEMA declare the param", which is deliberately
 * separate from "does it have a pinned default":
 *   - `extraParams.resolution` — declares the param AND pins a value we send on
 *     every request.
 *   - `acceptsResolution` — declares the param and NOTHING else, so a request
 *     with no user choice carries no `resolution` key at all.
 * Both are levers; only the first changes an intent-less request.
 *
 * The model config is the authority here, NOT MODEL_CATALOG: `grok` takes a
 * resolution while declaring no catalog `resolutions`, so a catalog-based gate
 * would drop a real parameter. The adapter set covers the inverse case (see
 * RESOLUTION_CONSUMING_PARAM_ADAPTERS).
 *
 * `resolutionMap` / `defaultResolution` are deliberately NOT consulted: they
 * feed `buildLipSyncInput` only and never reach the video builders, so honouring
 * them here would hand a future lip-sync-shaped SKU the incident payload.
 */
export function kieModelAcceptsResolution(provider: string, modelConfig: KieModelConfig | undefined): boolean {
  if (RESOLUTION_CONSUMING_PARAM_ADAPTERS.has(provider)) return true
  if (!modelConfig) return false
  return modelConfig.acceptsResolution === true || modelConfig.extraParams?.resolution !== undefined
}

// =============================================================================
// SEED WIRE TYPE
// =============================================================================

/**
 * `seed` in the JSON type this SKU's KIE schema declares (see
 * `KieModelConfig.seedType`), or undefined when it is outside the range the
 * SKU declares (`seedRange`), for the caller to drop. Only a number on a
 * `"string"` SKU changes; any other value, and every SKU that declares
 * nothing, passes through untouched, so those models send exactly what they
 * sent before.
 */
export function kieSeedForWire(modelConfig: Pick<KieModelConfig, "seedType" | "seedRange">, seed: unknown): unknown {
  if (!kieSeedInRange(modelConfig, seed)) return undefined
  return modelConfig.seedType === "string" && typeof seed === "number" ? String(seed) : seed
}

/**
 * Whether `seed` fits the range this SKU declares (`KieModelConfig.seedRange`):
 * a whole number, given as a number or a numeric string, from `min` to `max`.
 * A SKU that declares no range takes every seed, as before.
 */
export function kieSeedInRange(modelConfig: Pick<KieModelConfig, "seedRange">, seed: unknown): boolean {
  const range = modelConfig.seedRange
  if (!range) return true
  const n = typeof seed === "number" ? seed : typeof seed === "string" && seed.trim() !== "" ? Number(seed) : Number.NaN
  return Number.isInteger(n) && n >= range.min && n <= range.max
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

export type KieCategory = "image" | "video" | "video-to-video" | "text-to-video" | "motion-transfer" | "video-upscale" | "lip-sync" | "speech-to-video" | "music" | "tts" | "audio-isolation" | "stt" | "special"

/**
 * Get KIE.ai model config for a given category and provider
 */
export function getKieModelConfig(
  category: KieCategory,
  provider: string
): KieModelConfig | null {
  switch (category) {
    case "image":
      return KIE_IMAGE_MODELS[provider] ?? null
    case "video":
      return KIE_VIDEO_MODELS[provider] ?? null
    case "video-to-video":
      // Only Wan 2.6 supports V2V (Replicate models don't support video input!)
      return KIE_VIDEO_TO_VIDEO_MODELS[provider] ?? null
    case "text-to-video":
      return KIE_TEXT_TO_VIDEO_MODELS[provider] ?? null
    case "motion-transfer":
      return KIE_MOTION_TRANSFER_MODELS[provider] ?? null
    case "video-upscale":
      return KIE_VIDEO_UPSCALE_MODELS[provider] ?? null
    case "lip-sync":
      return KIE_LIP_SYNC_MODELS[provider] ?? null
    case "speech-to-video":
      return KIE_SPEECH_TO_VIDEO_MODELS[provider] ?? null
    case "music":
      return KIE_MUSIC_MODELS[provider] ?? null
    case "tts":
      return KIE_TTS_MODELS[provider] ?? null
    case "audio-isolation":
      return KIE_AUDIO_ISOLATION_MODELS[provider] ?? null
    case "stt":
      return KIE_STT_MODELS[provider] ?? null
    case "special":
      return KIE_SPECIAL_MODELS[provider] ?? null
    default:
      return null
  }
}

/**
 * Check if a provider is supported on KIE.ai for a given category
 */
export function isKieSupported(
  category: KieCategory,
  provider: string
): boolean {
  return getKieModelConfig(category, provider) !== null
}

/**
 * Get cost for a KIE.ai model
 */
export function getKieCost(
  category: KieCategory,
  provider: string
): number {
  const cfg = getKieModelConfig(category, provider)
  return cfg?.cost ?? 0
}

/**
 * Get allowed durations for a video model
 * Returns array of allowed duration values in seconds
 */
export function getAllowedDurations(
  category: "video" | "text-to-video",
  provider: string
): number[] {
  const cfg = getKieModelConfig(category, provider)
  return cfg?.allowedDurations ?? [5]  // Default to 5 seconds if not specified
}

/**
 * Check if a video model supports start + end frame (2 images -> video)
 */
export function supportsEndFrame(
  category: "video" | "text-to-video",
  provider: string
): boolean {
  const cfg = getKieModelConfig(category, provider)
  return cfg?.supportsEndFrame ?? false
}

/**
 * Get the end frame parameter name for a video model
 * Returns undefined if model doesn't support end frame or uses array format (VEO)
 */
export function getEndFrameParam(
  category: "video" | "text-to-video",
  provider: string
): string | undefined {
  const cfg = getKieModelConfig(category, provider)
  return cfg?.endFrameParam
}

// =============================================================================
// Content-filter levers, read from every table above
// =============================================================================

/** A model whose provider exposes a content-filter setting, and what the request is keyed by. */
export interface ProviderSafetyEntry {
  /** Our own model id: what the admin's setting is stored under. */
  readonly modelId: string
  /** What the provider's API calls it, where that differs per endpoint. */
  readonly wireModel: string
  readonly levers: readonly SafetyLever[]
}

const SAFETY_TABLES: ReadonlyArray<Record<string, KieModelConfig>> = [
  KIE_IMAGE_MODELS, KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_TO_VIDEO_MODELS, KIE_MOTION_TRANSFER_MODELS,
  KIE_VIDEO_UPSCALE_MODELS, KIE_LIP_SYNC_MODELS, KIE_MUSIC_MODELS, KIE_TTS_MODELS, KIE_AUDIO_ISOLATION_MODELS, KIE_STT_MODELS,
  KIE_SPEECH_TO_VIDEO_MODELS, KIE_SPECIAL_MODELS,
]

/** The Seedance 2.5 finalize endpoint carries no config of its own (seedance-draft.ts sends it directly). */
const SEEDANCE_DRAFT_FINALIZE_WIRE_MODEL = "bytedance/seedance-2-5-draft"

/**
 * Seedream 5.5's layer decomposition: one image in, a base picture and its
 * layers out. No routing config of its own — layer-decomposition.ts sends it
 * directly — so it is no image model any menu offers. Its model key names it
 * to the egress seam, the Admin → Provider Safety page and a job's `model`.
 * Doc: https://docs.kie.ai/market/seedream/5-5-layer-decomposition (read 2026-11-11).
 */
export const LAYER_DECOMPOSITION_WIRE_MODEL = "seedream/5-5-layer-decomposition"
export const LAYER_DECOMPOSITION_MODEL_KEY = "seedream-5-5-layer-decomposition"

/**
 * Nano Banana 3's layer decomposition (Split into Layers' second model): one
 * image in, a background with the elements removed and one full-canvas
 * transparent PNG per layer out. It takes a layer count (3 to 6 with the
 * background, or auto: the model decides) and layer descriptions (3 to 6, the
 * background's first), each sent only when set (decided 2026-12-19). Its
 * `aspect_ratio` is never sent: with it set, the task returned the background
 * alone and no layers (decided 2026-12-21). Sent directly by nb3-layer-decomposition.ts, like the
 * Seedream one. It takes no content-filter parameter. KIE bills each returned
 * image at the resolution sent, at Nano Banana 3's per-image figure
 * (`NANO_BANANA_KIE_CREDITS`).
 * Doc: https://docs.kie.ai/market/google/nano-banana-3-layer-decomposition (read 2026-12-10).
 */
export const NB3_LAYER_DECOMPOSITION_WIRE_MODEL = "nano-banana-3-layer-decomposition"
export const NB3_LAYER_DECOMPOSITION_MODEL_KEY = "nano-banana-3-layer-decomposition"

/**
 * Nano Banana 3 Segment (the Segment Objects node): one picture in, one
 * transparent PNG per named object out, in the names' order. It takes object
 * names (1 to 6) and/or a marked copy of the picture (a red box or circle
 * around what to cut), a placement (`original` or `centered`), a resolution
 * (1K to 8K) and an extra instruction. Sent directly by nb3-segment.ts, like
 * the layer decomposition: no routing config of its own, so it is no image
 * model any menu offers and is never offered to an image route (decided
 * 2026-12-19, image-route-scope.ts). It takes no content-filter parameter. KIE
 * bills each returned image by its size; the task's own record
 * (`creditsConsumed`) is what a job records, else Nano Banana 3's per-image
 * figure at the resolution sent (`NANO_BANANA_KIE_CREDITS`).
 * Doc: https://docs.kie.ai/market/google/nano-banana-3-segment (read 2026-12-22).
 */
export const NB3_SEGMENT_WIRE_MODEL = "nano-banana-3-segment"
export const NB3_SEGMENT_MODEL_KEY = "nano-banana-3-segment"

/**
 * Seed3D 3.0's image to 3D (the Image to 3D node): one to six photos of an
 * object in, one 3D model file out, delivered as a temporary ZIP package. Sent
 * directly by seed3d-image.ts: no routing config of its own, so it is no image
 * model any menu offers and is never offered to an image route. It takes no
 * content-filter parameter. Unknown fields are refused, so the body is
 * allow-listed. A failed task is not billed.
 * Doc: https://docs.kie.ai/market/bytedance/seed3d-3-0-image-to-3d (read 2026-12-27).
 */
export const SEED3D_IMAGE_WIRE_MODEL = "bytedance/seed3d-3-0-image-to-3d"
export const SEED3D_IMAGE_MODEL_KEY = "seed3d-3-image-to-3d"

/**
 * The provider's listed figure for one model, in hundredths of a KIE credit
 * (so sums are exact), by geometry quality and texture (read 2026-12-27). The
 * file format, the face count, the geometry detail and the number of photos
 * do not change it. A job's provider cost records the task's own figure when
 * its record states one, else these (seed3d-image.ts `seed3dImageCostUsd`).
 * Unmeasured on a real run.
 */
export const SEED3D_IMAGE_KIE_HUNDREDTHS = {
  none: { low: 3024, medium: 3888, high: 7344, xhigh: 9072, ultra: 39312 },
  "4k": { low: 8208, medium: 9072, high: 12528, xhigh: 14256, ultra: 44496 },
  "8k": { low: 10800, medium: 11664, high: 15120, xhigh: 16848, ultra: 47088 },
} as const

/**
 * Seed3D 3.0's mesh texturing (the Texture a Mesh node): one 3D model, a GLB
 * file, and one to six photos of the same object in; the model textured, as a
 * temporary ZIP package, out. Sent directly by seed3d-texture.ts: no routing
 * config of its own, so no menu offers it. `mesh_url` must be a direct link to
 * a GLB (no ZIP package, no other 3D format). It takes no content-filter
 * parameter. Unknown fields are refused, so the body is allow-listed. A failed
 * task is not billed.
 * Doc: https://docs.kie.ai/market/bytedance/seed3d-3-0-mesh-to-texture (read 2026-12-27).
 */
export const SEED3D_TEXTURE_WIRE_MODEL = "bytedance/seed3d-3-0-mesh-to-texture"
export const SEED3D_TEXTURE_MODEL_KEY = "seed3d-3-mesh-to-texture"

/**
 * The provider's listed figure for one textured model, in hundredths of a KIE
 * credit, by texture size (read 2026-12-27). The file format, the UV setting
 * and the number of photos do not change it. A job's provider cost records the
 * task's own figure when its record states one, else these
 * (seed3d-texture.ts `seed3dTextureCostUsd`). Unmeasured on a real run.
 */
export const SEED3D_TEXTURE_KIE_HUNDREDTHS = { "4k": 5184, "8k": 7776 } as const

/**
 * Kling 4.0's long image (the Long Image node): one very tall picture, a
 * webpage design or a product detail page. No routing config of its own —
 * long-image.ts sends it directly — so it is no image model any menu offers.
 * Its model key names it to the egress seam, a job's `model` and its
 * provider cost. It takes no content-filter parameter.
 * Doc: https://docs.kie.ai/market/kling-4-0/long-image (read 2026-11-27).
 */
export const LONG_IMAGE_WIRE_MODEL = "kling-4-0/long-image"
export const LONG_IMAGE_MODEL_KEY = "kling-4-long-image"

/**
 * The provider's listed figure for one long picture, in hundredths of a KIE
 * credit (so sums are exact), by mode, page length and size (decided
 * 2026-11-22), and for each picture sent. The job's provider cost records the
 * task's own figure when its record states one, else these
 * (image-cost.ts `longImageCostUsd`). Unmeasured on a real run.
 */
export const LONG_IMAGE_KIE_HUNDREDTHS = {
  webpage: { "1K": 9900, "2K": 10750 },
  ecommerce: {
    short: { "1K": 4250, "2K": 5100 },
    medium: { "1K": 8450, "2K": 9900 },
    long: { "1K": 14100, "2K": 15500 },
  },
} as const
export const LONG_IMAGE_INPUT_IMAGE_KIE_HUNDREDTHS = 50

let entries: readonly ProviderSafetyEntry[] | null = null

/** Every KIE model with a content-filter lever, one entry per endpoint. */
export function kieSafetyEntries(): readonly ProviderSafetyEntry[] {
  if (entries) return entries
  const list: ProviderSafetyEntry[] = []
  for (const table of SAFETY_TABLES) {
    for (const [modelId, config] of Object.entries(table)) {
      if (config.safetyLevers?.length) list.push({ modelId, wireModel: config.model, levers: config.safetyLevers })
    }
  }
  list.push({ modelId: "seedance-2-5-hd", wireModel: SEEDANCE_DRAFT_FINALIZE_WIRE_MODEL, levers: [NSFW_CHECKER_LEVER] })
  // Its content filter (`nsfw_checker`) is not sent, as on the Seedream 5 models: KIE's default (off) applies until an admin sets it.
  list.push({ modelId: LAYER_DECOMPOSITION_MODEL_KEY, wireModel: LAYER_DECOMPOSITION_WIRE_MODEL, levers: [NSFW_CHECKER_LEVER] })
  entries = list
  return list
}

/** Every KIE model id with no content-filter lever (the page says so). */
export function kieModelIdsWithoutSafetyLever(): readonly string[] {
  const withLever = new Set(kieSafetyEntries().map((e) => e.modelId))
  const without = new Set<string>()
  for (const table of SAFETY_TABLES) for (const modelId of Object.keys(table)) if (!withLever.has(modelId)) without.add(modelId)
  return [...without]
}

export function kieSafetyEntryByWireModel(wireModel: string): ProviderSafetyEntry | null {
  return kieSafetyEntries().find((e) => e.wireModel === wireModel) ?? null
}

export function kieSafetyEntryByModelId(modelId: string): ProviderSafetyEntry | null {
  return kieSafetyEntries().find((e) => e.modelId === modelId) ?? null
}
