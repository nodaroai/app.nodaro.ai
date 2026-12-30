/**
 * Lip-sync per-second pricing helpers.
 *
 * A composite credit identifier names the length of the audio that drives a run
 * (e.g. `kling-avatar:42s`), so credit reservation scales with it: Kling AI
 * Avatar, Volcengine and InfiniTalk (at each resolution, `infinitalk:480p:9s`)
 * have a row for every whole second, the other bucketed models a row per
 * discrete tier (`omnihuman-1-5:60s`).
 *
 * KIE.ai Kling AI Avatar 2.0 (May 2026) raised the max input audio from 15s to
 * 5 minutes; InfiniTalk still enforces a 15s upstream cap.
 *
 * A model listed in {@link LIP_SYNC_AUDIO_RATES} is priced differently: at a
 * per-second RATE times the seconds of its audio, never by bucket.
 */

import { unitQuoteCreditId } from "./credit-estimators/unit-quote.js"
import { gracedMeasuredSec } from "./priced-clip-seconds.js"

/**
 * A lip-sync model charged at a per-second rate: the rate's one-second price
 * row times the seconds of the audio that drives it, rounded up once and marked
 * up once by the pricing chain that charges every per-unit rate.
 */
export interface LipSyncAudioRate {
  /** Strict duration bounds, no padding or grace, rounded up to 0.01 seconds. */
  readonly centiseconds?: boolean
  readonly lowResolutionRateId?: string
  readonly rateId: string
  /** The fewest seconds a run is charged. For whole-second models shorter audio is padded with silence to this length before the model sees it. */
  readonly minSeconds: number
  /** The longest audio the model takes. Longer audio is refused before anything is held. */
  readonly maxSeconds: number
}

/** OmniHuman 2.0's one-second price row. */
export const OMNIHUMAN_2_0_PER_SECOND_CREDIT_ID = "omnihuman-2-0:per-second"

/**
 * The lip-sync models charged per second of audio at a rate (decided
 * 2026-11-11 for OmniHuman 2.0). Every price of such a run, its quote and its
 * hold are the rate × {@link lipSyncBilledSeconds}.
 */
export const LIP_SYNC_AUDIO_RATES: Readonly<Record<string, LipSyncAudioRate>> = {
  "longcat-avatar-1-6": {
    rateId: "longcat-avatar-1-6:720p:per-second",
    lowResolutionRateId: "longcat-avatar-1-6:480p:per-second",
    minSeconds: 1, maxSeconds: 180, centiseconds: true,
  },
  // OmniHuman 2.0 (KIE): audio from 4 to 300 seconds; the output is as long as the audio.
  "omnihuman-2-0": { rateId: OMNIHUMAN_2_0_PER_SECOND_CREDIT_ID, minSeconds: 4, maxSeconds: 300 },
}

/** The per-second rate a lip-sync model is charged at, or undefined for every model priced another way. */
export function lipSyncAudioRateOf(provider: unknown, resolution?: unknown): LipSyncAudioRate | undefined {
  const rate = typeof provider === "string" && Object.prototype.hasOwnProperty.call(LIP_SYNC_AUDIO_RATES, provider)
    ? LIP_SYNC_AUDIO_RATES[provider]
    : undefined
  return resolution === "480p" && rate?.lowResolutionRateId ? { ...rate, rateId: rate.lowResolutionRateId } : rate
}

/**
 * The seconds a run of a per-second-rate model is charged for audio measured at
 * `measuredSec`: rounded up to a whole second or hundredth, and at least the rate's minimum.
 * THE one place this rounding happens — the route, the workflow run, the
 * estimates and the provider's own cost all read it. Pass the length of the
 * audio as it was given, never of a copy padded to the minimum (a padded clip
 * runs a hair past it and would round up a whole second more).
 */
export function lipSyncBilledSeconds(rate: LipSyncAudioRate, measuredSec: number): number {
  if (!Number.isFinite(measuredSec) || measuredSec <= 0) return rate.minSeconds
  // A decoded sample is much longer than the floating point noise at a centisecond boundary.
  if (rate.centiseconds) return Math.max(rate.minSeconds, Math.ceil(measuredSec * 100 - 1e-9) / 100)
  return Math.max(rate.minSeconds, Math.ceil(measuredSec))
}

/**
 * The seconds a run of a per-second-rate model is HELD and CHARGED for audio
 * it measured at `measuredSec`: {@link lipSyncBilledSeconds} of the length less
 * `CLIP_PRICE_GRACE_SEC` (0.05 s, decided 2026-11-14), so audio a hair past a
 * whole second (a decoder's few hundredths at a file's end) is charged the
 * second its length is quoted at. A quote reads the length exactly
 * ({@link lipSyncEstimateSeconds}).
 */
export function lipSyncHeldSeconds(rate: LipSyncAudioRate, measuredSec: number): number {
  if (!Number.isFinite(measuredSec) || measuredSec <= 0) return rate.minSeconds
  if (rate.centiseconds) return lipSyncBilledSeconds(rate, measuredSec)
  return lipSyncBilledSeconds(rate, Math.max(Number.MIN_VALUE, gracedMeasuredSec(measuredSec)))
}


/**
 * The length the editor quotes a lip-sync run on while its audio's length is
 * not known yet — the 15 seconds every model priced by its audio shows then
 * (a bucketed model's `:15s` row), marked as an estimate.
 */
export const LIP_SYNC_UNMEASURED_ESTIMATE_SECONDS = 15

/**
 * The seconds an ESTIMATE prices a per-second-rate run at: the billed seconds
 * of the audio when its length is known (at most the model's maximum, the most
 * a run can be charged), else `unknownSec` — by default the maximum, so a
 * server estimate never quotes below what the run may hold; the editor passes
 * {@link LIP_SYNC_UNMEASURED_ESTIMATE_SECONDS} and shows the figure as an estimate.
 */
export function lipSyncEstimateSeconds(rate: LipSyncAudioRate, knownSec: number | undefined, unknownSec: number = rate.maxSeconds): number {
  if (knownSec === undefined || !Number.isFinite(knownSec) || knownSec <= 0) return lipSyncBilledSeconds(rate, unknownSec)
  return lipSyncBilledSeconds(rate, Math.min(knownSec, rate.maxSeconds))
}

export const LIP_SYNC_DURATION_BUCKETS = [15, 30, 60, 120, 300] as const

export type LipSyncDurationBucket = typeof LIP_SYNC_DURATION_BUCKETS[number]

/** Round a measured audio duration up to the next supported bucket. */
export function pickLipSyncBucket(seconds: number): LipSyncDurationBucket {
  if (!Number.isFinite(seconds) || seconds <= 0) return LIP_SYNC_DURATION_BUCKETS[0]
  for (const b of LIP_SYNC_DURATION_BUCKETS) {
    if (seconds <= b) return b
  }
  return 300
}

/** The resolution an InfiniTalk run is sent and priced at: 480p when asked, 720p otherwise (its default, and the most it renders). */
export function infinitalkResolution(resolution: unknown): "480p" | "720p" {
  return resolution === "480p" ? "480p" : "720p"
}

/**
 * The credit id of an InfiniTalk resolution with no length: the price of the
 * longest audio it takes. A run is held on its audio's own second
 * (`infinitalk:480p:9s`, {@link buildLipSyncCreditId}).
 */
export function infinitalkCreditId(resolution: unknown): string {
  return `infinitalk:${infinitalkResolution(resolution)}`
}

/**
 * The bucketed models with one price row for every whole second of audio
 * (`kling-avatar:1s` … `kling-avatar:300s`): the provider bills them per second
 * and every length is priced at its own row, never rounded up to the shared
 * 15 / 30 / 60 / 120 / 300 s tiers. InfiniTalk has them at each resolution.
 */
const PER_WHOLE_SECOND_LIP_SYNC_PROVIDERS: ReadonlySet<string> = new Set([
  "kling-avatar",
  "kling-avatar-pro",
  "volcengine-lipsync",
  "infinitalk",
])

/** The lengths a bucketed lip-sync model has a price row for, ascending: {@link LIP_SYNC_DURATION_BUCKETS}, or every whole second up to its maximum. */
export function lipSyncPricedLengths(provider: string): readonly number[] {
  return PER_WHOLE_SECOND_LIP_SYNC_PROVIDERS.has(provider)
    ? Array.from({ length: getLipSyncMaxAudioSeconds(provider) }, (_, i) => i + 1)
    : LIP_SYNC_DURATION_BUCKETS
}

/** Round a measured audio duration up to the next length `provider` has a price row for ({@link lipSyncPricedLengths}). */
export function pickLipSyncPricedLength(provider: string, seconds: number): number {
  const lengths = lipSyncPricedLengths(provider)
  if (!Number.isFinite(seconds) || seconds <= 0) return lengths[0]!
  return lengths.find((length) => seconds <= length) ?? lengths[lengths.length - 1]!
}

/**
 * Upper audio-duration limit per lip-sync provider, in seconds.
 * Anything longer must be trimmed (server-side) before sending upstream.
 */
export const LIP_SYNC_MAX_AUDIO_SECONDS: Record<string, number> = {
  "kling-avatar": 300,
  "kling-avatar-pro": 300,
  "infinitalk": 15,
  // OmniHuman 1.5 — KIE hard limit is < 60s; audio is auto-trimmed to this cap.
  "omnihuman-1-5": 60,
  // HeyGen Lipsync Precision + Sync Lipsync 2 Pro — billed per output second.
  // 5-min ceiling for credit bucketing (mirrors kling-avatar). MUST be set:
  // the default fallback below is 15s, which would clamp every request to the
  // 15s bucket and silently under-charge long clips.
  "heygen-lipsync-precision": 300,
  "lipsync-2-pro": 300,
  // Sync Lipsync v3 (fal.ai) — per-second dubbing, 5-min ceiling for bucketing.
  "sync-lipsync-v3": 300,
  // Volcengine (KIE) — video-to-video dubbing, per-second, 5-min ceiling.
  "volcengine-lipsync": 300,
  // LatentSync — its output ends with its audio (or with its video, when that
  // is shorter), and its run time grows with the audio's length. 5-min ceiling: longer audio is priced at it and cut to it.
  "latentsync": 300,
  // The per-second-rate models: their own maximum (longer audio is refused; up to the 0.05 s its hold forgives past it, held at the maximum and cut to it).
  ...Object.fromEntries(Object.entries(LIP_SYNC_AUDIO_RATES).map(([provider, rate]) => [provider, rate.maxSeconds])),
}

export function getLipSyncMaxAudioSeconds(provider: string): number {
  return LIP_SYNC_MAX_AUDIO_SECONDS[provider] ?? 15
}

/**
 * The id whose price is a 15-second run of a lip-sync model priced by the
 * length of its audio — the bucket row of a bucketed model (`<provider>:15s`,
 * InfiniTalk's at `resolution`), the 15-second quote of a per-second-rate model
 * — or undefined for a model with one price. A model menu shows a per-second
 * rate from it. A model priced by its size too is read at the size it renders
 * by default (720p) when `resolution` is not given.
 */
export function lipSyncFifteenSecondCreditId(provider: string, resolution?: unknown): string | undefined {
  const rate = lipSyncAudioRateOf(provider, resolution)
  if (rate) return unitQuoteCreditId(rate.rateId, LIP_SYNC_UNMEASURED_ESTIMATE_SECONDS)
  return isPerSecondLipSyncProvider(provider) ? buildLipSyncCreditId(provider, LIP_SYNC_UNMEASURED_ESTIMATE_SECONDS, resolution) : undefined
}

/**
 * Providers whose credit cost varies with audio duration, priced by a row per
 * length (`<provider>:<length>s`). A model charged at a per-second rate
 * ({@link LIP_SYNC_AUDIO_RATES}) is never listed here: every caller that
 * branches on this set would bucket it.
 */
const PER_SECOND_LIP_SYNC_PROVIDERS = new Set([
  "kling-avatar",
  "kling-avatar-pro",
  // InfiniTalk — one row per second at each resolution (15s cap).
  "infinitalk",
  // OmniHuman 1.5 — /sec, bucketed by audio length (60s cap).
  "omnihuman-1-5",
  "heygen-lipsync-precision",
  "lipsync-2-pro",
  // Sync Lipsync v3 (fal.ai) — billed per output second (/min).
  "sync-lipsync-v3",
  // Volcengine (KIE) — video-to-video dubbing, one row per second.
  "volcengine-lipsync",
  // LatentSync — held by the bucket of its audio's length and charged what the
  // run used (LIP_SYNC_CHARGED_AT_RUN_COST below).
  "latentsync",
])

export function isPerSecondLipSyncProvider(provider: string): boolean {
  return PER_SECOND_LIP_SYNC_PROVIDERS.has(provider)
}

/**
 * Bucketed lip-sync models whose bucket row is a HOLD, not the charge (decided
 * 2026-11-18): the run is charged what it used once it ends, and the rest of
 * the hold is released. The hold is the most it is charged (decided
 * 2026-11-22): it is the price shown before the run, so a run that cost more
 * is charged the hold. The work such a model does grows with its audio's
 * length AND with settings the bucket cannot see (LatentSync's inference
 * steps, the size of its video), so one fixed row per bucket would be wrong
 * for most runs. Every other bucketed model is charged its bucket row as it is.
 *
 * A member MUST be a bucketed model (`isPerSecondLipSyncProvider`): the hold is
 * its bucket row. `lip-sync-pricing.test.ts` holds that.
 */
export const LIP_SYNC_CHARGED_AT_RUN_COST: ReadonlySet<string> = new Set(["latentsync"])

/** Is this lip-sync model charged what its run used, with its bucket row as the hold? */
export function isLipSyncChargedAtRunCost(provider: unknown): boolean {
  return typeof provider === "string" && LIP_SYNC_CHARGED_AT_RUN_COST.has(provider)
}

/**
 * Build the credit identifier for a lip-sync request.
 *
 * For a bucketed model, returns `<provider>:<length>s`: the bucket of the
 * audio, or its own whole second on a model priced for every second
 * ({@link pickLipSyncPricedLength}). InfiniTalk's id names the size it renders
 * too (`infinitalk:<480p|720p>:<length>s`, from `resolution`); no other model
 * reads `resolution` here. For other providers, returns the bare provider name (caller appends
 * any extra dimensions like resolution).
 *
 * If `audioDurationSec` is missing, defaults to the provider's max cap so
 * credit reservation covers the worst case and any overage is refunded
 * after the worker reconciles the actual KIE cost.
 */
export function buildLipSyncCreditId(
  provider: string,
  audioDurationSec: number | undefined,
  resolution?: unknown,
): string {
  if (!isPerSecondLipSyncProvider(provider)) return provider
  const cap = getLipSyncMaxAudioSeconds(provider)
  const requested = audioDurationSec === undefined || audioDurationSec <= 0
    ? cap
    : Math.min(audioDurationSec, cap)
  const priced = provider === "infinitalk" ? infinitalkCreditId(resolution) : provider
  return `${priced}:${pickLipSyncPricedLength(provider, requested)}s`
}
