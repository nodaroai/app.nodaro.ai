import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { VIDEO_REF_LIMITS_BY_PROVIDER, VIDEO_REF_VIDEO_DURATION_LIMITS, normalizeMinimaxH3Resolution, pricedOutputDurationSec } from "@nodaro/shared/models"
import { videoSecondRateRow } from "@nodaro/render-rules"
import { MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS, MINIMAX_H3_FREE_INPUT_IMAGES } from "../../providers/kie/minimax-h3-request.js"
import { PriceNotConfiguredError } from "./price-not-configured.js"
import type { RefVideoRowBase } from "./seedance2-ref-video-credits.js"

/**
 * What a MiniMax Hailuo 3 run costs beside the row of its length: the rule a
 * run's hold (minimax-h3-credits.ts) and a workflow's estimate (credits.ts)
 * share, over the code's rows they hand it (`codeRow`). It never imports
 * credits.ts, which prices a workflow with it.
 */

/**
 * KIE caps a MiniMax Hailuo 3 reference-video run's total input at ≤15s, so a
 * probe we cannot trust (rejected ffprobe, NaN/≤0 duration) is treated as the
 * full 15s worst case for that single URL — we must NEVER under-reserve,
 * because `commit_credits` only refunds a surplus and can never collect an
 * upward delta. Mirrors seedance2-ref-video-credits.ts.
 */
export const MINIMAX_H3_UNREAD_CLIP_SEC = 15

/**
 * The provider id every helper here prices for. Passed to the shared probe so
 * the clip cap is read from `VIDEO_REF_LIMITS_BY_PROVIDER["minimax-h3"]`
 * (videos: 3) instead of a hand-kept local constant — R16: the routes' Zod
 * ceiling is `videoRefWireCaps(provider).videos` (10 for every provider today),
 * so "how many clips do we probe and price" must come from the same map the
 * dispatch path truncates by (`resolveSeedance2Inputs`), never from a number
 * typed twice.
 */
export const MINIMAX_H3_ID = "minimax-h3"

/**
 * The input images a minimax-h3 run is not charged for: each one beyond the
 * FIRST FIVE has a price of its own (reference audio is free). One figure,
 * beside the request builder the default send's cost reads it from.
 */
export { MINIMAX_H3_FREE_INPUT_IMAGES }

/** BASE credits per chargeable input image. */
const EXTRA_IMAGE_BASE_CREDITS = MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS * 2.5

/**
 * The number of input images a minimax-h3 run will actually send to KIE, for
 * the extra-image surcharge (first 5 free). Derived through the SAME shared
 * input resolver the KIE provider layer uses (`resolveSeedance2Inputs` — H3
 * reuses it verbatim, identical 9/3/3 caps + frames-fold-into-references
 * semantics), so the billed count can never drift from the sent count:
 *   - reference mode (any image/video/audio ref present): the resolved
 *     `reference_image_urls` length — INCLUDING first/last frames the
 *     resolver folds into the pool.
 *   - strict frame modes (i2v endpoint): 0 — at most 2 frame images, always
 *     under the 5-free threshold, so they can never surcharge.
 *
 * Callers must pass the ASSEMBLED reference list (after connectedReferences
 * assembly), i.e. exactly what the handler/worker will forward.
 */
export function minimaxH3BillableRefImageCount(args: {
  referenceImageUrls?: readonly unknown[]
  firstFrameUrl?: unknown
  lastFrameUrl?: unknown
  referenceVideoUrls?: readonly unknown[]
  referenceAudioUrls?: readonly unknown[]
}): number {
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined)
  const strList = (xs?: readonly unknown[]) =>
    (xs ?? []).filter((x): x is string => typeof x === "string" && x.length > 0)
  const resolved = resolveSeedance2Inputs({
    firstFrameUrl: str(args.firstFrameUrl),
    lastFrameUrl: str(args.lastFrameUrl),
    refImageUrls: strList(args.referenceImageUrls),
    refVideoUrls: strList(args.referenceVideoUrls),
    refAudioUrls: strList(args.referenceAudioUrls),
  })
  return resolved.mode === "reference" ? resolved.referenceImageUrls.length : 0
}

/**
 * BASE (0%-markup) credit total for a MiniMax Hailuo 3 run that the seeded
 * duration composites cannot express: reference-video input (KIE bills
 * `unit × (input_video_duration + output_duration)` at the SELECTED
 * resolution's rate) and/or more than 5 input images (each one beyond the
 * first 5 at {@link EXTRA_IMAGE_BASE_CREDITS}, whatever the resolution).
 *
 * The per-second base rate is read from the row `videoSecondRateRow`
 * (`@nodaro/render-rules`) names, the seeded 8s composite of the selected
 * resolution tier — `minimax-h3:8s` / 8 (= 32.5) for
 * 2K, `minimax-h3:8s:768p` / 8 (= 20) for 768P — as
 * seedance2RefVideoBaseCredits reads its own, so
 * DB/table repricing flows through automatically. `resolution` collapses via
 * normalizeMinimaxH3Resolution (anything not exactly 768P bills at 2K —
 * matching what KIE renders for omitted/unknown values); the r2v rate equals
 * the base rate of the tier.
 *
 * Hard-fail policy: throws `PriceNotConfiguredError` when the anchor
 * composite is missing (matches getModelCreditBaseCost's policy — never
 * silently under-reserve).
 */
export function minimaxH3BaseCreditsAt(args: {
  outputDurationSec: number
  inputVideoDurationSec: number
  referenceImageCount: number
  resolution?: unknown
}, codeRow: RefVideoRowBase): number {
  const res = normalizeMinimaxH3Resolution(typeof args.resolution === "string" ? args.resolution : undefined)
  const row = videoSecondRateRow(MINIMAX_H3_ID, res, /* withReference */ true)
  const price = codeRow(row.id)
  if (price === undefined) {
    throw new PriceNotConfiguredError(row.id)
  }
  const perSecBase = price / row.seconds
  const extraImages = Math.max(0, args.referenceImageCount - MINIMAX_H3_FREE_INPUT_IMAGES)
  return Math.ceil(
    perSecBase * (args.inputVideoDurationSec + args.outputDurationSec) +
      EXTRA_IMAGE_BASE_CREDITS * extraImages,
  )
}

/**
 * BASE credits for a MiniMax Hailuo 3 run from ALREADY-PROBED durations.
 *
 * The SINGLE place the h3 worst-case rule lives (the seedance twin has its
 * own): an unusable probe (NaN/≤0) counts as the full 15s worst case for that
 * URL so we can only ever OVER-reserve, never under-reserve (the refund-only
 * `commit_credits` constraint). 15s is EXACTLY h3's documented per-clip
 * ceiling (`VIDEO_REF_VIDEO_DURATION_LIMITS["minimax-h3"].maxSec`), so unlike
 * the seedance-2-5 case the worst case here really is the worst case.
 *
 * The clips together never count past the model's own total (`maxTotalSec`,
 * 15s): KIE refuses a run whose clips add up to more, so it can bill no more,
 * however many of them could not be measured. The default send's cost counts
 * them the same way (`heldReferenceSec`, providers/kie/default-send-cost.ts).
 *
 * Callers that already hold a probe result — the routes' duration pre-check
 * stashes one on the request, the DAG hands one down from its own pre-check —
 * price through here instead of running a second uncached ffprobe per clip
 * (R15). The CHECK and the DEBIT then read the SAME probed set by
 * construction: the NaN the checker ignored is the NaN charged at 15s here.
 */
export function minimaxH3BaseCreditsFromDurationsAt(args: {
  outputDurationSec: number
  durationsSec: readonly number[]
  referenceImageCount: number
  resolution?: unknown
}, codeRow: RefVideoRowBase): number {
  const clipsSec = args.durationsSec.reduce(
    (sum, d) => sum + (Number.isFinite(d) && d > 0 ? d : MINIMAX_H3_UNREAD_CLIP_SEC),
    0,
  )
  const maxClipsSec = VIDEO_REF_VIDEO_DURATION_LIMITS[MINIMAX_H3_ID]?.maxTotalSec
  return minimaxH3BaseCreditsAt({
    outputDurationSec: args.outputDurationSec,
    inputVideoDurationSec: maxClipsSec === undefined ? clipsSec : Math.min(clipsSec, maxClipsSec),
    referenceImageCount: args.referenceImageCount,
    resolution: args.resolution,
  }, codeRow)
}

/** A MiniMax Hailuo 3 run as an estimate of its saved workflow knows it: its request, and what is wired into it. */
export interface MinimaxH3EstimatedRun {
  readonly duration: unknown
  readonly resolution: unknown
  /** The frames the run sends beside its references. */
  readonly startFrame: boolean
  readonly endFrame: boolean
  /** The pictures and the sounds wired in as references. */
  readonly pictures: number
  readonly sounds: number
  /** The measured lengths of the reference clips (NaN = unreadable), and how many are not known before the run (each at the worst case). */
  readonly clipsSec: readonly number[]
  readonly unknownClips: number
}

/**
 * The BASE credits a run read off a saved workflow holds, by the hold's own
 * rule, or undefined where the row of its length and size prices it: no
 * reference clip, and no picture past the free ones.
 */
export function minimaxH3EstimateBaseCredits(run: MinimaxH3EstimatedRun, codeRow: RefVideoRowBase): number | undefined {
  const { images = 0, videos = 0, audio = 0 } = VIDEO_REF_LIMITS_BY_PROVIDER[MINIMAX_H3_ID] ?? {}
  // No more of a kind than the model takes, however many are wired.
  const seats = (count: number, limit: number) => Array.from({ length: Math.min(count, limit) }, (_, i) => `input-${i + 1}`)
  // One the estimate cannot measure is never the one left out by the model's cap on clips.
  const clips = [...seats(run.unknownClips, videos).map(() => Number.NaN), ...run.clipsSec].slice(0, videos)
  const referenceImageCount = minimaxH3BillableRefImageCount({
    referenceImageUrls: seats(run.pictures, images),
    firstFrameUrl: run.startFrame ? "start-frame" : undefined,
    lastFrameUrl: run.endFrame ? "end-frame" : undefined,
    referenceVideoUrls: seats(clips.length, videos),
    referenceAudioUrls: seats(run.sounds, audio),
  })
  if (clips.length === 0 && referenceImageCount <= MINIMAX_H3_FREE_INPUT_IMAGES) return undefined
  return minimaxH3BaseCreditsFromDurationsAt({
    outputDurationSec: pricedOutputDurationSec(MINIMAX_H3_ID, run.duration as number | string | undefined),
    durationsSec: clips,
    referenceImageCount,
    resolution: run.resolution,
  }, codeRow)
}
