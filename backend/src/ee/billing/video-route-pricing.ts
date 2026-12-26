/**
 * The price of a run on the alternate route (docs/design/alternate-routes.md,
 * "Routing per model"): derived from the ROUTE's cost with the same rule the
 * default provider's video prices are derived from, then marked up exactly
 * as the default price of the same platform id is.
 *
 *   base credits = the USD cost at the credit's value (`usdToCredits`,
 *                  `CREDIT_BASE_USD`), rounded up to the next
 *                  {@link ROUTE_PRICE_ROUND_TO} — the rounding the platform's
 *                  per-second video rows use (`routeUsdToBaseCredits`, the
 *                  one rule, in video-route-listing.ts);
 *   charged      = `applyServiceMarkup(base, settings, priceMarginKey(id))`
 *                  at the platform id, so a per-service margin, the on/off
 *                  switch and the tier gates all stay on the platform's id.
 *
 * ONE function turns a USD cost into base credits ({@link routeUsdToBaseCredits}),
 * used for the admission hold (from the route's `quote`, times the key's
 * correction factor) AND the settlement (from the finished task's
 * `providerCostUsd`). `prices()` (USD) only feeds listings
 * ({@link routedListedBase}), through the same rule.
 */
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "../../lib/private-plugins/types.js"
import { priceMarginKey } from "../../lib/speech-credits.js"
import { pricedAsId } from "../../lib/retired-price-id.js"
import { priceFactorOf, type VideoRoutePriceFactors } from "../../lib/video-route-policy.js"
import { routeUsdToBaseCredits } from "./video-route-listing.js"

export { ROUTE_PRICE_ROUND_TO, modelOfPriceId, routeUsdToBaseCredits, routedListedBase, routedListedPrice, routedPriceIdOf, type RoutedListing, type RoutedPriceId } from "./video-route-listing.js"
import { applyServiceMarkup } from "./service-margin.js"

type MarginSettings = Parameters<typeof applyServiceMarkup>[1]
import { PriceNotConfiguredError } from "./price-not-configured.js"


/** `base` marked up exactly as the platform price `priceId` is. */
export function routedChargedCredits(base: number, priceId: string, settings: MarginSettings): number {
  return applyServiceMarkup(base, settings, priceMarginKey(pricedAsId(priceId)))
}

export interface RoutedQuote {
  /** What the route's own rule says it would bill, before any factor. */
  readonly usd: number
  readonly billedSeconds: number
  /** The correction factor applied to the hold. */
  readonly factor: number
  /**
   * The key that factor was read under: the run's own key, the one a price
   * correction learned from this run is saved under (never re-derived from a
   * price id, which may not say whether the run carried a reference video).
   */
  readonly factorKey: string
  /** Base credits held: `routeUsdToBaseCredits(usd × factor)`. */
  readonly baseCredits: number
  /** The base credits marked up at the platform id: what is held. */
  readonly chargedCredits: number
}

/**
 * The admission price of a routed run: the route's `quote(req)` times the
 * key's correction factor, in base credits, marked up at `priceId`. Throws
 * `PriceNotConfiguredError(priceId)` — 503 `price_not_configured` — when the
 * route has no `quote`, returns null, throws, or quotes a figure that is not a
 * cost: never a silent fall back to the default price.
 */
export function routedQuote(args: {
  service: PluginAlternateRoutesService | undefined
  request: PluginAlternateRouteRequest
  priceId: string
  factorKey: string
  factors: VideoRoutePriceFactors | null | undefined
  settings: MarginSettings
  /**
   * The request is a price lookup's, built from an id its caller named (a
   * batch names thousands): one the route does not quote is an expected
   * answer there, so it is not logged, and a quote that throws writes its
   * line once for the whole lookup ({@link RouteLookupLog}). A run's admission
   * leaves this unset.
   */
  lookup?: RouteLookupLog
}): RoutedQuote {
  const { service, request, priceId } = args
  let quoted: { billedSeconds: number; usd: number } | null = null
  try {
    quoted = typeof service?.quote === "function" ? service.quote(request) : null
  } catch (err) {
    if (!args.lookup || firstRouteFault(args.lookup, "quote")) console.error(`[video-route] quote threw for ${priceId}: ${err instanceof Error ? err.message : String(err)}`)
    quoted = null
  }
  const usd = quoted?.usd
  const billedSeconds = quoted?.billedSeconds
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0 || typeof billedSeconds !== "number" || !Number.isFinite(billedSeconds) || billedSeconds < 0) {
    if (!args.lookup) console.error(`[credits] PriceNotConfiguredError: the alternate route gave no quote for "${priceId}"`)
    throw new PriceNotConfiguredError(priceId)
  }
  const factor = priceFactorOf(args.factors, args.factorKey)
  const baseCredits = routeUsdToBaseCredits(usd * factor)
  return { usd, billedSeconds, factor, factorKey: args.factorKey, baseCredits, chargedCredits: routedChargedCredits(baseCredits, priceId, args.settings) }
}

/**
 * What one price lookup has logged of a route's faults. A lookup asks the
 * route once per id, and a batch names thousands: a route that throws writes
 * one line per kind of fault for the whole lookup, never one per id.
 */
export interface RouteLookupLog {
  readonly logged: Set<string>
}

/** Whether `fault` is the lookup's first of its kind (then it is logged). */
export function firstRouteFault(log: RouteLookupLog, fault: "accepts" | "quote"): boolean {
  if (log.logged.has(fault)) return false
  log.logged.add(fault)
  return true
}

/** Convert the confirmed task cost at the same price id used to quote the run. */
export function routedSettlementCredits(args: {
  providerCostUsd: number
  priceId: string
  settings: MarginSettings
}): { baseCredits: number; chargedCredits: number } {
  const cost = args.providerCostUsd
  if (!Number.isFinite(cost) || cost < 0) throw new Error(`routed settlement: no billed cost (${String(cost)})`)
  const baseCredits = routeUsdToBaseCredits(cost)
  return { baseCredits, chargedCredits: routedChargedCredits(baseCredits, args.priceId, args.settings) }
}
