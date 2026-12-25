/**
 * Pure credit estimators for video-utility nodes (loop-video, trim-video,
 * combine-videos, assemble-narrated-video). Used by frontend (Run-button
 * display + API call) AND backend (creditGuard reservation, the workflow
 * run's reservation, the workflow estimate) so the displayed cost equals
 * what gets debited.
 *
 * Every estimate counts pricing UNITS and returns units × CREDIT_UNIT base
 * credits: a unit is 5 seconds of output, ~24 frames a smart loop cut
 * searches, each combine input beyond two, and each step of Assemble Narrated
 * Video (3 + 1 per 6 blocks).
 *
 * The 5-second units are counted on whole milliseconds (`startedLengthUnits`):
 * an output length worked out from decimal seconds (a cut's end less its
 * start, a clip less its trims, copies of a clip, clips joined less their
 * overlaps) is rounded to the millisecond first, so floating-point noise never
 * starts another unit, while 10.001 s still does.
 */
import { startedLengthUnits } from "./length-units.js"

/** The started 5-second units of an output length, on whole milliseconds. */
const fiveSecondUnits = (seconds: number): number => startedLengthUnits(seconds, 5)

export const VIDEO_UTIL_PRICING = {
  /** Base credits per pricing unit. The node's own `model_pricing` row is one unit. */
  CREDIT_UNIT: 10,
  /** Base credits per 5 seconds of output (one unit), ceiling. */
  CREDITS_PER_5_SEC: 10,
  /** Smart-loop-cut work scales at one unit per ~24 frames searched. */
  FRAMES_PER_CREDIT: 24,
  /** Used when an upstream node hasn't produced a measurable duration yet. */
  FALLBACK_DURATION_SECONDS: 8,
} as const

/** Base credits for a count of pricing units, never below one unit. */
function unitsToCredits(units: number): number {
  return VIDEO_UTIL_PRICING.CREDIT_UNIT * Math.max(1, units)
}

export interface LoopVideoEstimatorInput {
  mode?: "repeat" | "duration"
  repeatCount?: number
  targetDuration?: number
  smartLoopCutBeforeRepeat?: boolean
  smartLoopCutLookback?: number
}

export interface TrimVideoEstimatorInput {
  trimMode?: "time" | "seconds" | "keep-first-seconds" | "keep-last-seconds" | "frames" | "smart-loop-cut"
  startTime?: number
  endTime?: number
  /** Seconds-mirror of frames mode: trim N seconds from start AND/OR end. */
  trimStartSeconds?: number
  trimEndSeconds?: number
  /** Keep only the first/last N seconds (probes duration at runtime). */
  keepFirstSeconds?: number
  keepLastSeconds?: number
  trimStartFrames?: number
  trimEndFrames?: number
  smartLoopCutLookback?: number
}

export interface CombineVideosEstimatorInput {
  /** Any id from `COMBINE_TRANSITIONS`. The estimator only branches on
   *  `cut` vs non-cut, so accepting the full string keeps the catalog as
   *  the single source of truth. */
  transition?: string
  transitionDuration?: number
  trimStartFrames?: number
  trimEndFrames?: number
  /**
   * The frame rate the clips' frame trims are cut at (the rate the join
   * conforms its clips to), when known. Absent, 24 fps, the estimate's
   * long-standing assumption. The trims come off at the joins only: the start
   * of every clip but the first, the end of every clip but the last.
   */
  trimFramesPerSecond?: number
  /**
   * Per-join transitions (Combine Videos' `transitions`): `index` k is the
   * join between clip k and clip k + 1. A join with an entry blends for its
   * own `duration` (a `"cut"`, or a duration of 0, overlaps nothing); every
   * other join keeps `transition` / `transitionDuration`. An index outside the
   * joins is ignored, and a later entry for the same join wins, as the join
   * renders them.
   */
  transitions?: ReadonlyArray<{ readonly index?: number; readonly transition?: string; readonly duration?: number }>
}

/** The most a join may overlap, as a share of the shortest clip it joins (the render's own clamp). */
const COMBINE_MAX_OVERLAP_SHARE = 0.9

/** A length in seconds when it is a positive one, else 0 (a transition with no length overlaps nothing). */
const positiveSeconds = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)

export function estimateLoopVideoCredits(
  data: LoopVideoEstimatorInput,
  upstreamDuration?: number,
): number {
  const fallback = VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS
  const inputDuration = upstreamDuration ?? fallback

  const output =
    data.mode === "duration"
      ? (data.targetDuration ?? fallback)
      : (data.repeatCount ?? 2) * inputDuration

  const base = fiveSecondUnits(output)
  const cut = data.smartLoopCutBeforeRepeat
    ? Math.ceil((data.smartLoopCutLookback ?? 16) / VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT)
    : 0

  return unitsToCredits(base + cut)
}

export function estimateTrimVideoCredits(
  data: TrimVideoEstimatorInput,
  upstreamDuration?: number,
): number {
  const fallback = VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS
  const inputDuration = upstreamDuration ?? fallback

  if (data.trimMode === "smart-loop-cut") {
    const base = fiveSecondUnits(inputDuration)
    const cut = Math.ceil((data.smartLoopCutLookback ?? 16) / VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT)
    return unitsToCredits(base + cut)
  }

  if (data.trimMode === "frames") {
    // Source fps unknown frontend-side; assume 24.
    const startSec = (data.trimStartFrames ?? 0) / VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT
    const endSec = (data.trimEndFrames ?? 0) / VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT
    const output = Math.max(0, inputDuration - startSec - endSec)
    return unitsToCredits(fiveSecondUnits(output))
  }

  if (data.trimMode === "seconds") {
    const output = Math.max(0, inputDuration - (data.trimStartSeconds ?? 0) - (data.trimEndSeconds ?? 0))
    return unitsToCredits(fiveSecondUnits(output))
  }

  if (data.trimMode === "keep-first-seconds") {
    const output = Math.min(inputDuration, Math.max(0, data.keepFirstSeconds ?? 0))
    return unitsToCredits(fiveSecondUnits(output))
  }

  if (data.trimMode === "keep-last-seconds") {
    const output = Math.min(inputDuration, Math.max(0, data.keepLastSeconds ?? 0))
    return unitsToCredits(fiveSecondUnits(output))
  }

  // "time" mode (default)
  const output = (data.endTime ?? 0) - (data.startTime ?? 0)
  return unitsToCredits(fiveSecondUnits(output))
}

export function estimateCombineVideosCredits(
  data: CombineVideosEstimatorInput,
  upstreamDurations: ReadonlyArray<number | undefined>,
): number {
  return estimateCombineVideosCreditsOfRuns(data, upstreamDurations.map((sec) => ({ sec, count: 1 })))
}

/**
 * Clips a Combine Videos joins, given as runs in join order: `count` clips in
 * a row, each `sec` seconds long (undefined, or not a length: the fallback).
 * A run of one clip is one entry of `estimateCombineVideosCredits`'
 * `upstreamDurations`.
 */
export interface CombineVideosClipRun {
  readonly sec: number | undefined
  readonly count: number
}

/**
 * {@link estimateCombineVideosCredits} over clips given as runs
 * ({@link CombineVideosClipRun}): the same price as listing every clip one by
 * one, worked out per run, so it costs the same however many clips a run
 * stands for (an estimate of a join fed by a fanned-out source can stand for
 * very many). A count that is not a whole number of at least 1 contributes no
 * clip; counts past the largest exact integer count as that integer.
 */
export function estimateCombineVideosCreditsOfRuns(
  data: CombineVideosEstimatorInput,
  clipRuns: ReadonlyArray<CombineVideosClipRun>,
): number {
  const fallback = VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS
  const runs = clipRuns.flatMap((r) => {
    const count = typeof r.count === "number" && r.count >= 1 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(r.count)) : 0
    if (count === 0) return []
    const sec = typeof r.sec === "number" && Number.isFinite(r.sec) && r.sec >= 0 ? r.sec : fallback
    return [{ sec, count }]
  })
  const n = Math.min(Number.MAX_SAFE_INTEGER, runs.reduce((sum, r) => sum + r.count, 0))
  if (n === 0) return unitsToCredits(1)

  const trimFps =
    data.trimFramesPerSecond !== undefined && Number.isFinite(data.trimFramesPerSecond) && data.trimFramesPerSecond > 0
      ? data.trimFramesPerSecond
      : VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT
  const startSec = (data.trimStartFrames ?? 0) / trimFps
  const endSec = (data.trimEndFrames ?? 0) / trimFps
  // Each clip as the join cuts it: the trims come off only where two clips
  // meet — the start of every clip but the first, the end of every clip but
  // the last. The film's own first and last frames are kept. A run's clips at
  // positions `at` to `at + count − 1` of the `n`.
  const cutAt = (sec: number, i: number) => sec - (i > 0 ? startSec : 0) - (i < n - 1 ? endSec : 0)
  let total = 0
  let shortest = Number.POSITIVE_INFINITY
  let at = 0
  for (const { sec, count } of runs) {
    const notFirst = count - (at === 0 ? 1 : 0)
    const notLast = count - (at + count >= n ? 1 : 0)
    total += count * sec - notFirst * startSec - notLast * endSec
    // The shortest clip of the run: its first, its last, or one between them (cut at both ends).
    shortest = Math.min(shortest, cutAt(sec, at), cutAt(sec, at + count - 1), count > 2 ? sec - startSec - endSec : Number.POSITIVE_INFINITY)
    at += count
  }

  // Each join's overlap, as the join renders it: its own transition where one
  // is set, else the global one; at most 90 % of the shortest clip.
  const globalOverlap = data.transition && data.transition !== "cut" ? Math.max(0, data.transitionDuration ?? 0.5) : 0
  const overrides = new Map<number, number>()
  for (const entry of data.transitions ?? []) {
    const index = entry?.index
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= n - 1) continue
    const overlap = positiveSeconds(entry.duration)
    overrides.set(index, entry.transition === "cut" ? 0 : overlap)
  }
  const maxOverlap = Math.max(0, shortest * COMBINE_MAX_OVERLAP_SHARE)
  // The joins without a transition of their own, all at the global overlap; then each that has one.
  total -= (n - 1 - overrides.size) * Math.min(globalOverlap, maxOverlap)
  for (const overlap of overrides.values()) total -= Math.min(overlap, maxOverlap)

  const base = fiveSecondUnits(Math.max(0, total))
  const inputAdder = Math.max(0, n - 2)
  return unitsToCredits(base + inputAdder)
}

export interface LoopTrimEstimatorInput {
  enabled?: boolean
  framesToTest?: number
}

/** Add-on credits charged for the smart-loop-cut post-process applied to an
 *  image-to-video output. Returns 0 when loopTrim is undefined or disabled.
 *  Formula: CREDIT_UNIT × (ceil(duration / 5) + ceil(framesToTest / 24)), the
 *  duration counted on whole milliseconds —
 *  the same units as Trim Video's smart loop cut, so 8 s at 16 frames → 30. */
export function estimateLoopTrimAddonCredits(
  loopTrim: LoopTrimEstimatorInput | undefined,
  outputDurationSeconds: number,
): number {
  if (!loopTrim?.enabled) return 0
  const frames = Math.max(1, Math.min(loopTrim.framesToTest ?? 16, 64))
  return unitsToCredits(
    fiveSecondUnits(outputDurationSeconds) + Math.ceil(frames / VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT),
  )
}

/** BASE credits for assemble-narrated-video: 3 units flat + 1 per 6
 *  blocks. 6→40, 24→70, 60→130. Single source of truth shared by the backend
 *  route/creditGuard (`backend/src/providers/video/narrated-block-fit.ts`
 *  re-exports this), the workflow run's reservation and the frontend pre-run
 *  estimate (`frontend/src/hooks/use-estimated-credits.ts`). */
export function assembleNarratedVideoCredits(blockCount: number): number {
  return unitsToCredits(3 + Math.ceil(blockCount / 6))
}
