/**
 * KIE.ai Image Provider
 *
 * Implements ImageGenerationProvider and ImageEditingProvider interfaces.
 * Extracted from services/kie-ai.ts (generateImageKie, editImageKie).
 */

import type {
  ImageGenerationProvider,
  ImageEditingProvider,
  ProviderResult,
  ReconcileOpts,
} from "../provider.interface.js"
import sharp from "sharp"
import { KieError, createSanitizedError, runKieTask, type KieResultJson } from "./client.js"
import { KIE_IMAGE_SEND, KONTEXT_SEND, afterRouteSend } from "./content-check-fields.js"
import { runFluxKontextTask } from "./kontext-client.js"
import { KIE_IMAGE_MODELS, kieSeedForWire, type KieModelConfig, KIE_CREDIT_USD, GPT_IMAGE_2_6_SVG_AUTHOR_MODELS } from "./models.js"
import { expectedKieCreditsFor, kieImageCostUsd, kieTaskCreditsConsumed } from "./image-cost.js"
import { GPT_IMAGE_T2I_TO_I2I } from "./image-edit-sibling.js"
import { applyNativeAutoAspect } from "./native-auto-aspect.js"
import { applyIdeogram46DevBody, ideogram46DevRendered } from "./ideogram-4-6-dev.js"
import { IMAGE_GIF_FRAME_SIZE, flux3KleinResolution, getModel, isFlux3Klein, isGptImage26AutoRun, isKlingImage4, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { buildKlingImage4Request, klingImageSubjectsOf } from "./kling-image-4.js"
import { settledOrThrow } from "../../lib/settled-or-throw.js"
import { guardProviderWireText } from "../../lib/content-guard.js"
import { ensureImageForProvider } from "./video.js"
import { TASK_CHAINED_EDIT_PROVIDERS, getMaxImagePromptChars } from "@nodaro/shared/models"
import { logCreditAudit, extractCreditFields } from "../../lib/credit-audit.js"
import { uploadJobScratchBuffer } from "../../lib/job-scratch.js"
import { hasTransparentPixels } from "../../lib/image-transparency.js"
import { imageDimensionsOf } from "../../lib/image-dimensions.js"
import { safeFetch } from "../../lib/safe-fetch.js"
import { takeImageRoute, withoutImageRouteJob, type ImageRouteRun } from "../../lib/image-route.js"
import { isSendDefault } from "../../lib/alternate-route.js"

/** What a model takes beside an inpainting mask of its own (its catalog entry). */
type MaskedEditRule = NonNullable<ModelCatalogEntry["maskedEdit"]>

/** How many reference images are prepared (fetched, converted) at once. */
const REFERENCE_CONVERSION_CONCURRENCY = 4

// Models that need output_format forced to "png" (legacy Nano Banana family).
// Nano Banana 2 and 2.1 use their own output_format from extraParams (jpg default), and Nano Banana 3
// sends the request's own format (its `inputFieldsByFormat`), so they are NOT included.
const FORCE_PNG_OUTPUT_PROVIDERS = new Set([
  "nano-banana", "nano-banana-pro", "nano-banana-edit",
])

// Models that use named image_size values instead of ratio strings (e.g. "landscape_16_9")
const NAMED_IMAGE_SIZE_PROVIDERS = new Set([
  "ideogram-remix", "ideogram-v3",
  "qwen", "qwen-i2i", "qwen-edit",
])

// Models that accept negative_prompt as a native API parameter.
// Keep in sync with frontend/src/components/editor/config-panels/model-options.ts
const NATIVE_NEGATIVE_PROMPT_MODELS = new Set([
  "imagen4", "imagen4-fast", "imagen4-ultra",  // up to 5000 chars
  "ideogram-remix", "ideogram-v3", // up to 500 chars
  "qwen", "qwen-edit",                          // up to 500 chars
])

/** Ideogram character-edit is a CHARACTER model — it expects a person/face as
 *  the edit subject. Used as a generic masked i2i (mask over an object or
 *  background, character reference auto-filled from the source image below),
 *  Ideogram's backend can die with a terminal `[500] internal error`, and
 *  KIE's "please try again later" is wrong advice: the failure reproduces on
 *  identical payloads (incident 2026-08-14, jobs 4a3a6023/7f5fb8b2 — same
 *  edit, 4 minutes apart, same 500). Swap in an actionable message instead. */
const IDEOGRAM_EDIT_INTERNAL_500_MESSAGE =
  "The character-edit model couldn't process this edit — it works best when the edit targets a person or face. For object or background edits, try the Flux Fill model instead. Retrying the same request is likely to fail again."

/** Returns the error to (re)throw for a failed ideogram-edit task: the
 *  internal-500 class gets the actionable message above (classification flags
 *  preserved so reconcile still fail-fasts + refunds); everything else —
 *  content-policy, validation, transient/timeout — passes through untouched. */
function withIdeogramEditHint(provider: string, err: unknown): unknown {
  if (
    provider === "ideogram-edit" &&
    err instanceof KieError &&
    err.isUpstreamFailure &&
    !err.contentPolicy &&
    /\[500\]|internal error/i.test(err.internalDetails)
  ) {
    return new KieError(
      IDEOGRAM_EDIT_INTERNAL_500_MESSAGE,
      err.internalDetails,
      err.context,
      err.isUpstreamFailure,
      err.contentPolicy,
    )
  }
  return err
}

// GPT_IMAGE_T2I_TO_I2I — the text-to-image ids `generateImage` sends to their
// edit sibling when images go with the request — lives in `image-edit-sibling.ts`
// (why it is GPT-Image-targeted is written there), so a lane that picks a lever
// before the call snaps it against the model this swap reaches.

// Map ratio strings → named image_size values for models that require them
const RATIO_TO_NAMED_SIZE: Record<string, string> = {
  "1:1": "square_hd",
  "16:9": "landscape_16_9",
  "9:16": "portrait_16_9",
  "4:3": "landscape_4_3",
  "3:4": "portrait_4_3",
  "3:2": "landscape_4_3",   // closest match
  "2:3": "portrait_4_3",    // closest match
}

/**
 * Download an image and return its buffer + dimensions.
 */
async function downloadAndMeasure(url: string): Promise<{ buffer: Buffer; width: number; height: number }> {
  // safeFetch: url is user-supplied (image/mask URL for ideogram-edit etc.)
  // and the bytes are decoded server-side — guard against SSRF (DNS rebinding
  // to internal IPs) at connect time, not just the syntactic safeUrlSchema.
  const res = await safeFetch(url, { timeoutMs: 30_000 })
  if (!res.ok) throw new Error(`Failed to download image: ${res.status}`)
  const buffer = Buffer.from(await res.arrayBuffer())
  const meta = await sharp(buffer).metadata()
  if (!meta.width || !meta.height) throw new Error("Could not read image dimensions")
  return { buffer, width: meta.width, height: meta.height }
}

/**
 * The form a model reads an inpainting mask in (models.ts): the platform's own
 * grey image, white = the area to change; the same image the other way round
 * (`maskEditColor` "black"); a PNG whose transparent area is the change
 * (`maskFormat` "alpha-transparent-edits"); or always a PNG of the platform's
 * own grey image (`maskFormat` "white-edits-png").
 */
export type KieMaskForm = "white-edits" | "black-edits" | "alpha-transparent-edits" | "white-edits-png"

/**
 * Fit an inpainting mask to the model: resize it to the source image when the
 * sizes differ, and turn it into the form the model reads, so every caller
 * keeps the platform's one convention, white = the area to change.
 *  - "white-edits": resized only;
 *  - "black-edits": its grey level inverted, the painted area black;
 *  - "alpha-transparent-edits": always re-encoded as an RGBA PNG at the
 *    source's size, alpha 255 − its grey level (white → fully transparent,
 *    black → opaque, a grey in between, so a soft edge stays soft);
 *  - "white-edits-png": always re-encoded as an opaque one-channel grey PNG
 *    (its grey level read with alpha ignored, as the inpaint composite reads
 *    it; white stays white, a soft edge stays grey) at the source's DISPLAYED
 *    size, its EXIF orientation applied, the mask's own orientation applied
 *    first. A model of this form compares the two sizes as displayed.
 * Returns the URL unchanged when nothing applies; otherwise stores the
 * prepared mask in the running job's scratch folder and returns its URL.
 */
export async function prepareMask(
  imageUrl: string,
  maskUrl: string,
  opts: { form: KieMaskForm },
): Promise<string> {
  return (await fitMaskToSource(imageUrl, maskUrl, opts)).url
}

/** `prepareMask`, with the source image it downloaded to size the mask. */
async function fitMaskToSource(
  imageUrl: string,
  maskUrl: string,
  opts: { form: KieMaskForm },
): Promise<{ url: string; source: Buffer }> {
  const [img, mask] = await Promise.all([
    downloadAndMeasure(imageUrl),
    downloadAndMeasure(maskUrl),
  ])
  if (opts.form === "white-edits-png") return { url: await uploadPreparedMask(await displayedGreyMask(img.buffer, mask.buffer)), source: img.buffer }

  const resize = img.width !== mask.width || img.height !== mask.height
  if (!resize && opts.form === "white-edits") {
    return { url: maskUrl, source: img.buffer }
  }

  if (resize) {
    console.log(
      `[KIE.ai] Mask size (${mask.width}x${mask.height}) differs from image (${img.width}x${img.height}) — resizing mask`
    )
  }

  let pipeline = sharp(mask.buffer)
  if (resize) pipeline = pipeline.resize(img.width, img.height, { fit: "fill" })
  const prepared = opts.form === "alpha-transparent-edits"
    ? await transparentEditsMask(pipeline, img.width, img.height)
    // Read the mask's grey level the way the inpaint composite does (alpha
    // ignored), then flip it: the painted area becomes black.
    : await (opts.form === "black-edits" ? pipeline.removeAlpha().greyscale().negate() : pipeline).png().toBuffer()

  return { url: await uploadPreparedMask(prepared), source: img.buffer }
}

/** A provider input: the running job's scratch folder, emptied when the job ends. */
function uploadPreparedMask(prepared: Buffer): Promise<string> {
  return uploadJobScratchBuffer(prepared, "prepared-mask", "png", "image/png")
}

/**
 * The "white-edits-png" mask: an opaque one-channel grey PNG at the source's
 * displayed size (`imageDimensionsOf`: EXIF orientation applied), the mask
 * turned upright first, then stretched to that size, its grey level read with
 * alpha ignored. Exported for its tests.
 */
export async function displayedGreyMask(source: Buffer, mask: Buffer): Promise<Buffer> {
  const size = await imageDimensionsOf(source)
  if (!size) throw new Error("Could not read the source image's dimensions")
  return sharp(mask)
    .rotate()
    .resize(size.width, size.height, { fit: "fill" })
    .removeAlpha()
    .toColourspace("b-w")
    .png()
    .toBuffer()
}

/**
 * The mask as an RGBA PNG whose alpha is the inverse of its grey level (read
 * as for every other form: alpha ignored), black underneath: the area to
 * change is transparent. Every pixel keeps an alpha channel, an all-black mask
 * included, so the file is always "a PNG with an alpha channel".
 */
async function transparentEditsMask(sized: sharp.Sharp, width: number, height: number): Promise<Buffer> {
  const grey = await sized.removeAlpha().greyscale().raw().toBuffer()
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) rgba[i * 4 + 3] = 255 - grey[i]!
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer()
}

/**
 * The prompt this model can actually be sent.
 *
 * LAST MILE ON PURPOSE. The per-provider cap
 * (`getMaxImagePromptChars`, catalog-owned) was enforced only inside the
 * structured prompt assembler — so the flat path (a pre-assembled prompt, which
 * is what the workflow orchestrator, the API and MCP send) reached KIE
 * unclamped, and even the structured path could exceed the cap afterwards,
 * because the route appends character descriptions, the identity-preserve
 * suffix and any PromptPolicy text AFTER the assembler truncated. Three
 * production runs on 2026-09-07 died that way on z-image (cap 1000):
 * `{"code":500,"msg":"The text length cannot exceed the maximum limit"}`.
 *
 * Clamping HERE — after every provider swap (t2i → i2i), immediately before the
 * wire — means every caller is covered by the one catalog number, and a new
 * model is covered by declaring its cap honestly and nothing else. Truncation,
 * never rejection: the editor already warns the author before submit
 * (`PromptLengthCounter`), so by this point the only alternative to a slightly
 * shortened prompt is no image at all.
 */
/**
 * The image route's send hook (lib/image-route.ts) for a prepared body: the
 * routed result, or the body the default send goes out with — `run.body`
 * itself, or, after a content check that answered its prompt, a copy carrying
 * the answered prompt. A send sends `body`, never its own prepared one.
 */
async function routeImage(run: ImageRouteRun & { readonly body: Record<string, unknown> }): Promise<{ readonly result: ProviderResult } | { readonly body: Record<string, unknown>; readonly answeredByRoute?: true }> {
  const answer = await takeImageRoute(run)
  if (answer === null) return { body: run.body }
  // The texts the route's check answered: the default send carries them and is not checked again (`afterRouteSend`).
  if (isSendDefault(answer)) return { body: { ...answer.defaultBody }, answeredByRoute: true }
  return { result: answer }
}


function clampPromptForProvider(prompt: string, provider: string): string {
  const max = getMaxImagePromptChars(provider)
  if (prompt.length <= max) return prompt
  console.log(
    `[KIE.ai] Prompt is ${prompt.length} chars but ${provider} accepts ${max} — truncating to fit`
  )
  return `${prompt.slice(0, Math.max(0, max - 3))}...`
}

/**
 * Send our `resolution` under the key this SKU's schema declares (models.ts
 * `resolutionParam`; e.g. seedream-5-flash takes `size`). Mutates `input`.
 * A SKU without the field keeps `resolution`.
 */
function applyResolutionParam(modelConfig: KieModelConfig, input: Record<string, unknown>): void {
  const key = modelConfig.resolutionParam
  if (!key || key === "resolution" || input.resolution === undefined) return
  input[key] = input.resolution
  delete input.resolution
}

/**
 * FLUX 3 Klein's size on the wire: one of 1K, 2K and 4K, the one its price was
 * built from (`flux3KleinResolution`: any case, and anything else is its
 * default, 1K), so the provider renders the size the run was charged for and
 * never refuses a spelling the price read. Every other model keeps its own.
 * Mutates `input`.
 */
function applyFlux3KleinResolution(provider: string, input: Record<string, unknown>): void {
  if (!isFlux3Klein(provider)) return
  input.resolution = flux3KleinResolution(input.resolution)
}

/** The resolution value on the wire, wherever `applyResolutionParam` put it. */
/**
 * The cap on an input picture's longer side for this model (`maxInputImageSide`).
 * None while the request carries a mask: a mask is drawn to the picture's own
 * size, and scaling the picture would move it under the mask.
 */
function inputImageSideCap(modelConfig: KieModelConfig, maskHeld: boolean): number | undefined {
  return maskHeld ? undefined : modelConfig.maxInputImageSide
}

/**
 * What the model's API takes an input picture file at, for
 * `ensureImageForProvider`: its byte cap (`maxInputImageBytes`, else the
 * chokepoint's 10 MB), the limits it refuses outside (`inputImageLimits`), and
 * that declaration's shortest side as the input step's `minDimension`, which
 * enlarges a smaller picture to it (decided 2026-11-22). Nothing for a model
 * that declares neither.
 */
export function inputImageFileRules(modelConfig: KieModelConfig): {
  maxBytes?: number
  inputLimits?: KieModelConfig["inputImageLimits"]
  minDimension?: number
} {
  const limits = modelConfig.inputImageLimits
  return {
    ...(modelConfig.maxInputImageBytes !== undefined ? { maxBytes: modelConfig.maxInputImageBytes } : {}),
    ...(limits ? { inputLimits: limits } : {}),
    ...(limits?.minSide !== undefined ? { minDimension: limits.minSide } : {}),
  }
}

/**
 * Keeps a request inside a strict schema: removes every key a model with an
 * explicit field list does not take, and every input image past the most it
 * accepts. The source is first, so what goes is the last references; the price
 * id stops at the same number, so nothing is billed that is not sent. Mutates `input`.
 */
function keepDeclaredInputFields(modelConfig: KieModelConfig, input: Record<string, unknown>): void {
  const fields = declaredInputFields(modelConfig, input)
  if (!fields) return
  for (const key of Object.keys(input)) {
    if (!fields.includes(key)) delete input[key]
  }
  const imageKey = modelConfig.imageParam ?? "input_urls"
  const urls = input[imageKey]
  if (modelConfig.maxInputImages !== undefined && Array.isArray(urls) && urls.length > modelConfig.maxInputImages) {
    console.warn(`[KIE.ai] ${modelConfig.model}: ${urls.length} input images, sending the first ${modelConfig.maxInputImages}`)
    input[imageKey] = urls.slice(0, modelConfig.maxInputImages)
  }
}

/**
 * The keys this request may carry: the list for its output format, else the
 * list of the format it writes when none is sent (`auto` where the model lists
 * it, Nano Banana 3; else PNG), else the model's one list.
 */
function declaredInputFields(modelConfig: KieModelConfig, input: Record<string, unknown>): readonly string[] | undefined {
  const byFormat = modelConfig.inputFieldsByFormat
  if (!byFormat) return modelConfig.inputFields
  const format = typeof input.output_format === "string" ? input.output_format : undefined
  return (format !== undefined ? byFormat[format] : undefined) ?? byFormat.auto ?? byFormat.png ?? modelConfig.inputFields
}

/**
 * A model that writes several formats (`inputFieldsByFormat`, GPT Image 2.6)
 * gets its GIF and SVG levers in its own schema's shape. Mutates `input`:
 *  - its default format (the one whose field list has no `output_format`:
 *    PNG, or Nano Banana 3's `auto`), or a format this model does not write,
 *    sends no `output_format`, so the request is exactly what it was before
 *    formats existed;
 *  - a GIF sends its frame `size` where the schema has one (512x512, a
 *    prompt's GIF; an edit's schema has none), and its frame count as a string
 *    where the schema wants one (Economy);
 *  - an SVG sends `svg: { model }`, the writer of its level of detail.
 * The worker's `svg_level` never reaches the wire. Every other model keeps
 * what it was given (Nano Banana 2 takes its own `output_format`).
 */
export function applyOutputFormat(modelConfig: KieModelConfig, input: Record<string, unknown>): void {
  const byFormat = modelConfig.inputFieldsByFormat
  const level = input.svg_level
  delete input.svg_level
  if (!byFormat) return
  const format = typeof input.output_format === "string" ? input.output_format : undefined
  const fields = format !== undefined ? byFormat[format] : undefined
  if (format === undefined || !fields?.includes("output_format")) {
    if (format !== undefined && !fields) {
      console.warn(`[KIE.ai] ${modelConfig.model} does not write ${format}: sending a request with no format`)
    }
    delete input.output_format
    return
  }
  if (format === "gif") {
    if (byFormat.gif?.includes("size")) input.size = `${IMAGE_GIF_FRAME_SIZE}x${IMAGE_GIF_FRAME_SIZE}`
    if (modelConfig.gifFrameCountAsString && typeof input.frame_count === "number") input.frame_count = String(input.frame_count)
  }
  if (format === "svg") {
    const author = (typeof level === "string" && GPT_IMAGE_2_6_SVG_AUTHOR_MODELS[level]) || GPT_IMAGE_2_6_SVG_AUTHOR_MODELS.standard
    input.svg = { model: author }
  }
}

/** The image a request edits: the first of its input images, as sent. */
function firstInputImage(modelConfig: KieModelConfig, input: Record<string, unknown>): string | undefined {
  const value = input[modelConfig.imageParam ?? "image"]
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === "string" && first.length > 0 ? first : undefined
}

/**
 * A caller's inpainting mask in the form a model with a `maskFormat` reads
 * (models.ts), sized to the image it edits as sent. Mutates `input`:
 * `mask_url` becomes the converted mask, or is removed when this request
 * cannot carry one (no caller mask, no source, or an output format whose field
 * list does not name `mask_url`: a GIF or an SVG), so nothing is converted for
 * a mask that would not be sent. Returns that source when the model redraws
 * outside the mask (`maskEditRedrawsOutside`), for the handler to paste back.
 * A model without a `maskFormat` is left as it is.
 *
 * A model whose catalog entry says what it takes beside a mask (`maskedEdit`:
 * Nano Banana 3) is sent that ({@link holdToMaskedEdit}). Otherwise a masked
 * edit of an opaque photo asks for an opaque picture (`background: "opaque"`,
 * on a model whose field list takes `background`), unless the caller asked
 * for a transparent one: left to `auto`, GPT Image 2.6 can hand back a picture
 * that is partly transparent inside the mask (a live run, 2026-11-11: alpha
 * down to 37 there; `opaque` returned RGB at 1K, 2K and 4K). A photo with
 * transparent pixels keeps the caller's choice.
 */
async function applyMaskFormat(
  provider: string,
  modelConfig: KieModelConfig,
  input: Record<string, unknown>,
  extraParams: Record<string, unknown> | undefined,
): Promise<string | undefined> {
  if (!modelConfig.maskFormat) return undefined
  const callerMask = typeof extraParams?.mask_url === "string" && extraParams.mask_url.length > 0
    ? extraParams.mask_url
    : undefined
  const source = firstInputImage(modelConfig, input)
  const fields = declaredInputFields(modelConfig, input)
  if (!callerMask || !source || (fields && !fields.includes("mask_url"))) {
    delete input.mask_url
    return undefined
  }
  const fitted = await fitMaskToSource(source, callerMask, { form: modelConfig.maskFormat })
  input.mask_url = fitted.url
  const rule = getModel(provider)?.maskedEdit
  if (rule) {
    holdToMaskedEdit(provider, modelConfig, input, rule)
  } else if (fields?.includes("background") && input.background !== "transparent" && !(await hasTransparentPixels(fitted.source))) {
    input.background = "opaque"
  }
  return modelConfig.maskEditRedrawsOutside ? source : undefined
}

/**
 * A request carrying a mask, held to what the model takes beside one (its
 * catalog `maskedEdit`, from the provider's schema): its one ratio, whatever
 * the provider config's default or the caller sent; no background setting;
 * no more input images than it takes then, the last ones left out; and a
 * video reference where it takes none beside a mask refused (it throws, so
 * nothing is sent). The routes and the
 * workflow run already send that (`normalizeModelInput` with `masked`, and a
 * run over the image limit, or with a video beside the mask, is refused before
 * the hold), so here it is the last mile: a ratio the request did not name, or
 * a request from a caller that skipped them. Mutates `input`.
 */
function holdToMaskedEdit(
  provider: string,
  modelConfig: KieModelConfig,
  input: Record<string, unknown>,
  rule: MaskedEditRule,
): void {
  if (rule.aspectRatio !== undefined) input.aspect_ratio = rule.aspectRatio
  if (rule.noBackground === true && input.background !== undefined) {
    if (input.background !== "auto") console.warn(`[KIE.ai] ${provider} takes no background with a mask: "${String(input.background)}" is not sent`)
    delete input.background
  }
  const imageKey = modelConfig.imageParam ?? "image"
  const images = input[imageKey]
  if (rule.maxInputImages !== undefined && Array.isArray(images) && images.length > rule.maxInputImages) {
    console.warn(`[KIE.ai] ${provider} takes ${rule.maxInputImages} input images with a mask: ${images.length} sent, the first ${rule.maxInputImages} kept`)
    input[imageKey] = images.slice(0, rule.maxInputImages)
  }
  // A video beside the mask is refused, never dropped: the image would be
  // charged without the reference it was asked to read (decided 2026-12-23).
  if (rule.noVideo === true && input.video_url !== undefined) {
    throw new Error(`${provider} cannot use a video reference together with a mask; nothing was sent.`)
  }
}

/**
 * The request's seed as this SKU takes it (`kieSeedForWire`): in the type its
 * schema declares, or removed, with a warning, when it is outside the range
 * the SKU declares, so KIE never refuses the task for it after the reservation.
 * Mutates `input`.
 */
function applySeedForWire(modelConfig: KieModelConfig, input: Record<string, unknown>): void {
  if (input.seed === undefined) return
  const seed = kieSeedForWire(modelConfig, input.seed)
  if (seed === undefined) {
    console.warn(`[KIE.ai] ${modelConfig.model}: seed ${String(input.seed)} is outside ${modelConfig.seedRange?.min}-${modelConfig.seedRange?.max}, sending none`)
    delete input.seed
    return
  }
  input.seed = seed
}

function wireResolution(modelConfig: KieModelConfig, input: Record<string, unknown>): string | number | undefined {
  return input[modelConfig.resolutionParam ?? "resolution"] as string | number | undefined
}

/** How many input images the request sends, as sent: an array param's length, else one URL or none. */
function wireImageCount(modelConfig: KieModelConfig, input: Record<string, unknown>): number {
  const value = input[modelConfig.imageParam ?? "image"]
  if (Array.isArray(value)) return value.length
  return typeof value === "string" && value.length > 0 ? 1 : 0
}

export class KieImageProvider
  implements ImageGenerationProvider, ImageEditingProvider
{
  async generateImage(
    prompt: string,
    referenceImageUrls?: string[],
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    let provider = model ?? "nano-banana"
    let modelConfig = KIE_IMAGE_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `does not support image provider: ${provider}`,
        "Image generation"
      )
    }

    // Anchor/reference image present + GPT Image t2i → route to the i2i sibling
    // that actually consumes the reference (via `input_urls`). The t2i endpoint
    // drops `image_input`, so without this the anchor is ignored and identity is
    // lost. Swapping the local `provider` too keeps the request logging and
    // credit-audit entry reflecting the model truly called. See
    // GPT_IMAGE_T2I_TO_I2I for why this is intentionally GPT-Image-only.
    if (referenceImageUrls?.length) {
      const i2iSibling = GPT_IMAGE_T2I_TO_I2I[provider]
      const i2iConfig = i2iSibling ? KIE_IMAGE_MODELS[i2iSibling] : undefined
      if (i2iSibling && i2iConfig) {
        provider = i2iSibling
        modelConfig = i2iConfig
      }
    }

    // grok-2's t2i endpoint has NO image input at all (schema-verified
    // 2026-08-19) — refs arrive as "grok-2-i2i" via the route's
    // T2I_TO_I2I_VARIANT swap (the grok-2 fallback here covers callers that
    // bypass the route swap) and are consumed by a two-step chain: the FREE
    // segment-map endpoint accepts an arbitrary image_url and mints a task
    // id, which the segment edit consumes. Verified live: the edit preserves
    // the reference's composition — true i2i behavior.
    if (referenceImageUrls?.length && provider === "grok-2") {
      provider = "grok-2-i2i"
    }

    // Reference images in a format this SKU accepts, through the same
    // chokepoint the edit lane below and every KIE video lane use. They used to
    // reach KIE verbatim, so an AVIF or HEIC reference was a createTask 500
    // "File type not supported" (production Cast Swap reference preparation,
    // 2026-10-25). An accepted file under the size cap comes back as its own
    // URL. Lossless where the SKU takes it: a reference carries the identity
    // the run is paying to keep. A caller's inpainting mask is aligned to the
    // first reference, so its pixel grid must not move.
    // The references as the caller named them, before any is converted below:
    // Kling Image 4.0's named subjects name their views by these.
    const callerReferenceUrls = referenceImageUrls ?? []
    // Kling Image 4.0 sends each image once: a repeat (a base equal to a
    // reference included) is dropped by its ORIGINAL url, before conversion,
    // since each conversion is stored under a key of its own and two copies of
    // one picture would otherwise go as two images. Its price counts it once
    // too (`pricedSentImages`, `imageToImageSentImages`), so priced = sent.
    if (isKlingImage4(provider) && referenceImageUrls?.length) {
      referenceImageUrls = [...new Set(referenceImageUrls)]
    }
    if (referenceImageUrls?.length) {
      const acceptedFormats = modelConfig.acceptedImageFormats
        ? new Set(modelConfig.acceptedImageFormats)
        : undefined
      const callerMask = typeof extraParams?.mask_url === "string" && extraParams.mask_url.length > 0
      const refProvider = provider
      const originals = referenceImageUrls
      const convert = (url: string, i: number) =>
        ensureImageForProvider(url, refProvider, {
          acceptedFormats,
          context: "Image generation",
          inputLabel: `reference image #${i + 1}`,
          preferLossless: true,
          preserveGeometry: callerMask,
          maxDimension: inputImageSideCap(modelConfig, callerMask),
          ...inputImageFileRules(modelConfig),
        })
      // Kling Image 4.0 prepares a few at a time: each conversion decodes the
      // whole picture, and its request may carry up to 40 (10 subjects of 4
      // views). Every other model converts them all at once, as before.
      referenceImageUrls = isKlingImage4(provider)
        ? await settledOrThrow(originals.map((url, i) => () => convert(url, i)), REFERENCE_CONVERSION_CONCURRENCY)
        : await Promise.all(originals.map(convert))
    }

    // Kling Image 4.0: one endpoint, its body built whole (an allow-list, Kling's
    // `@image_N` names, undeclared mentions removed last) by kling-image-4.ts.
    if (isKlingImage4(provider)) {
      const sent = referenceImageUrls ?? []
      const unique = [...new Set(callerReferenceUrls)]
      const converted = new Map(unique.map((url, i) => [url, sent[i] ?? url]))
      // The prompt numbers the references as the caller listed them, repeats
      // included (a base sent first is not one of them: `image_prompt_order`).
      const params = Array.isArray(extraParams?.image_prompt_order)
        ? extraParams
        : { ...extraParams, image_prompt_order: callerReferenceUrls }
      return this.klingImage4Task(prompt, sent, provider, modelConfig, params, reconcileOpts, (url) => converted.get(url) ?? url)
    }

    if (provider === "grok-2-i2i") {
      if (!referenceImageUrls?.length) {
        throw createSanitizedError(
          "grok-2-i2i requires a reference image",
          "Image generation"
        )
      }
      return this.grok2ReferenceChain(prompt, referenceImageUrls, provider, reconcileOpts)
    }

    console.log(
      `[KIE.ai] Generating image with ${modelConfig.model}: "${prompt}"`
    )
    if (referenceImageUrls?.length) {
      console.log(
        `[KIE.ai] Reference images: ${referenceImageUrls.join(", ")}`
      )
    }

    // Build input with model-specific parameters, then caller overrides
    const input: Record<string, unknown> = {
      // Clamped against the FINAL provider (the t2i → i2i swaps above can change
      // the cap: gpt-image-2 5000 → gpt-image-2-i2i 20000, qwen 3000 → i2i 5000).
      prompt: clampPromptForProvider(prompt, provider),
      // Apply model-specific extra params (aspect_ratio, image_size, resolution, etc.)
      ...modelConfig.extraParams,
      // Caller overrides (e.g. face generation uses 1:1 aspect ratio)
      ...extraParams,
    }

    // Legacy Nano Banana family needs forced png output_format
    if (FORCE_PNG_OUTPUT_PROVIDERS.has(provider)) {
      input.output_format = "png"
    }

    // Nodaro `nano-banana` is routed to KIE's `nano-banana-pro` model (see
    // models.ts) so we can offer `image_input` reference images at the cheaper
    // 4-KIE-credit price tier. The Pro endpoint accepts `aspect_ratio`
    // natively — no field-rename needed. We DO strip `resolution` so KIE
    // defaults to 1K; 2K/4K live under the explicit `nano-banana-pro` provider
    // which prices them via composite credit identifiers. Without this,
    // callers asking for 9:16 silently got 1:1 because we used to rewrite the
    // field to `image_size`, which the Pro endpoint ignores.
    if (provider === "nano-banana") {
      delete input.resolution
    }

    // Ideogram, Qwen use named image_size values (e.g. "landscape_16_9")
    // Convert caller's aspect_ratio (e.g. "16:9") to named format
    if (NAMED_IMAGE_SIZE_PROVIDERS.has(provider)) {
      if (input.aspect_ratio) {
        input.image_size = RATIO_TO_NAMED_SIZE[input.aspect_ratio as string] ?? "square_hd"
        delete input.aspect_ratio
      }
      delete input.resolution
    }

    // Ideogram character-edit: output dims come from input image + mask,
    // does NOT support aspect_ratio or resolution
    if (provider === "ideogram-edit") {
      delete input.aspect_ratio
      delete input.resolution
    }

    // Flux Kontext's own endpoint (/api/v1/flux/kontext/generate) reads
    // camelCase fields — `inputImage`, `aspectRatio`, `outputFormat` — so the
    // caller's `aspect_ratio` has to be renamed, or the model config's
    // `aspectRatio: "16:9"` default beside it wins and every picture comes out
    // 1280×720 whatever was asked (prod 2026-10-28: six 9:16 / 3:4 runs).
    if (provider === "flux-kontext" || provider === "flux-kontext-max") {
      if (typeof input.aspect_ratio === "string" && input.aspect_ratio) {
        input.aspectRatio = input.aspect_ratio
      }
      delete input.aspect_ratio
    }

    // Imagen4 family: supports negative_prompt natively, no resolution
    if (provider.startsWith("imagen4")) {
      delete input.resolution
    }

    // Z-Image: minimal params, no resolution
    if (provider === "z-image") {
      delete input.resolution
    }

    // Nano Banana 2 Lite: 1K only — its schema has no resolution param, so a
    // stale value carried over from a resolution-tiered provider must not leak.
    if (provider === "nano-banana-2-lite") {
      delete input.resolution
    }

    // A SKU whose schema names the resolution lever differently (seedream-5-flash:
    // `size`) declares it in models.ts `resolutionParam`; read off the FINAL
    // modelConfig, after the t2i → i2i swaps above.
    applyResolutionParam(modelConfig, input)
    applyFlux3KleinResolution(provider, input)

    // Native negative_prompt: keep for supported models, remove for others.
    // The caller passes negative_prompt via extraParams; it was already spread into input above.
    if (input.negative_prompt && !NATIVE_NEGATIVE_PROMPT_MODELS.has(provider)) {
      delete input.negative_prompt
    }

    // Add reference images based on input type
    if (referenceImageUrls?.length) {
      if (modelConfig.inputType === "image-to-image") {
        // Image-to-image models - check for custom image parameter name
        const imageParamName = modelConfig.imageParam ?? "image"

        if (
          imageParamName === "input_urls" ||
          imageParamName === "image_urls"
        ) {
          // GPT Image uses input_urls as an array, Grok uses image_urls as an array
          input[imageParamName] = referenceImageUrls
        } else {
          // Default: use "image" param for the source image (single URL)
          input[imageParamName] = referenceImageUrls[0]
          // Some models may support multiple images
          if (referenceImageUrls.length > 1) {
            input.image_input = referenceImageUrls.slice(1)
          }
        }

        // Ideogram character models require additional params beyond image_url:
        // - ideogram-edit: mask_url (inpainting mask) + reference_image_urls (character ref)
        // - ideogram-remix: reference_image_urls (character ref)
        // When used as generic i2i, auto-fill from the source image.
        if (provider === "ideogram-edit") {
          if (!input.mask_url) input.mask_url = referenceImageUrls[0]
          if (!input.reference_image_urls) input.reference_image_urls = [referenceImageUrls[0]]
        } else if (provider === "ideogram-remix" && !input.reference_image_urls) {
          input.reference_image_urls = [referenceImageUrls[0]]
        }
      } else if (provider === "flux-kontext" || provider === "flux-kontext-max") {
        // Flux Kontext uses "inputImage" (camelCase) for image editing mode
        input.inputImage = referenceImageUrls[0]
      } else if (modelConfig.imageParam === "input_urls" || modelConfig.imageParam === "image_urls") {
        // T2I models that accept optional reference images via an array param (e.g., wan-2.7)
        input[modelConfig.imageParam] = referenceImageUrls
      } else {
        // Text-to-image models use "image_input" for reference images
        input.image_input = referenceImageUrls
      }
    }

    // Ideogram character-edit: the mask must match the source image's size,
    // and a caller's mask (white = change) is inverted for a model that reads
    // black as the area to change. The source-image stand-in set above when
    // no mask was sent is not a painted mask, so it is never inverted.
    if (provider === "ideogram-edit" && input.mask_url && input.image_url) {
      const callerMask = typeof extraParams?.mask_url === "string" && extraParams.mask_url === input.mask_url
      input.mask_url = await prepareMask(
        input.image_url as string,
        input.mask_url as string,
        { form: callerMask && modelConfig.maskEditColor === "black" ? "black-edits" : "white-edits" },
      )
    }

    // The seed in the type this SKU's schema declares (models.ts `seedType`):
    // google/imagen4 and imagen4-ultra take a string and refuse the number the
    // worker hands over. A seed outside the SKU's declared range (`seedRange`)
    // is dropped. Read off the FINAL modelConfig, after the t2i → i2i swap.
    applySeedForWire(modelConfig, input)

    // The output format's levers in this SKU's shape, read off the FINAL
    // modelConfig (after the t2i → i2i swap: an edit's GIF schema has no size).
    applyOutputFormat(modelConfig, input)
    // After the format: whether this request may carry a mask depends on it.
    const maskEditSourceUrl = await applyMaskFormat(provider, modelConfig, input, extraParams)
    // "auto" (or no ratio) at a size the model's own auto is not taken at
    // (Seedream 5.5's edit at 3K): the first input image's nearest ratio, else 1:1.
    await applyNativeAutoAspect(provider, input, wireResolution(modelConfig, input), firstInputImage(modelConfig, input))
    // Ideogram 4.6 Dev: its whole body (a pixel size, the edit's image lists,
    // prompt expansion), and the size the provider bills it at.
    const ideogram46Billed = await applyIdeogram46DevBody(provider, input)
    keepDeclaredInputFields(modelConfig, input)

    console.log(
      `[KIE.ai] Request input:`,
      JSON.stringify(input, null, 2)
    )

    // The image route's send hook (lib/image-route.ts), with the request as
    // prepared here: a no-op unless this job carries a routed decision.
    const route = await routeImage({
      model: provider,
      prompt: clampPromptForProvider(prompt, provider),
      inputImageUrls: referenceImageUrls ?? [],
      settings: extraParams,
      reconcileOpts,
      body: input,
    })
    if ("result" in route) return { ...route.result, ...(maskEditSourceUrl !== undefined && { maskEditSourceUrl }) }
    const sendInput = route.body

    const resolution = ideogram46Billed?.resolution ?? wireResolution(modelConfig, input)
    const listedCost = kieImageCostUsd(provider, modelConfig, resolution, wireImageCount(modelConfig, input))

    // Egress money-metadata: OUR Nodaro key is `provider` (NOT modelConfig.model,
    // the KIE id two of our keys can collapse onto); the resolution/quality lever
    // rides `dimensions` (the wire `input` carries the same values as `body`).
    const egressOpts: ReconcileOpts = {
      ...withoutImageRouteJob(reconcileOpts),
      modelKey: provider,
      dimensions: {
        ...reconcileOpts?.dimensions,
        resolution,
        quality: input.quality as string | number | undefined,
      },
    }

    // Flux Kontext uses a special endpoint (not standard createTask)
    const isKontext = provider === "flux-kontext" || provider === "flux-kontext-max"
    const result = await (isKontext
      ? runFluxKontextTask(modelConfig.model, sendInput, afterRouteSend(route, KONTEXT_SEND), egressOpts)
      : runKieTask(modelConfig.model, sendInput, afterRouteSend(route, KIE_IMAGE_SEND), undefined, undefined, egressOpts)
    ).catch((err) => {
      throw withIdeogramEditHint(provider, err)
    })

    const allUrls = result.resultJson.resultUrls ?? []
    const imageUrl = allUrls[0]
    if (!imageUrl) {
      throw createSanitizedError(
        "image task succeeded but no URL in resultUrls",
        "Image generation"
      )
    }
    const extraUrls = allUrls.slice(1)

    const rawInfo = "rawRecordInfo" in result ? result.rawRecordInfo : undefined
    // A model KIE bills by what the run used: the task record's own figure, so
    // jobs.provider_cost is the real cost, not an estimate.
    const taskCredits = modelConfig.costFromTaskRecord ? kieTaskCreditsConsumed(rawInfo as Record<string, unknown> | undefined) : undefined
    // Ideogram 4.6 Dev: the size the picture made is billed at (an "auto" sent
    // for a source nobody could measure is judged on the picture returned).
    const ideogram46Rendered = await ideogram46DevRendered(provider, ideogram46Billed, imageUrl)
    const renderedCost = ideogram46Rendered !== undefined && ideogram46Rendered.resolution !== resolution
      ? kieImageCostUsd(provider, modelConfig, ideogram46Rendered.resolution, wireImageCount(modelConfig, input))
      : listedCost
    const cost = taskCredits !== undefined ? taskCredits * KIE_CREDIT_USD : renderedCost

    // Quality Auto: KIE picked the level, so the charge settles on this figure.
    const autoRun = isGptImage26AutoRun(provider, input.quality)
    const autoQualityKieCredits = autoRun ? taskCredits : undefined
    if (autoRun && taskCredits === undefined) {
      console.error(
        `[ALERT] ${provider} at quality auto: KIE's task record has no credits figure, so this run commits its reservation (the Max price).`
      )
    }

    console.log(
      `[KIE.ai] Image completed: ${imageUrl}${extraUrls.length ? ` (+${extraUrls.length} variants)` : ""} (cost: $${cost.toFixed(4)})`
    )

    // Log credit audit entry (fire-and-forget). The expected figure is KIE's
    // listed price for what this request sent (`kieImageCostUsd`: the size on
    // GPT Image 2, the size and the references on MiniMax H3 Image), so a 4K or
    // multi-reference run is not logged as a mismatch; a model whose listed
    // price never varies keeps its entry's figure.
    logCreditAudit({
      modelKey: provider,
      expectedKieCredits: expectedKieCreditsFor(modelConfig, renderedCost),
      modelConfig: { ...(extraParams ?? {}), provider },
      rawResponseSample: rawInfo,
      actualKieCredits: taskCredits ?? (extractCreditFields(rawInfo)?.credits as number | undefined),
      notes: "image-generation",
    })

    const providerMs = ("providerMs" in result && typeof result.providerMs === "number")
      ? result.providerMs
      : undefined
    // Surface the KIE task id so it lands in output_data.kieTaskId (via
    // buildProviderMeta) — grok-2's task-chained edit/segment endpoints
    // consume it downstream.
    const kieTaskId = ("taskId" in result && typeof result.taskId === "string")
      ? result.taskId
      : undefined
    return {
      url: imageUrl,
      ...(extraUrls.length ? { extraUrls } : {}),
      cost,
      ...(kieTaskId && { kieTaskId }),
      ...(providerMs !== undefined && { providerMs }),
      ...(autoQualityKieCredits !== undefined && { autoQualityKieCredits }),
      ...(ideogram46Rendered?.known && { renderedSizeTier: ideogram46Rendered.resolution }),
      ...(maskEditSourceUrl !== undefined && { maskEditSourceUrl }),
    }
  }

  /**
   * One Kling Image 4.0 task: the body from `buildKlingImage4Request` (nothing
   * of `extraParams` reaches the wire but the ratio, the size and a set's
   * count), every image it returns (a set's become the job's variants), and
   * the cost the task record states, else the listed price for what was sent
   * times the images returned.
   */
  private async klingImage4Task(
    prompt: string,
    referenceImageUrls: string[],
    provider: string,
    modelConfig: KieModelConfig,
    extraParams: Record<string, unknown> | undefined,
    reconcileOpts: ReconcileOpts | undefined,
    /** A caller's reference URL as it is sent (after the format conversion above). */
    sentUrlOf: (url: string) => string,
  ): Promise<ProviderResult> {
    const request = buildKlingImage4Request({
      prompt,
      referenceImageUrls,
      resolution: extraParams?.resolution,
      aspectRatio: extraParams?.aspect_ratio,
      setCount: extraParams?.image_set_count,
      subjects: klingImageSubjectsOf(extraParams?.image_subjects, sentUrlOf),
      ...(Array.isArray(extraParams?.image_prompt_order)
        ? { promptOrder: (extraParams.image_prompt_order as unknown[]).filter((u): u is string => typeof u === "string").map(sentUrlOf) }
        : {}),
    })
    for (const note of request.notes) console.warn(`[KIE.ai] ${provider}: ${note}`)
    // The builder rewrote the prompt after the prompt funnel's guard ran (its
    // mention pass): the guard is asked again on the text actually sent.
    const elementTexts = Array.isArray(request.input.elements)
      ? (request.input.elements as Array<{ description?: unknown }>).map((e) => e.description).filter((d): d is string => typeof d === "string")
      : []
    await guardProviderWireText([request.input.prompt as string, ...elementTexts], "image", provider)
    console.log(`[KIE.ai] Request input:`, JSON.stringify(request.input, null, 2))
    // The image route's send hook (lib/image-route.ts): a no-op unless this job carries a routed decision.
    const route = await routeImage({
      model: provider,
      prompt: request.input.prompt as string,
      inputImageUrls: referenceImageUrls,
      settings: extraParams,
      reconcileOpts,
      body: request.input,
    })
    if ("result" in route) return route.result
    const resolution = request.input.resolution as string
    const egressOpts: ReconcileOpts = {
      ...withoutImageRouteJob(reconcileOpts),
      modelKey: provider,
      dimensions: { ...reconcileOpts?.dimensions, resolution },
    }
    const result = await runKieTask(request.model, route.body, afterRouteSend(route, KIE_IMAGE_SEND), undefined, undefined, egressOpts)
    const allUrls = result.resultJson.resultUrls ?? []
    const imageUrl = allUrls[0]
    if (!imageUrl) {
      throw createSanitizedError("image task succeeded but no URL in resultUrls", "Image generation")
    }
    const extraUrls = allUrls.slice(1)
    const rawInfo = "rawRecordInfo" in result ? result.rawRecordInfo : undefined
    const listedCost = kieImageCostUsd(provider, modelConfig, resolution, request.inputItems, allUrls.length)
    const taskCredits = kieTaskCreditsConsumed(rawInfo as Record<string, unknown> | undefined)
    const cost = taskCredits !== undefined ? taskCredits * KIE_CREDIT_USD : listedCost
    if (allUrls.length !== request.imagesAsked) {
      console.warn(`[KIE.ai] ${provider}: asked for ${request.imagesAsked} image(s), the task returned ${allUrls.length}`)
    }
    console.log(`[KIE.ai] Image completed: ${imageUrl}${extraUrls.length ? ` (+${extraUrls.length} variants)` : ""} (cost: $${cost.toFixed(4)})`)
    logCreditAudit({
      modelKey: provider,
      expectedKieCredits: expectedKieCreditsFor(modelConfig, listedCost),
      modelConfig: { ...(extraParams ?? {}), provider },
      rawResponseSample: rawInfo,
      actualKieCredits: taskCredits ?? (extractCreditFields(rawInfo)?.credits as number | undefined),
      notes: "image-generation",
    })
    const providerMs = ("providerMs" in result && typeof result.providerMs === "number") ? result.providerMs : undefined
    const kieTaskId = ("taskId" in result && typeof result.taskId === "string") ? result.taskId : undefined
    return {
      url: imageUrl,
      ...(extraUrls.length ? { extraUrls } : {}),
      cost,
      ...(kieTaskId && { kieTaskId }),
      ...(providerMs !== undefined && { providerMs }),
    }
  }

  /**
   * grok-2 reference chain: segment-map(image_url) → segment-edit(task_id).
   * The FREE segment step mints a grok task id from an ARBITRARY hosted
   * image; the edit step then applies the prompt to it — the grok-imagine-2
   * family's only reference-image path (its t2i takes no image input).
   * Single reference; extras are dropped with a log line (the UI warns via
   * REF_IMAGE_MAX_LIMITS["grok-2-i2i"] = 1). Only the PAID edit call carries
   * reconcileOpts — registering the free segment task would make a crash
   * mid-chain reconcile against a task whose result has no image.
   */
  private async grok2ReferenceChain(
    prompt: string,
    referenceImageUrls: string[],
    modelKey: string,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const segConfig = KIE_IMAGE_MODELS["grok-2-segment"]
    const editConfig = KIE_IMAGE_MODELS["grok-2-i2i"]
    if (referenceImageUrls.length > 1) {
      console.log(
        `[KIE.ai] grok-2 reference chain consumes ONE reference — dropping ${referenceImageUrls.length - 1} extra`
      )
    }
    console.log(
      `[KIE.ai] grok-2 reference chain: segmenting reference ${referenceImageUrls[0]}`
    )
    const seg = await runKieTask(
      segConfig.model,
      { image_url: referenceImageUrls[0] },
      { check: { images: ["image_url"] } },
      undefined,
      undefined,
      undefined,
    )
    const segTaskId = ("taskId" in seg && typeof seg.taskId === "string") ? seg.taskId : undefined
    if (!segTaskId) {
      throw createSanitizedError(
        "reference segmentation returned no task id",
        "Image generation"
      )
    }
    console.log(`[KIE.ai] grok-2 reference chain: editing via task ${segTaskId}`)
    const result = await runKieTask(
      editConfig.model,
      { prompt: clampPromptForProvider(prompt, modelKey), task_id: segTaskId },
      // The picture went with the segment step, checked there; this step sends the prompt.
      { check: { texts: ["prompt"] } },
      undefined,
      undefined,
      { ...withoutImageRouteJob(reconcileOpts), modelKey },
    )
    const imageUrl = result.resultJson.resultUrls?.[0]
    if (!imageUrl) {
      throw createSanitizedError(
        "image task succeeded but no URL in resultUrls",
        "Image generation"
      )
    }
    const cost = segConfig.cost + editConfig.cost
    console.log(`[KIE.ai] grok-2 reference chain completed: ${imageUrl} (cost: $${cost.toFixed(4)})`)
    const rawInfo = "rawRecordInfo" in result ? result.rawRecordInfo : undefined
    logCreditAudit({
      modelKey: "grok-2-i2i",
      expectedKieCredits: segConfig.credits + editConfig.credits,
      modelConfig: { provider: "grok-2-i2i" },
      rawResponseSample: rawInfo,
      actualKieCredits: extractCreditFields(rawInfo)?.credits as number | undefined,
      notes: "image-generation (grok-2 reference chain)",
    })
    const providerMs = ("providerMs" in result && typeof result.providerMs === "number")
      ? result.providerMs
      : undefined
    // The EDIT task id is the chainable one — Refine Regions / grok-2-edit
    // consume the result downstream.
    const kieTaskId = ("taskId" in result && typeof result.taskId === "string")
      ? result.taskId
      : undefined
    return {
      url: imageUrl,
      cost,
      ...(kieTaskId && { kieTaskId }),
      ...(providerMs !== undefined && { providerMs }),
    }
  }

  async editImage(
    imageUrl: string,
    prompt?: string,
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const provider = model ?? "recraft-upscale"
    const modelConfig = KIE_IMAGE_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `does not support edit image provider: ${provider}`,
        "Image editing"
      )
    }

    console.log(
      `[KIE.ai] Editing image with ${modelConfig.model}`
    )
    console.log(
      `[KIE.ai] Image: ${imageUrl}, Prompt: "${prompt ?? ""}"`
    )

    const input: Record<string, unknown> = {
      // Apply model-specific extra params (runtime extraParams override defaults)
      ...modelConfig.extraParams,
      ...extraParams,
    }

    // The legacy Nano Banana edits are sent a PNG request; every other model
    // (Nano Banana 2, 2.1 and 3, and Nano Banana 3 Upscale among them) keeps
    // its own format setting.
    if (FORCE_PNG_OUTPUT_PROVIDERS.has(provider)) {
      input.output_format = "png"
    }

    // Normalize the source image to a format this SKU accepts. The KIE VIDEO
    // lanes have run every frame through ensureImageForProvider since 2026-08;
    // the IMAGE lanes never did, so "image_url file type not supported"
    // (topaz) and "image file type not supported" (recraft) reached users
    // verbatim (app-reports §11.3, P5). One chokepoint, not a per-lane copy:
    // a new SKU is covered by declaring `acceptedImageFormats` on its model
    // config. Task-chained grok ops carry a task id, not a URL — never touch
    // those. Runs inside the worker AFTER the reservation, which is the
    // existing chokepoint's position and is safe: a re-encode cannot change
    // the price. If it throws (unreadable/undownloadable image) the job fails
    // pre-provider, so `refundJobCredits` refunds.
    const effectiveImageUrl = TASK_CHAINED_EDIT_PROVIDERS.has(provider)
      ? imageUrl
      : await ensureImageForProvider(imageUrl, provider, {
          // Undefined ⇒ the chokepoint's own default. Repeating the default
          // list here would be a second copy of it, free to drift.
          acceptedFormats: modelConfig.acceptedImageFormats
            ? new Set(modelConfig.acceptedImageFormats)
            : undefined,
          context: "Image editing",
          inputLabel: "source image",
          // Every lane here is an EDIT or an UPSCALE: the user is paying this
          // SKU to preserve detail, so normalising the input must not spend
          // that detail on a lossy, alpha-flattening JPEG. Lossless where the
          // SKU accepts it; JPEG only as the over-the-cap fallback.
          preferLossless: true,
          // A supplied inpainting mask is aligned to the SOURCE dimensions and
          // is forwarded verbatim (no prepareMask on this path: no edit SKU
          // declares `maskEditColor`, guarded in models.test.ts), so
          // the over-cap fallback downscale must not move the pixel grid under
          // it — that would edit the wrong region and look like a model bug.
          preserveGeometry: typeof input.mask_url === "string" && input.mask_url.length > 0,
          maxDimension: inputImageSideCap(modelConfig, typeof input.mask_url === "string" && input.mask_url.length > 0),
          // The model's own byte cap and the limits its API takes a picture at
          // (Nano Banana 3 Upscale: 50 MB; the longest side, pixels and shape
          // refused outside, the shortest side enlarged to; decided 2026-12-19).
          ...inputImageFileRules(modelConfig),
        })

    // Same resolution-key rule as generateImage (models.ts `resolutionParam`).
    applyResolutionParam(modelConfig, input)
    applyFlux3KleinResolution(provider, input)

    // Set the image parameter based on model config
    const imageParamName = modelConfig.imageParam ?? "image"
    if (
      imageParamName === "image_urls" ||
      imageParamName === "input_urls"
    ) {
      // Array-based image parameter
      input[imageParamName] = [effectiveImageUrl]
    } else {
      // Single URL parameter
      input[imageParamName] = effectiveImageUrl
    }

    // Add prompt for edit models that support it
    if (prompt && (
      provider === "nano-banana-edit" ||
      provider === "ideogram-edit" ||
      provider === "ideogram-remix" ||
      provider === "qwen-i2i" ||
      provider === "qwen-edit" ||
      provider === "seedream-edit" ||
      provider === "seedream-5-lite-i2i" ||
      provider === "seedream-5-pro-i2i" ||
      provider === "seedream-5-flash-i2i" ||
      provider === "minimax-h3-image-i2i" ||
      provider === "seedream-5-5-i2i" ||
      provider === "flux-3-klein-i2i" ||
      provider === "ideogram-4-6-dev-i2i" ||
      provider === "grok-2-edit"
    )) {
      input.prompt = clampPromptForProvider(prompt, provider)
    }

    // Same seed rules as generateImage (models.ts `seedType`, `seedRange`).
    applySeedForWire(modelConfig, input)

    // Same ratio check as generateImage: "auto" (or no ratio) at a size the
    // model's own auto is not taken at goes as the source's nearest ratio.
    await applyNativeAutoAspect(provider, input, wireResolution(modelConfig, input), firstInputImage(modelConfig, input))

    // Ideogram 4.6 Dev: its whole body, as in generateImage.
    const ideogram46Billed = await applyIdeogram46DevBody(provider, input)
    keepDeclaredInputFields(modelConfig, input)

    console.log(
      `[KIE.ai] Edit request input:`,
      JSON.stringify(input, null, 2)
    )

    // The image route's send hook (lib/image-route.ts): a no-op unless this job carries a routed decision.
    const route = await routeImage({
      model: provider,
      prompt: typeof input.prompt === "string" ? input.prompt : "",
      inputImageUrls: [effectiveImageUrl],
      settings: extraParams,
      reconcileOpts,
      body: input,
    })
    if ("result" in route) return route.result

    const resolution = ideogram46Billed?.resolution ?? wireResolution(modelConfig, input)
    let cost = kieImageCostUsd(provider, modelConfig, resolution, wireImageCount(modelConfig, input))
    const { resultJson, providerMs, taskId } = await runKieTask(
      modelConfig.model,
      route.body,
      afterRouteSend(route, KIE_IMAGE_SEND),
      undefined,
      undefined,
      {
        ...withoutImageRouteJob(reconcileOpts),
        modelKey: provider,
        dimensions: {
          ...reconcileOpts?.dimensions,
          resolution,
          quality: input.quality as string | number | undefined,
        },
      },
    )

    // Grok 2 segment-map returns named region masks in resultObject.segments
    // (NOT resultUrls). Map onto the standard result shape: first mask → url,
    // rest → extraUrls, with {index,name} sidecar metadata order-aligned so
    // the worker can persist it next to the R2-uploaded masks.
    if (provider === "grok-2-segment") {
      const segments = extractGrokSegments(resultJson)
      if (!segments.length) {
        throw createSanitizedError(
          "segment-map task succeeded but no segments in result",
          "Image editing"
        )
      }
      console.log(
        `[KIE.ai] Segment map completed: ${segments.length} segments (${segments.map((s) => s.name).join(", ")})`
      )
      return {
        url: segments[0].maskUrl,
        ...(segments.length > 1 ? { extraUrls: segments.slice(1).map((s) => s.maskUrl) } : {}),
        cost,
        segments: segments.map(({ index, name }) => ({ index, name })),
        ...(taskId ? { kieTaskId: taskId } : {}),
        ...(providerMs !== undefined && { providerMs }),
      }
    }

    const allUrls = resultJson.resultUrls ?? []
    const outputUrl = allUrls[0]
    if (!outputUrl) {
      throw createSanitizedError(
        "edit image task succeeded but no URL in resultUrls",
        "Image editing"
      )
    }
    const extraUrls = allUrls.slice(1)
    // Ideogram 4.6 Dev: the size the picture made is billed at, as in generateImage.
    const ideogram46Rendered = await ideogram46DevRendered(provider, ideogram46Billed, outputUrl)
    if (ideogram46Rendered !== undefined && ideogram46Rendered.resolution !== resolution) {
      cost = kieImageCostUsd(provider, modelConfig, ideogram46Rendered.resolution, wireImageCount(modelConfig, input))
    }

    console.log(
      `[KIE.ai] Edit image completed: ${outputUrl}${extraUrls.length ? ` (+${extraUrls.length} variants)` : ""} (cost: $${cost.toFixed(4)})`
    )

    return {
      url: outputUrl,
      ...(extraUrls.length ? { extraUrls } : {}),
      cost,
      ...(taskId ? { kieTaskId: taskId } : {}),
      ...(providerMs !== undefined && { providerMs }),
      ...(ideogram46Rendered?.known && { renderedSizeTier: ideogram46Rendered.resolution }),
    }
  }
}

interface GrokSegment {
  index: number
  name: string
  maskUrl: string
}

/**
 * Parse the grok-2 segment-map result. KIE returns the segments under
 * `resultObject.segments` (each {index, name, maskUrl}); read defensively —
 * top-level `segments` and snake_case `mask_url` are tolerated, entries
 * without a usable mask URL are dropped.
 *
 * Production observations (2026-08-18): `index` values are 0-BASED (contra
 * KIE's docs claiming ≥1) and pass through verbatim to the edit endpoint;
 * `maskUrl` is NOT a full-frame binary mask — it's a ~128×128 RGB CUTOUT
 * preview of the segment (bounding-box crop on white). Consumers must treat
 * it as a thumbnail, never as an overlay/inpaint mask.
 */
function extractGrokSegments(resultJson: KieResultJson): GrokSegment[] {
  const parsed = resultJson as {
    resultObject?: { segments?: unknown }
    segments?: unknown
  }
  const raw = parsed.resultObject?.segments ?? parsed.segments
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    const seg = entry as { index?: unknown; name?: unknown; maskUrl?: unknown; mask_url?: unknown }
    const maskUrl = typeof seg.maskUrl === "string" && seg.maskUrl
      ? seg.maskUrl
      : typeof seg.mask_url === "string" && seg.mask_url
        ? seg.mask_url
        : null
    if (!maskUrl) return []
    return [{
      // Verbatim provider index (0-based in production). Positional fallback
      // stays 0-based for consistency when an entry omits it.
      index: typeof seg.index === "number" ? seg.index : raw.indexOf(entry),
      name: typeof seg.name === "string" ? seg.name : "",
      maskUrl,
    }]
  })
}
