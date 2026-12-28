import {
  SEEDANCE_2_REF_LIMITS,
  VIDEO_REF_LIMITS_BY_PROVIDER,
  VIDEO_REF_VIDEO_DURATION_LIMITS,
  VIDEO_REF_VIDEO_FORMATS,
  VIDEO_REF_VIDEO_PICTURE_LIMITS,
  checkCharacterClipDurations,
  checkRefVideoDurations,
  isGeminiOmniProvider,
  refVideoAspectProblem,
  refVideoFormatProblem,
} from "@nodaro/shared/models"
import { characterVideoUrls, pricedReferenceVideoUrls } from "@nodaro/shared/video"
import { probeMediaDuration, probeMediaFormatAndDuration, probeVideoSource } from "../providers/video/ffmpeg-utils.js"
import { isOwnMediaUrl } from "./fetch-own-media.js"

/**
 * Reference-video ffprobe — CORE, deliberately not `ee/`.
 *
 * Callers with different edition profiles share this one probe:
 *   - the video routes' `validateRefVideoDurationPreHandler` (core), which
 *     rejects an out-of-bounds clip BEFORE any job or reservation exists. That
 *     is INPUT VALIDATION, not a credit feature: it must run in community and
 *     business too, where an over-long clip is just as certain to be rejected
 *     by the provider mid-run.
 *   - the DAG's `executeWorkerNode` (core), which runs the same gate before it
 *     reserves or dispatches an orchestrated node.
 *   - `ee/billing/seedance2-ref-video-credits.ts` and
 *     `ee/billing/minimax-h3-credits.ts`, which price the run from the same
 *     durations (cloud only).
 *
 * PROVIDER-AGNOSTIC: nothing here is seedance-specific. The caps come from
 * `VIDEO_REF_LIMITS_BY_PROVIDER` and the bounds from
 * `VIDEO_REF_VIDEO_DURATION_LIMITS`, so a provider is covered the moment it has
 * a row in those maps.
 *
 * Living here is what keeps `credit-guard-impl.ts`'s contract true — "community
 * and business builds free of any credit-system code at runtime": the
 * preHandler imports THIS module statically and never reaches into `ee/`, so no
 * billing module is loaded in an edition that has no billing. ee -> core is the
 * allowed direction, so the pricing helper simply re-exports what it needs.
 */

/**
 * The number of reference-video URLs this PROVIDER actually accepts.
 *
 * R16: `SEEDANCE_2_REF_LIMITS.videos` is 3 (the 2.0 family), but seedance-2-5
 * accepts 10 and the routes' Zod ceiling agrees (`videoRefWireCaps`: 10 videos on every model today, the
 * legacy floor no model's video cap is above).
 * Slicing with the 2.0 constant silently skipped clips 4-10 on 2.5 — they were
 * never probed, so the run was UNDER-reserved (and would also have escaped the
 * duration check). Same provider-spread `validateSeedance2AudioPreHandler`
 * uses for its audio cap.
 *
 * This is ALSO what keeps a probed/priced set equal to the SENT set for a
 * provider whose cap is below the routes' flat wire ceiling: minimax-h3 caps
 * videos at 3 (`VIDEO_REF_LIMITS_BY_PROVIDER["minimax-h3"]`), which is exactly
 * what `resolveSeedance2Inputs` forwards, while the routes' Zod accepts up to
 * `videoRefWireCaps(provider).videos` (10 for every provider today).
 */
export function refVideoCapFor(provider: string): number {
  return { ...SEEDANCE_2_REF_LIMITS, ...(VIDEO_REF_LIMITS_BY_PROVIDER[provider] ?? {}) }.videos
}

/** How many of ONE request's clips are probed at once — each probe downloads
 *  part of a clip. Per request, never process-wide: a shared queue would let
 *  one caller's slow URLs stall every other run's pre-check. */
export const PROBE_CONCURRENCY = 4
/** A measured clip is reused for this long (a quote, then its run). */
const PROBE_CACHE_TTL_MS = 15 * 60_000
const PROBE_CACHE_MAX = 1000

/** The cache lives under a fixed global key so the test setup can clear it
 *  before every test without importing this module (which would load it ahead
 *  of a test file's mocks). */
export const REF_VIDEO_PROBE_CACHE_KEY = Symbol.for("nodaro.refVideoProbeCache")
const globalSlots = globalThis as unknown as Record<symbol, Map<string, { durationSec: number; at: number }> | undefined>
const probeCache = (globalSlots[REF_VIDEO_PROBE_CACHE_KEY] ??= new Map())
/** Probes in flight, so concurrent requests for one clip share one ffprobe. */
const inFlight = new Map<string, Promise<number>>()

/** Test seam: forget every cached measurement. */
export function resetRefVideoProbeCache(): void {
  probeCache.clear()
}

/**
 * Record a clip this platform made itself at a length it chose (an audio
 * soundtrack's reference video, `lib/audio-soundtrack.ts`): the run's probes
 * read that exact length — the one its price was quoted from — instead of the
 * container's, which an audio track's last frame can stretch by a few ms.
 */
export function rememberRefVideoDuration(url: string, durationSec: number): void {
  if (!isOwnMediaUrl(url) || !Number.isFinite(durationSec) || durationSec <= 0) return
  probeCache.delete(url)
  probeCache.set(url, { durationSec, at: Date.now() })
  if (probeCache.size > PROBE_CACHE_MAX) probeCache.delete(probeCache.keys().next().value as string)
}

/**
 * One clip's length. Only a file in this platform's OWN storage is cached
 * ({@link isOwnMediaUrl}): its key names one upload or one job output, so the
 * bytes behind it do not change, while any other host could serve a different
 * clip under the same URL a minute later and be priced on the old length. Only
 * a usable length is cached: a failed probe rejects as before (the caller turns
 * it into NaN) and is tried again next time, so a blip is never remembered.
 */
async function probeDurationCached(url: string, timeoutMs?: number): Promise<number> {
  // Unbudgeted calls stay exactly as they were (ffprobe's own watchdog).
  const measure = (): Promise<number> => (timeoutMs === undefined ? probeMediaDuration(url) : probeMediaDuration(url, { timeoutMs }))
  if (!isOwnMediaUrl(url)) return measure()
  const hit = probeCache.get(url)
  if (hit && Date.now() - hit.at < PROBE_CACHE_TTL_MS) return hit.durationSec
  // A budgeted probe neither joins nor lends itself to another caller's probe
  // of the same clip: it must not wait out an unbudgeted one, nor cut one short.
  const pending = timeoutMs === undefined ? inFlight.get(url) : undefined
  if (pending) return pending
  const probe = measure()
    .then((durationSec) => {
      if (Number.isFinite(durationSec) && durationSec > 0) {
        probeCache.delete(url)
        probeCache.set(url, { durationSec, at: Date.now() })
        if (probeCache.size > PROBE_CACHE_MAX) probeCache.delete(probeCache.keys().next().value as string)
      }
      return durationSec
    })
  if (timeoutMs !== undefined) return probe
  const shared = probe.finally(() => inFlight.delete(url))
  inFlight.set(url, shared)
  return shared
}

/**
 * A time budget for one probe pass: each clip may take at most `clipTimeoutMs`
 * (its ffprobe is killed then) and the whole pass at most `totalMs` (no clip
 * starts after it, and the pass answers when it runs out). A clip not read
 * within the budget reports NaN — unusable, exactly like a failed probe.
 */
export interface RefVideoProbeBudget {
  readonly clipTimeoutMs: number
  readonly totalMs: number
}

const BUDGET_EXHAUSTED = new Error("reference-video probe budget exhausted")

/** Reject after `ms`, so a probe that outlives its budget answers as failed. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(BUDGET_EXHAUSTED), ms) })
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer))
}

/** Settle every URL's probe, at most {@link PROBE_CONCURRENCY} at a time, within `budget` when given. */
async function probeAllSettled(urls: readonly string[], budget?: RefVideoProbeBudget): Promise<PromiseSettledResult<number>[]> {
  const results: PromiseSettledResult<number>[] = new Array(urls.length)
  const deadline = budget ? Date.now() + budget.totalMs : Number.POSITIVE_INFINITY
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < urls.length) {
      const i = next++
      const left = deadline - Date.now()
      if (left <= 0) {
        results[i] = { status: "rejected", reason: BUDGET_EXHAUSTED }
        continue
      }
      try {
        const clipMs = budget ? Math.min(budget.clipTimeoutMs, left) : undefined
        const value = clipMs === undefined
          ? await probeDurationCached(urls[i]!)
          : await withTimeout(probeDurationCached(urls[i]!, clipMs), clipMs)
        results[i] = { status: "fulfilled", value }
      } catch (reason) {
        results[i] = { status: "rejected", reason }
      }
    }
  }
  const pass = Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, urls.length) }, worker))
  // The ceiling holds whatever a probe does: past it, every clip not yet read
  // answers as failed.
  if (budget) await withTimeout(pass, budget.totalMs).catch(() => undefined)
  else await pass
  return Array.from({ length: urls.length }, (_, i) => results[i] ?? { status: "rejected", reason: BUDGET_EXHAUSTED })
}

/**
 * ffprobe the connected reference videos and return the RAW per-URL durations,
 * in request order.
 *
 * Probe once, use twice: the same pass that lets the route reject an
 * out-of-bounds clip before a job exists also prices the run in cloud
 * (`seedance2RefVideoBaseCreditsFromDurations`).
 *
 * A rejected probe (or a NaN/<=0 duration) is reported VERBATIM as `NaN`, not
 * dropped: the pricing side must still charge the worst case for that clip,
 * while the duration CHECK ignores it (`checkRefVideoDurations`, @nodaro/shared).
 * Dropping it here would silently lower the reservation.
 *
 * - At most `refVideoCapFor(provider)` URLs are probed (the route's Zod cap for
 *   that provider), so we never ffprobe an unbounded list.
 * - Non-string / empty entries are ignored (they contribute nothing at all —
 *   neither a duration nor a worst case).
 */
export async function probeRefVideoDurations(args: {
  provider: string
  referenceVideoUrls: readonly unknown[]
  /** A time budget for the pass (see {@link RefVideoProbeBudget}); none = each clip's ffprobe watchdog alone. */
  budget?: RefVideoProbeBudget
}): Promise<number[]> {
  const settled = await probeAllSettled(refVideoProbeCandidates(args.provider, args.referenceVideoUrls), args.budget)
  return settled.map((r) => (r.status === "fulfilled" ? r.value : NaN))
}

/**
 * The URLs {@link probeRefVideoDurations} probes, in its order — the list its
 * result is index-aligned with. Exported so a caller holding an earlier probe
 * (the settlement, re-measuring a clip the reservation could not read) maps
 * each duration back to its clip by the very same rule.
 */
export function refVideoProbeCandidates(provider: string, referenceVideoUrls: readonly unknown[]): string[] {
  return referenceVideoUrls
    .slice(0, refVideoCapFor(provider))
    .filter((u): u is string => typeof u === "string" && u.length > 0)
}

/**
 * The reference videos a run is PRICED on, with the probe of them: the sent
 * list less — on a model that does not bill video subjects as reference video
 * (Kling 4.0 and Flash, decided 2026-11-14) — the seats that are a character's
 * clip (`pricedReferenceVideoUrls`, @nodaro/shared), and `durationsSec`
 * (index-aligned with {@link refVideoProbeCandidates} of the sent list) less
 * those seats' entries. The seats stay in the sent list, so the duration check
 * and the video cap still read them; only the price leaves them out. Every
 * lane that prices a reference-video run reads its clips through here: the
 * routes' credit guard (and so `POST /v1/quote`), the workflow reservation and
 * the completion settlement. The same values when nothing leaves the price;
 * `durationsSec` undefined when a probe of another length cannot be aligned
 * (the caller then probes the priced clips itself).
 */
export function pricedRefVideoInput<T>(args: {
  provider: string | undefined
  referenceVideoUrls: unknown
  characterReferences: unknown
  durationsSec?: readonly T[] | undefined
}): { referenceVideoUrls: unknown; durationsSec: readonly T[] | undefined } {
  const sent = Array.isArray(args.referenceVideoUrls) ? (args.referenceVideoUrls as unknown[]) : undefined
  const characters = Array.isArray(args.characterReferences) ? (args.characterReferences as unknown[]) : undefined
  const priced = pricedReferenceVideoUrls({ provider: args.provider, referenceVideoUrls: sent, characterReferences: characters })
  if (priced === sent) return { referenceVideoUrls: args.referenceVideoUrls, durationsSec: args.durationsSec }
  const clips = new Set(characterVideoUrls(characters))
  const candidates = refVideoProbeCandidates(args.provider ?? "", sent ?? [])
  const durationsSec = args.durationsSec && args.durationsSec.length === candidates.length
    ? args.durationsSec.filter((_, i) => !clips.has(candidates[i]!))
    : undefined
  return { referenceVideoUrls: priced, durationsSec }
}

/** Outcome of {@link probeAndCheckRefVideoDurations}. */
export type RefVideoDurationCheck =
  /** In bounds, or nothing to check. `durationsSec` is present only when a
   *  probe actually ran, and carries RAW outcomes (a failed probe is NaN). */
  | { ok: true; durationsSec?: number[] }
  /** Out of bounds — `message` is a finished, user-facing sentence. `code`
   *  is set only when it is not `video_too_long`: a character's clip the probe
   *  could not read (`character_video_unreadable`), or a clip whose shape the
   *  model does not take (`video_aspect_unsupported`). */
  | { ok: false; durationsSec: number[]; message: string; code?: "character_video_unreadable" | "video_aspect_unsupported" | "video_format_unsupported" }

/**
 * Probe the connected reference videos and check them against the provider's
 * declared duration bounds — the SINGLE implementation of the gate, shared by
 * every lane that can start a reference-video run:
 *
 *   - the routes' `validateRefVideoDurationPreHandler` → 400 `video_too_long`
 *     before creditGuard, `insertJob` and any reservation;
 *   - the DAG's `executeWorkerNode` → a coded throw before the reservation and
 *     the queue dispatch.
 *
 * Neither lane re-derives "which providers have a limit" or "how many clips do
 * we probe" — both live here, so a new row in
 * `VIDEO_REF_VIDEO_DURATION_LIMITS` covers single-node runs, workflow runs and
 * published-app runs at once.
 *
 * Never throws: an ffprobe rejection arrives as NaN and is IGNORED by
 * `checkRefVideoDurations`, so a probe blip can never manufacture a rejection.
 * The raw durations are returned either way so the caller can price from them
 * instead of paying for a second ffprobe pass (R15) — the pricing side charges
 * a worst case for the NaN entry, which is why they are not filtered here.
 *
 * `characterReferences`: a character's own clip (`videoUrl`, a video subject)
 * is seated among the reference videos (`seatCharacterVideos`), so it is
 * measured in this same pass; its seat is also held to the clip bound
 * (`checkCharacterClipDurations`, 3-8 s on Kling 4.0), checked first so a
 * character's clip is named as one. Unlike a reference video, a character's
 * clip the probe cannot read is REFUSED (decided 2026-11-13): it must be
 * measured within its bounds to be accepted.
 */
export async function probeAndCheckRefVideoDurations(args: {
  provider: string | undefined
  referenceVideoUrls: unknown
  characterReferences?: unknown
  /** The output seconds the run renders (`pricedOutputDurationSec`): held, with the clips, to a provider's
   *  input + output cap (`maxWithOutputSec`, Wan 3.0). Every lane that starts a run passes it. */
  outputDurationSec?: number
}): Promise<RefVideoDurationCheck> {
  const provider = args.provider ?? ""
  const urls = args.referenceVideoUrls
  if (!Array.isArray(urls) || urls.length === 0) return { ok: true }
  // Data-driven gate: a provider with no VERIFIED bound is never probed here,
  // so this adds no work — and no false rejection — to any other lane. Gemini
  // Omni has none either (a longer clip is cut), but its edit renders the
  // stretch of the clip that it edits, so the clip is measured for what reads
  // that length before the hold: the free-credit limit and the trim's own check
  // (`geminiOmniEditedSec`, `geminiOmniTrimProblem`).
  if (!VIDEO_REF_VIDEO_DURATION_LIMITS[provider] && !isGeminiOmniProvider(provider)) return { ok: true }

  const durationsSec = await probeRefVideoDurations({ provider, referenceVideoUrls: urls })
  const clips = new Set(characterVideoUrls(Array.isArray(args.characterReferences) ? args.characterReferences : undefined))
  if (clips.size > 0) {
    const candidates = refVideoProbeCandidates(provider, urls)
    const clipCheck = checkCharacterClipDurations(provider, durationsSec.filter((_, i) => clips.has(candidates[i]!)))
    if (!clipCheck.ok) {
      return { ok: false, durationsSec, message: clipCheck.message, ...(clipCheck.code === "character_video_unreadable" ? { code: clipCheck.code } : {}) }
    }
  }
  const check = checkRefVideoDurations(provider, durationsSec, args.outputDurationSec)
  if (!check.ok) return { ok: false, durationsSec, message: check.message }
  const shape = await refVideoShapeProblem(provider, urls)
  if (shape !== undefined) return { ok: false, durationsSec, message: shape, code: "video_aspect_unsupported" }
  const format = await refVideoContainerProblem(provider, urls)
  return format === undefined ? { ok: true, durationsSec } : { ok: false, durationsSec, message: format, code: "video_format_unsupported" }
}

/**
 * Why `provider` cannot take one of these reference videos for its CONTAINER
 * (`refVideoFormatProblem`, @nodaro/shared: MAGI-2 takes MP4 or MOV), as a
 * finished sentence, or undefined. Only a provider with a format rule
 * (`VIDEO_REF_VIDEO_FORMATS`) is probed, each clip it would be sent at once
 * (at most its cap). A clip whose format cannot be read is not refused.
 */
export async function refVideoContainerProblem(provider: string, referenceVideoUrls: readonly unknown[]): Promise<string | undefined> {
  if (!VIDEO_REF_VIDEO_FORMATS[provider]) return undefined
  const probes = await Promise.allSettled(refVideoProbeCandidates(provider, referenceVideoUrls).map((url) => probeMediaFormatAndDuration(url)))
  for (const probe of probes) {
    if (probe.status !== "fulfilled") continue
    if (provider === "pixverse-v7") {
      const { sizeBytes, width, height } = probe.value
      if ((sizeBytes ?? 0) > 50 * 1024 * 1024 || Math.max(width ?? 0, height ?? 0) > 1920) {
        return "Fusion reference videos must be at most 50 MB and 1920 pixels per side."
      }
    }
    const problem = refVideoFormatProblem(provider, probe.value.formatNames)
    if (problem) return problem
  }
  return undefined
}

/**
 * Why `provider` cannot take one of these reference videos for its SHAPE
 * (`refVideoAspectProblem`, @nodaro/shared: Seedance 2.5 Flash takes 1:2.5 to
 * 2.5:1), as a finished sentence, or undefined. Only a provider with a picture
 * rule (`VIDEO_REF_VIDEO_PICTURE_LIMITS`) is probed, each clip it would be sent
 * at once (at most its cap). A clip whose size cannot be read is not refused:
 * a failed probe must not refuse a run (the provider measures it).
 */
export async function refVideoShapeProblem(provider: string, referenceVideoUrls: readonly unknown[]): Promise<string | undefined> {
  if (!VIDEO_REF_VIDEO_PICTURE_LIMITS[provider]) return undefined
  const sizes = await Promise.allSettled(refVideoProbeCandidates(provider, referenceVideoUrls).map((url) => probeVideoSource(url)))
  for (const size of sizes) {
    if (size.status !== "fulfilled") continue
    const problem = refVideoAspectProblem(provider, size.value.width, size.value.height)
    if (problem) return problem
  }
  return undefined
}
