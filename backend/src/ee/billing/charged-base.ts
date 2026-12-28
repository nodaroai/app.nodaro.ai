/**
 * A charged price read back to the base it was marked up from
 * (`applyServiceMarkup`, service-margin.ts).
 *
 * A hold is marked up ONCE, over the whole base: the run's price plus its
 * add-ons. So an add-on added more to the hold than its own base credits, and
 * taking those base credits off the hold leaves a part of it charged. Whatever
 * comes off a hold is worked out in base credits here and marked up again.
 */
import { applyServiceMarkup } from "./service-margin.js"

/** The settings a markup reads (any settings object that carries the markup and the service margins). */
type Settings = Parameters<typeof applyServiceMarkup>[1]

/**
 * The largest base whose marked-up price fits in `charged` at `priceId`: the
 * base a hold of `charged` credits was built on, never above it (a markup
 * that rounds up is taken off whole). Pure.
 */
export function baseOfCharged(charged: number, settings: Settings, priceId: string): number {
  if (!(charged > 0)) return 0
  const fits = (base: number) => applyServiceMarkup(base, settings, priceId) <= charged
  let lo = 0
  let hi = Math.floor(charged)
  if (!fits(lo)) return 0
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * A hold with an add-on taken off: what the run would have been held at
 * without the add-on's `addonBase` BASE credits, so what comes off is exactly
 * what the add-on added to the hold. Never more than the hold, and 0 when the
 * add-on was all of it (or nothing was held: a covered step). Pure.
 */
export function heldWithoutAddon(held: number, addonBase: number, settings: Settings, priceId: string): number {
  if (!(addonBase > 0)) return held
  return applyServiceMarkup(Math.max(0, baseOfCharged(held, settings, priceId) - addonBase), settings, priceId)
}
