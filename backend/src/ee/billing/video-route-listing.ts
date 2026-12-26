/**
 * The LISTING side of the routed price (video-route-pricing.ts has the run
 * side): which platform price ids a route can price, the one USD → credits
 * rule, and a routed model's listed base price. A leaf — it imports nothing
 * from the credits module, so the price table (credits.ts) can read it
 * without an import cycle.
 */
import { usdToCredits } from "@nodaro/shared/credits"
import { ROUTED_PRICE_HEADS, routeTakesResolution } from "@nodaro/render-rules"
import { pricedAsId } from "../../lib/retired-price-id.js"
import { priceFactorKey, priceFactorOf, videoRouteChoiceFor, type VideoRoutePolicy, type VideoRoutePriceFactors, type VideoRoutePriceKind } from "../../lib/video-route-policy.js"
import type { RouteView } from "../../lib/video-route-decision.js"
import type { ExtendRunQuote } from "../../lib/unit-quote-rates.js"

/** A routed price is rounded up to a whole multiple of this many base credits (the default video rows' step). */
export const ROUTE_PRICE_ROUND_TO = 10

/**
 * THE one USD → base credits rule of the routed price, used for a listing, a
 * hold and a settlement alike: the cost at the credit's value
 * (`usdToCredits`, `CREDIT_BASE_USD`), rounded up to the next
 * {@link ROUTE_PRICE_ROUND_TO} — the rounding the platform's per-second video
 * rows use. 0 for a zero cost. Throws on a negative or non-finite cost.
 */
export function routeUsdToBaseCredits(usd: number): number {
  const credits = usdToCredits(usd)
  return Math.ceil(credits / ROUTE_PRICE_ROUND_TO) * ROUTE_PRICE_ROUND_TO
}

/**
 * The LISTED base price of `priceId` on the route: its listed USD cost times
 * the correction factor, through {@link routeUsdToBaseCredits}; undefined when
 * the route lists no price for it.
 */
export function routedListedBase(
  pricesUsd: Readonly<Record<string, number>> | null,
  priceId: string,
  factor: number,
): number | undefined {
  const usd = pricesUsd?.[pricedAsId(priceId)]
  if (usd === undefined) return undefined
  return routeUsdToBaseCredits(usd * Math.max(1, factor))
}

// ── Listings ──

/**
 * The platform price ids a route can price, by the id's leading segment: the
 * model the id belongs to and the kind of run it prices — the shared list of
 * routable models' price heads (`@nodaro/render-rules` `ROUTED_PRICE_HEADS`).
 * Guarded by `__tests__/video-route-pricing.test.ts`: every routable model's
 * id in `STATIC_CREDIT_COSTS` must parse here, and an id of another shape must not.
 */
const ROUTED_PRICE_PREFIXES: Readonly<Record<string, { readonly model: string; readonly kind: VideoRoutePriceKind }>> = ROUTED_PRICE_HEADS

/** The segments an id may carry after its head; any other segment makes it no routed id. */
// 768p: MiniMax H3's smaller size (its 2K rows name no size).
const RESOLUTION_SEGMENT = /^(360p|480p|720p|768p|1080p|2k|4k)(-ref)?$/
const SECONDS_SEGMENT = /^(\d{1,2})s(-ref)?$/
// `per-2s`, and Seedance 2.6 Flash Extend's `per-2000s` (a row of 2,000 seconds, decided 2026-12-21).
const PER_SECONDS_SEGMENT = /^per-(\d{1,4})s$/

export interface RoutedPriceId {
  readonly model: string
  readonly kind: VideoRoutePriceKind
  readonly resolution: string | undefined
  readonly hasRefVideo: boolean
  /** The output seconds the id prices (`:8s:`), when it names them. */
  readonly seconds?: number
}

/** What a platform price id prices, when a route can price it; undefined for every other id. */
export function routedPriceIdOf(priceId: string): RoutedPriceId | undefined {
  const id = pricedAsId(priceId)
  const segments = id.split(":")
  const head = ROUTED_PRICE_PREFIXES[segments[0]!]
  if (!head) return undefined
  let resolution: string | undefined
  let hasRefVideo = false
  let seconds: number | undefined
  for (const seg of segments.slice(1)) {
    const res = RESOLUTION_SEGMENT.exec(seg)
    const sec = SECONDS_SEGMENT.exec(seg)
    if (res && resolution === undefined) {
      resolution = res[1]
      if (res[2]) hasRefVideo = true
    } else if (sec && seconds === undefined) {
      seconds = Number(sec[1])
      if (sec[2]) hasRefVideo = true
    } else if (!PER_SECONDS_SEGMENT.test(seg)) {
      return undefined
    }
  }
  // A size the route does not render the model at (HappyWan Prime's 4K, decided
  // 2026-12-19): the run is the default provider's, at its own price.
  if (!routeTakesResolution(head.model, resolution)) return undefined
  return { model: head.model, kind: head.kind, resolution, hasRefVideo, ...(seconds !== undefined ? { seconds } : {}) }
}

/** The model a platform price id prices, when a route can price it (for `currentRouteView`). */
export function modelOfPriceId(priceId: string): string | undefined {
  return routedPriceIdOf(priceId)?.model
}

/**
 * The service an Extend Video run of its own is decided under: its job type
 * (`videoRouteServiceOf`). Every price of an `extend` id is decided under it,
 * as that id's runs are.
 */
export const EXTEND_VIDEO_ROUTE_SERVICE = "extend-video"

/**
 * The key of the correction factor a routed run of `parsed` is held under
 * (`priceFactorKey`) — ONE reading for the hold and for a listing.
 *   - A hold (admission, the platform-price hold) passes what its request
 *     `sent`: the key is read from the request alone, its resolution and
 *     whether it carries a reference video, for every id.
 *   - A listing has only the id. An Extend Video run always sends its
 *     source's last seconds as a reference clip, so an `extend` id is keyed
 *     as a run with a reference video whatever the id spells: the key its
 *     runs' holds read.
 */
export function routedFactorKey(parsed: RoutedPriceId, sent?: { readonly resolution?: string; readonly hasRefVideo: boolean }): string {
  return priceFactorKey({
    ...parsed,
    resolution: sent?.resolution ?? parsed.resolution,
    hasRefVideo: sent ? sent.hasRefVideo : parsed.kind === "extend" || parsed.hasRefVideo,
  })
}

/** What the listing side needs to price a routed id. */
export interface RoutedListing {
  readonly policy: VideoRoutePolicy | null | undefined
  readonly view: RouteView | null
  /** USD per listed platform price id. */
  readonly pricesUsd: Readonly<Record<string, number>> | null
  readonly factors: VideoRoutePriceFactors | null | undefined
  /**
   * Whether the route says it does not take a model exclusively (lib/route-choices.ts):
   * an id of such a model the route lists no price for is listed at the default price,
   * as the request it prices runs on the default provider. Absent: refused, as before.
   */
  readonly fallsBackToDefault?: (model: string) => boolean
  /**
   * The route's own quote of an extend run named by its seconds
   * ({@link RoutedExtendRunQuote}), where this process can ask the route.
   * Absent (no route loaded here): the listed row prices the run's units.
   */
  readonly extendRun?: RoutedExtendRunQuote
}

/**
 * What an extend run that sends and adds these seconds is held at, decided as
 * its admission decides it (video-route-admission.ts `routedExtendRunBase`):
 * the route's quote in base credits, `default` where the run stays on the
 * default provider, `refused` where the selected route cannot take or quote
 * it, null for a rate no route prices.
 */
export type RoutedExtendRunQuote = (run: ExtendRunQuote) => { kind: "route"; base: number } | { kind: "default" } | { kind: "refused" } | null

/**
 * How a whole-run id is read and its units priced: the price lookups' own
 * readers (lib/unit-quote-rates.ts), HANDED IN by the price table that asks
 * (ee/billing/credits.ts `WHOLE_RUN_READER`). This module imports no price
 * module: those import the price table, which imports this one.
 */
export interface WholeRunReader {
  /** The (rate, units) of a whole-run id the server prices (`parseRateQuoteCreditId`). */
  rate(id: string): { readonly rateId: string; readonly units: number } | undefined
  /** The extend run an id that names its seconds prices (`pricedExtendRunQuote`). */
  extendRun(id: string): ExtendRunQuote | undefined
  /** The base of `units` of a rate whose row is `unitBase`, rounded up once (`quoteBaseCredits`). */
  base(unitBase: number, units: number): number
}

/**
 * A whole run of a rate a route can price, as a listing id names it: N units
 * of the rate (`<rateId>:<N>u`), or an extend run named by its seconds
 * (`<provider>:<resolution>:sent-<S>s:added-<A>s`, `:silent` after it for a
 * run with its sound off; then with `run`).
 * Undefined for every other id, and for a rate no route can price.
 */
export function routedWholeRunOf(reader: WholeRunReader, priceId: string): { readonly rateId: string; readonly units: number; readonly run?: ExtendRunQuote } | undefined {
  const id = pricedAsId(priceId)
  const rate = reader.rate(id)
  if (!rate || !routedPriceIdOf(rate.rateId)) return undefined
  const run = reader.extendRun(id)
  return { rateId: rate.rateId, units: rate.units, ...(run ? { run } : {}) }
}

/** Whether a listing id is one a route can price: a routed price id, or a whole run of one ({@link routedWholeRunOf}). */
export function isRoutedListingId(reader: WholeRunReader, priceId: string): boolean {
  return routedPriceIdOf(priceId) !== undefined || routedWholeRunOf(reader, priceId) !== undefined
}

/**
 * The LISTED base of `priceId` when its model is on the alternate route at
 * MODEL level, and this environment's route can take it: `{ routed: true, base }`,
 * base undefined when the route lists no price for the id — then the id is
 * refused (`RouteCannotTakeRequestError` in the estimate paths, with
 * {@link routedListingRefusal}'s reason), never the default price and never a
 * node-type row. `{ routed: false }` for every other id,
 * and whenever the policy keeps the model on the default route.
 *
 * A whole run of a routed rate ({@link routedWholeRunOf}) is priced from the
 * same row its plain id answers with (decided 2026-12-25): an extend run named
 * by its seconds at the route's own quote of it, N units of the rate at the
 * row × the units (a ceiling on the hold).
 *
 * A listing knows no service: the model lists, `GET /v1/credits/model-cost(s)`
 * and "from" prices cannot honour a per-service override and show the
 * model-level route. Where the service is known (a node's estimate, a quote)
 * the request is priced by the route's own decision for it. The one id that
 * names its service is an `extend` rate ({@link serviceOfRate}): its row and
 * every whole run of it are decided under the Extend Video service.
 *
 * `reader`: the price table's whole-run readers ({@link WholeRunReader});
 * null reads every id as a row of its own.
 */
export function routedListedPrice(listing: RoutedListing | undefined, priceId: string, reader: WholeRunReader | null): { routed: false } | { routed: true; base: number | undefined } {
  if (!listing) return { routed: false }
  const whole = reader ? routedWholeRunOf(reader, priceId) : undefined
  // A row of its own: an `extend` rate's row is decided as its runs are, the
  // row a whole run of it multiplies (decided 2026-12-25).
  if (!reader || !whole) return routedRowPrice(listing, priceId, serviceOfRate(priceId))
  // An extend run named by its seconds, where the route can be asked: its own
  // quote of that request, decided as the run's admission decides it.
  const exact = whole.run && listing.extendRun ? listing.extendRun(whole.run) : undefined
  if (exact) return exact.kind === "route" ? { routed: true, base: exact.base } : exact.kind === "default" ? { routed: false } : { routed: true, base: undefined }
  // Units alone do not name the request the route quotes: the rate's listed
  // row × the units, rounded up once as a run on the default provider is. The
  // route lists that row as no less per unit than any run it takes, so this
  // is a ceiling on the run's hold, never the hold itself.
  const row = routedRowPrice(listing, whole.rateId, serviceOfRate(whole.rateId))
  if (!row.routed) return row
  return { routed: true, base: row.base === undefined ? undefined : reader.base(row.base, whole.units) }
}

/**
 * The service a price of `rateId` (its row, or a whole run of it) is decided
 * under: an `extend` rate's runs are Extend Video runs, so the service's own
 * choice decides its prices as it decides the run's hold (kept on the default provider: the
 * default price, as before any model was routed). Undefined: the model's choice.
 */
function serviceOfRate(rateId: string): string | undefined {
  return routedPriceIdOf(rateId)?.kind === "extend" ? EXTEND_VIDEO_ROUTE_SERVICE : undefined
}

/** {@link routedListedPrice} of a price id that is a row of its own (never a whole run of one). */
function routedRowPrice(listing: RoutedListing, priceId: string, service?: string): { routed: false } | { routed: true; base: number | undefined } {
  const parsed = routedPriceIdOf(priceId)
  if (!parsed) return { routed: false }
  // A listing prices the model's generation: it knows no service and no reference task type.
  // (An extend rate names its service, for its row and a whole run of it: decided as the run is.)
  if (videoRouteChoiceFor(listing.policy, parsed.model, service, undefined) !== "alternate") return { routed: false }
  const view = listing.view
  if (!view || !view.v2 || !view.capable(parsed.model)) return { routed: true, base: undefined }
  // The factor of the key the id's runs are held under ({@link routedFactorKey}).
  const factor = priceFactorOf(listing.factors, routedFactorKey(parsed))
  const base = routedListedBase(listing.pricesUsd, priceId, factor)
  // An id a route that falls back to the default provider lists no price for: the default price lists it.
  if (base === undefined && listing.fallsBackToDefault?.(parsed.model) === true) return { routed: false }
  return { routed: true, base }
}

/**
 * Why a routed model's id has no listed price (lib/video-route-refusal.ts):
 * `unavailable` when the route here cannot take the model at all, else
 * `other` — an id is not a request (an estimate that has not measured a clip
 * prices a stand-in id), so no narrower reason is read from it. Undefined for
 * an id that is listed, or not routed.
 */
export function routedListingRefusal(listing: RoutedListing | undefined, priceId: string, reader: WholeRunReader | null): "unavailable" | "other" | undefined {
  const listed = routedListedPrice(listing, priceId, reader)
  if (!listed.routed || listed.base !== undefined) return undefined
  const view = listing?.view
  // (A whole run is refused for its rate's model.)
  const model = routedPriceIdOf((reader ? routedWholeRunOf(reader, priceId)?.rateId : undefined) ?? priceId)?.model
  return !view || !view.v2 || !model || !view.capable(model) ? "unavailable" : "other"
}
