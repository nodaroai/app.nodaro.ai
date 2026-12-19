/**
 * Video-analysis pricing — shared duration-bucket credit model.
 *
 * Single source of truth for the video-analysis node's NON-monetary credit
 * math: duration bucketing, the window-batching constants (also consumed by
 * the backend workers for real chunking, not just pricing), and the
 * composite credit-id builder. The route (charge at generate-time), the
 * worker (re-check + settle), and the frontend node UI (via
 * `buildVideoAnalysisCreditId` + `/v1/credits/model-cost`) all derive from
 * these.
 *
 * The rate constants and the formula that GENERATE these numbers live
 * PRIVATELY in the `@nodaroai/cloud-plugins` package — never in this public
 * repo. They were first moved out of this package (published Apache-2.0 on
 * npm), then out of the app repo entirely alongside the rest of the
 * video-analysis node. A cross-check test in that private package guards
 * this table so the public numbers can't silently drift from the formula.
 *
 * `VIDEO_ANALYSIS_BUCKET_CREDITS` below is the precomputed OUTPUT of that
 * private formula for every (model × bucket) combination — a plain credit
 * lookup table, not a formula, mirroring the same wire-contract pattern
 * `VIDEO_CLIP_CREDITS` uses in `film-pricing.ts`. It is what the frontend's
 * client-side cost preview (`estimateNodeCredits` in
 * workflow-editor/types.ts) reads instead of calling the formula directly.
 * The formula's own test in `@nodaroai/cloud-plugins` cross-checks this
 * table against it and fails on drift. There is deliberately NO app-side formula to
 * check against — it was moved private in 2026-07 and the old backend test
 * went with it.
 *
 * `VIDEO_AUDIT_BUCKET_CREDITS` further down is the sibling table for the
 * `video-audit` node ("AI Audit") — same module, same bucket ladder, same
 * generator-authoritative pattern, its own two credit families.
 */

export const VIDEO_ANALYSIS_DURATION_BUCKETS = [60, 180, 360, 600] as const
/** Pricing grace: a clip at most this far past a bucket edge is priced at that
 *  bucket. A part chosen as 1:00 in the Video URL chooser downloads at about
 *  1:03 (the cut lands on keyframes), and must cost a minute, not three. Read
 *  by pickVideoAnalysisBucket — the ONE bucket picker every price reads (the
 *  editor estimate, the orchestrator reserve, the cloud routes). */
export const VIDEO_ANALYSIS_BUCKET_GRACE_SEC = 3
/** Worker re-check grace: route metadata is integer-rounded, provider durations nominal;
 *  ffprobe floats run 0.05–2 s over. Zero tolerance fails legit videos at 1:00/3:00/6:00/10:00.
 *  It sits ON TOP of the pricing grace: a clip the grace priced into a bucket
 *  (probe 63 s → 60 s) must still pass the worker gate (bucket + tolerance) at
 *  its float length (63.4 s). The cloud plugin reads this constant from the
 *  host app at run time, so its gate moves with it. */
export const VIDEO_ANALYSIS_DURATION_TOLERANCE_SEC = VIDEO_ANALYSIS_BUCKET_GRACE_SEC + 3
export const VIDEO_ANALYSIS_MAX_DURATION_SEC = 600
const WINDOW_LEN = 150, WINDOW_STRIDE = 145, WINDOW_OVERLAP = 5
export const VIDEO_ANALYSIS_WINDOW = { LEN: WINDOW_LEN, STRIDE: WINDOW_STRIDE, OVERLAP: WINDOW_OVERLAP, SINGLE_MAX: 180 } as const

/**
 * Precomputed credit cost per (model, bucket) — the OUTPUT of the private
 * `videoAnalysisBucketCredits` formula (in `@nodaroai/cloud-plugins`), not a
 * formula itself. Regenerate by running that function for every
 * `VIDEO_ANALYSIS_LLM_MODELS` × duration bucket combination whenever the
 * underlying rate/token constants change (the plugin's cost test guards drift).
 * Keep in sync with
 * `docs/nodes/processing-video/video-analysis.md`.
 */
export const VIDEO_ANALYSIS_BUCKET_CREDITS: Record<string, number> = {
  // Current fast tier (VIDEO_ANALYSIS_TIERS.fast, since 2026-11-13).
  "video-analysis:gemini-3.8-flash:60s": 186,
  "video-analysis:gemini-3.8-flash:180s": 193,
  "video-analysis:gemini-3.8-flash:360s": 534,
  "video-analysis:gemini-3.8-flash:600s": 880,
  // Legacy fast-tier model (backed the fast tier 2026-07-29 → 2026-11-13, and
  // before 2026-07) — kept for stored raw-id configs, which the analysis engine
  // now serves with the current fast model; still ≤ pro per bucket.
  "video-analysis:gemini-3-flash:60s": 181,
  "video-analysis:gemini-3-flash:180s": 185,
  "video-analysis:gemini-3-flash:360s": 515,
  "video-analysis:gemini-3-flash:600s": 848,
  // Legacy fast-tier model (backed the fast tier 2026-07 → 2026-07-29) — kept
  // for stored raw-id configs; still ≤ pro per bucket.
  "video-analysis:gemini-3.6-flash:60s": 204,
  "video-analysis:gemini-3.6-flash:180s": 219,
  "video-analysis:gemini-3.6-flash:360s": 602,
  "video-analysis:gemini-3.6-flash:600s": 992,
  "video-analysis:gemini-3.1-pro:60s": 216,
  "video-analysis:gemini-3.1-pro:180s": 232,
  "video-analysis:gemini-3.1-pro:360s": 640,
  "video-analysis:gemini-3.1-pro:600s": 1056,
  // ULTRA (VIDEO_ANALYSIS_TIERS.ultra, since 2026-11-13) — the deepest-reasoning
  // model reading every window. Above `mixed` and below `smart` per bucket.
  "video-analysis:gemini-4-carbon:60s": 349,
  "video-analysis:gemini-4-carbon:180s": 375,
  "video-analysis:gemini-4-carbon:360s": 1054,
  "video-analysis:gemini-4-carbon:600s": 1745,
  // Mixed tiers (`mixed` + `mixed-fast`) share ONE credit family — they are
  // variants of the same engine plan (plan internals live in the private
  // analysis plugin). Admin-tunable via model_pricing like every other row.
  "video-analysis:mixed:60s": 275,
  "video-analysis:mixed:180s": 298,
  "video-analysis:mixed:360s": 748,
  "video-analysis:mixed:600s": 1209,
  // SMART — the accuracy tier, and since the 2026-08-03 re-plan a multi-roll
  // plan like the others, always refined (`selectionMode` does not apply
  // here — smart always refines; it never offers a cheaper "choose" path).
  // Priced above the economy tiers because it genuinely costs more to run;
  // the only tier whose accuracy is validated against a hand-counted edit
  // list, re-validated at the current plan before this schedule shipped.
  "video-analysis:smart:60s": 544,
  "video-analysis:smart:180s": 726,
  "video-analysis:smart:360s": 1389,
  "video-analysis:smart:600s": 2271,
}

/**
 * The credit-id MODEL SEGMENT for an engine identifier: both mixed-tier
 * sentinels share the `mixed` price family (same engine plan); everything
 * else prices under its own identifier. Single source of truth — used by
 * `buildVideoAnalysisCreditId` below, so route/orchestrator/UI callers can
 * never diverge on where a sentinel prices.
 */
export function videoAnalysisCreditSegment(modelOrSentinel: string): string {
  return modelOrSentinel === "mixed-fast" ? "mixed" : modelOrSentinel
}

export function pickVideoAnalysisBucket(durationSec: number): number {
  for (const b of VIDEO_ANALYSIS_DURATION_BUCKETS) if (durationSec <= b + VIDEO_ANALYSIS_BUCKET_GRACE_SEC) return b
  return VIDEO_ANALYSIS_MAX_DURATION_SEC
}

export function buildVideoAnalysisCreditId(model: string, durationSec?: number): string {
  if ((model === "smart" || model === "lite") && durationSec !== undefined && durationSec > 0) {
    return `video-analysis:${model}:${Math.min(VIDEO_ANALYSIS_MAX_DURATION_SEC, Math.ceil(durationSec))}s`
  }
  const bucket = durationSec !== undefined && durationSec > 0
    ? pickVideoAnalysisBucket(Math.min(durationSec, VIDEO_ANALYSIS_MAX_DURATION_SEC))
    : VIDEO_ANALYSIS_MAX_DURATION_SEC // unknown → ceiling composite (the ONLY silent-ceiling path)
  return `video-analysis:${videoAnalysisCreditSegment(model)}:${bucket}s`
}

export function bucketSecondsFromCreditId(creditId: string): number | null {
  const m = /^video-analysis:.+:(\d+)s$/.exec(creditId)
  return m ? Number(m[1]) : null
}

/** Smart interpolates between listed prices after the endpoints have been
 * priced for this deployment. Keep the legacy 360s row for exact lookups. */
export const SMART_SHORT_PRICES: Record<string, number> = {
  "video-analysis:smart:1s": 235,
  "video-analysis:smart:20s": 408,
  "video-analysis:smart:30s": 453,
}

export function smartAnalysisSpan(id: string): { rows: string[]; gateRow: string; base(rowOf: (key: string) => number | undefined): number | undefined } | undefined {
  // Lite follows the same live anchors, including locks and charged rounding.
  const lite = /^video-analysis:lite:([1-9]\d{0,2})s$/.exec(id)
  if (lite && Number(lite[1]) <= VIDEO_ANALYSIS_MAX_DURATION_SEC) {
    const key = buildVideoAnalysisCreditId("smart", Number(lite[1]))
    const span = smartAnalysisSpan(key)
    return {
      rows: span?.rows ?? [key], gateRow: span?.gateRow ?? key,
      base(rowOf: (key: string) => number | undefined): number | undefined {
        const smart = span ? span.base(rowOf) : rowOf(key)
        return smart === undefined ? undefined : Math.ceil(smart * 3 / 5)
      },
    }
  }
  const match = /^video-analysis:smart:([1-9]\d{0,2})s$/.exec(id)
  if (!match) return
  const sec = Number(match[1])
  const stops = [1, 20, 30, 60, 180, 600]
  if (sec === 360 || stops.includes(sec)) return
  const upper = stops.findIndex(s => s > sec)
  if (upper <= 0) return
  const a = stops[upper - 1]!, b = stops[upper]!
  const left = buildVideoAnalysisCreditId("smart", a)
  const right = buildVideoAnalysisCreditId("smart", b)
  return {
    rows: [left, right], gateRow: right,
    base(rowOf: (key: string) => number | undefined) {
      const lo = rowOf(left), hi = rowOf(right)
      if (lo === undefined || hi === undefined) return
      return lo + Math.ceil((hi - lo) * (sec - a) / (b - a))
    },
  }
}

export function smartAnalysisBase(id: string): number | undefined {
  const row = (key: string) => SMART_SHORT_PRICES[key] ?? VIDEO_ANALYSIS_BUCKET_CREDITS[key]
  return smartAnalysisSpan(id)?.base(row) ?? row(id)
}

export function videoAnalysisNumWindows(bucketSec: number): number {
  return bucketSec <= VIDEO_ANALYSIS_WINDOW.SINGLE_MAX ? 1 : 1 + Math.ceil((bucketSec - WINDOW_LEN) / WINDOW_STRIDE)
}

/**
 * Precomputed credit cost for the `video-audit` node ("AI Audit") — the same
 * pattern as `VIDEO_ANALYSIS_BUCKET_CREDITS` above: the OUTPUT of the private
 * `videoAuditBucketCredits` formula in `@nodaroai/cloud-plugins`
 * (in the plugin repo), a plain lookup table never a
 * formula, cross-checked against that package's own cost test. Shares the
 * SAME duration-bucket ladder as video-analysis (`VIDEO_ANALYSIS_DURATION_BUCKETS`
 * / `pickVideoAnalysisBucket`) — the audit re-watches the same clip, so it
 * buckets identically.
 *
 * Two credit families, selected by whether an analysis was wired into the
 * node (see `buildVideoAuditCreditId`):
 * - `video-audit:<bucket>s` — an analysis was provided; the audit re-watches
 *   the clip against it directly (native watcher roll + reasoner pass, at a
 *   safety margin — internals stay private in the plugin).
 * - `video-audit:auto:<bucket>s` — no analysis wired; the node auto-runs a
 *   fast-tier analysis first. Exactly the base family's price PLUS the
 *   fast tier's row (`gemini-3.8-flash` since 2026-11-13) from `VIDEO_ANALYSIS_BUCKET_CREDITS`
 *   at the SAME bucket — summed in the plugin's generator/formula, never
 *   hand-added here (see the single-source assertion in
 *   video-analysis-pricing.test.ts).
 *
 * Bare ids (`video-audit`, `video-audit:auto` — they live in
 * `model-catalog.ts`'s pricing rows, not as keys in this table) equal their
 * family's 600s ceiling, the same "unknown duration → ceiling" convention
 * `VIDEO_ANALYSIS_BUCKET_CREDITS`'s bare per-model catalog rows use.
 * `buildVideoAuditCreditId` never returns a bare id itself — an
 * unknown/invalid duration resolves to the bucketed 600s id, matching
 * `buildVideoAnalysisCreditId`.
 *
 * Values pasted verbatim from the plugin generator's output
 * (the plugin repo's bucket generator) —
 * never hand computed. The plugin's cost test cross-checks every row.
 */
export const VIDEO_AUDIT_BUCKET_CREDITS: Record<string, number> = {
  "video-audit:60s": 215,
  "video-audit:180s": 290,
  "video-audit:360s": 663,
  "video-audit:600s": 1073,
  // The auto family follows the fast row (2026-11-13: gemini-3.8-flash).
  "video-audit:auto:60s": 401,
  "video-audit:auto:180s": 483,
  "video-audit:auto:360s": 1197,
  "video-audit:auto:600s": 1953,
}

/**
 * Composite credit-id builder for `video-audit`. Mirrors
 * `buildVideoAnalysisCreditId`'s bucket selection and unknown/invalid-duration
 * ceiling fallback exactly (same ladder, same rounding — `durationSec <=
 * bucket`, clamped to the 600s max), but selects the FAMILY by whether an
 * analysis was already provided instead of by model: `analysisProvided:
 * true` prices under the cheaper `video-audit` family (re-audits an existing
 * analysis); `false` prices under `video-audit:auto` (the node auto-runs a
 * fast analysis first, hence that family's built-in fast-tier addition).
 */
export function buildVideoAuditCreditId(args: { analysisProvided: boolean; durationSec?: number }): string {
  const { analysisProvided, durationSec } = args
  const bucket = durationSec !== undefined && durationSec > 0
    ? pickVideoAnalysisBucket(Math.min(durationSec, VIDEO_ANALYSIS_MAX_DURATION_SEC))
    : VIDEO_ANALYSIS_MAX_DURATION_SEC // no/invalid duration → ceiling composite, same convention as buildVideoAnalysisCreditId
  const family = analysisProvided ? "video-audit" : "video-audit:auto"
  return `${family}:${bucket}s`
}

/**
 * Table lookup for a resolved bucket + family. Snaps `bucketSec` onto the
 * ladder via `pickVideoAnalysisBucket` first, so a raw duration (not just an
 * exact 60/180/360/600) is safe to pass — mirrors `buildVideoAuditCreditId`'s
 * own rounding rather than requiring the caller to pre-round.
 */
export function videoAuditCreditsForBucket(bucketSec: number, auto: boolean): number {
  const bucket = pickVideoAnalysisBucket(bucketSec)
  return VIDEO_AUDIT_BUCKET_CREDITS[`video-audit${auto ? ":auto" : ""}:${bucket}s`]!
}

/**
 * Parses a `video-audit:*` credit id back to its bucket seconds — both
 * families (`video-audit:<n>s` and `video-audit:auto:<n>s`); null on
 * anything else (a bare id with no bucket, a `video-analysis:*` id, or
 * garbage). Deliberately a SEPARATE parser from `bucketSecondsFromCreditId`
 * (anchored to the `video-analysis:` prefix and a mandatory model segment) —
 * mirrors the plugin-local audit parser so app code can never mis-parse an
 * audit id with the VA-anchored parser, or vice versa.
 */
export function bucketSecondsFromAuditCreditId(id: string): number | null {
  const m = /^video-audit(?::auto)?:(\d+)s$/.exec(id)
  return m ? Number(m[1]) : null
}
