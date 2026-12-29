import {
  FLUX_3_KLEIN_KIE_HUNDREDTHS,
  IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS,
  GPT_IMAGE_2_KIE_CREDITS,
  KIE_CREDIT_USD,
  KLING_IMAGE_4_INPUT_ITEM_KIE_HUNDREDTHS,
  KLING_IMAGE_4_KIE_HUNDREDTHS,
  LONG_IMAGE_INPUT_IMAGE_KIE_HUNDREDTHS,
  LONG_IMAGE_KIE_HUNDREDTHS,
  MINIMAX_H3_IMAGE_KIE_HUNDREDTHS,
  MINIMAX_H3_IMAGE_REFERENCE_KIE_HUNDREDTHS,
  NANO_BANANA_KIE_CREDITS,
  SEEDREAM_5_5_INPUT_IMAGE_KIE_HUNDREDTHS,
  SEEDREAM_5_5_KIE_HUNDREDTHS,
  type KieModelConfig,
} from "./models.js"
import {
  MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION,
  flux3KleinResolution,
  ideogram46DevResolution,
  isFlux3Klein,
  isIdeogram46Dev,
  isKlingImage4,
  isKlingImage4I2i,
  isMinimaxH3Image,
  isMinimaxH3ImageI2i,
  isSeedream55,
  isSeedream55I2i,
  klingImage4Resolution,
  seedream55Resolution,
} from "@nodaro/shared/model-catalog"
import { longImageLength, longImageResolution, type LongImageMode } from "@nodaro/render-rules"

/**
 * What KIE bills for one picture, recorded as the job's provider cost
 * (`jobs.provider_cost`). Recorded only: it reaches the commit as `result.cost`,
 * and the charge, the reserved tier, never reads it.
 *
 * GPT Image 2 bills by the resolution sent, so the model entry's one figure
 * (its 1K price) would understate a 2K or 4K picture. MiniMax H3 Image bills by
 * the size sent and, on an edit, by each reference image sent; Seedream 5.5 by
 * the size sent and, on an edit, by each input image sent; FLUX 3 Klein by the
 * size sent alone, the same on both endpoints; Ideogram 4.6 Dev by the pixels
 * rendered alone (one rate up to 2048 x 2048, another above); Kling Image 4.0 by the size sent
 * and each input item sent (an image or a named subject), per image returned.
 * Nano Banana 2.1 and Nano Banana 3 bill by the size sent alone, and Nano
 * Banana 3 Upscale by the target size sent.
 */

const GPT_IMAGE_2_PROVIDERS: ReadonlySet<string> = new Set(["gpt-image-2", "gpt-image-2-i2i"])

type GptImage2Resolution = keyof typeof GPT_IMAGE_2_KIE_CREDITS

const isGptImage2Resolution = (resolution: string | number): resolution is GptImage2Resolution =>
  resolution === "1K" || resolution === "2K" || resolution === "4K"

/**
 * The USD KIE bills for a picture of this model at the resolution on the wire.
 * Every other model keeps its entry's figure. GPT Image 2 with no resolution on
 * the wire renders at KIE's default, 1K; a value the table does not name keeps
 * the entry's figure, so a job can never record NaN.
 */
export function kieImageCostUsd(
  provider: string,
  modelConfig: KieModelConfig,
  resolution: string | number | undefined,
  inputImages = 0,
  /** The images the task returned (a set's); one on every other model. */
  imagesReturned = 1,
): number {
  // Its text-to-image id is never sent images (the provider swaps to the edit id first).
  if (isKlingImage4(provider)) return klingImage4CostUsd(resolution, isKlingImage4I2i(provider) ? inputImages : 0, imagesReturned)
  if (isMinimaxH3Image(provider)) return minimaxH3ImageCostUsd(provider, resolution, inputImages)
  if (isSeedream55(provider)) return seedream55CostUsd(provider, resolution, inputImages)
  // FLUX 3 Klein: the size sent (KIE's default 1K when none is), never the images.
  if (isFlux3Klein(provider)) return (FLUX_3_KLEIN_KIE_HUNDREDTHS[flux3KleinResolution(resolution)] / 100) * KIE_CREDIT_USD
  // Ideogram 4.6 Dev: the size the provider bills the body at (the pixel size
  // sent, or an edit's source on "auto": ideogram-4-6-dev.ts), never the images.
  if (isIdeogram46Dev(provider)) return (IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS[ideogram46DevResolution(resolution)] / 100) * KIE_CREDIT_USD
  // Nano Banana 2.1 and 3, and Nano Banana 3 Upscale: the size sent (their
  // entries' default size when none is, or one their table does not name:
  // 1K, the upscale's 2K), never the images.
  if (Object.hasOwn(NANO_BANANA_KIE_CREDITS, provider)) {
    const byResolution = NANO_BANANA_KIE_CREDITS[provider as keyof typeof NANO_BANANA_KIE_CREDITS]
    const size = typeof resolution === "string" ? resolution.trim().toUpperCase() : "1K"
    const sent = Object.hasOwn(byResolution, size) ? byResolution[size] : undefined
    return sent !== undefined ? sent * KIE_CREDIT_USD : modelConfig.cost
  }
  if (!GPT_IMAGE_2_PROVIDERS.has(provider)) return modelConfig.cost
  const sent = resolution ?? "1K"
  return isGptImage2Resolution(sent) ? GPT_IMAGE_2_KIE_CREDITS[sent] * KIE_CREDIT_USD : modelConfig.cost
}

/**
 * The KIE credits the credit audit expects for a request whose listed cost is
 * `listedCost` (USD, from `kieImageCostUsd`): the entry's own figure when the
 * listed cost is the entry's, so a model whose price never varies logs what it
 * always logged, else that cost in KIE credits (to 1/10000, so a float quotient
 * never reads as a mismatch).
 */
export function expectedKieCreditsFor(modelConfig: Pick<KieModelConfig, "cost" | "credits">, listedCost: number): number {
  if (listedCost === modelConfig.cost) return modelConfig.credits
  return Math.round((listedCost / KIE_CREDIT_USD) * 10000) / 10000
}

/**
 * MiniMax H3 Image: the size sent (KIE's default 2K when none is, matched in
 * any case as KIE reads it), and on an edit every reference image sent.
 */
function minimaxH3ImageCostUsd(provider: string, resolution: string | number | undefined, inputImages: number): number {
  const sent = typeof resolution === "string" ? resolution.trim().toUpperCase() : MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION
  const size = sent === "1K" || sent === "2K" || sent === "4K" ? sent : MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION
  const references = isMinimaxH3ImageI2i(provider) ? Math.max(0, Math.trunc(inputImages)) : 0
  const hundredths = MINIMAX_H3_IMAGE_KIE_HUNDREDTHS[size] + MINIMAX_H3_IMAGE_REFERENCE_KIE_HUNDREDTHS * references
  return (hundredths / 100) * KIE_CREDIT_USD
}

/**
 * Seedream 5.5: the size sent (`size`, KIE's default 2K when none is, matched
 * in any case), and on an edit every input image sent, at least its source.
 */
function seedream55CostUsd(provider: string, resolution: string | number | undefined, inputImages: number): number {
  const images = isSeedream55I2i(provider) ? Math.max(1, Math.trunc(inputImages)) : 0
  const hundredths = SEEDREAM_5_5_KIE_HUNDREDTHS[seedream55Resolution(resolution)] + SEEDREAM_5_5_INPUT_IMAGE_KIE_HUNDREDTHS * images
  return (hundredths / 100) * KIE_CREDIT_USD
}

/**
 * The KIE credits a finished task really consumed, from its own record: the
 * whole recordInfo answer, `{ code, message, data: { ... } }`, with the figure
 * inside `data`. Absent, not a number, or not above zero: undefined, so a job
 * records the listed figure rather than nothing or a false zero.
 */
export function kieTaskCreditsConsumed(record: Record<string, unknown> | undefined): number | undefined {
  const data = record?.data
  const task = data && typeof data === "object" ? (data as Record<string, unknown>) : undefined
  const raw = task?.creditsConsumed ?? task?.consumeCredits ?? task?.credits_consumed
  const credits = typeof raw === "string" ? Number(raw) : raw
  return typeof credits === "number" && Number.isFinite(credits) && credits > 0 ? credits : undefined
}

/**
 * Kling Image 4.0: the size sent (lowercase on the wire, its default 2K when
 * none is), plus each input item sent, for each image the task returned.
 */
export function klingImage4CostUsd(resolution: string | number | undefined, inputItems: number, imagesReturned: number): number {
  const items = Math.max(0, Math.trunc(inputItems))
  const images = Math.max(1, Math.trunc(imagesReturned))
  const hundredths = (KLING_IMAGE_4_KIE_HUNDREDTHS[klingImage4Resolution(resolution)] + KLING_IMAGE_4_INPUT_ITEM_KIE_HUNDREDTHS * items) * images
  return (hundredths / 100) * KIE_CREDIT_USD
}

/**
 * Kling 4.0's long image (the Long Image node): the listed figure for its mode,
 * its page length (a product page) and its size, plus each picture sent.
 */
export function longImageCostUsd(mode: LongImageMode, length: unknown, resolution: unknown, inputImages: number): number {
  const size = longImageResolution(resolution)
  const picture = mode === "ecommerce" ? LONG_IMAGE_KIE_HUNDREDTHS.ecommerce[longImageLength(length)][size] : LONG_IMAGE_KIE_HUNDREDTHS.webpage[size]
  const hundredths = picture + LONG_IMAGE_INPUT_IMAGE_KIE_HUNDREDTHS * Math.max(0, Math.trunc(inputImages))
  return (hundredths / 100) * KIE_CREDIT_USD
}

/**
 * Nano Banana 3's layer decomposition (Split into Layers): KIE bills every
 * returned image (the background and each layer) at Nano Banana 3's figure
 * for the resolution sent (1K when none is, or one its table does not name).
 */
export function nb3LayersCostUsd(resolution: unknown, imagesReturned: number): number {
  const byResolution = NANO_BANANA_KIE_CREDITS["nano-banana-3"]
  const size = typeof resolution === "string" ? resolution.trim().toUpperCase() : "1K"
  const perImage = byResolution[size] ?? byResolution["1K"]!
  return perImage * Math.max(0, Math.trunc(imagesReturned)) * KIE_CREDIT_USD
}

/**
 * Nano Banana 3 Segment (Segment Objects): KIE bills every returned cutout by
 * the resolution sent. Its own figure is not listed beside the model, so this
 * is Nano Banana 3's per-image figure at that resolution (the same as the
 * layer decomposition's), recorded only when the task did not report what it
 * consumed (`creditsConsumed`, which is preferred).
 */
export function nb3SegmentCostUsd(resolution: unknown, imagesReturned: number): number {
  return nb3LayersCostUsd(resolution, imagesReturned)
}
