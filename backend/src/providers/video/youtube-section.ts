/**
 * The pure half of a SECTION (part) download: the range yt-dlp is asked for, the
 * progressive format selector, and the ORDER in which a part is tried across
 * proxies and qualities. No I/O — `youtube-video.ts` runs the plan.
 */

/** Seconds of slack added on each side of a requested section (keyframe pad). */
export const SECTION_PAD_SEC = 3

/**
 * A requested part of a video, in seconds. By default the fetch is padded
 * ±SECTION_PAD_SEC for a client that trims the small result itself (Studio,
 * Recast, the voice changer). `exact` asks for the range itself, cut at both
 * ends by `--force-keyframes-at-cuts`: for a client that never trims — the
 * editor's Video URL node, whose consumers measure the file. Video Analysis
 * prices by that length, so a padded 1:00 part (1:06) billed the 3-minute
 * bucket, and a padded 10:00 part (10:06) ran past the length it reads.
 */
export interface VideoSection {
  readonly startSec: number
  readonly endSec: number
  readonly exact?: boolean
}

/** The `--download-sections` value for a section: padded, or exact. Exported for tests. */
export function sectionDownloadRange(section: VideoSection): string {
  const pad = section.exact ? 0 : SECTION_PAD_SEC
  return `*${Math.max(0, section.startSec - pad)}-${section.endSec + pad}`
}

/**
 * The `--format` selector for a SECTION (trim) download: a SINGLE combined
 * (progressive) stream, NOT the HD two-stream DASH selector.
 *
 * WHY (measured): a section download fetches the media with a separate ffmpeg
 * process, and ffmpeg fetching the TWO separate DASH streams (video + audio) of
 * an HD format concurrently THROUGH AN HTTP PROXY stalls indefinitely — the exact
 * "trim hangs forever" bug. A SINGLE progressive stream (YouTube format 22=720p
 * or 18=360p, both muxed h264/aac mp4) fetches fine through the same proxy.
 * Progressive tops out at 720p — there is no 1080p muxed stream — which is the
 * accepted quality trade for an EFFICIENT trim (only the range's bytes, no
 * whole-video download). `b`/`best` already means "best PRE-MUXED format", so
 * these branches never select a video-only stream.
 */
export function sectionFormatSelector(maxHeight?: number): string {
  const h = maxHeight ? `[height<=${maxHeight}]` : ""
  return [`b[ext=mp4]${h}`, `b${h}`, "b[ext=mp4]", "b"].join("/")
}

/**
 * The second HD height a part is tried at, after the asked height failed on
 * every proxy: a smaller stream than 1080p that is still HD. Some failures are
 * the stream's own (a refused or stalled large format) and spare a smaller one.
 */
export const SECTION_FALLBACK_HEIGHT = 720

/** One way of fetching a part: the HD two-stream path at a height cap, or the progressive single stream. */
export type SectionStep =
  | { readonly kind: "hd"; readonly maxHeight: number | undefined }
  | { readonly kind: "progressive" }

/** One attempt of a part's plan: a step through one proxy (`null` = direct). */
export interface SectionAttempt {
  readonly proxy: string | null
  readonly step: SectionStep
}

/**
 * The HD heights a part is tried at, in order: the asked cap, then
 * SECTION_FALLBACK_HEIGHT when that is lower (an uncapped part counts as
 * higher). A cap at or under 720 has nothing lower worth a second HD pass.
 *
 * `fallback` false (every host but YouTube) keeps the asked cap alone: there the
 * HD path rarely gets separate streams (a muxed-only site downloads its stream
 * as the video half, then fails on the audio half), so a second height would
 * only repeat that download.
 */
export function sectionHdHeights(maxHeight: number | undefined, fallback = true): (number | undefined)[] {
  const lower = fallback && (maxHeight === undefined || maxHeight > SECTION_FALLBACK_HEIGHT)
  return lower ? [maxHeight, SECTION_FALLBACK_HEIGHT] : [maxHeight]
}

/**
 * The order a part is tried in, across the download's proxies (`proxies` is the
 * attempt chain, `null` for a direct attempt).
 *
 * **YouTube** (`youtube: true`, the order chosen for it, 2026-11-30):
 *
 *   1. HD at the asked height through EVERY proxy;
 *   2. HD at 720 through every proxy (when the asked height is above 720; see
 *      sectionHdHeights);
 *   3. only then the progressive single stream (360p in practice) through every proxy.
 *
 * A proxy whose HD attempt fails but whose android client still answers would
 * otherwise end the part at 360p before the next proxy was ever asked for HD.
 * YouTube's chain is all proxies (never direct), so this also asks the fallback
 * tier for HD before the main tier's progressive attempt.
 *
 * **Every other host** keeps the order of before, attempt by attempt: HD at the
 * asked height, then the progressive stream, on each attempt of the chain in
 * turn. Instagram's chain starts direct (free) and fails over to the paid pool
 * (`yt-proxy.ts`: "paid bandwidth burns only when the free attempt failed"), so
 * the free attempt's progressive stream is always tried before any proxy.
 * Exported for tests.
 */
export function sectionDownloadPlan(
  proxies: readonly (string | null)[],
  maxHeight: number | undefined,
  { youtube = true }: { readonly youtube?: boolean } = {},
): SectionAttempt[] {
  const steps: SectionStep[] = [
    ...sectionHdHeights(maxHeight, youtube).map((h): SectionStep => ({ kind: "hd", maxHeight: h })),
    { kind: "progressive" },
  ]
  return youtube
    ? steps.flatMap((step) => proxies.map((proxy) => ({ proxy, step })))
    : proxies.flatMap((proxy) => steps.map((step) => ({ proxy, step })))
}

/** A step's name in the logs: `HD≤1080`, `HD` (uncapped), `progressive`. */
export function sectionStepLabel(step: SectionStep): string {
  if (step.kind === "progressive") return "progressive"
  return step.maxHeight === undefined ? "HD" : `HD≤${step.maxHeight}`
}
