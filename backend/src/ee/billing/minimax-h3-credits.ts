import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { VIDEO_REF_VIDEO_DURATION_LIMITS, normalizeMinimaxH3Resolution, pricedOutputDurationSec } from "@nodaro/shared/models"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS, PriceNotConfiguredError } from "./credits.js"
import { applyServiceMarkup } from "./service-margin.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS, MINIMAX_H3_FREE_INPUT_IMAGES } from "../../providers/kie/minimax-h3-request.js"
// The probe lives in CORE (lib/ref-video-probe.ts) for the same reason the
// seedance twin re-exports it: the routes' and the DAG's duration pre-check is
// plain input validation and must run in community/business, where no ee/
// module may be loaded at runtime. ee -> core is the allowed direction.
import { probeRefVideoDurations } from "../../lib/ref-video-probe.js"

/**
 * KIE caps a MiniMax Hailuo 3 reference-video run's total input at ≤15s, so a
 * probe we cannot trust (rejected ffprobe, NaN/≤0 duration) is treated as the
 * full 15s worst case for that single URL — we must NEVER under-reserve,
 * because `commit_credits` only refunds a surplus and can never collect an
 * upward delta. Mirrors seedance2-ref-video-credits.ts.
 */
const REF_VIDEO_WORST_CASE_SEC = 15

/**
 * The provider id every helper here prices for. Passed to the shared probe so
 * the clip cap is read from `VIDEO_REF_LIMITS_BY_PROVIDER["minimax-h3"]`
 * (videos: 3) instead of a hand-kept local constant — R16: the routes' Zod
 * ceiling is `videoRefWireCaps(provider).videos` (10 for every provider today),
 * so "how many clips do we probe and price" must come from the same map the
 * dispatch path truncates by (`resolveSeedance2Inputs`), never from a number
 * typed twice.
 */
const PROVIDER_ID = "minimax-h3"

/**
 * KIE bills minimax-h3 input images beyond the FIRST FIVE at 4 KIE cr each
 * (kie.ai/minimax-h3 pricing; reference audio is free). One
 * figure, beside the request builder the default send's cost reads it from.
 */
export { MINIMAX_H3_FREE_INPUT_IMAGES }

/**
 * BASE credits per chargeable input image: 4 KIE cr × 2.5
 * credits-per-KIE-credit — the same credit conversion the per-second
 * composites use (Nodaro = ceil(KIE / 4) × 10 ≈ KIE × 2.5).
 */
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
 * resolution's rate) and/or more than 5 input images (4 KIE cr each beyond
 * the first 5 — resolution-independent).
 *
 * The per-second base rate is derived EXACTLY from the seeded 8s composite of
 * the selected resolution tier — `STATIC_CREDIT_COSTS["minimax-h3:8s"] / 8`
 * (= 32.5) for 2K, `STATIC_CREDIT_COSTS["minimax-h3:8s:768p"] / 8` (= 20)
 * for 768P — the same derivation seedance2RefVideoBaseCredits uses, so
 * DB/table repricing flows through automatically. `resolution` collapses via
 * normalizeMinimaxH3Resolution (anything not exactly 768P bills at 2K —
 * matching what KIE renders for omitted/unknown values); the r2v rate equals
 * the base rate of the tier.
 *
 * Hard-fail policy: throws `PriceNotConfiguredError` when the anchor
 * composite is missing (matches getModelCreditBaseCost's policy — never
 * silently under-reserve).
 */
export function minimaxH3BaseCredits(args: {
  outputDurationSec: number
  inputVideoDurationSec: number
  referenceImageCount: number
  resolution?: unknown
}): number {
  const res = normalizeMinimaxH3Resolution(typeof args.resolution === "string" ? args.resolution : undefined)
  const anchorId = res === "768P" ? "minimax-h3:8s:768p" : "minimax-h3:8s"
  const composite8s = STATIC_CREDIT_COSTS[anchorId]
  if (composite8s === undefined) {
    throw new PriceNotConfiguredError(anchorId)
  }
  const perSecBase = composite8s / 8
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
export function minimaxH3BaseCreditsFromDurations(args: {
  outputDurationSec: number
  durationsSec: readonly number[]
  referenceImageCount: number
  resolution?: unknown
}): number {
  const clipsSec = args.durationsSec.reduce(
    (sum, d) => sum + (Number.isFinite(d) && d > 0 ? d : REF_VIDEO_WORST_CASE_SEC),
    0,
  )
  const maxClipsSec = VIDEO_REF_VIDEO_DURATION_LIMITS[PROVIDER_ID]?.maxTotalSec
  return minimaxH3BaseCredits({
    outputDurationSec: args.outputDurationSec,
    inputVideoDurationSec: maxClipsSec === undefined ? clipsSec : Math.min(clipsSec, maxClipsSec),
    referenceImageCount: args.referenceImageCount,
    resolution: args.resolution,
  })
}

/**
 * The CHARGED price of a MiniMax Hailuo 3 run with reference clips, before it
 * runs: the hold's own rule ({@link minimaxH3BaseCreditsFromDurations}), marked
 * up once at the run's own price id. A wired clip not produced yet
 * (`unknownClips`) counts at the longest clip in `credits`, all of them within
 * the model's 15s total, so the figure is never below what the run holds for
 * its clips nor above the most it can hold, and at the shortest one the model
 * takes in `min`. Images are not named here: the charge for each one past the
 * free ones is not in these figures.
 */
export async function minimaxH3RefVideoChargedQuote(args: {
  resolution?: string
  duration?: number | string
  /** The probed clips (NaN = unreadable: the worst case, as the hold counts it). */
  durationsSec: readonly number[]
  unknownClips: number
}): Promise<{ credits: number; min: number; exact: boolean }> {
  const { resolution, duration, durationsSec, unknownClips } = args
  const settings = await getAppSettings()
  const identifier = videoGenerationCreditId({ provider: PROVIDER_ID, duration, resolution, hasVideoRef: true })
  const withUnknownAt = (sec: number) => applyServiceMarkup(minimaxH3BaseCreditsFromDurations({
    outputDurationSec: pricedOutputDurationSec(PROVIDER_ID, duration),
    durationsSec: [...durationsSec, ...Array<number>(unknownClips).fill(sec)],
    referenceImageCount: 0,
    resolution,
  }), settings, identifier)
  const credits = withUnknownAt(REF_VIDEO_WORST_CASE_SEC)
  if (unknownClips === 0) return { credits, min: credits, exact: true }
  return { credits, min: withUnknownAt(VIDEO_REF_VIDEO_DURATION_LIMITS[PROVIDER_ID]?.minSec ?? 1), exact: false }
}

/**
 * ffprobe the connected reference videos, sum their durations, and return the
 * BASE (0%-markup) credit total for the full `unit × (input + output)` +
 * extra-image MiniMax Hailuo 3 run. SINGLE shared entry point for the route
 * `computeCredits` hooks and the orchestrator reservation — composed from the
 * shared core probe + the worst-case pricer above, exactly like
 * `seedance2RefVideoBaseCreditsFromUrls`, so there is ONE probe implementation
 * and ONE h3 worst-case implementation.
 *
 * - At most `VIDEO_REF_LIMITS_BY_PROVIDER["minimax-h3"].videos` (3) URLs are
 *   probed, never an unbounded list — see PROVIDER_ID above.
 * - Probes run via `Promise.allSettled`; a rejected probe (or a NaN/≤0
 *   duration) counts as the 15s worst case for that URL.
 * - Non-string / empty entries are ignored (they contribute 0s).
 */
export async function minimaxH3BaseCreditsFromUrls(args: {
  outputDurationSec: number
  referenceVideoUrls: readonly unknown[]
  referenceImageCount: number
  resolution?: unknown
}): Promise<number> {
  const durationsSec = await probeRefVideoDurations({
    provider: PROVIDER_ID,
    referenceVideoUrls: args.referenceVideoUrls,
  })
  return minimaxH3BaseCreditsFromDurations({
    outputDurationSec: args.outputDurationSec,
    durationsSec,
    referenceImageCount: args.referenceImageCount,
    resolution: args.resolution,
  })
}
