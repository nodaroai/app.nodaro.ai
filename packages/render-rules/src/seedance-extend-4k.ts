/**
 * Seedance 2.5 Extend at 4K (decided 2026-11-25): offered only for a source
 * that is ALREADY 4K. The extend joins the new seconds onto the source at the
 * source's own size, so a 4K extension of a smaller clip would be paid for at
 * 4K and delivered at the source's size.
 *
 * "Already 4K" is the rule Edit Video Pro picks its 4K bridge by: the source's
 * short side (its coded width and height, the smaller of the two) is
 * {@link SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE} pixels or more — 3840×2160, and
 * 2160×3840 upright.
 *
 * One rule for the route and the workflow run (both before anything is held,
 * on the source they probe), the worker (again before it generates), the
 * server's run estimate and the editor (on the size the graph records). A
 * source whose size is not known is never refused here: the server's own
 * probe decides it.
 */
import { isSeedanceExtendPricedBySecondsSent } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
// The 4K spelling the run's own resolution rule (`tailExtendResolution`) reads too, so
// "4K" is refused here exactly when it would be priced and sent as 4K.
import { explicitFourKOf } from "@nodaro/shared/models"

/** The shortest short side, in pixels, of a source a Seedance 2.5 Extend continues at 4K. */
export const SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE = 2160

/** The refusal code a 4K extend of a smaller source answers (a 400, before anything is held). */
export const SEEDANCE_EXTEND_4K_SOURCE_CODE = "extend_source_below_4k"

/** A known size, when it is one: both sides finite and above 0. */
function knownSize(source: { readonly width?: number; readonly height?: number } | undefined): { width: number; height: number } | undefined {
  const width = source?.width
  const height = source?.height
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)
    ? { width, height }
    : undefined
}

/** Whether a source of this size is already 4K (its short side {@link SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE} or more). */
export function isFourKSource(source: { readonly width: number; readonly height: number }): boolean {
  return Math.min(source.width, source.height) >= SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE
}

/** A 4K picture a model renders, by the aspect ratio asked. */
export interface FourKOutputSize {
  readonly ratio: string
  readonly width: number
  readonly height: number
}

/**
 * HappyWan Prime's own 4K sizes, from the provider's request schema (its
 * `aspect_ratio` table at `resolution: "4K"`; `UHD` is the 16:9 one). The
 * 21:9 picture's short side is 1890, under {@link SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE}:
 * the short-side rule alone would refuse Prime's own 21:9 4K clip.
 */
export const HAPPYWAN_PRIME_4K_SIZES: readonly FourKOutputSize[] = Object.freeze([
  { ratio: "16:9", width: 3840, height: 2160 },
  { ratio: "DCI", width: 4096, height: 2160 },
  { ratio: "4:3", width: 3336, height: 2502 },
  { ratio: "1:1", width: 2880, height: 2880 },
  { ratio: "3:4", width: 2502, height: 3336 },
  { ratio: "9:16", width: 2160, height: 3840 },
  { ratio: "21:9", width: 4410, height: 1890 },
])

/**
 * The extend models whose 4K reaches past the short-side rule: each with the
 * 4K sizes its own generation renders (decided 2026-12-19). A source counts as
 * 4K for such a model when its shape lies within those sizes' shapes (from the
 * narrowest to the widest, give or take {@link OWN_4K_SHAPE_TOLERANCE}) and it
 * holds at least as many pixels as the smallest of them, or meets the
 * short-side rule: every one of its own 4K clips at any ratio, never an
 * ultra-wide strip of the same pixel count (8000×1040). Every other model (the
 * Seedance extends) keeps the short-side rule alone.
 */
const EXTEND_OWN_4K_SIZES: Readonly<Record<string, readonly FourKOutputSize[]>> = Object.freeze({
  "happywan-prime-extend": HAPPYWAN_PRIME_4K_SIZES,
})

/** How far a source's shape (width ÷ height) may sit past the narrowest or widest own 4K size, as a share: rounding in a coded size. */
export const OWN_4K_SHAPE_TOLERANCE = 0.01

/** The 4K-source rule of a model with 4K sizes of its own, as the refusal and the editor state it. */
export interface OwnFourKSourceRule {
  /** The fewest pixels such a source holds past the short-side rule: the smallest own 4K size's. */
  readonly minPixels: number
  /** That smallest own 4K size. */
  readonly smallest: FourKOutputSize
  /** The own 4K size of the narrowest shape (the tallest picture). */
  readonly narrowest: FourKOutputSize
  /** The own 4K size of the widest shape. */
  readonly widest: FourKOutputSize
}

const shapeOf = (s: { readonly width: number; readonly height: number }): number => s.width / s.height

/**
 * The 4K-source rule of `provider`'s extend beyond the short-side one, or
 * undefined for a model with no 4K sizes of its own (the short-side rule alone).
 */
export function ownFourKSourceRule(provider: string): OwnFourKSourceRule | undefined {
  const sizes = EXTEND_OWN_4K_SIZES[provider]
  if (!sizes || sizes.length === 0) return undefined
  const pick = (better: (a: FourKOutputSize, b: FourKOutputSize) => boolean) => sizes.reduce((best, s) => (better(s, best) ? s : best))
  const smallest = pick((a, b) => a.width * a.height < b.width * b.height)
  return {
    minPixels: smallest.width * smallest.height,
    smallest,
    narrowest: pick((a, b) => shapeOf(a) < shapeOf(b)),
    widest: pick((a, b) => shapeOf(a) > shapeOf(b)),
  }
}

/**
 * Whether a source of this size is already 4K for `provider`'s extend: the
 * short-side rule ({@link isFourKSource}); on a model with 4K sizes of its own
 * (HappyWan Prime Extend), a source whose shape lies within theirs, and that
 * meets the short-side rule or holds at least the pixels of the smallest of them.
 */
export function isFourKSourceFor(provider: string, source: { readonly width: number; readonly height: number }): boolean {
  const own = ownFourKSourceRule(provider)
  if (!own) return isFourKSource(source)
  const shape = shapeOf(source)
  const withinShapes = shape >= shapeOf(own.narrowest) * (1 - OWN_4K_SHAPE_TOLERANCE) && shape <= shapeOf(own.widest) * (1 + OWN_4K_SHAPE_TOLERANCE)
  return withinShapes && (isFourKSource(source) || source.width * source.height >= own.minPixels)
}

/**
 * Why a Seedance Extend run at `resolution` cannot continue a source of this
 * size, or undefined when it can: only a 4K request on a known source under
 * 4K is refused. Any other provider, resolution, or an unknown size: undefined.
 */
export function seedanceExtend4kSourceProblem(
  provider: unknown,
  resolution: unknown,
  source: { readonly width?: number; readonly height?: number } | undefined,
): string | undefined {
  // A model that renders no 4K (Seedance 2.5 Flash Extend) runs a 4K spelling at 720p, as before: nothing to refuse.
  if (!isSeedanceExtendPricedBySecondsSent(provider) || !explicitFourKOf(provider, resolution)) return undefined
  const size = knownSize(source)
  if (!size || isFourKSourceFor(provider, size)) return undefined
  const label = MODEL_CATALOG[provider]?.label ?? provider
  const own = ownFourKSourceRule(provider)
  const rule = own === undefined
    ? `its short side ${SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE} pixels or more`
    : `a frame from ${own.narrowest.ratio} to ${own.widest.ratio}, with its short side ${SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE} pixels or more ` +
      `or at least as many pixels as ${own.smallest.width}×${own.smallest.height}, like the model's own 4K clips`
  return (
    `${label} renders 4K only for a source that is already 4K (${rule}); ` +
    `this source is ${size.width}×${size.height}. Choose 1080p or lower, or extend a 4K source.`
  )
}

/**
 * The resolutions an Extend Video menu offers for `provider` on a source of
 * this size: the catalog's, less 4K when the source is known and under 4K.
 */
export function seedanceExtendOfferedResolutions(
  provider: string,
  source: { readonly width?: number; readonly height?: number } | undefined,
): string[] {
  const all = (MODEL_CATALOG[provider]?.resolutions ?? []) as readonly string[]
  return all.filter((r) => seedanceExtend4kSourceProblem(provider, r, source) === undefined)
}
