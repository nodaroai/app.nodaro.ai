/**
 * Build composite credit model identifiers for variable pricing.
 * Shared between frontend and backend.
 */

import {
  HIGH_QUALITY_PROVIDERS,
  TWO_K_RESOLUTION_PROVIDERS,
  RESOLUTION_2K_4K_TIERED_PROVIDERS,
  RESOLUTION_8K_TIERED_PROVIDERS,
  IDEOGRAM_PROVIDERS,
  DURATION_PRICED_PROVIDERS,
  AUDIO_ADDON_PROVIDERS,
  MODE_ADDON_PROVIDERS,
  RESOLUTION_VIDEO_REF_PRICING,
  RESOLUTION_DURATION_PRICING,
  VEO_RESOLUTION_TIERED_PROVIDERS,
  VIDEO_DURATION_TIERS,
  pricedOutputDurationSec,
  videoHdrResolution,
  snapToNearestDuration,
  videoDefaultResolution,
  MOTION_DURATION_TIERS,
  T2I_TO_I2I_VARIANT,
  isVeoProvider,
  isMinimaxH3Provider,
  isGeminiOmniProvider,
  geminiOmniRenderResolution,
  geminiOmniEditSec,
  isGeminiOmniPerSecondProvider,
  speaksWan3Request,
  isViduQ4Provider,
  isKling4Provider,
  normalizeKling4Resolution,
  isKling4FlashProvider,
  KLING_4_FLASH_RESOLUTION,
  isKling3Provider,
  kling3SettingsAsRun,
  isWan27VideoProvider,
  normalizeWan27VideoResolution,
  kling3PricedResolution,
  isSeedanceV1Provider,
  seedanceV1RenderResolution,
  isHailuoSizedProvider,
  hailuoRender,
  isKling3OmniProvider,
  kling3OmniResolution,
  isMagi2Provider,
  MAGI_2_RESOLUTION,
  isMuseVideo2Provider,
  MUSE_VIDEO_2_RESOLUTION,
  isGrokVideo15Provider,
  normalizeGrokVideo15Resolution,
  isPixverseV6MaxProvider,
  normalizePixverseV6MaxQuality,
  isLtx25Provider,
  normalizeLtx25Resolution,
  videoDurationCappedAt,
  VIDEO_REF_RATE_PROVIDERS,
  normalizeMinimaxH3Resolution,
  normalizeWan3Resolution,
  normalizeViduQ4Resolution,
  REF_VIDEO_INPUT_PRICE_HEAD,
  videoAudioPricedOn,
  type VideoAudioRequest,
  canonicalVideoProvider,
  isTailExtendProvider,
  isPixverseExtendProvider,
  PIXVERSE_V6_EXTEND_PROVIDER,
  isGrokExtendProvider,
  grokImagineResolution,
  resolveVideoProviderForMode,
  isGrokExtendSourceModel,
  GROK_EXTEND_SOURCE_NODE_TYPES,
  GROK_EXTEND_PROVIDER,
  type CatalogExtendProvider,
  type SeedanceExtendProvider,
  type TailExtendProvider,
  SUNO_ACTIVE_MODELS,
  DEFAULT_SUNO_MODEL,
  type SunoMashupVocals,
} from "./model-constants.js"
import { wanRun } from "./wan-run.js"
import { FRAME_REFS_PRICE_PART, pricesFramesWithReferencesApart } from "./frames-with-references.js"
import {
  SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
  SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER,
  SEEDANCE_EXTEND_SENT_PRICED_PROVIDER,
  isSeedanceExtendPricedBySecondsSent,
  type SentPricedSeedanceExtendProvider,
  seedanceExtendAddedSec,
  seedanceExtendSourceRefused,
  seedanceExtendMeasuredSentSec,
  seedanceExtendSentSec,
  seedanceExtendUnits,
} from "./seedance-extend-rate.js"
import { extendRunQuoteCreditIdOf } from "./extend-run-quote.js"
import { geminiOmniExtendQuoteCreditId } from "./gemini-omni-extend-quote.js"
import { unitQuoteCreditId } from "./credit-estimators/unit-quote.js"
import { isFlux2Model, FLUX2_RES_MP, type Flux2Model } from "./flux2-pricing.js"
import {
  GPT_IMAGE_2_6_DEFAULT_QUALITY,
  GPT_IMAGE_2_6_DEFAULT_RESOLUTION,
  GPT_IMAGE_2_6_MAX_INPUT_IMAGES,
  GPT_IMAGE_2_6_QUALITIES,
  GPT_IMAGE_2_6_RESOLUTIONS,
  gptImage26PricedFormat,
  isGptImage26I2i,
  isGptImage26Tiered,
  type GptImage26TieredModel,
  type ImageFormatLevers,
} from "./gpt-image-2-6.js"
import { isMinimaxH3Image, minimaxH3ImageCreditId } from "./minimax-h3-image.js"
import { flux3KleinCreditId, isFlux3Klein } from "./flux-3-klein.js"
import { ideogram46DevCreditId, isIdeogram46Dev } from "./ideogram-4-6-dev.js"
import { isKlingImage4, klingImage4CreditId } from "./kling-image-4.js"
import {
  SEEDREAM_5_5_I2I,
  SEEDREAM_5_5_MAX_INPUT_IMAGES,
  isSeedream55,
  isSeedream55I2i,
  seedream55Resolution,
  type Seedream55Model,
} from "./seedream-5-5.js"
import { VIDEO_DURATION_AUTO } from "./video-duration-auto.js"
import { NANO_BANANA_3_UPSCALE_DEFAULT_RESOLUTION, NANO_BANANA_3_UPSCALE_MODEL_ID, nanoBanana3UpscaleResolution } from "./upscale-factors.js"
import { explicitFourKOf } from "./explicit-4k.js"
import { uiResolutionFill } from "./video-ui-defaults.js"
import { MODEL_CATALOG, autoAspectNeedsSourceImage, autoRendersSourceSize, autoSourcePricedResolution, normalizeModelInput, normalizeVideoRequestParams, defaultResolutionFor, type ModelInputAdjustment, type SourceImageSize } from "./model-catalog.js"

/**
 * The megapixel tier a Flux 2 credit identifier is keyed on, for ANY incoming
 * `resolution` value.
 *
 * Flux 2 is the only family whose identifier INTERPOLATES the resolution
 * instead of matching it against a known set, and its callers are not
 * guaranteed to hand it a Flux 2 value:
 *   - the multi-provider cost preview prices one node's data against EVERY
 *     selected provider (`frontend/src/ee/hooks/use-providers-credits-sum.ts`),
 *     so a node whose `resolution` is "2K" (the flux / nano-banana-pro value
 *     space) reaches this branch verbatim;
 *   - node data written straight into workflow JSON by an agent, an import or
 *     a template never ran the config panel's provider-change fail-safe.
 * Interpolating that produced the off-grid id `flux-2-pro:2KMP:0ref`, which no
 * pricing row can answer — every cost badge 503'd `price_not_configured`
 * (18 production app-reports, 2026-09-07..14).
 *
 * A value off the grid snaps to the model's DEFAULT tier — the same `preferred`
 * value `normalizeModelInput` uses — so the preview asks for exactly the id the
 * route will reserve (both routes and the orchestrator normalize through
 * `resolveNormalizedImageGen` first, which makes this snap a no-op for them).
 * An ABSENT resolution keeps its long-standing meaning ("this caller has no
 * resolution dimension at all") and stays on 1 MP rather than moving to the
 * model default, which would silently re-price every resolution-less node.
 */
function flux2MegapixelTier(model: Flux2Model, resolution?: string): string {
  const bare = (v: string) => v.replace(/\s*MP$/i, "").trim()
  const raw = typeof resolution === "string" ? bare(resolution) : ""
  if (raw === "") return "1"
  // Numeric match so "2.0"/" 2 MP" land on the same grid point as "2", and the
  // GRID's own spelling is what gets emitted — returning the caller's "2.0"
  // would build ":2.0MP:", another id no pricing row carries.
  const tier = FLUX2_RES_MP.find((t) => Number(t) === Number(raw))
  return tier ?? bare(defaultResolutionFor(model) ?? "1 MP")
}

/**
 * The price id of a GPT Image 2.6 Flare or Sunburst run: `<id>:<quality>:<size>`,
 * and on an edit `<id>:<quality>:<size>:<N>ref`, N being the input images.
 * PNG, JPEG and WebP cost the same, so they share those ids. Only a format that
 * prices differently adds a part of its own:
 *  - a GIF takes no size (it is 512 pixels a frame) and is priced by its band
 *    of frames: `<id>:<quality>:gif-<band>`, on an edit `…:gif-<band>:<N>ref`
 *    (`gpt-image-2-6-flare:medium:gif-9-12`);
 *  - an SVG is priced at its size and its level of detail:
 *    `<id>:<quality>:<size>:svg-<level>`, on an edit `…:svg-<level>:<N>ref`
 *    (`gpt-image-2-6-flare-i2i:high:2K:svg-detailed:3ref`).
 *
 * A value off the grid (a stored node, the multi-provider preview pricing one
 * node's data against every model) lands on the default rather than building
 * an id no row answers. A text-to-image id sent input images runs on the edit
 * endpoint, so a caller that does not swap the model first (the entity routes,
 * a pipeline pin) is priced there too. An edit always has at least its source.
 */
function gptImage26CreditId(
  provider: GptImage26TieredModel,
  quality: string | undefined,
  resolution: string | undefined,
  referenceImageCount: number | undefined,
  imageFormat: ImageFormatLevers | undefined,
): string {
  const q = (GPT_IMAGE_2_6_QUALITIES as readonly string[]).includes(quality ?? "") ? quality : GPT_IMAGE_2_6_DEFAULT_QUALITY
  const r = (GPT_IMAGE_2_6_RESOLUTIONS as readonly string[]).includes(resolution ?? "") ? resolution : GPT_IMAGE_2_6_DEFAULT_RESOLUTION
  const images = Math.trunc(referenceImageCount ?? 0)
  const model = !isGptImage26I2i(provider) && images > 0 ? T2I_TO_I2I_VARIANT[provider]! : provider
  const format = gptImage26PricedFormat(imageFormat)
  const base = format?.kind === "gif"
    ? `${model}:${q}:gif-${format.band}`
    : format?.kind === "svg"
      ? `${model}:${q}:${r}:svg-${format.level}`
      : `${model}:${q}:${r}`
  if (!isGptImage26I2i(model)) return base
  return `${base}:${Math.min(Math.max(1, images), GPT_IMAGE_2_6_MAX_INPUT_IMAGES)}ref`
}

/**
 * The price id of a Seedream 5.5 run: `seedream-5-5:<size>`, and on an edit
 * `seedream-5-5-i2i:<size>:<N>ref`, N being the input images (1 to 10). Each
 * size has its own id, 1K and 1.5K at the same price.
 *
 * A size off its list (a stored node, the multi-provider preview pricing one
 * node's data against every model) or none lands on the default, 2K, which is
 * what the provider renders with none. A text-to-image id sent input images
 * runs on the edit endpoint (the provider swaps it), so a caller that does not
 * swap the model first (the entity routes, a pipeline pin) is priced there too.
 * An edit always has at least its source, and is priced for at most the images
 * the provider takes (what a request holds past it is not sent).
 */
function seedream55CreditId(
  provider: Seedream55Model,
  resolution: string | undefined,
  referenceImageCount: number | undefined,
): string {
  const size = seedream55Resolution(resolution)
  const images = Math.trunc(referenceImageCount ?? 0)
  const model = !isSeedream55I2i(provider) && images > 0 ? SEEDREAM_5_5_I2I : provider
  if (!isSeedream55I2i(model)) return `${model}:${size}`
  return `${model}:${size}:${Math.min(Math.max(1, images), SEEDREAM_5_5_MAX_INPUT_IMAGES)}ref`
}

/**
 * Compute composite model identifier for variable credit pricing.
 * Examples: "gpt-image:high", "flux:2K", "nano-banana-pro:4K", "ideogram:TURBO",
 *           "flux-2-pro:2MP", "flux-2-max:2MP:1ref" (Flux 2 — billed per megapixel).
 *
 * For image models, uses quality/resolution/renderingSpeed and (Flux 2) the output
 * megapixel count plus (Flux 2 Max) the number of reference images attached at request time.
 * For video models, uses duration/sound params when the model has variable pricing.
 */
export function buildCreditModelIdentifier(
  provider: string,
  quality?: string,
  resolution?: string,
  renderingSpeed?: string,
  targetResolution?: string,
  referenceImageCount?: number,
  /** The output format, a GIF's frames and an SVG's level: read only by a model whose price depends on them (GPT Image 2.6). */
  imageFormat?: ImageFormatLevers,
  /** The images a set asks for (2 to 10): read only by a model that makes sets (Kling Image 4.0). */
  imageSetCount?: number,
): string {
  // Flux 2 family: billed per output megapixel AND per reference image (each
  // ref counts as input megapixels). Resolution arrives as "N MP" strings (the
  // UI value space); strip the unit. ALL three models encode the ref count
  // (capped at 8): Pro/Klein i2i always carry the source image as a ref and
  // their cost formula charges per input MP, so the reserved identifier must
  // reflect refs (there is no metered true-up to correct an under-reserved tier).
  if (isFlux2Model(provider)) {
    return `${provider}:${flux2MegapixelTier(provider, resolution)}MP:${Math.min(referenceImageCount ?? 0, 8)}ref`
  }
  if (isGptImage26Tiered(provider)) {
    return gptImage26CreditId(provider, quality, resolution, referenceImageCount, imageFormat)
  }
  // MiniMax H3 Image: by size, and on an edit by its reference images
  // (`minimax-h3-image:2K`, `minimax-h3-image-i2i:4K:3ref`).
  if (isMinimaxH3Image(provider)) {
    return minimaxH3ImageCreditId(provider, resolution, referenceImageCount)
  }
  if (isSeedream55(provider)) {
    return seedream55CreditId(provider, resolution, referenceImageCount)
  }
  // Kling Image 4.0: by size, by input item (an image or a named subject) and,
  // for a set, by the images it asks for (`kling-image-4:8K`,
  // `kling-image-4-i2i:2K:3ref:x4`).
  if (isKlingImage4(provider)) {
    return klingImage4CreditId(provider, resolution, referenceImageCount, imageSetCount)
  }
  // FLUX 3 Klein: by size alone, the same on both ids (`flux-3-klein:2K`,
  // `flux-3-klein-i2i:4K`); images move a text-to-image id onto the edit id.
  if (isFlux3Klein(provider)) {
    return flux3KleinCreditId(provider, resolution, referenceImageCount)
  }
  // Ideogram 4.6 Dev: by size alone, the same on both ids (`ideogram-4-6-dev:2K`,
  // `ideogram-4-6-dev-i2i:4K`); images move a text-to-image id onto the edit id.
  if (isIdeogram46Dev(provider)) {
    return ideogram46DevCreditId(provider, resolution, referenceImageCount)
  }
  if (HIGH_QUALITY_PROVIDERS.has(provider) && quality === "high") {
    return `${provider}:high`
  }
  if (TWO_K_RESOLUTION_PROVIDERS.has(provider) && resolution === "2K") {
    return `${provider}:2K`
  }
  if (provider === "nano-banana-pro" && resolution === "4K") {
    return `${provider}:4K`
  }
  if (RESOLUTION_2K_4K_TIERED_PROVIDERS.has(provider) && (resolution === "2K" || resolution === "4K")) {
    return `${provider}:${resolution}`
  }
  if (RESOLUTION_8K_TIERED_PROVIDERS.has(provider) && resolution === "8K") {
    return `${provider}:8K`
  }
  // Topaz Image Upscale: 2K is default (no suffix), 4K/8K get composite identifiers
  if (provider === "topaz-image-upscale" && targetResolution && targetResolution !== "2K") {
    return `${provider}:${targetResolution}`
  }
  // Nano Banana 3 Upscale: priced by its target size, read as the run sends it
  // (`nanoBanana3UpscaleResolution`): 2K, its default, is the bare id; 4K and
  // 8K are composites.
  if (provider === NANO_BANANA_3_UPSCALE_MODEL_ID) {
    const size = nanoBanana3UpscaleResolution(targetResolution)
    return size === NANO_BANANA_3_UPSCALE_DEFAULT_RESOLUTION ? provider : `${provider}:${size}`
  }
  if (IDEOGRAM_PROVIDERS.has(provider)) {
    if (renderingSpeed === "TURBO") return `${provider}:TURBO`
    if (renderingSpeed === "QUALITY") return `${provider}:QUALITY`
  }
  return provider
}

/**
 * An image request's catalog-snapped parameters PLUS the credit identifier
 * priced off them.
 *
 * `adjustments` is the disclosure channel: every lever this changed, why, and
 * to what. Routes return it in the 200 body so a caller learns their value was
 * corrected instead of silently getting something else.
 */
export interface NormalizedImageGen {
  /** Credit identifier, priced off the SNAPPED `resolution` / `quality`. */
  identifier: string
  /** The catalog model id the params were snapped against (post T2I→I2I swap). */
  modelId: string
  aspectRatio?: string
  resolution?: string
  quality?: string
  background?: string
  /** The file the run writes (`outputFormat`); undefined is PNG. */
  outputFormat?: string
  /** A GIF's frames and the time each shows (ms); set only for a GIF. */
  gifFrames?: number
  gifFrameDurationMs?: number
  /** An SVG's level of detail; set only for an SVG. */
  svgLevel?: string
  /** The images a set asks for (2 to 10), on a model that makes sets; undefined for one image. */
  imageSetCount?: number
  /** Empty when the caller's values were already valid for `modelId`. */
  adjustments: ModelInputAdjustment[]
}

/**
 * The catalog model `resolveNormalizedImageGen` snaps against: the provider
 * (Nano Banana when none is named), or — with `swapToI2i` and references
 * attached — its i2i sibling, the model the generate-image route and the
 * workflow payload builder then send. That sibling has its OWN catalog entry
 * and lever lists. Exported so a caller that has to decide something about
 * those lists before the snap (whether a photo's size is worth reading) asks
 * about the same model the snap will use.
 */
export function normalizedImageGenModelId(opts: {
  provider: unknown
  refCount: number
  swapToI2i?: boolean
}): string {
  const provider = typeof opts.provider === "string" && opts.provider.length > 0 ? opts.provider : "nano-banana"
  return opts.swapToI2i && opts.refCount > 0 ? (T2I_TO_I2I_VARIANT[provider] ?? provider) : provider
}

/**
 * The size an ESTIMATE prices a node at when its run is on "auto" of a model
 * whose "auto" renders the source image at its own size (catalog
 * `autoRendersSourceSize`: Ideogram 4.6 Dev's edit, which a Generate Image
 * node on Ideogram 4.6 Dev moves onto once it sends `images` pictures): the
 * size `resolveNormalizedImageGen` reserves for that run, given what the
 * graph knows of the source (`sourceImage`; unknown is priced as the larger
 * size, the hold). `undefined` for every other model and ratio: the caller
 * keeps the size it had.
 */
export function estimatedAutoSourceResolution(
  provider: string,
  levers: { aspectRatio?: unknown; resolution?: unknown },
  images: number,
  sourceImage: SourceImageSize | undefined,
): string | undefined {
  return autoSourcePricedResolution(normalizedImageGenModelId({ provider, refCount: images, swapToI2i: true }), levers, sourceImage)
}
/**
 * Whether "auto" on a Generate Image request can need its photo's size: the
 * model the snap runs against (`normalizedImageGenModelId` with the swap on)
 * has no native auto, or none at the size asked (`resolution`: Seedream 5.5's
 * edit at 3K). Given the ASSEMBLED reference count, it asks about exactly that
 * model; without one — a write boundary, or a run before its references
 * assemble — about both the provider and its i2i sibling, since references may
 * yet attach. Also true when that model's "auto" renders the photo at its own
 * size and is priced by it (Ideogram 4.6 Dev's edit).
 */
export function imageGenAutoAspectNeedsSourceImage(opts: {
  provider: unknown
  aspectRatio: unknown
  refCount?: number
  /** The size the request asks, as it asks it (unset: the model's default). */
  resolution?: unknown
}): boolean {
  // Also a model whose "auto" renders the photo at its own size and is priced
  // by it (`autoRendersSourceSize`: Ideogram 4.6 Dev's edit): unread, the run
  // would be held at the larger size whatever its photo.
  const asks = (refCount: number) => {
    const modelId = normalizedImageGenModelId({ provider: opts.provider, refCount, swapToI2i: true })
    return autoAspectNeedsSourceImage(modelId, opts.aspectRatio, opts.resolution) || autoRendersSourceSize(modelId, opts.aspectRatio)
  }
  return opts.refCount === undefined ? asks(0) || asks(1) : asks(opts.refCount)
}

/**
 * The output-format levers of a request body or a node's data, typed for
 * `normalizeModelInput`: a non-string format or level is no value, and a GIF's
 * numbers may arrive as numeric strings (a form field, a FieldMapping).
 */
export function imageFormatInputOf(source: object): { outputFormat?: string; gifFrames?: number; gifFrameDurationMs?: number; svgLevel?: string } {
  const record = source as Record<string, unknown>
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
  const num = (v: unknown): number | undefined => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN
    return Number.isFinite(n) ? n : undefined
  }
  return {
    outputFormat: str(record.outputFormat),
    gifFrames: num(record.gifFrames),
    gifFrameDurationMs: num(record.gifFrameDurationMs),
    svgLevel: str(record.svgLevel),
  }
}

/**
 * Snap an image request's catalog-governed levers to a combination the model
 * actually accepts, and price the credit identifier off the SNAPPED values.
 *
 * WHY THE SNAP LIVES HERE and not at the call site. Both image routes compute
 * their credit identifier TWICE — once in the `creditGuard` preHandler (the
 * CHECK) and once at the handler's `reserveCreditsForJob` (the DEBIT) — and a
 * dedicated test asserts the two stay byte-identical (see
 * `backend/src/routes/__tests__/generate-image.test.ts`, "CHECK === DEBIT").
 * `resolution` and `quality` are pricing dimensions, so a snap applied at only
 * one of those sites breaks that invariant, and `commit_credits` never collects
 * an upward delta — the reserve IS the charge. Putting the snap inside the
 * primitive makes CHECK, DEBIT and the workflow orchestrator agree by
 * construction rather than by everyone remembering to call a normalizer.
 *
 * Inputs are typed `unknown` on purpose: the preHandler runs BEFORE Zod, so a
 * caller can put a number or an object in `resolution`. Non-strings become
 * `undefined` rather than reaching `normalizeModelInput` as a lie.
 *
 * Unknown model ids pass through untouched (same contract as
 * `normalizeModelInput`) — the route's provider enum is the gate for those.
 *
 * `sourceImage` is the size of the photo the request transforms or is drawn
 * from (an image-to-image / edit source, or Generate Image's first wired
 * reference). It decides "auto" on a model without a native auto, and the
 * ratio is not a pricing dimension on any such model (pinned across the catalog
 * by `auto-aspect-source.test.ts`). With `masked` on a model whose masked edit
 * follows its photo (`maskEditMatchesSource`) it also decides the SIZE, a
 * pricing dimension: the CHECK and the DEBIT must then both be given it (the
 * image-to-image route reads it once, before its credit check).
 */
export function resolveNormalizedImageGen(opts: {
  provider: string | undefined
  aspectRatio?: unknown
  quality?: unknown
  resolution?: unknown
  renderingSpeed?: unknown
  /** Does not price on its own, but a transparent background can move the size. */
  background?: unknown
  /** The file the run writes, and a GIF's frames and speed or an SVG's level: a GIF and an SVG price differently. */
  outputFormat?: unknown
  gifFrames?: unknown
  gifFrameDurationMs?: unknown
  svgLevel?: unknown
  refCount: number
  swapToI2i?: boolean
  sourceImage?: SourceImageSize
  /** The request carries an inpainting mask: on a model whose masked edit follows its photo, the photo's size decides the ratio and the priced size. */
  masked?: boolean
  /** The images a set asks for: kept only on a model that makes sets (`imageSet` on its catalog entry), and priced. */
  imageSetCount?: unknown
  /** The request carries a mask: a set is dropped (a masked edit returns one picture) and the drop reported, nothing else moves. */
  imageSetMasked?: boolean
}): NormalizedImageGen {
  const str = (v: unknown): string | undefined =>
    typeof v === "string" && v.length > 0 ? v : undefined

  const modelId = normalizedImageGenModelId(opts)

  const n = normalizeModelInput(
    modelId,
    {
      aspectRatio: str(opts.aspectRatio),
      resolution: str(opts.resolution),
      quality: str(opts.quality),
      background: str(opts.background),
      ...imageFormatInputOf(opts),
      imageSetCount: imageSetCountInputOf(opts.imageSetCount),
    },
    // This function prices a run: an edit whose "auto" renders its source
    // image's own size is priced by that image (`autoRendersSourceSize`).
    { sourceImage: opts.sourceImage, masked: opts.masked, imageSetMasked: opts.imageSetMasked, pricesRun: true },
  )

  return {
    identifier: buildCreditModelIdentifier(
      modelId,
      n.quality,
      n.resolution,
      str(opts.renderingSpeed),
      undefined,
      opts.refCount,
      { outputFormat: n.outputFormat, gifFrames: n.gifFrames, svgLevel: n.svgLevel },
      n.imageSetCount,
    ),
    modelId,
    aspectRatio: n.aspectRatio,
    resolution: n.resolution,
    quality: n.quality,
    background: n.background,
    outputFormat: n.outputFormat,
    gifFrames: n.gifFrames,
    gifFrameDurationMs: n.gifFrameDurationMs,
    svgLevel: n.svgLevel,
    ...(n.imageSetCount !== undefined && { imageSetCount: n.imageSetCount }),
    adjustments: n.adjustments,
  }
}

/** A set's image count as a request body or node data carries it: a number, or a numeric string (a form field, a FieldMapping). */
export function imageSetCountInputOf(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN
  return Number.isFinite(n) ? n : undefined
}

/**
 * Reference-aware image-generation credit identifier — the SINGLE source of
 * truth shared by the single-node routes (`/v1/generate-image`,
 * `/v1/image-to-image`) and the workflow orchestrator
 * (`payload-builder.ts`). It centralises the two pricing dimensions that must
 * match across both paths or a Flux 2 generation is billed the wrong tier
 * (Flux 2 commits non-metered / has no upward true-up, so the reserved
 * identifier IS the final charge):
 *   - `refCount`: the number of reference images sent to the provider (Flux 2
 *     bills per ref). generate-image passes the assembled count (0 for pure
 *     text-to-image); image-to-image passes 1 (the primary `imageUrl`) + extras.
 *   - `swapToI2i`: generate-image auto-swaps a bare T2I provider to its i2i
 *     sibling (`T2I_TO_I2I_VARIANT`) when refs are attached, so the credit id
 *     matches the variant actually invoked. image-to-image is already an i2i
 *     provider → pass `false`.
 *
 * The LoRA short-circuit (`flux-lora-character`) stays at the call site because
 * the routing decision needs a DB lookup the routes/orchestrator own.
 */
export function resolveImageGenCreditIdentifier(opts: {
  provider: string | undefined
  quality?: string
  resolution?: string
  renderingSpeed?: string
  outputFormat?: unknown
  gifFrames?: unknown
  svgLevel?: unknown
  refCount: number
  swapToI2i?: boolean
}): string {
  return resolveNormalizedImageGen(opts).identifier
}

// T2V-specific credit overrides: some providers have different costs for T2V
// vs I2V/V2V due to different default resolutions or colliding with image model names.
const T2V_CREDIT_OVERRIDES: Record<string, string> = {
  "grok": "grok-i2v",           // T2V grok, same as I2V grok (not image grok = 4 cr)
}

/**
 * Compute composite model identifier for video models with duration/audio-based pricing.
 * Examples: "kling-3.0:5s", "kling-3.0:10s:audio", "seedance-2:8s:720p-ref"
 *
 * @param provider - Video model key (e.g., "kling-3.0")
 * @param duration - Video duration in seconds
 * @param sound - The request's audio: its `sound` flag, or the whole audio
 *   request (`{ sound, generateAudio }`) — read through `videoAudioIntent`, the
 *   same reading the provider runner sends the model's switch from
 * @param nodeType - Node type for T2V-specific cost overrides
 * @param mode - Quality variant that affects pricing
 * @param resolution - Output resolution (used by Seedance 2 for 480p/720p pricing)
 * @param hasVideoRef - Whether a reference video is connected (Seedance 2 uses a lower per-second rate when true)
 * @param framesWithReferences - Whether the run sends its frames together with reference images (`sendsFramesWithReferences`): Kling 3 Omni prices such a run on rows of its own
 */
/**
 * LTX 2.3 (Lightricks via Replicate) credit tiers: priced by
 * (resolution-band × duration-seconds). Keys mirror STATIC_CREDIT_COSTS /
 * model_pricing EXACTLY (lowercase band + raw seconds + "s"), e.g.
 * "ltx-2.3-pro:1080p:6s". This map is the source of truth for the nearest-tier
 * snap below, so an off-catalog (resolution, duration) from a direct API/SDK
 * call maps to a SEEDED price instead of hard-failing (price_not_configured
 * 503). Pro: 6/8/10s at every band. Fast: up to 20s at 1080p, 6/8/10s at 2k/4k.
 */
const LTX_DURATION_TIERS: Record<string, Record<string, number[]>> = {
  "ltx-2.3-pro": { "1080p": [6, 8, 10], "2k": [6, 8, 10], "4k": [6, 8, 10] },
  "ltx-2.3-fast": { "1080p": [6, 8, 10, 12, 14, 16, 18, 20], "2k": [6, 8, 10], "4k": [6, 8, 10] },
}

/**
 * The (band, duration) tier the LTX pricing ladder charges for a request, or
 * `undefined` for a non-LTX provider. Extracted so
 * `buildVideoCreditModelIdentifier` and `pricedVideoSelection` read the ladder
 * ONCE — the routes must send the tier they reserved, and a second copy of this
 * math is exactly how the two drift apart.
 *
 * An unknown/absent band falls back to 1080p (LTX's own default, and the band
 * `snapLtxInput` snaps to at the Replicate call), and an off-tier duration
 * snaps to the NEAREST seeded one so the emitted composite always prices.
 */
function ltxPricedTier(
  provider: string,
  resolution?: string,
  duration?: number | string,
): { band: string; duration: number } | undefined {
  const bands = LTX_DURATION_TIERS[provider]
  if (!bands) return undefined
  const band = bands[String(resolution)] ? String(resolution) : "1080p"
  const allowed = bands[band]!
  // The model's own default (catalog `defaultDuration`) when unset, then the
  // nearest rung of THIS band's ladder — the length LTX renders.
  const dur = snapToNearestDuration(pricedOutputDurationSec(provider, duration), allowed)
  return { band, duration: dur }
}

/**
 * The resolution a provider whose runner NORMALIZES the lever actually renders,
 * in the lowercase spelling of its credit composites — billing collapses
 * through the very normalizer the runner sends, so render == billed for every
 * spelling. `undefined` passes through untouched for every other provider.
 */
function wireNormalizedResolution(provider: string, resolution: string | undefined): string | undefined {
  // HappyWan's runner sends through the same normalizer (speaksWan3Request).
  if (speaksWan3Request(provider)) return normalizeWan3Resolution(resolution, provider).toLowerCase()
  // Wan 2.7 renders 1080p unless it is asked for 720p.
  if (isWan27VideoProvider(provider)) return normalizeWan27VideoResolution(resolution)
  if (isViduQ4Provider(provider)) return normalizeViduQ4Resolution(resolution)
  if (isKling4Provider(provider)) return normalizeKling4Resolution(resolution)
  // Kling 4.0 Flash renders 720p whatever it is asked (its runner sends 720p).
  if (isKling4FlashProvider(provider)) return KLING_4_FLASH_RESOLUTION
  // MAGI-2 renders 1080p whatever it is asked (every task model takes only 1080p).
  if (isMagi2Provider(provider)) return MAGI_2_RESOLUTION
  // Muse Video 2.0 renders 720p whatever it is asked (its schema takes only 720p).
  if (isMuseVideo2Provider(provider)) return MUSE_VIDEO_2_RESOLUTION
  if (isGrokVideo15Provider(provider)) return normalizeGrokVideo15Resolution(resolution)
  if (isPixverseV6MaxProvider(provider)) return normalizePixverseV6MaxQuality(resolution)
  if (isKling3OmniProvider(provider)) return kling3OmniResolution(resolution)
  if (isLtx25Provider(provider)) return normalizeLtx25Resolution(provider, resolution)
  return resolution
}

/**
 * The credit id of a video run's HDR add-on (catalog `hdr`, decided
 * 2026-11-22): its own line beside the clip's price, on the OUTPUT seconds
 * only — `<addonCreditPrefix>:<N>s:<res>` (`kling-4-hdr:5s:1080p`), N the
 * seconds the run renders (`pricedOutputDurationSec`), res the HDR size it
 * renders at (`videoHdrResolution`). Never a row of the model's ladder and
 * never on its `-ref` rate, so a reference-video run's input seconds do not
 * move it. Undefined when the run renders SDR, or asks HDR at a size that is
 * refused.
 */
export function videoHdrAddonCreditId(
  provider: string,
  duration: number | string | undefined,
  resolution: string | undefined,
  dynamicRange: unknown,
): string | undefined {
  const res = videoHdrResolution(provider, resolution, dynamicRange)
  if (res === undefined) return undefined
  const prefix = MODEL_CATALOG[provider]!.hdr!.addonCreditPrefix
  return `${prefix}:${pricedOutputDurationSec(provider, duration)}s:${res}`
}

export function buildVideoCreditModelIdentifier(
  rawProvider: string,
  duration?: number | string,
  sound?: boolean | VideoAudioRequest,
  nodeType?: "image-to-video" | "text-to-video",
  mode?: string,
  resolution?: string,
  hasVideoRef?: boolean,
  framesWithReferences?: boolean,
): string {
  const audio: VideoAudioRequest = typeof sound === "object" && sound !== null ? sound : { sound }
  // A retired model (RETIRED_VIDEO_PROVIDERS) is priced as the model it runs as.
  const provider = canonicalVideoProvider(rawProvider) as string
  // A tail-recipe Extend Video provider (Seedance 2.5 / 2.0, Kling 4) is
  // priced through the one builder every surface that prices an extend reads
  // (Seedance 2.5: the most a run of that length costs, the whole 10-second
  // window sent — see tailExtendCreditId).
  if (isTailExtendProvider(provider)) return tailExtendCreditId(provider, duration, resolution)
  // PixVerse V6 Extend on its own rows too, its sound read from the extend's
  // own switch (`generateAudio`), else the request's `sound`.
  if (isPixverseExtendProvider(provider)) return pixverseExtendCreditId(duration, resolution, audio.generateAudio ?? audio.sound)
  // Grok Extend is priced at its SOURCE's resolution, which only its source
  // check knows: a resolution handed here is never read, so the dearer row.
  if (isGrokExtendProvider(provider)) return grokExtendCreditId(duration)
  // Wan 2.6 and Wan Turbo: the run their runner sends (`wanRun`), its own row.
  const wan = wanRun(provider, nodeType ?? "image-to-video", { duration, resolution })
  if (wan) return wan.creditId
  // T2V overrides: some providers have different base costs for text-to-video
  let effectiveProvider = provider
  if (nodeType === "text-to-video") {
    const override = T2V_CREDIT_OVERRIDES[provider]
    if (override) {
      // If override target also has duration pricing, use it as effective provider
      if (DURATION_PRICED_PROVIDERS.has(override)) {
        effectiveProvider = override
      } else {
        return override
      }
    }
  }

  // VEO 3.x resolution-tiered pricing: 720p is the base (no suffix), 1080p gets
  // ":1080p" (Fast/Lite only), and 4K gets ":4k" for ALL three tiers — direct-4K
  // generation chains KIE's get-4k-video off the base generation (the base runs
  // at 1080p). Duration is fixed at 8s for VEO so the duration-tier path below
  // does not apply.
  if (isVeoProvider(effectiveProvider)) {
    if (resolution === "4k") return `${effectiveProvider}:4k`
    // 1080p tier is Fast/Lite only (Quality has no 1080p surcharge).
    if (resolution === "1080p" && VEO_RESOLUTION_TIERED_PROVIDERS.has(effectiveProvider)) return `${effectiveProvider}:1080p`
    return effectiveProvider
  }

  // Gemini Omni family (gemini-omni-video + gemini-omni-flash): priced by
  // (resolution × duration), with a ":vref" rate when a source video is
  // supplied (V2V). That is the widest window's price; a run that knows its
  // clip is priced on the clip's own seconds (geminiOmniEditCreditId). 720p
  // carries no resolution; 1080p and 4K name theirs, lowercase "4k". The prefix
  // is TEMPLATED from the provider id, so a further Omni SKU needs no edit here:
  // it only has to join GEMINI_OMNI_PROVIDERS and seed its rows. These models
  // are deliberately NOT in DURATION_PRICED_PROVIDERS; this branch early-returns
  // before that gate.
  // A per-second SKU (Omni Flash 1.2) prices on the `:<N>s:<res>` ladder below.
  if (isGeminiOmniProvider(effectiveProvider) && !isGeminiOmniPerSecondProvider(effectiveProvider)) {
    // Read by the function the run sends from, so render == billed.
    const rendered = geminiOmniRenderResolution(effectiveProvider, resolution)
    const band = rendered === "720p" ? effectiveProvider : `${effectiveProvider}:${rendered}`
    if (hasVideoRef) return `${band}:vref`
    // The rendered length through the catalog funnel (nearest legal tier, the
    // model's own default when unset) so the composite is always a SEEDED one.
    const d = pricedOutputDurationSec(effectiveProvider, duration)
    return `${band}:${d}`
  }

  // LTX 2.3: priced by (resolution-band × duration-seconds). The RESERVE must be
  // the correct composite — commit_credits (migration 176) only refunds a surplus
  // (actual < reserved) and NEVER collects an upward delta, so an under-reserved
  // LTX run (the bare-id default = cheapest 1080p:6s tier) stays under-charged
  // even with meteredCost:true. Snap to a seeded tier so the id always prices.
  const ltxTier = ltxPricedTier(effectiveProvider, resolution, duration)
  if (ltxTier) {
    return `${effectiveProvider}:${ltxTier.band}:${ltxTier.duration}s`
  }

  if (!DURATION_PRICED_PROVIDERS.has(effectiveProvider)) {
    return effectiveProvider
  }

  // Hailuo 2.3, 2.3 Pro and 02 Standard: priced per clip at the length and
  // resolution the runner sends (one function, hailuoRender). `:6s` / `:10s`
  // alone is 768P, the default; another size is named (`hailuo-2.3:6s:1080p`).
  if (isHailuoSizedProvider(effectiveProvider)) {
    const clip = hailuoRender(effectiveProvider, { resolution, duration, textOnly: nodeType === "text-to-video" })
    const size = clip.resolution === "768P" ? "" : `:${clip.resolution.toLowerCase()}`
    return `${effectiveProvider}:${clip.durationSec}s${size}`
  }

  // Grok Imagine prices the size its runner sends, whose default follows the mode.
  if (effectiveProvider === "grok-i2v") {
    resolution = grokImagineResolution(nodeType ?? "image-to-video", resolution)
  }

  // A named-provider request with NO duration renders the model's own default
  // (kie/models.ts extraParams), so price that default — not the global 5s —
  // for providers whose per-second tiers wouldn't snap 5 up to it
  // (minimax-h3, seedance-2-5). One helper, shared with the dynamic
  // reference-video reservations, so the tier and the scaled reserve agree.
  // A model whose long clips render only at some settings (catalog
  // `longClipLimit`, LTX 2.5 Fast: 10 s at most at 1440p) is priced at the
  // length it renders at the resolution sent, so no row past that limit is
  // ever named (none is seeded). The frame rate's half of the limit is applied
  // before the identifier, where the request's frame rate is known
  // (`pricedVideoSelection`).
  // Fusion bills input plus output. Only this sum can exceed the output menu.
  const durationSec = effectiveProvider === "pixverse-v7" && hasVideoRef && Number(duration) > 60
    ? Math.min(90, Math.ceil(Number(duration)))
    : videoDurationCappedAt(effectiveProvider, pricedOutputDurationSec(effectiveProvider, duration), {
    resolution: wireNormalizedResolution(effectiveProvider, resolution),
  })
  const tiers = VIDEO_DURATION_TIERS[effectiveProvider]
  if (!tiers) return effectiveProvider

  // Find the matching duration tier
  const tier = tiers.find(t => durationSec <= t.maxSeconds) ?? tiers[tiers.length - 1]
  // A run that sends frames and reference images together is priced on rows of
  // its own where the model renders it apart (Kling 3 Omni).
  const head = framesWithReferences === true && pricesFramesWithReferencesApart(effectiveProvider)
    ? `${effectiveProvider}:${FRAME_REFS_PRICE_PART}`
    : effectiveProvider
  let identifier = `${head}:${tier.suffix}`

  // Append mode suffix for providers with quality-tiered pricing
  // "high" comes from I2V videoSize field, "pro" comes from T2V mode field
  if (MODE_ADDON_PROVIDERS.has(effectiveProvider) && (mode === "high" || mode === "pro")) {
    identifier += ":high"
  }

  // Seedance 2.0 family: per-second billing with resolution + video-ref dimensions.
  // KIE accepts 480p / 720p / 1080p natively; per-second rates rise non-linearly
  // so each tier gets its own composite identifier.
  if (RESOLUTION_VIDEO_REF_PRICING.has(effectiveProvider)) {
    // Clamp to the model's catalog resolutions (single source of truth): e.g.
    // seedance-2-mini exposes only 480p/720p, so a stale/explicit 1080p (or 4k)
    // maps to its top priced tier instead of emitting an unpriced composite
    // (which the hard-fail credit guard would 503 on at runtime).
    const supported = MODEL_CATALOG[effectiveProvider]?.resolutions ?? ["480p", "720p", "1080p"]
    // An OMITTED resolution renders the model's KIE-side default, so price that
    // default rather than the cheapest tier — otherwise an intent-less request
    // reserves 480p against a 720p render and commit_credits (refund-only) can
    // never collect the delta. Every member of the family declares one.
    // On Seedance 2.5 a 4K spelling (`2160p`, `UHD`, any case) is 4K (decided 2026-11-27).
    const requested = explicitFourKOf(effectiveProvider, resolution) ?? resolution ?? videoDefaultResolution(effectiveProvider)
    const want = requested === "4k" ? "4k" : requested === "1080p" ? "1080p" : requested === "720p" ? "720p" : "480p"
    // Unsupported (e.g. a stale 1080p on seedance-2-mini) clamps to the model's
    // top priced tier so the emitted composite is always seeded.
    const res = supported.includes(want) ? want : (supported[supported.length - 1] ?? "480p")
    identifier += `:${res}`
    if (hasVideoRef) identifier += "-ref"
  }

  // Duration × resolution pricing without a -ref dimension. Resolutions
  // outside the provider's priced tiers (or undefined) collapse to the first
  // (default) tier so the emitted composite is always seeded — the hard-fail
  // guard fuzzes the whole resolution space.
  const resTiers = RESOLUTION_DURATION_PRICING[effectiveProvider]
  if (resTiers) {
    // The "default tier" is the provider's DECLARED default when it has one
    // (PRICING_DEFAULT_RESOLUTION — wan-3 renders 720p, not the cheapest tier),
    // otherwise the first listed tier. Declaring it explicitly means a cosmetic
    // reorder of the tier list can never reprice a live model, and an OMITTED
    // *or* unsupported resolution both land on what actually renders instead of
    // on the cheapest row (commit_credits refunds a surplus but can never
    // collect a shortfall). Behaviour-neutral for every member without a
    // declared default.
    const declaredDefault = videoDefaultResolution(effectiveProvider)
    const fallback = declaredDefault && resTiers.includes(declaredDefault) ? declaredDefault : resTiers[0]!
    // Wan 3.0 renders through `normalizeWan3Resolution`, which is CASE-INSENSITIVE
    // ("1080P" — KIE's own OpenAPI enum spelling, and the natural value for an
    // integrator reading the provider docs — renders 1080P). The tier list here is
    // lowercase and `Array.includes` is case-sensitive, so without this the render
    // path and the billing path disagree: "1080P" rendered the top tier and billed
    // the 720p row, a shortfall `commit_credits` (refund-only) can never collect.
    // Collapsing through the SAME normalizer the runner uses makes render == billed
    // by construction for every spelling, including garbage (→ the declared 720p).
    // Scoped to the families whose runner normalizes on purpose (Wan 2.7, Wan 3.0 and
    // HappyWan, Vidu
    // Q4, Kling 4.0, Grok Imagine Video 1.5, PixVerse V6 Max): the other RESOLUTION_DURATION_PRICING members pass `resolution` to
    // their wire verbatim, so case-folding their billing without probing their
    // wire would reprice live models.
    // Kling 3.0 renders at its `mode` (std / pro / 4K), else at the resolution
    // asked: priced through the same function its runner sends from.
    const requested = isKling3Provider(effectiveProvider)
      ? kling3PricedResolution(mode, resolution)
      // Seedance v1's default depends on its way of running (text or image):
      // the same function its runner sends from.
      : isSeedanceV1Provider(effectiveProvider)
        ? seedanceV1RenderResolution(effectiveProvider, nodeType, resolution)
        : wireNormalizedResolution(effectiveProvider, resolution)
    const res = requested && resTiers.includes(requested) ? requested : fallback
    identifier += `:${res}`
    // A reference VIDEO bills at its own per-second rate (Kling 4.0).
    if (hasVideoRef && VIDEO_REF_RATE_PROVIDERS.has(effectiveProvider)) identifier += "-ref"
  }

  // MiniMax Hailuo 3 (768P lever, 2026-08-03): bare duration composites stay
  // the 2K (default) rate — byte-identical to the pre-lever seeded rows, so
  // existing workflows and admin overrides keep their ids — and only a
  // verified 768P selection appends ":768p". normalizeMinimaxH3Resolution
  // collapses anything else to 2K, matching what KIE renders for an
  // omitted/unknown value, so billing can never undercut the render.
  if (isMinimaxH3Provider(effectiveProvider) && normalizeMinimaxH3Resolution(resolution) === "768P") {
    identifier += ":768p"
  }

  // Append the audio suffix LAST, after every other dimension
  // (`kling-3.0:10s:audio`, `pixverse-v6-max:5s:720p:audio`). The request's
  // audio is read by `videoAudioIntent` — the reading `applyVideoAudioToggle`
  // sends the model's switch from — and with no intent falls back to the
  // model's own default (capability `defaultOn` — kling-3.0 and PixVerse V6 Max
  // generate audio unless explicitly disabled), so a request is billed for the
  // audio it actually produces.
  if (AUDIO_ADDON_PROVIDERS.has(effectiveProvider) && videoAudioPricedOn(effectiveProvider, audio)) {
    identifier += ":audio"
  }

  return identifier
}

/**
 * The price id of the reference-clip part of a run whose clips are priced as a
 * part of their own (`REF_VIDEO_INPUT_PRICE_HEAD`: HappyWan and Prime): the
 * input head's row of `seconds` (the whole seconds the clips bill,
 * `refVideoInputPartBilledSec` on the server) at the resolution the run
 * renders. The row is the output id the same seconds would build, under the
 * input head, so its length tier and its resolution clamp are the output's
 * own. Undefined for any other model, or with no seconds.
 */
export function referenceVideoInputPartCreditId(provider: string, seconds: number, resolution: string | undefined): string | undefined {
  if (!Object.hasOwn(REF_VIDEO_INPUT_PRICE_HEAD, provider) || !(seconds > 0)) return undefined
  const head = REF_VIDEO_INPUT_PRICE_HEAD[provider]!
  const outputId = buildVideoCreditModelIdentifier(provider, seconds, undefined, undefined, undefined, resolution, true)
  return outputId.startsWith(`${provider}:`) ? `${head}${outputId.slice(provider.length)}` : undefined
}

/**
 * The price id of a Gemini Omni Video or Flash 1.1 edit that sends `clipSec`
 * seconds of its source clip: the edit's id with those whole seconds ({@link geminiOmniEditSec}),
 * `gemini-omni-video:1080p:vref:4s`. The id without seconds is the price of the
 * widest window, what an edit costs before anyone has read its clip.
 */
export function geminiOmniEditCreditId(provider: string, clipSec: number, resolution: string | undefined): string {
  return `${buildVideoCreditModelIdentifier(provider, undefined, undefined, undefined, undefined, resolution, true)}:${geminiOmniEditSec(provider, clipSec)}s`
}

/**
 * The credit identifier a video GENERATION node is quoted at — Generate Video
 * (and the legacy Image/Text to Video nodes) and the Video to Video Seedance
 * edit lane, on every surface that quotes one: the node's cost pill, the
 * editor's run estimate, the prompt modal and the backend pre-run estimator.
 *
 * It applies the request levers the run applies BEFORE it prices
 * (payload-builder's `resolveVideoRequestNorm`): the model's UI resolution fill
 * when the node names none (`uiResolutionFill` — what the run sends), then the
 * catalog normalizer `normalizeVideoRequestParams`, which also owns the Seedance
 * Draft rule (a draft is priced AND sent at 480p whatever resolution came with
 * it). Without that, a node with no resolution is quoted at the identifier's
 * own default band (720p on every Seedance 2 model) while its run sends and
 * reserves 480p.
 *
 * `hasVideoRef` must come from the GRAPH (a wired reference-video edge, e.g.
 * `countRefModalityEdges(edges, id, "video") > 0`), never node data: nothing
 * writes `referenceVideoUrls` into a video node, so reading it there always
 * quoted the plain ladder for a run that reserves on the `-ref` one.
 */
export function videoGenerationCreditId(input: {
  provider: string
  duration?: number | string
  sound?: boolean
  /** The request's `generateAudio`, read after `sound` where the model reads it (`videoAudioIntent`). */
  generateAudio?: boolean
  /** The way of running; a Generate Video node runs from an image or from text by what is wired into it (`resolveVideoModeForInputs`). */
  nodeType?: "image-to-video" | "text-to-video"
  mode?: string
  resolution?: string
  draft?: boolean
  hasVideoRef?: boolean
  /** Whether the run sends its frames together with reference images (`sendsFramesWithReferences`), read off what is wired into the node. */
  framesWithReferences?: boolean
  /** The node's frame rate, unvalidated: read only for a model whose long clips
   *  render only at some frame rates (catalog `longClipLimit`, LTX 2.5 Fast). */
  fps?: unknown
  /** The node's multi-shot setting and its shots, unvalidated. Kling 3.0 only: with multi-shot on, the run
   *  renders the shots' total length, with sound, whatever `duration` and `sound` say ({@link kling3SettingsAsRun}). */
  multiShot?: unknown
  shots?: unknown
}): string {
  // A model offered as one with an id per lane is priced under the id its lane
  // runs, whichever of the two the node names.
  const named = input.nodeType ? { ...input, provider: resolveVideoProviderForMode(input.provider, input.nodeType) } : input
  // The clip a Kling 3.0 multi-shot run renders: its length and sound, as the runner sends them.
  const args = kling3SettingsAsRun(named.provider, named)
  const { resolution } = normalizeVideoRequestParams(args.provider, {
    resolution: args.resolution ?? uiResolutionFill(args.provider),
    draft: args.draft === true,
  })
  // The length the run sends at this resolution AND frame rate — the run's own
  // rule (`pricedVideoSelection`), read only for a model with a long-clip limit
  // so every other model's quote is the identifier it always was.
  const duration = MODEL_CATALOG[args.provider]?.longClipLimit
    ? pricedVideoSelection({ provider: args.provider, resolution, duration: args.duration, fps: args.fps }).duration ?? args.duration
    : args.duration
  return buildVideoCreditModelIdentifier(
    args.provider,
    duration,
    { sound: args.sound, generateAudio: args.generateAudio },
    args.nodeType ?? "image-to-video",
    args.mode,
    resolution,
    args.hasVideoRef === true,
    args.framesWithReferences === true,
  )
}

/**
 * The credit identifier a Video to Video node's Seedance EDIT lane reserves
 * under. Seedance has no v2v endpoint — the lane is a text-to-video job in edit
 * shape with the source clip as reference video 1 — so it prices on the
 * REFERENCE-VIDEO ladder at the model's LONGEST clip (Auto duration), and the
 * measured settlement refunds down to what was actually delivered.
 *
 * A thin call into {@link videoGenerationCreditId}, so a Generate Video node
 * making the same KIE call (Seedance, Auto, a wired reference video) is quoted
 * the same id. FOUR surfaces must agree on it exactly: the orchestrator's
 * reservation (payload-builder.ts), the backend pre-run estimator
 * (ee/billing/credits.ts), the node's cost pill, and the frontend run-level
 * estimate (config-panels/helpers.ts). A quote that disagrees with the reserve
 * is the documented `price_not_configured` / blank-pill trap.
 *
 * `resolution` is the node's one `v2vResolution` field; when unset the model's
 * own UI fill is priced, which is what the lane will send. `draft` is the
 * node's Seedance Draft toggle (priced at 480p).
 */
export function seedanceVideoEditCreditId(provider: string, resolution?: string, draft?: boolean): string {
  return videoGenerationCreditId({
    provider,
    duration: VIDEO_DURATION_AUTO,
    nodeType: "text-to-video",
    resolution,
    draft,
    hasVideoRef: true,
  })
}

/** The resolution a tail-recipe extend that names none, or one it does not offer, is priced and run at (every one offers it). */
const TAIL_EXTEND_DEFAULT_RESOLUTION = "720p"

/**
 * The resolution a tail-recipe Extend Video run (Seedance 2.5 / 2.0, Kling 4)
 * is priced at, and so the one it must render at: the requested one when it is
 * among the provider's catalog `resolutions`, else 720p (also when none is
 * named). The workflow run queues it and the worker holds the job to it, so a
 * stored or sent resolution the model does not offer (`4k`, or `480p` on Kling
 * 4) can never render above, or bill apart from, the row it reserved.
 */
export function tailExtendResolution(provider: TailExtendProvider, resolution?: unknown): string {
  // Seedance 2.5 Extend: a 4K spelling (`4k`, `2160p`, `UHD`, any case) is 4K
  // (decided 2026-11-25 / 2026-11-27), the one reading its 4K source check
  // makes too (`seedanceExtend4kSourceProblem`). Every other value, and every
  // other provider, is matched as written.
  const asked = explicitFourKOf(provider, resolution) ?? resolution
  return typeof asked === "string" && MODEL_CATALOG[provider]?.resolutions?.includes(asked)
    ? asked
    : TAIL_EXTEND_DEFAULT_RESOLUTION
}

/**
 * The rate row a sent-priced Extend Video run at `resolution` is charged a
 * multiple of: `provider`'s row (Seedance 2.5 Extend when none is named) of the
 * resolution the run is priced and rendered at ({@link tailExtendResolution}:
 * one the model offers, else 720p).
 */
export function seedanceExtendRateCreditId(
  resolution: unknown,
  provider: SentPricedSeedanceExtendProvider = SEEDANCE_EXTEND_SENT_PRICED_PROVIDER,
): string {
  const rows = SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER[provider]
  return rows[tailExtendResolution(provider, resolution)] ?? rows[TAIL_EXTEND_DEFAULT_RESOLUTION]!
}

/**
 * The ONE id a sent-priced Extend Video run (Seedance 2.5 Extend, Seedance 2.5
 * Flash Extend) on a known source is charged: the whole-run quote
 * (`<rate row>:<units>u`, {@link unitQuoteCreditId}) of that run, which the
 * price lookups (`GET /v1/credits/model-cost`, `POST /v1/credits/model-costs`)
 * answer with exactly what the run is charged.
 *
 * The units are (seconds sent + seconds added) ÷ 2, by the rule the server
 * charges a run by (seedance-extend-rate.ts): the seconds sent are the
 * source's last {@link SEEDANCE_EXTEND_CONTEXT_MAX_SEC} seconds, or all of a
 * shorter source, its picture's length read by the container-overhang rule
 * (`CONTAINER_OVERHANG_SEC`: 8.04 s counts as 8 s, 8.3 s as 8.3 s); the seconds
 * added snap into the catalog window as {@link tailExtendCreditId} reads them.
 *
 * @param sourcePictureSec the source's measured picture length, in seconds.
 *   Not known or unreadable (undefined, null, not a positive finite number):
 *   the whole window is counted — {@link seedanceExtendFullWindowCreditId},
 *   the most a run of that length costs.
 * @param duration the seconds added (the request's `duration`).
 * @param resolution the request's resolution (one the model does not offer is 720p).
 * @param provider the extend provider (Seedance 2.5 Extend when none is named).
 * @returns the id, or `undefined` for a source the extend refuses: a measured
 *   picture shorter than the shortest source it takes
 *   (`SEEDANCE_EXTEND_MIN_SOURCE_SEC`: 1.8 s, 2 s on Flash; compared as measured, as the
 *   route and the worker compare it), whatever the seconds added. No run on
 *   such a source is made or charged, so there is no price to name.
 */
export function seedanceExtendSourceCreditId(
  sourcePictureSec: number | null | undefined,
  duration?: number | string,
  resolution?: unknown,
  provider: SentPricedSeedanceExtendProvider = SEEDANCE_EXTEND_SENT_PRICED_PROVIDER,
): string | undefined {
  if (seedanceExtendSourceRefused(provider, sourcePictureSec)) return undefined
  return seedanceExtendWholeRunCreditId(provider, seedanceExtendSentSec(sourcePictureSec), duration, resolution)
}

/** The whole-run quote of a sent-priced extend run that sends `sentSec` and adds `duration` at `resolution`. */
function seedanceExtendWholeRunCreditId(
  provider: SentPricedSeedanceExtendProvider,
  sentSec: number,
  duration: number | string | undefined,
  resolution: unknown,
): string {
  // The weight is the one of the size the run renders (HappyWan Prime's 4K, decided 2026-12-19).
  const units = seedanceExtendUnits(sentSec, seedanceExtendAddedSec(provider, duration), provider, tailExtendResolution(provider, resolution))
  return unitQuoteCreditId(seedanceExtendRateCreditId(resolution, provider), units)
}

/**
 * The id of ONE sent-priced Extend Video run that names the seconds it sends
 * and adds: `<provider>:<resolution>:sent-<S>s:added-<A>s[:silent]`
 * (extend-run-quote.ts, the spelling a Gemini Omni Flash 1.2 Extend run's id
 * has). The price lookups (`GET /v1/credits/model-cost`,
 * `POST /v1/credits/model-costs`) answer it with what the run is held at,
 * whichever provider serves the model: where a run's price is not its rate
 * row × its units, the units alone ({@link seedanceExtendSourceCreditId}) do
 * not name it, and this id does.
 *
 * - `<resolution>`: the one the run is priced and rendered at
 *   ({@link tailExtendResolution}: one the model offers, else 720p);
 * - `<S>`: the seconds of the source sent, exactly as measured: its last 10
 *   seconds, or all of a shorter source (8.04 s is written 8.04); with no
 *   known length, the whole 10-second window, the most a run sends;
 * - `<A>`: the seconds added, snapped into the catalog window as
 *   {@link tailExtendCreditId} reads them;
 * - `:silent`: only for a run whose sound is turned off (`generateAudio:
 *   false`). The id of a run with its sound on, or that names none, ends at
 *   `added-<A>s`.
 *
 * @param sourcePictureSec the source's measured picture length, in seconds
 *   (undefined, null or not a positive finite number: not known).
 * @param duration the seconds added (the request's `duration`).
 * @param resolution the request's resolution.
 * @param provider the extend provider (Seedance 2.5 Extend when none is named).
 * @param generateAudio the request's sound setting, as the run sends it:
 *   `false` writes `:silent`; `true` or not set writes nothing.
 * @returns the id, or `undefined` for a source the extend refuses (a measured
 *   picture shorter than `SEEDANCE_EXTEND_MIN_SOURCE_SEC[provider]`).
 */
export function seedanceExtendRunCreditId(
  sourcePictureSec: number | null | undefined,
  duration?: number | string,
  resolution?: unknown,
  provider: SentPricedSeedanceExtendProvider = SEEDANCE_EXTEND_SENT_PRICED_PROVIDER,
  generateAudio?: boolean,
): string | undefined {
  if (seedanceExtendSourceRefused(provider, sourcePictureSec)) return undefined
  return extendRunQuoteCreditIdOf({
    provider,
    resolution: tailExtendResolution(provider, resolution),
    sentSec: seedanceExtendMeasuredSentSec(sourcePictureSec),
    addedSec: seedanceExtendAddedSec(provider, duration),
    ...(generateAudio === false ? { silent: true as const } : {}),
  })
}

/**
 * The most a sent-priced Extend Video run that adds `duration` seconds at
 * `resolution` can cost, as ONE id: the whole-run quote
 * (`<rate row>:<units>u`, {@link unitQuoteCreditId}) of a run that sends the
 * whole {@link SEEDANCE_EXTEND_CONTEXT_MAX_SEC}-second window — the units are
 * (10 + the seconds added) ÷ 2. A run sends at most that window, so this is
 * never below what a run of that length is charged; the price lookups answer
 * it at the rate row's current price. A client that knows the source names
 * its run exactly with {@link seedanceExtendSourceCreditId}; this is that id
 * for a source not known. `provider`: Seedance 2.5 Extend when none is named.
 *
 * The seconds added snap into the catalog window exactly as
 * {@link tailExtendCreditId} reads them for every tail-recipe provider.
 */
export function seedanceExtendFullWindowCreditId(
  duration?: number | string,
  resolution?: unknown,
  provider: SentPricedSeedanceExtendProvider = SEEDANCE_EXTEND_SENT_PRICED_PROVIDER,
): string {
  return seedanceExtendWholeRunCreditId(provider, seedanceExtendSentSec(undefined), duration, resolution)
}

/**
 * The credit identifier a client prices one tail-recipe Extend Video run at —
 * the one builder every surface that prices it reads (the route's guard and
 * reservation, the workflow reservation and estimate, the editor, and every
 * client of this package), so none of them can name a different row.
 *
 * The seconds added snap into the provider's catalog `durations` (its catalog
 * `defaultDuration` when unset, through {@link pricedOutputDurationSec}); the
 * resolution is {@link tailExtendResolution}'s.
 * - Seedance 2.0 Extend (4–15 s) and Kling 4 Extend (3–30 s): their own rows,
 *   one per second of the window and resolution, `<provider>:<N>s:<res>`
 *   (480p / 720p / 1080p; Kling 4 720p / 1080p) — the price a run is charged.
 * - Seedance 2.5 Extend and Seedance 2.5 Flash Extend (4–30 s) are charged
 *   per second they send and add, and how much is sent depends on the
 *   source: this names the most a run of that length costs, the whole
 *   10-second window sent ({@link seedanceExtendFullWindowCreditId},
 *   `<provider>:<res>:per-2s:<units>u`). A client that knows the
 *   source names the run's own id with {@link seedanceExtendSourceCreditId}.
 *
 * A retired id (`seedance-2-extend`) is not a {@link TailExtendProvider}:
 * pass a stored or sent provider through `canonicalVideoProvider` first
 * ({@link buildVideoCreditModelIdentifier} does).
 */
export function tailExtendCreditId(
  provider: TailExtendProvider,
  duration?: number | string,
  resolution?: string,
): string {
  if (isSeedanceExtendPricedBySecondsSent(provider)) return seedanceExtendFullWindowCreditId(duration, resolution, provider)
  // Gemini Omni Flash 1.2 Extend: the whole-run quote of a run that sends the
  // whole 10 s window (`geminiOmniExtendQuoteCreditId`, no source known).
  if (provider === "gemini-omni-flash-1-2-extend") return geminiOmniExtendQuoteCreditId({ duration, resolution })
  return `${provider}:${pricedOutputDurationSec(provider, duration)}s:${tailExtendResolution(provider, resolution)}`
}

/** PixVerse V6 Extend's qualities, ascending: its catalog `resolutions`. */
type PixverseExtendQuality = "360p" | "540p" | "720p" | "1080p"

/** The quality a PixVerse V6 Extend that names none, or one it cannot map, is priced and run at. */
const PIXVERSE_EXTEND_DEFAULT_QUALITY: PixverseExtendQuality = "720p"

/**
 * The quality a PixVerse V6 Extend run is priced at, and so the one it must
 * render at: a quality it offers (360p / 540p / 720p / 1080p) as asked; 480p —
 * the lowest the other extends render, which PixVerse does not — at the
 * nearest it offers, 540p; anything else, or none, at 720p. The route refuses
 * 480p and every other value it does not offer; a saved node, a quick-strip
 * switch or a workflow written elsewhere carrying one runs, and is priced, at
 * this quality instead.
 */
export function pixverseExtendQuality(resolution?: unknown): PixverseExtendQuality {
  if (resolution === "480p") return "540p"
  return typeof resolution === "string" && MODEL_CATALOG[PIXVERSE_V6_EXTEND_PROVIDER]?.resolutions?.includes(resolution)
    ? (resolution as PixverseExtendQuality)
    : PIXVERSE_EXTEND_DEFAULT_QUALITY
}

/**
 * The credit identifier one PixVerse V6 Extend run is priced at:
 * `pixverse-v6-extend:<N>s:<quality>`, `:audio` appended with sound. The
 * seconds added snap into its catalog `durations` (1–15, its default 5 when
 * unset, {@link pricedOutputDurationSec}); the quality is
 * {@link pixverseExtendQuality}'s; the sound is on unless `generateAudio` is
 * `false` (the editor's sound switch shows it on until it is turned off).
 */
export function pixverseExtendCreditId(duration?: number | string, resolution?: unknown, generateAudio?: boolean): string {
  const seconds = pricedOutputDurationSec(PIXVERSE_V6_EXTEND_PROVIDER, duration)
  return `${PIXVERSE_V6_EXTEND_PROVIDER}:${seconds}s:${pixverseExtendQuality(resolution)}${generateAudio === false ? "" : ":audio"}`
}

/**
 * The resolution a catalog Extend Video run ({@link CatalogExtendProvider}) is
 * priced at, and so renders at: a tail recipe's {@link tailExtendResolution},
 * PixVerse V6's {@link pixverseExtendQuality}.
 */
export function catalogExtendResolution(provider: CatalogExtendProvider, resolution?: unknown): string {
  return isPixverseExtendProvider(provider) ? pixverseExtendQuality(resolution) : tailExtendResolution(provider, resolution)
}

/**
 * The credit identifier one catalog Extend Video run is priced at — the one
 * builder every surface that prices one reads (the route's guard and
 * reservation, the workflow reservation and estimate, the editor): a tail
 * recipe's {@link tailExtendCreditId} (no sound switch is priced there), and
 * PixVerse V6's {@link pixverseExtendCreditId}.
 */
export function catalogExtendCreditId(
  provider: CatalogExtendProvider,
  duration?: number | string,
  resolution?: string,
  generateAudio?: boolean,
): string {
  return isPixverseExtendProvider(provider)
    ? pixverseExtendCreditId(duration, resolution, generateAudio)
    : tailExtendCreditId(provider, duration, resolution)
}

/** The source resolutions Grok Extend is priced at (one row each per length added). */
export type GrokExtendSourceResolution = "480p" | "720p"

/**
 * The seconds a Grok Extend run adds for a requested `duration`: 6 or 10 as
 * asked, its default 6 when unset or unreadable, any other length snapped to
 * the nearer of the two ({@link pricedOutputDurationSec} on its catalog
 * `durations`). The route refuses any other length; a saved node, a quick-strip
 * switch or a workflow written elsewhere runs, and is priced, at this one.
 */
export function grokExtendSeconds(duration: unknown): number {
  const requested = typeof duration === "number" || typeof duration === "string" ? duration : undefined
  return pricedOutputDurationSec(GROK_EXTEND_PROVIDER, requested)
}

/**
 * The credit identifier one Grok Extend run is priced at:
 * `grok-extend:<6|10>s:<480p|720p>`. The resolution is the SOURCE's — what
 * Grok bills an extension at — as the source check answers it (the route's
 * hold, the workflow hold); never a resolution the request names. Anything but
 * `480p` (a source not known yet, an estimate) is priced at the dearer 720p
 * row, so a quote never falls below the charge.
 */
export function grokExtendCreditId(duration?: unknown, sourceResolution?: unknown): string {
  const resolution: GrokExtendSourceResolution = sourceResolution === "480p" ? "480p" : "720p"
  return `${GROK_EXTEND_PROVIDER}:${grokExtendSeconds(duration)}s:${resolution}`
}

/**
 * The resolution a Grok Extend is quoted at from the clip a Grok Imagine node
 * already made — the clip the run extends: the take its task (`kieTaskId`, the
 * task the node hands on) names. The charge reads the resolution the source's
 * JOB recorded (`input_data.resolution`; with none, the KIE config's pin, else
 * Grok's own 480p default — `sourceResolution` in grok-extend-source.ts), and
 * every lane that lands a take records that value on the result row beside
 * the task (`recordedResolution`), so the quote reads the same fact: `480p`
 * (any case) → `480p`; anything else, or none → `720p`, never below the charge
 * — a take with no recorded value may have been charged at a pinned 720p. Also
 * `720p` when no result names the node's task (a result landed before results
 * recorded it, or the take was deleted while the node kept its task).
 * Undefined when the node holds neither a task nor a result (it has not run).
 */
function grokMadeClipResolution(data: Record<string, unknown>): GrokExtendSourceResolution | undefined {
  const rows = (Array.isArray(data.generatedResults) ? (data.generatedResults as ReadonlyArray<unknown>) : []).filter(
    (r): r is Record<string, unknown> =>
      typeof r === "object" && r !== null && typeof (r as { url?: unknown }).url === "string" && (r as { url: string }).url.trim() !== "",
  )
  const task = typeof data.kieTaskId === "string" && data.kieTaskId.trim() !== "" ? data.kieTaskId.trim() : undefined
  if (task === undefined && rows.length === 0) return undefined
  const named = task !== undefined ? rows.find((r) => typeof r.kieTaskId === "string" && r.kieTaskId.trim() === task) : undefined
  const recorded = typeof named?.recordedResolution === "string" ? named.recordedResolution.trim().toLowerCase() : undefined
  return recorded === "480p" ? "480p" : "720p"
}

/**
 * The source resolution a Grok Extend node is QUOTED at (its estimate, its
 * editor price), read off the node wired into its `video` input — `480p` only
 * when the clip the extension continues is surely 480p; `720p`, the dearer
 * row, for anything else (nothing wired, another model, a clip whose
 * resolution is not known):
 *
 * - a Grok Imagine video node (text- or image-to-video) that already made a
 *   clip and does not make a new one in the quoted run: THAT clip's
 *   resolution ({@link grokMadeClipResolution}) — the run extends it, whatever
 *   the node is set to now;
 * - one that has not run yet, or runs again in the quoted run (it is in
 *   `rerunIds` and not frozen): its setting — `480p` when set so, which every
 *   mode sends as set; unset, Grok may render it at either.
 *
 * `rerunIds`: the nodes the quoted run executes — empty for one node's own
 * price (its pill, its Run button), where nothing upstream runs again. The
 * run is held and charged at the source's own row, read off its job.
 */
export function grokExtendWiredSourceResolution(
  nodeId: string | undefined,
  nodes: ReadonlyArray<{ readonly id?: string; readonly type?: string; readonly data?: unknown }>,
  edges: ReadonlyArray<{ readonly source?: string; readonly target?: string; readonly targetHandle?: string | null }> | undefined,
  rerunIds: ReadonlySet<string> = new Set(),
): GrokExtendSourceResolution {
  if (nodeId === undefined || !edges) return "720p"
  const sources = edges
    .filter((e) => e.target === nodeId && (e.targetHandle == null || e.targetHandle === "video"))
    .map((e) => nodes.find((n) => n.id !== undefined && n.id === e.source))
  if (sources.length === 0) return "720p"
  const surely480p = sources.every((n) => {
    const data = (n?.data ?? {}) as Record<string, unknown>
    if (n?.type === undefined || !GROK_EXTEND_SOURCE_NODE_TYPES.has(n.type) || !isGrokExtendSourceModel(data.provider)) return false
    const runsAgain = n.id !== undefined && rerunIds.has(n.id) && data.skipped !== true
    const made = runsAgain ? undefined : grokMadeClipResolution(data)
    if (made !== undefined) return made === "480p"
    return typeof data.resolution === "string" && data.resolution.trim().toLowerCase() === "480p"
  })
  return surely480p ? "480p" : "720p"
}

/** @deprecated Use {@link tailExtendResolution}, which also answers for Kling 4 Extend. */
export function seedanceExtendResolution(provider: SeedanceExtendProvider, resolution?: unknown): string {
  return tailExtendResolution(provider, resolution)
}

/** @deprecated Use {@link tailExtendCreditId}, which also answers for Kling 4 Extend. */
export function seedanceExtendCreditId(
  provider: SeedanceExtendProvider,
  duration?: number | string,
  resolution?: string,
): string {
  return tailExtendCreditId(provider, duration, resolution)
}

/** What the video credit identifier PRICES for a request, for the levers whose
 *  priced value must also be the value we SEND. */
export interface PricedVideoSelection {
  /** The resolution band the reservation is priced at when the request omitted
   *  one — and only where the platform DECLARES that band as the provider's own
   *  default. `undefined` means "leave `resolution` exactly as the request had
   *  it": either the caller supplied one, or the provider's real default is not
   *  known to be the band the identifier assumes. */
  resolution?: string
  /** The length the reservation is priced at and the wire carries, for a
   *  provider whose price follows the clip length (LTX's seeded tier, the KIE
   *  ladders, Gemini Omni). `undefined` for every other provider, and for Auto:
   *  their duration passes through. */
  duration?: number
  /** Non-empty only for a lever the caller ASKED for and did not get (a 7s
   *  request snapped to the 6s tier). Filling an omitted lever is a disclosure of
   *  the price already being charged, not a correction, so it reports nothing. */
  adjustments: ModelInputAdjustment[]
}

/**
 * The other half of the video money path: `normalizeVideoRequestParams` snaps a
 * value the CATALOG governs; this returns the value the PRICE ladder governs.
 *
 * Two defects it closes, both of the same shape — the identifier prices one
 * thing and the wire carries another, and `commit_credits` (migration 176) only
 * ever refunds a surplus, so the reservation is the final charge:
 *
 *  1. **Absent resolution.** `buildVideoCreditModelIdentifier` prices an omitted
 *     `resolution` as a concrete band (LTX → 1080p; a
 *     {@link PRICING_DEFAULT_RESOLUTION} member → its declared default). Leaving
 *     the key unset then lets the provider pick — documented for the KIE members
 *     (their `extraParams` pin the same band) but UNDOCUMENTED for LTX on
 *     Replicate. Sending the band we priced makes the two agree by construction.
 *
 *     The fill is deliberately limited to providers with a DECLARED default.
 *     `buildVideoCreditModelIdentifier` also has an un-declared fallback — the
 *     first listed tier of a resolution-priced provider with no
 *     `PRICING_DEFAULT_RESOLUTION` row — and that is a HEDGE, not a verified
 *     provider default, so it is never filled in. A gap between it and what the
 *     provider renders is fixed by declaring the row, not here.
 *
 *  2. **Duration.** Every provider whose price follows the clip length is
 *     charged at the length it RENDERS: its own default when the request named
 *     none (catalog `defaultDuration`), the nearest length it offers otherwise
 *     (`pricedOutputDurationSec` — the runners' own snap rule). The LTX ladder is
 *     seeded per (band × seconds), so a 7s request snaps onto the 6s tier;
 *     sending 7s would bill six and render seven. The same value is returned for
 *     the other length-priced providers (the KIE ladders, Gemini Omni), so what
 *     is priced is what is sent. Auto (-1) is the model's call and is untouched.
 *
 * Pure, and IDEMPOTENT against the identifier: feeding its output back in
 * cannot move the reserved tier. `video-request-normalize.test.ts` proves that
 * over every provider × resolution × duration.
 */
export function pricedVideoSelection(opts: {
  provider: string
  resolution?: string
  duration?: number | string
  /** The request's frame rate, unvalidated: read only for a model whose long
   *  clips render only at some frame rates (catalog `longClipLimit`, LTX 2.5
   *  Fast), through `videoFrameRateFor`. */
  fps?: unknown
}): PricedVideoSelection {
  const adjustments: ModelInputAdjustment[] = []
  const ltx = ltxPricedTier(opts.provider, opts.resolution, opts.duration)

  // The band the request will be priced AND rendered at. An explicit value
  // always wins — this only ever fills an omission.
  const resolution = opts.resolution
    ?? (ltx ? ltx.band : videoDefaultResolution(opts.provider))

  const requested = typeof opts.duration === "string" ? parseInt(opts.duration, 10) : opts.duration
  const asked = requested !== undefined && !Number.isNaN(requested)

  // Every provider whose price follows the clip length sends the length it is
  // CHARGED at (the catalog funnel: its own default when unset, the nearest
  // legal length otherwise). Auto (-1) is the model's call and is left alone.
  const lengthPriced = !!ltx || DURATION_PRICED_PROVIDERS.has(opts.provider) || isGeminiOmniProvider(opts.provider)
  if (!lengthPriced || (!ltx && asked && requested! <= 0)) return { resolution, adjustments }

  const offered = ltx ? ltx.duration : pricedOutputDurationSec(opts.provider, opts.duration)
  // The length the model renders at this resolution and frame rate (catalog
  // `longClipLimit`; every other model keeps `offered`). The identifier reads
  // the same cap at the resolution, so the two agree.
  const duration = ltx ? offered : videoDurationCappedAt(opts.provider, offered, {
    resolution: wireNormalizedResolution(opts.provider, resolution),
    fps: opts.fps,
  })
  const capped = duration !== offered
  if ((asked && requested !== duration) || capped) {
    const limit = MODEL_CATALOG[opts.provider]?.longClipLimit
    adjustments.push({
      field: "duration",
      from: asked ? requested! : offered,
      to: duration,
      reason: ltx
        ? `LTX renders ${ltx.band} in ${ltx.duration}s steps — using ${ltx.duration}s instead of ${requested}s.`
        : capped && limit
          ? `${MODEL_CATALOG[opts.provider]?.label ?? opts.provider} renders at most ${limit.maxSeconds}s at ${[...(limit.resolutions ?? []), ...(limit.frameRates ?? []).map((f) => `${f} fps`)].join(" or ")} — using ${duration}s instead of ${asked ? requested : offered}s.`
          : `${opts.provider} renders ${duration}s clips at the nearest length it offers — using ${duration}s instead of ${requested}s.`,
    })
  }
  return { resolution, duration, adjustments }
}

/**
 * Compute composite model identifier for motion control with duration-tiered pricing.
 * Examples: "kling-3.0-motion:10s", "kling-3.0-motion:1080p:15s", "motion-transfer:5s"
 *
 * This is the old TIER row only, kept for older code and saved quotes: no
 * run is priced from it. A run is priced through `motionTransferPrice`
 * (motion-transfer-pricing.ts), per second of the driving video as the server
 * reads it, for every model and size (Wan Animate's flat rows below are its
 * floor).
 *
 * Wan Animate providers use resolution-tiered pricing (not per-second):
 * "wan-animate-move" (480p default), "wan-animate-move:580p", "wan-animate-move:720p"
 *
 * @param provider - Motion control provider key ("kling" for 2.6, "kling-3.0", "wan-animate-move", "wan-animate-replace")
 * @param resolution - "720p" or "1080p" (Kling), "480p" or "580p" or "720p" (Wan Animate); a size the
 *   model does not have is priced as the size it runs at (`motionTransferResolution`: Wan Animate's 1080p as 720p)
 * @param videoDuration - Reference video duration in seconds (defaults to 10s, unused for Wan Animate)
 */
export function buildMotionCreditModelIdentifier(
  provider: string,
  resolution: string,
  videoDuration?: number,
): string {
  return motionCreditIdentifier(provider, motionTransferResolution(provider, resolution).resolution, videoDuration)
}

/** The catalog model a Motion Transfer option runs: the base of the id it is billed under. */
function motionModelOf(provider: string): string {
  return motionCreditIdentifier(provider, "720p").split(":")[0]!
}

/**
 * Motion models still SENT at a size their catalog entry does not list, as
 * before Wan Animate had entries: Kling 2.6 and Kling 3.0 Motion Control
 * (720p and 1080p). Their price is the same either way (any size but 1080p is
 * charged on the 720p rows), and Kling 3.0's provider already sends such a
 * size as 720p; whether Kling 2.6 should too is not decided. Only shrinks.
 */
const MOTION_MODELS_SENT_AS_NAMED: ReadonlySet<string> = new Set(["motion-transfer", "kling-3.0-motion"])

/** The size a Motion Transfer run is sent and charged at, and what moved. */
export interface MotionTransferResolution {
  resolution: string
  /** Empty when the size it names is the one it runs at. */
  adjustments: ModelInputAdjustment[]
}

/**
 * The size a Motion Transfer run is sent and charged at (decided 2026-11-12):
 * the size it names, held to the catalog entry of the model its option runs
 * (`normalizeModelInput`), so a size that model does not have moves to the
 * entry's `defaultResolution` — a Wan Animate request at 1080p runs, and is
 * charged, as 720p. The route, the workflow build, the MCP workflow writes and
 * every price (through `buildMotionCreditModelIdentifier`) read this one rule.
 */
export function motionTransferResolution(provider: string, resolution: string): MotionTransferResolution {
  const model = motionModelOf(provider)
  if (MOTION_MODELS_SENT_AS_NAMED.has(model)) return { resolution, adjustments: [] }
  const normalized = normalizeModelInput(model, { resolution })
  if (normalized.resolution === undefined) return { resolution, adjustments: [] }
  return { resolution: normalized.resolution, adjustments: normalized.adjustments }
}

function motionCreditIdentifier(
  provider: string,
  resolution: string,
  videoDuration?: number,
): string {
  // Wan Animate providers use resolution-tiered pricing (not duration-based)
  if (provider === "wan-animate-move" || provider === "wan-animate-replace") {
    // 480p is the default (base identifier), 580p and 720p get composite suffix
    if (resolution === "580p" || resolution === "720p") {
      return `${provider}:${resolution}`
    }
    return provider
  }

  const raw = videoDuration ?? 10
  const durationSec = Math.floor(Number.isNaN(raw) ? 10 : raw) // default 10s; floor to match KIE per-second billing
  const tier = MOTION_DURATION_TIERS.find(t => durationSec <= t.maxSeconds)
    ?? MOTION_DURATION_TIERS[MOTION_DURATION_TIERS.length - 1]

  const base = provider === "kling-3.0" ? "kling-3.0-motion" : "motion-transfer"
  const resSuffix = resolution === "1080p" ? ":1080p" : ""
  return `${base}${resSuffix}:${tier.suffix}`
}

/**
 * The Suno operations whose credit key depends on the model VERSION.
 *
 * `/v1/suno/generate`, `/cover` and `/extend` resolve their creditGuard
 * identifier through `sunoCreditType(model, <operation>)` (routes/suno.ts
 * :247-249, :335-337, :407-409). EVERY other Suno route charges a flat
 * per-operation key and ignores the version the node carries — mashup (one key
 * per Vocals choice, `sunoMashupCreditId`),
 * add-instrumental (:852), add-vocals (:907), upload-extend (:1016),
 * replace-section (:710), style-boost (:771), convert-wav (:962),
 * lyrics (:482), music-video (:594), voice (:1218).
 *
 * Anything that QUOTES a Suno price — a dropdown row, a node badge, the
 * workflow-credit estimator — must follow the same split, or it displays a
 * credit key the route never charges.
 */
export const SUNO_VERSION_PRICED_OPERATIONS = [
  "suno-generate",
  "suno-cover",
  "suno-extend",
] as const

/**
 * The seven Suno operations that appear behind a select/dropdown UI (model
 * pickers, node badges, the credit estimator) — the three version-priced
 * operations above, plus the four flat-key operations exercised by
 * `sunoCreditType`'s own test suite. A readonly tuple so later tasks (the
 * model dropdowns, node badges) can iterate or count it without redeclaring
 * the list and drifting from this one.
 */
export const SUNO_SELECT_OPERATIONS = [
  "suno-generate",
  "suno-cover",
  "suno-extend",
  "suno-mashup",
  "suno-add-instrumental",
  "suno-add-vocals",
  "suno-upload-extend",
] as const

/**
 * Song Mashup's price id for each Vocals choice (decided 2026-12-05): each
 * choice has its own `model_pricing` row, so an admin can price each one on
 * its own. The two songs' own words, the default, keep the bare id the node
 * has always had. The route's reservation, the worker's egress key, the
 * workflow run, the estimators and the editor's badges all read this one map.
 */
export const SUNO_MASHUP_CREDIT_IDS: Readonly<Record<SunoMashupVocals, string>> = Object.freeze({
  songs: "suno-mashup",
  song1: "suno-mashup:song1",
  song2: "suno-mashup:song2",
  "music-only": "suno-mashup:music-only",
  lyrics: "suno-mashup:lyrics",
})

/** Max is optional. A stale selection never authorizes a different version or a standard-price send. */
export function sunoMaxProblem(settings: { model?: unknown; maxMode?: unknown; customMode?: unknown }, generate = false): string | undefined {
  if (settings.maxMode !== true) return undefined
  if (!SUNO_ACTIVE_MODELS.some((model) => model === (settings.model ?? DEFAULT_SUNO_MODEL))) {
    return "Choose a V6 or V6.1 model to use Max Mode."
  }
  if (generate && settings.customMode !== true) return "Max Mode requires Custom Mode for music generation."
  return undefined
}

/** An operation owns its Max row regardless of music version. Mashup also keeps its lyrics tier. */
export function sunoMaxCreditId(operation: string, maxMode?: unknown): string {
  if (maxMode !== true) return operation
  if (operation === "suno-replace-section" || SUNO_SELECT_OPERATIONS.some((id) => id === operation)) return `${operation}:max`
  return operation
}

/** The price id of a mashup that sings `vocals` (read it with `sunoMashupVocalsOf` / `sunoMashupVocalsRequested`). */
export function sunoMashupCreditId(vocals: SunoMashupVocals, maxMode?: unknown): string {
  const id = SUNO_MASHUP_CREDIT_IDS[vocals]
  return maxMode === true ? `${id}:max` : id
}

/**
 * Adjust Speed's price id: motion-compensated ("smooth") interpolation is its
 * own, dearer tier. The route, the workflow run, and the editor's badge and
 * run estimate all price through this, so none of them can quote the fast tier
 * for a smooth run.
 */
export function speedRampCreditId(quality: unknown): "speed-ramp" | "speed-ramp:smooth" {
  return quality === "smooth" ? "speed-ramp:smooth" : "speed-ramp"
}

/**
 * Apply EDL's price id: a `proxy` render (the 720p preview) is its own,
 * cheaper per-output-minute row; a `final` render keeps the bare id. One id per
 * QUALITY, for a video and an audio output alike (decided 2026-10-04). Anything
 * that is not exactly "proxy" is the final, as the route and the node default
 * it. The route, the workflow run, and the editor's badge and run estimate all
 * price through this; the job itself is always named `apply-edl`.
 */
export function applyEdlCreditId(quality: unknown): "apply-edl" | "apply-edl:proxy" {
  return quality === "proxy" ? "apply-edl:proxy" : "apply-edl"
}

/**
 * Speaker View's price tiers (decided 2026-10-10, C4): a render is priced by
 * how many speakers it composites at once. `standard` — at most two tiles on
 * any segment and no zoom; `complex` — three to six tiles, or any zoom. Which
 * tier a render is in is the render rule's to say (the app's
 * `@nodaro/render-rules`), never this vocabulary's.
 */
export const SPEAKER_VIEW_PRICE_TIERS = ["standard", "complex"] as const
export type SpeakerViewPriceTier = (typeof SPEAKER_VIEW_PRICE_TIERS)[number]

export type SpeakerViewCreditId = "speaker-view" | "speaker-view:proxy" | "speaker-view:complex" | "speaker-view:complex:proxy"

/** Every id `speakerViewCreditId` can name. */
export const SPEAKER_VIEW_CREDIT_IDS: readonly SpeakerViewCreditId[] = Object.freeze([
  "speaker-view",
  "speaker-view:proxy",
  "speaker-view:complex",
  "speaker-view:complex:proxy",
] as const)

/**
 * The credit id of a Speaker View render (F4, decided 2026-09-23; tiers
 * decided 2026-10-10): a Preview (`quality` "proxy") reserves on its own row,
 * anything else on the final's, and each in its price tier — `standard` on
 * `speaker-view` / `speaker-view:proxy`, `complex` on `speaker-view:complex` /
 * `speaker-view:complex:proxy`. A tier that is not exactly `standard` (absent
 * included) names the `complex` row: a caller that cannot tell quotes high,
 * never low. The job is always named `speaker-view`; only its credit id
 * follows the quality and the tier.
 */
export function speakerViewCreditId(quality: unknown, tier?: unknown): SpeakerViewCreditId {
  const proxy = quality === "proxy"
  if (tier === "standard") return proxy ? "speaker-view:proxy" : "speaker-view"
  return proxy ? "speaker-view:complex:proxy" : "speaker-view:complex"
}

/**
 * OUR Nodaro credit key for a Suno operation, given the model version and the
 * operation (which is also the node type and the BullMQ job name).
 *
 * This is the single source of truth for the Suno pricing contract, shared by
 * the reservation path (routes/suno.ts creditGuard), the egress seam
 * (workers/handlers/suno.ts `modelKey`, which must match what was reserved),
 * both workflow-credit estimators (ee/billing/credits.ts and the frontend
 * config-panels/helpers.ts), the seven Suno model dropdowns and the three Suno
 * node badges. It is a billing key — NEVER a KIE provider id — which is what
 * satisfies the B3 egress invariant.
 *
 * The version → key map is {@link SUNO_VERSION_CREDIT_KEYS}; a version with no
 * entry (V4) falls back to the operation key, and a non-version-priced
 * operation is returned unchanged.
 */
export function sunoCreditType(model: string | undefined, operation: string, maxMode?: unknown): string {
  if (maxMode === true) return sunoMaxCreditId(operation, maxMode)
  if (!(SUNO_VERSION_PRICED_OPERATIONS as readonly string[]).includes(operation)) {
    return operation
  }
  return (model && SUNO_VERSION_CREDIT_KEYS[model]) || operation
}

/**
 * Suno version → Nodaro credit key for the version-priced operations. One row
 * per version that has its own `model_pricing` row / `STATIC_CREDIT_COSTS`
 * entry / `MODEL_CATALOG` pricing row, so an admin can reprice one version
 * without touching code. Every ACTIVE version MUST have a row here — guarded
 * by `__tests__/suno-credit-type.test.ts` (a new active version with no key
 * would silently bill at the operation key).
 */
export const SUNO_VERSION_CREDIT_KEYS: Readonly<Record<string, string>> = {
  V6_1: "suno-v6_1",
  V6_1_WILD: "suno-v6_1_wild",
  V6: "suno-v6",
  V6_WILD: "suno-v6_wild",
  V6_MINI: "suno-v6_mini",
  V5_5: "suno-v5_5",
  V5: "suno-v5",
  // Their own rows since 2026-11-12, at the price their runs were charged
  // under the operation's row before.
  V4_5PLUS: "suno-v4_5plus",
  V4_5ALL: "suno-v4_5all",
  V4_5: "suno-v4_5",
}
