import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { SEEDANCE_2_CONTINUATION_REF_SEC, editVideoProProviderRefusal } from "@nodaro/shared/models"
import { videoSecondRateRow } from "@nodaro/render-rules"
import { PriceNotConfiguredError } from "./price-not-configured.js"
import type { RefVideoRowBase } from "./seedance2-ref-video-credits.js"
import { probeVideoSource } from "../../providers/video/ffmpeg-utils.js"
import { VideoProRunRefusedError } from "../../lib/generate-video-pro-run.js"

/**
 * Money-authoritative reserve formula for the `edit-video-pro` node (spec §7,
 * rev4). Reserve PROBES the source server-side (platform precedent:
 * `seedance2RefVideoBaseCreditsFromUrls`) — on success the resolution tier,
 * the tail edge, and both MIN_REF floors are all knowable, so reserve ==
 * commit exactly; on failure it worst-cases (TOP catalog tier, tail + refIn
 * assumed) and the engine's commit refunds the difference. The engine commits
 * from the payload-embedded copy of this object (rates re-used verbatim).
 *
 * A run's own reads are in video-pro-run-pricing.ts; a workflow's estimate
 * prices a node by the same closed form. This module never imports credits.ts,
 * which prices a workflow with it.
 */
export interface EditVideoProPricing {
  mode: "replace"
  spanStartSec: number
  spanEndSec: number
  clampedSpanSec: number
  maxSpanSec: number
  segmentCount: number
  segmentDurations: number[]
  totalRawSec: number
  refsSecReserve: number
  outerSeamLossReserve: number
  feeBase: number
  refPerSecByResolution: Record<string, number>
  reserveResolution: string
  reserveBase: number
  probe: { width: number; height: number; durationSec: number } | null
  spanExceedsSource: boolean
}

// Module-local transcription of the shared split closed-form (same twin the
// gvp helper carries — ee/ cannot import plugin code). Keep IN SYNC.
const SPLIT = { minSeg: 4, maxSeg: 15, lossSec: 0.3 } as const
interface SplitResult { mode: "single" | "multi"; clampedD: number; n: number; s: number; durations: number[] }
function computeSplit(requestedSec: number, capSec: number): SplitResult {
  const d = Math.min(Math.max(Math.round(requestedSec), SPLIT.minSeg), capSec)
  if (d <= SPLIT.maxSeg) return { mode: "single" as const, clampedD: d, n: 1, s: d, durations: [d] }
  let n = 2
  while (n * SPLIT.maxSeg < d + SPLIT.lossSec * (n - 1)) n++
  const s = Math.ceil(d + SPLIT.lossSec * (n - 1))
  const base = Math.floor(s / n)
  const durations = new Array<number>(n).fill(base)
  durations[0] += s - base * n
  for (let i = 0; i < n - 1; i++) {
    if (durations[i] > SPLIT.maxSeg) { durations[i + 1] += durations[i] - SPLIT.maxSeg; durations[i] = SPLIT.maxSeg }
  }
  return { mode: "multi" as const, clampedD: d, n, s, durations }
}

// Continuation-reference length (KIE r2v floor is 1.8s — see the shared
// constant's doc). Both the ref-eligibility threshold AND the per-ref /
// per-join seconds the reserve bills.
const MIN_REF = SEEDANCE_2_CONTINUATION_REF_SEC
const OUTER_SEAM_LOSS_PER_EDGE = 0.3
const SPAN_TOLERANCE_SEC = 0.05
const TIER_HEIGHT: Record<string, number> = { "480p": 480, "720p": 720, "1080p": 1080, "4k": 2160 }
const heightOf = (tier: string) => TIER_HEIGHT[tier] ?? 480

function catalogTiers(provider: string): string[] {
  const supported = MODEL_CATALOG[provider]?.resolutions ?? ["480p", "720p", "1080p"]
  return [...supported].sort((a, b) => heightOf(a) - heightOf(b))
}

/** Largest tier whose pixel height ≤ min(W,H); floor at the smallest tier. */
export function deriveBridgeResolution(provider: string, width: number, height: number): string {
  const tiers = catalogTiers(provider)
  const minDim = Math.min(width, height)
  let pick = tiers[0]
  for (const t of tiers) if (heightOf(t) <= minDim) pick = t
  return pick
}

function refRates(provider: string, codeRow: RefVideoRowBase): Record<string, number> {
  const rates: Record<string, number> = {}
  for (const tier of catalogTiers(provider)) {
    const row = videoSecondRateRow(provider, tier, /* withReference */ true)
    const price = codeRow(row.id)
    if (price === undefined) throw new PriceNotConfiguredError(row.id)
    rates[tier] = price / row.seconds
  }
  return rates
}

/** The size and length of the video an edit cuts into, read off its file; null when the file cannot be read (`signal` ends a read that takes too long). */
export async function probeEditedVideo(url: string, signal?: AbortSignal): Promise<EditVideoProPricing["probe"]> {
  try {
    const p = await (signal ? probeVideoSource(url, { signal }) : probeVideoSource(url))
    if (p.width > 0 && p.height > 0 && Number.isFinite(p.durationSeconds) && p.durationSeconds > 0) {
      return { width: p.width, height: p.height, durationSec: p.durationSeconds }
    }
  } catch {
    // Priced at its worst case — a failed probe can only ever OVER-reserve.
  }
  return null
}

/**
 * What an edit is priced at on a source already read (`probe`; null when its
 * size and length are not known, which is priced at the most the edit can
 * hold), its fee and rates a second at the code's rows (`codeRow`).
 */
export function editVideoProPricingFrom(
  args: { provider: string; spanStart: number; spanEnd: number },
  probe: EditVideoProPricing["probe"],
  codeRow: RefVideoRowBase,
): EditVideoProPricing {
  const { provider } = args
  // A model Edit Video Pro does not offer (`isEditVideoProProvider`) is refused
  // before it is priced, whether or not it has price rows, so a direct request,
  // an imported node or an MCP write naming it never holds credits.
  const notOffered = editVideoProProviderRefusal(provider)
  if (notOffered) throw new VideoProRunRefusedError(notOffered)
  if (!Number.isFinite(args.spanStart) || !Number.isFinite(args.spanEnd)) throw new VideoProRunRefusedError("edit-video-pro: the span is not given as numbers of seconds")
  const maxSpanSec = Number(process.env.EDIT_VIDEO_PRO_MAX_SPAN || 120)
  const feeBase = codeRow("edit-video-pro")
  if (feeBase === undefined) throw new PriceNotConfiguredError("edit-video-pro")
  const refPerSecByResolution = refRates(provider, codeRow)
  const tiers = catalogTiers(provider)

  const spanStartSec = Math.max(0, args.spanStart)
  // Money-side span clamp ([4, maxSpan] window from spanStart) — the DAG
  // override stamps these clamped values back onto the payload; the route's
  // Zod refines reject out-of-range spans before ever reaching here.
  let spanEndSec = Math.max(spanStartSec + SPLIT.minSeg, Math.min(args.spanEnd, spanStartSec + maxSpanSec))

  let spanExceedsSource = false
  if (probe) {
    if (spanEndSec > probe.durationSec + SPAN_TOLERANCE_SEC) spanExceedsSource = true
    spanEndSec = Math.min(spanEndSec, probe.durationSec)
  }
  const clampedSpanSec = Math.max(SPLIT.minSeg, spanEndSec - spanStartSec)

  const headExists = spanStartSec > 0
  const tailExists = probe ? probe.durationSec - spanEndSec > SPAN_TOLERANCE_SEC : true
  const outerSeamLossReserve = OUTER_SEAM_LOSS_PER_EDGE * ((headExists ? 1 : 0) + (tailExists ? 1 : 0))
  const split = computeSplit(clampedSpanSec + outerSeamLossReserve, maxSpanSec)
  const refOut = spanStartSec >= MIN_REF ? 1 : 0
  const refIn = probe ? (tailExists && probe.durationSec - spanEndSec >= MIN_REF ? 1 : 0) : 1
  const refsSecReserve = (refOut + (split.n - 1) + refIn) * MIN_REF
  const reserveResolution = probe
    ? deriveBridgeResolution(provider, probe.width, probe.height)
    : tiers[tiers.length - 1] // probe failed → TOP tier (over-reserve only)
  const reserveBase = feeBase + Math.ceil(refPerSecByResolution[reserveResolution]! * (split.s + refsSecReserve))

  return {
    mode: "replace", spanStartSec, spanEndSec, clampedSpanSec, maxSpanSec,
    segmentCount: split.n, segmentDurations: split.durations, totalRawSec: split.s,
    refsSecReserve, outerSeamLossReserve, feeBase, refPerSecByResolution,
    reserveResolution, reserveBase, probe, spanExceedsSource,
  }
}
