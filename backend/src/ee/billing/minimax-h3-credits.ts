import { VIDEO_REF_VIDEO_DURATION_LIMITS, pricedOutputDurationSec } from "@nodaro/shared/models"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS } from "./credits.js"
import { MINIMAX_H3_ID, MINIMAX_H3_UNREAD_CLIP_SEC, minimaxH3BaseCreditsAt, minimaxH3BaseCreditsFromDurationsAt } from "./minimax-h3-price.js"
import { applyServiceMarkup } from "./service-margin.js"
import type { RefVideoRowBase } from "./seedance2-ref-video-credits.js"
import { getAppSettings } from "../../lib/app-settings.js"
// The probe lives in CORE (lib/ref-video-probe.ts) for the same reason the
// seedance twin re-exports it: the routes' and the DAG's duration pre-check is
// plain input validation and must run in community/business, where no ee/
// module may be loaded at runtime. ee -> core is the allowed direction.
import { probeRefVideoDurations } from "../../lib/ref-video-probe.js"

export { MINIMAX_H3_FREE_INPUT_IMAGES, minimaxH3BillableRefImageCount } from "./minimax-h3-price.js"

const codeRow: RefVideoRowBase = (id) => STATIC_CREDIT_COSTS[id]

/** A run's BASE credits ({@link minimaxH3BaseCreditsAt}). */
export const minimaxH3BaseCredits = (args: Parameters<typeof minimaxH3BaseCreditsAt>[0]): number => minimaxH3BaseCreditsAt(args, codeRow)

/** A run's BASE credits from clips already measured ({@link minimaxH3BaseCreditsFromDurationsAt}). */
export const minimaxH3BaseCreditsFromDurations = (args: Parameters<typeof minimaxH3BaseCreditsFromDurationsAt>[0]): number =>
  minimaxH3BaseCreditsFromDurationsAt(args, codeRow)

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
  const identifier = videoGenerationCreditId({ provider: MINIMAX_H3_ID, duration, resolution, hasVideoRef: true })
  const withUnknownAt = (sec: number) => applyServiceMarkup(minimaxH3BaseCreditsFromDurations({
    outputDurationSec: pricedOutputDurationSec(MINIMAX_H3_ID, duration),
    durationsSec: [...durationsSec, ...Array<number>(unknownClips).fill(sec)],
    referenceImageCount: 0,
    resolution,
  }), settings, identifier)
  const credits = withUnknownAt(MINIMAX_H3_UNREAD_CLIP_SEC)
  if (unknownClips === 0) return { credits, min: credits, exact: true }
  return { credits, min: withUnknownAt(VIDEO_REF_VIDEO_DURATION_LIMITS[MINIMAX_H3_ID]?.minSec ?? 1), exact: false }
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
 *   probed, never an unbounded list — see MINIMAX_H3_ID.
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
    provider: MINIMAX_H3_ID,
    referenceVideoUrls: args.referenceVideoUrls,
  })
  return minimaxH3BaseCreditsFromDurations({
    outputDurationSec: args.outputDurationSec,
    durationsSec,
    referenceImageCount: args.referenceImageCount,
    resolution: args.resolution,
  })
}
