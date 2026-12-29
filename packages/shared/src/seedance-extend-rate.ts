/**
 * The price rows of the Extend Video providers priced by the seconds they
 * send (Seedance 2.5 Extend, Seedance 2.5 Flash Extend) — part of the public
 * credit-id contract:
 * the rows a run is charged a multiple of, and so the ids a client names to
 * ask what a run costs (`tailExtendCreditId`, `credit-identifiers.ts`).
 *
 * Such a run sends the source's last
 * {@link SEEDANCE_EXTEND_CONTEXT_MAX_SEC} seconds (all of a shorter source)
 * and is charged per second sent and added. A per-second price is not a
 * whole credit, so each resolution's row is the price of several seconds
 * ({@link seedanceExtendRateSeconds}: two on every provider but Seedance 2.6
 * Flash Extend, priced per exact second on rows of 2,000), and a run is that
 * row × (seconds sent + seconds added) ÷ those seconds, rounded up once.
 *
 * The seconds rule lives here too (decided 2026-11-13), so a client prices a
 * run on a known source by the same rule the server charges it by
 * (`seedanceExtendSourceCreditId`, credit-identifiers.ts): how many seconds of
 * the source are sent ({@link seedanceExtendSentSec}, a picture's length read
 * by the container-overhang rule), how many are added
 * ({@link seedanceExtendAddedSec}) and the units of a rate row they make
 * ({@link seedanceExtendUnits}). `@nodaro/render-rules`
 * (`seedance-extend-pricing.ts`) and the backend read them from here.
 */
import { MODEL_CATALOG } from "./model-catalog.js"
import {
  pricedOutputDurationSec,
  refVideoMinBilledSec,
  SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC,
  VIDEO_REF_VIDEO_DURATION_LIMITS,
  type TailExtendProvider,
} from "./model-constants.js"
import { CONTAINER_OVERHANG_SEC } from "./video-duration.js"

/**
 * The Extend Video providers priced by the seconds they send, each on its own
 * rows (decided 2026-11-16: Seedance 2.5 Flash Extend beside Seedance 2.5
 * Extend; 2026-12-10: HappyWan Extend and HappyWan Prime Extend; 2026-12-20:
 * Muse Video 2.0 Extend; 2026-12-21: Seedance 2.6 Flash Extend, served only by
 * a route; Muse's seconds sent charged as
 * {@link MUSE_EXTEND_BILLS_SOURCE_SECONDS} says). The window
 * ({@link SEEDANCE_EXTEND_CONTEXT_MAX_SEC}), the two seconds a row prices and
 * the seconds rule are the same for all of them; the rows are each provider's
 * own, one per resolution its catalog entry offers.
 */
export const SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS = [
  "seedance-2-5-extend",
  "seedance-2-5-flash-extend",
  "seedance-2-6-flash-extend",
  "happywan-extend",
  "happywan-prime-extend",
  "muse-video-2-extend",
] as const satisfies readonly TailExtendProvider[]

/** An Extend Video provider priced by the seconds it sends. */
export type SentPricedSeedanceExtendProvider = typeof SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS[number]

/**
 * The first provider priced by the seconds it sends, Seedance 2.5 Extend: what
 * the helpers below price when a caller names no provider (their signatures
 * before Seedance 2.5 Flash Extend joined).
 */
export const SEEDANCE_EXTEND_SENT_PRICED_PROVIDER = "seedance-2-5-extend" satisfies SentPricedSeedanceExtendProvider

/** The most of the source's end a run sends as `@video_1`, in seconds. */
export const SEEDANCE_EXTEND_CONTEXT_MAX_SEC = 10

/** The seconds one rate row prices, on every provider but those {@link SEEDANCE_EXTEND_RATE_SECONDS_BY_PROVIDER} names. */
export const SEEDANCE_EXTEND_RATE_SECONDS = 2

/**
 * The seconds one rate row prices, where a provider's differ from
 * {@link SEEDANCE_EXTEND_RATE_SECONDS}: Seedance 2.6 Flash Extend is charged
 * per exact second at Seedance 2.6 Flash's rate (decided 2026-12-21, lowered
 * 2026-12-27: 20.68 credits a second at 720p, 41.545 at 1080p, neither a
 * whole number of credits), so its row is the price of 2,000 seconds, a
 * whole number at both sizes (41,360 / 83,090), and a run is that row × its
 * seconds ÷ 2,000, rounded up once: the exact rate, never the next
 * two-second step.
 */
export const SEEDANCE_EXTEND_RATE_SECONDS_BY_PROVIDER: Readonly<Partial<Record<SentPricedSeedanceExtendProvider, number>>> = {
  "seedance-2-6-flash-extend": 2000,
}

/** The seconds one of `provider`'s rate rows prices ({@link SEEDANCE_EXTEND_RATE_SECONDS_BY_PROVIDER}, else two). */
export function seedanceExtendRateSeconds(provider: SentPricedSeedanceExtendProvider): number {
  return SEEDANCE_EXTEND_RATE_SECONDS_BY_PROVIDER[provider] ?? SEEDANCE_EXTEND_RATE_SECONDS
}

/**
 * Whether a Muse Video 2.0 Extend run is held for the source seconds it sends
 * as the model's previous video, like a second added (decided 2026-12-20): its
 * answer can be the clip it was sent followed by the new seconds, or the new
 * seconds alone, so a run holds its seconds sent and added (the most it can
 * cost), every quote names that hold, and the run is charged for the seconds
 * its answer holds, never above it. Set false, a second sent would count for
 * nothing ({@link SEEDANCE_EXTEND_SENT_SECOND_WEIGHT}) on the same rows; the
 * editor's estimate reads the source's length for every provider whose weight
 * is above 0 (`seedanceExtendSentSecondWeight`).
 */
export const MUSE_EXTEND_BILLS_SOURCE_SECONDS = true

/**
 * What one second SENT counts as, in seconds added, per provider: the
 * provider bills the clip it is sent at this share of the rate it bills the
 * seconds it makes. 1 for every provider but HappyWan Prime, whose reference
 * video is billed at 0.6 of its output rate at every resolution (decided
 * 2026-12-10, the provider's own ratio). Muse Video 2.0's follows
 * {@link MUSE_EXTEND_BILLS_SOURCE_SECONDS} (1, charged). A row is
 * still the price of two seconds ADDED; a run is the row × (sent × weight +
 * added) ÷ 2, so the one row of each resolution prices both, and an edit to
 * it moves both together.
 */
export const SEEDANCE_EXTEND_SENT_SECOND_WEIGHT: Readonly<Record<SentPricedSeedanceExtendProvider, number>> = {
  "seedance-2-5-extend": 1,
  "seedance-2-5-flash-extend": 1,
  "seedance-2-6-flash-extend": 1,
  "happywan-extend": 1,
  "happywan-prime-extend": 0.6,
  "muse-video-2-extend": MUSE_EXTEND_BILLS_SOURCE_SECONDS ? 1 : 0,
}

/**
 * A provider's weight at a resolution where it differs from
 * {@link SEEDANCE_EXTEND_SENT_SECOND_WEIGHT}: HappyWan Prime at 4K bills a
 * second sent at a slightly larger share of a second added (decided
 * 2026-12-19, the provider's own ratio, 0.6078…), held at 0.608 so a second
 * sent is never charged below it.
 */
export const SEEDANCE_EXTEND_SENT_SECOND_WEIGHT_AT: Readonly<Partial<Record<SentPricedSeedanceExtendProvider, Readonly<Record<string, number>>>>> = {
  "happywan-prime-extend": { "4k": 0.608 },
}

/**
 * What one second sent counts as, in seconds added, on `provider` at
 * `resolution` (the size the run renders, catalog spelling): its weight at
 * that size ({@link SEEDANCE_EXTEND_SENT_SECOND_WEIGHT_AT}), else its own
 * ({@link SEEDANCE_EXTEND_SENT_SECOND_WEIGHT}).
 */
export function seedanceExtendSentSecondWeight(provider: SentPricedSeedanceExtendProvider, resolution?: string): number {
  const at = resolution === undefined ? undefined : SEEDANCE_EXTEND_SENT_SECOND_WEIGHT_AT[provider]?.[resolution]
  return at ?? SEEDANCE_EXTEND_SENT_SECOND_WEIGHT[provider]
}

/** A provider's rate row at `resolution`: `<provider>:<resolution>:per-<seconds>s` (`per-2s`; Seedance 2.6 Flash Extend's `per-2000s`). */
function rateRowId(provider: SentPricedSeedanceExtendProvider, resolution: string): string {
  return `${provider}:${resolution}:per-${seedanceExtendRateSeconds(provider)}s`
}

/**
 * Each sent-priced provider's rate rows, by resolution: one per resolution its
 * catalog entry offers (Seedance 2.5 Extend 480p / 720p / 1080p / 4K; Seedance 2.5
 * Flash Extend 480p / 720p), each the price of the provider's
 * {@link seedanceExtendRateSeconds} seconds. Read from the catalog, so a
 * provider's rows and the resolutions it renders cannot differ.
 */
export const SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER: Readonly<Record<SentPricedSeedanceExtendProvider, Readonly<Record<string, string>>>> =
  Object.fromEntries(
    SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS.map((provider) => [
      provider,
      Object.fromEntries((MODEL_CATALOG[provider]?.resolutions ?? []).map((resolution) => [resolution, rateRowId(provider, resolution)])),
    ]),
  ) as Record<SentPricedSeedanceExtendProvider, Record<string, string>>

/** Seedance 2.5 Extend's rate row of each resolution: the price of {@link SEEDANCE_EXTEND_RATE_SECONDS} seconds. */
export const SEEDANCE_EXTEND_RATE_CREDIT_IDS: Readonly<Record<"480p" | "720p" | "1080p" | "4k", string>> = {
  "480p": "seedance-2-5-extend:480p:per-2s",
  "720p": "seedance-2-5-extend:720p:per-2s",
  "1080p": "seedance-2-5-extend:1080p:per-2s",
  "4k": "seedance-2-5-extend:4k:per-2s",
}

/** Is `provider` an Extend Video provider priced by the seconds it sends? A retired id answers false: pass it through `canonicalVideoProvider` first. */
export function isSeedanceExtendPricedBySecondsSent(provider: unknown): provider is SentPricedSeedanceExtendProvider {
  return typeof provider === "string" && (SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS as readonly string[]).includes(provider)
}

/** Is `id` one of the rate rows (of any sent-priced provider)? */
export function isSeedanceExtendRateCreditId(id: unknown): boolean {
  return typeof id === "string" && Object.values(SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER).some((rows) => Object.values(rows).includes(id))
}

/**
 * The seconds a tail-recipe extend run (Seedance 2.5 / 2.0, Kling 4) adds for a requested `duration`: the
 * seconds its price counts (`pricedOutputDurationSec`, the provider's catalog
 * default when unset or unreadable), held in the provider's catalog window.
 * The one reading of the length: the route queues it, the worker generates
 * it, and every price and quote counts it.
 */
export function seedanceExtendAddedSec(provider: TailExtendProvider, duration: unknown): number {
  const requested = typeof duration === "number" || typeof duration === "string" ? duration : undefined
  const offered = MODEL_CATALOG[provider]?.durations ?? []
  const min = offered.length > 0 ? Math.min(...offered) : 1
  const max = offered.length > 0 ? Math.max(...offered) : Number.POSITIVE_INFINITY
  return Math.min(max, Math.max(min, Math.round(pricedOutputDurationSec(provider, requested))))
}

/**
 * The shortest source a Muse Video 2.0 Extend run continues, in seconds
 * (decided 2026-12-20; the model states none): two, as HappyWan's, so the
 * clip it sends is long enough to tell the new seconds from the clip sent
 * before them in what comes back.
 */
export const MUSE_EXTEND_MIN_SOURCE_SEC = 2

/**
 * The shortest source (its picture) each sent-priced provider continues, in
 * seconds: the shortest reference video its model takes. Seedance 2.5 Extend:
 * 1.8 s, measured on the 2.0 family (`SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC`; a
 * nominal 2 s clip that probes a frame short still runs). Seedance 2.5 Flash
 * Extend: Flash's documented 2 s (`VIDEO_REF_VIDEO_DURATION_LIMITS`, decided
 * 2026-11-16). The route and a quote refuse a shorter source, and the worker
 * again before it generates.
 */
export const SEEDANCE_EXTEND_MIN_SOURCE_SEC: Readonly<Record<SentPricedSeedanceExtendProvider, number>> = {
  "seedance-2-5-extend": SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC,
  "seedance-2-5-flash-extend": VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-5-flash"]!.minSec,
  // Seedance 2.6 Flash's shortest reference video, 2 s.
  "seedance-2-6-flash-extend": VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-6-flash"]!.minSec,
  // HappyWan's shortest reference video, 2 s (its schema).
  "happywan-extend": VIDEO_REF_VIDEO_DURATION_LIMITS["happywan"]!.minSec,
  "happywan-prime-extend": VIDEO_REF_VIDEO_DURATION_LIMITS["happywan-prime"]!.minSec,
  // Muse Video 2.0's previous video has no stated shortest length: two seconds
  // (decided 2026-12-20), so a source with almost nothing to continue is
  // refused before anything is held.
  "muse-video-2-extend": MUSE_EXTEND_MIN_SOURCE_SEC,
}

/** A length the source gives, when it is one: finite and above 0. */
function knownSec(sec: number | null | undefined): number | undefined {
  return typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? sec : undefined
}

/**
 * A picture's measured length as the seconds it is charged as — the
 * platform's container-overhang rule: at most `CONTAINER_OVERHANG_SEC` (a
 * quarter second) past a whole second is that whole second (8.04 s is 8 s,
 * 8.25 s is 8 s); anything else is exactly as measured (8.3 s is 8.3 s).
 * Under a second there is no whole second to read it as.
 */
export function seedanceExtendSourceSec(pictureSec: number): number {
  const whole = Math.floor(pictureSec)
  return whole >= 1 && pictureSec - whole <= CONTAINER_OVERHANG_SEC ? whole : pictureSec
}

/**
 * The seconds of the source a run is charged for sending: its last
 * {@link SEEDANCE_EXTEND_CONTEXT_MAX_SEC}, or all of a shorter source, its
 * picture's length read by the container-overhang rule
 * ({@link seedanceExtendSourceSec}). A source whose length is not known (a
 * quote before the upstream video exists, or a length that is not a positive
 * finite number) counts the whole window: the most a run sends.
 */
export function seedanceExtendSentSec(sourcePictureSec: number | null | undefined): number {
  const known = knownSec(sourcePictureSec)
  return known === undefined ? SEEDANCE_EXTEND_CONTEXT_MAX_SEC : Math.min(SEEDANCE_EXTEND_CONTEXT_MAX_SEC, seedanceExtendSourceSec(known))
}

/**
 * The seconds of the source a run sends, exactly as measured: its last
 * {@link SEEDANCE_EXTEND_CONTEXT_MAX_SEC}, or all of a shorter source, with
 * no rounding (8.04 s is 8.04 s). A source whose length is not known counts
 * the whole window. What a whole-run id that names its seconds carries
 * (`seedanceExtendRunCreditId`, credit-identifiers.ts): the server reads the
 * seconds a run is charged for from it by its own rule
 * ({@link seedanceExtendSentSec} gives the same answer from this number as
 * from the source's whole length).
 */
export function seedanceExtendMeasuredSentSec(sourcePictureSec: number | null | undefined): number {
  const known = knownSec(sourcePictureSec)
  return known === undefined ? SEEDANCE_EXTEND_CONTEXT_MAX_SEC : Math.min(SEEDANCE_EXTEND_CONTEXT_MAX_SEC, known)
}

/**
 * Whether a sent-priced extend on `provider` refuses a source of this measured
 * picture length: a known length (positive, finite) under the shortest source
 * the provider takes ({@link SEEDANCE_EXTEND_MIN_SOURCE_SEC}: 1.8 s, 2 s on
 * Seedance 2.5 Flash Extend), compared as measured, as the route refuses it
 * before anything is reserved and the worker before it generates. A length
 * that is not known is never refused here (the run measures the source itself).
 */
export function seedanceExtendSourceRefused(provider: SentPricedSeedanceExtendProvider, sourcePictureSec: number | null | undefined): boolean {
  const known = knownSec(sourcePictureSec)
  return known !== undefined && known < SEEDANCE_EXTEND_MIN_SOURCE_SEC[provider]
}

/** Seedance 2.5 Extend's {@link seedanceExtendSourceRefused} (its 1.8 s floor). */
export function seedanceExtendRefusesSource(sourcePictureSec: number | null | undefined): boolean {
  return seedanceExtendSourceRefused(SEEDANCE_EXTEND_SENT_PRICED_PROVIDER, sourcePictureSec)
}

/** A weighted run's units are held to a millionth ({@link seedanceExtendUnits}). */
const WEIGHTED_UNITS_PRECISION = 1_000_000

/**
 * The units of a rate row a run that sends `sentSec` and adds `addedSec` is
 * charged: (sent × the provider's weight at the run's `resolution`,
 * {@link seedanceExtendSentSecondWeight}, + added) ÷ the seconds its row
 * prices ({@link seedanceExtendRateSeconds}: 2, Seedance 2.6 Flash Extend's
 * 2,000), the seconds never below the provider's billed floor on the seconds
 * added (`refVideoMinBilledSec`: Seedance 2.6 Flash Extend's 5/3). `provider`:
 * Seedance 2.5 Extend (weight 1) when none is named.
 */
export function seedanceExtendUnits(
  sentSec: number,
  addedSec: number,
  provider: SentPricedSeedanceExtendProvider = SEEDANCE_EXTEND_SENT_PRICED_PROVIDER,
  /** The size the run renders, catalog spelling (`tailExtendResolution`). */
  resolution?: string,
): number {
  const weight = seedanceExtendSentSecondWeight(provider, resolution)
  const billedSec = Math.max(sentSec * weight + addedSec, refVideoMinBilledSec(provider, addedSec))
  const units = billedSec / seedanceExtendRateSeconds(provider)
  // A fractional weight (Prime's 0.6, or 0.608 at 4K) leaves binary noise (4.9799…): held to
  // a millionth so the run's id and its price stay clean. Weight 1 is exact
  // as it always was, so Seedance's units are untouched; weight 0 (Muse's,
  // were its seconds sent not charged) leaves the seconds added alone, halved,
  // which the millionth keeps exact.
  return weight === 1 ? units : Math.round(units * WEIGHTED_UNITS_PRECISION) / WEIGHTED_UNITS_PRECISION
}
