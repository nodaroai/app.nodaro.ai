/**
 * Ideogram 4.6 Dev: a text-to-image id and its edit sibling, priced by the
 * size of the picture alone. 1K and 2K cost the same and 4K costs more; an
 * edit's source and reference images cost nothing extra, so the edit id has
 * the same rows as the text-to-image id.
 *
 * The provider takes a pixel size, not a ratio and a size name, and bills by
 * the pixels it renders: up to `IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS` one
 * rate, above it the 4K rate. So every ratio and size offered here is one
 * fixed pixel size (`IDEOGRAM_4_6_DEV_OUTPUT_SIZES`), chosen so that 1K and 2K
 * never pass that line and 4K always does: the size a person picks decides the
 * price, never a rounding accident (pinned in the tests).
 *
 * Only the ids, levers and sizes live in this published package. The rates are
 * `backend/src/ee/billing/ideogram-4-6-dev-pricing.ts`.
 *
 * A different model from Ideogram V3 and the Ideogram character models
 * (`ideogram-v3`, `ideogram-edit`, `ideogram-remix`): neither id may join a
 * set keyed on those (`IDEOGRAM_PROVIDERS`, the rendering-speed models).
 */

export const IDEOGRAM_4_6_DEV_T2I = "ideogram-4-6-dev"
export const IDEOGRAM_4_6_DEV_I2I = "ideogram-4-6-dev-i2i"
export type Ideogram46DevModel = typeof IDEOGRAM_4_6_DEV_T2I | typeof IDEOGRAM_4_6_DEV_I2I

/** The sizes it renders, smallest first. */
export const IDEOGRAM_4_6_DEV_RESOLUTIONS = ["1K", "2K", "4K"] as const
export type Ideogram46DevResolution = (typeof IDEOGRAM_4_6_DEV_RESOLUTIONS)[number]

/**
 * The size a run renders when it names none: 2K, the size the provider itself
 * renders a prompt at with no size named, at the same price as 1K. The size an
 * unset or unknown value is priced and sent at.
 */
export const IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION: Ideogram46DevResolution = "2K"

/** The size above the provider's billing line. */
export const IDEOGRAM_4_6_DEV_LARGE_RESOLUTION: Ideogram46DevResolution = "4K"

/**
 * The provider's billing line: a picture of at most this many pixels (2048 x
 * 2048) is billed at one rate, a larger one at the 4K rate.
 */
export const IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS = 2048 * 2048

/**
 * Every size the model lists has sides that are multiples of this, and a
 * source picture rendered at "its own size" may come back at the next
 * multiple a side. So a picture is placed against the billing line by its
 * sides rounded UP to it: one just under the line whose rounded size passes
 * it is priced at the 4K rate (decided 2026-12-27; whether the provider
 * rounds is not measured, and this is the side that cannot undercharge).
 */
export const IDEOGRAM_4_6_DEV_SIDE_MULTIPLE = 32

/** The shapes it is offered in. Text to image has no "auto". */
export const IDEOGRAM_4_6_DEV_RATIOS = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21"] as const
export type Ideogram46DevRatio = (typeof IDEOGRAM_4_6_DEV_RATIOS)[number]

/**
 * The edit's shapes: the same nine, and "auto", the source image's own size.
 * Listed last, so a fallback that takes the first ratio lands on 1:1.
 */
export const IDEOGRAM_4_6_DEV_I2I_RATIOS = [...IDEOGRAM_4_6_DEV_RATIOS, "auto"] as const

/** The most reference images an edit takes beside its source image. */
export const IDEOGRAM_4_6_DEV_MAX_REFERENCE_IMAGES = 4

/** The most input images one edit sends: its source and its references. */
export const IDEOGRAM_4_6_DEV_MAX_INPUT_IMAGES = 1 + IDEOGRAM_4_6_DEV_MAX_REFERENCE_IMAGES

type Size = readonly [width: number, height: number]

const LANDSCAPE: Readonly<Record<"1:1" | "4:3" | "3:2" | "16:9" | "21:9", Readonly<Record<Ideogram46DevResolution, Size>>>> = {
  "1:1": { "1K": [1024, 1024], "2K": [2048, 2048], "4K": [4096, 4096] },
  "4:3": { "1K": [1024, 768], "2K": [2048, 1536], "4K": [4096, 3072] },
  "3:2": { "1K": [1056, 704], "2K": [2016, 1344], "4K": [4032, 2688] },
  "16:9": { "1K": [1024, 576], "2K": [2048, 1152], "4K": [4096, 2304] },
  "21:9": { "1K": [1344, 576], "2K": [2016, 864], "4K": [4032, 1728] },
}

function flipped(sizes: Readonly<Record<Ideogram46DevResolution, Size>>): Readonly<Record<Ideogram46DevResolution, Size>> {
  return {
    "1K": [sizes["1K"][1], sizes["1K"][0]],
    "2K": [sizes["2K"][1], sizes["2K"][0]],
    "4K": [sizes["4K"][1], sizes["4K"][0]],
  }
}

/**
 * The pixel size (width, height) of every ratio at every size. Each side is a
 * multiple of 32 between 256 and 4096 and each ratio is exact, as the
 * provider's custom size requires; 1K and 2K are at most
 * `IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS` and 4K is above it.
 */
export const IDEOGRAM_4_6_DEV_OUTPUT_SIZES: Readonly<Record<Ideogram46DevRatio, Readonly<Record<Ideogram46DevResolution, Size>>>> = {
  "1:1": LANDSCAPE["1:1"],
  "4:3": LANDSCAPE["4:3"],
  "3:4": flipped(LANDSCAPE["4:3"]),
  "3:2": LANDSCAPE["3:2"],
  "2:3": flipped(LANDSCAPE["3:2"]),
  "16:9": LANDSCAPE["16:9"],
  "9:16": flipped(LANDSCAPE["16:9"]),
  "21:9": LANDSCAPE["21:9"],
  "9:21": flipped(LANDSCAPE["21:9"]),
}

export function isIdeogram46Dev(model: unknown): model is Ideogram46DevModel {
  return model === IDEOGRAM_4_6_DEV_T2I || model === IDEOGRAM_4_6_DEV_I2I
}

export function isIdeogram46DevI2i(model: unknown): model is typeof IDEOGRAM_4_6_DEV_I2I {
  return model === IDEOGRAM_4_6_DEV_I2I
}

/**
 * The size an Ideogram 4.6 Dev run is priced and sent at: the one asked for
 * when it is one of its sizes (any case), else the default. Unset is the default.
 */
export function ideogram46DevResolution(resolution: unknown): Ideogram46DevResolution {
  const asked = typeof resolution === "string" ? resolution.trim().toUpperCase() : ""
  return IDEOGRAM_4_6_DEV_RESOLUTIONS.find((r) => r === asked) ?? IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION
}

/**
 * The listed ratio a run is sent at: the one asked for when it is listed, a
 * `W:H` it does not list as the listed ratio nearest that shape, anything else
 * (unset, "auto", a word) as 1:1. "auto" is not a size of this table: an edit
 * on "auto" sends the provider's own "auto", the source image's size.
 */
export function ideogram46DevRatio(aspectRatio: unknown): Ideogram46DevRatio {
  const asked = typeof aspectRatio === "string" ? aspectRatio.trim() : ""
  const listed = IDEOGRAM_4_6_DEV_RATIOS.find((r) => r === asked)
  if (listed) return listed
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(asked)
  const w = m ? Number(m[1]) : 0
  const h = m ? Number(m[2]) : 0
  if (!(w > 0) || !(h > 0)) return "1:1"
  const target = Math.log(w / h)
  let best: Ideogram46DevRatio = "1:1"
  let bestDist = Infinity
  for (const ratio of IDEOGRAM_4_6_DEV_RATIOS) {
    const [rw, rh] = ratio.split(":").map(Number) as [number, number]
    const dist = Math.abs(Math.log(rw / rh) - target)
    // A tie (to within rounding) keeps the ratio listed first.
    if (dist < bestDist - 1e-9) { bestDist = dist; best = ratio }
  }
  return best
}

/**
 * The pixel size a run at `aspectRatio` and `resolution` is sent, and so the
 * size the provider bills: the table's entry for the ratio
 * (`ideogram46DevRatio`) at the size (`ideogram46DevResolution`).
 */
export function ideogram46DevOutputSize(aspectRatio: unknown, resolution: unknown): { width: number; height: number } {
  const [width, height] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ideogram46DevRatio(aspectRatio)][ideogram46DevResolution(resolution)]
  return { width, height }
}

/** True when a picture of `width` x `height` is billed at the 4K rate, its sides rounded up (`IDEOGRAM_4_6_DEV_SIDE_MULTIPLE`). */
export function ideogram46DevIsLarge(width: number, height: number): boolean {
  const up = (side: number) => Math.ceil(side / IDEOGRAM_4_6_DEV_SIDE_MULTIPLE) * IDEOGRAM_4_6_DEV_SIDE_MULTIPLE
  return up(width) * up(height) > IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS
}

/** True when a run priced at `resolution` is priced at the 4K rate. */
export function ideogram46DevPricedLarge(resolution: unknown): boolean {
  return ideogram46DevResolution(resolution) === IDEOGRAM_4_6_DEV_LARGE_RESOLUTION
}

/**
 * The price id of an Ideogram 4.6 Dev run: `ideogram-4-6-dev:<size>`, or
 * `ideogram-4-6-dev-i2i:<size>` for an edit. The bare ids are never built here.
 *
 * A size off its list (a stored node, the multi-model preview pricing one
 * node's data against every model) or none is priced at the default, 2K. A
 * text-to-image id sent any image runs on the edit endpoint (the provider
 * swaps it), so it is priced on the edit id whenever `referenceImageCount` is
 * above 0. Every caller passes the images the run sends
 * (`priceReadsInputImages` in `input-image-pricing.ts`), so the id priced is
 * the id run. Both ids cost the same at each size.
 *
 * `resolution` is the size the run is priced at. An edit on "auto" renders its
 * source image's size, so its priced size is decided from that image
 * (`normalizeModelInput`, the catalog's `autoRendersSourceSize`) before this
 * is called.
 */
export function ideogram46DevCreditId(
  provider: Ideogram46DevModel,
  resolution: unknown,
  referenceImageCount: number | undefined,
): string {
  const size = ideogram46DevResolution(resolution)
  const images = Number.isFinite(referenceImageCount) ? Math.trunc(referenceImageCount as number) : 0
  const model = provider === IDEOGRAM_4_6_DEV_I2I || images > 0 ? IDEOGRAM_4_6_DEV_I2I : IDEOGRAM_4_6_DEV_T2I
  return `${model}:${size}`
}
