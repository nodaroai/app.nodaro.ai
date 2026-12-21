/**
 * The default provider's charged price beside a route's listed price on
 * Admin → Video route: the price of the SAME run on the default provider.
 *
 * Without a reference video a price id names one run on both sides, so the
 * default figure is the id's own charged row. A `-ref` id does not: the route
 * lists it as the price of a whole run whose reference video is as long as its
 * output, while on the default provider the `-ref` row is a per-second rate,
 * and a reference run there is held at that rate × (reference seconds + output
 * seconds). Beside a `-ref` id the page shows that run priced the way its
 * reservation holds it, never the row: the row is about half of it, and next
 * to a whole-run price it made the route look dearer when it was cheaper.
 */
import type { ChargedPriceTable } from "./credits.js"
import { PriceNotConfiguredError } from "./credits.js"
import { seedanceDraftFinalizeRefBaseCredits } from "./seedance2-ref-video-credits.js"
import { seedance2RefVideoQuote } from "./seedance2-ref-video-quote.js"
import type { RoutedPriceId } from "./video-route-listing.js"

/**
 * The default provider's charged credits for the run the route's listed `id`
 * stands for; null when the default provider does not price the id, or when
 * it is a `-ref` id with no whole run to price (no seconds in it, or a kind
 * with no reference lane).
 */
export function defaultChargedForListedId(
  id: string,
  parsed: RoutedPriceId,
  prices: Pick<ChargedPriceTable, "base" | "charge">,
): number | null {
  const base = prices.base(id)
  if (base === undefined) return null
  if (!parsed.hasRefVideo) return prices.charge(id, base)
  const sec = parsed.seconds
  if (sec === undefined) return null
  try {
    // A draft that had a reference video as long as itself: its finalize at the id's size, held as the finalize holds it.
    if (parsed.kind === "draft-finalize") {
      return prices.charge(id, seedanceDraftFinalizeRefBaseCredits({ outputSec: sec, refVideoDurationsSec: [sec], ...(parsed.resolution === "4k" ? { resolution: "4k" as const } : {}) }))
    }
    // A generation of `sec` seconds with one reference video of `sec` seconds, quoted as its reservation holds it.
    if (parsed.kind === "generate") {
      return seedance2RefVideoQuote({
        provider: parsed.model,
        resolution: parsed.resolution,
        duration: sec,
        draft: false,
        referenceTaskType: undefined,
        durationsSec: [sec],
        unknownClips: 0,
        charge: (identifier, baseCredits) => prices.charge(identifier, baseCredits),
      }).credits
    }
    return null
  } catch (err) {
    if (err instanceof PriceNotConfiguredError) return null
    throw err
  }
}
