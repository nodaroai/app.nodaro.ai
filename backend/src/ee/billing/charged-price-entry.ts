// @registry-lookup reads the charged price of the price ids it is asked for, and how the table reads one id's own row
/**
 * The admin price screens in charged prices. Where the deployment hides its
 * provider details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts) an admin
 * sees and types only the price a run is charged: never the price list's own
 * price before the markup (`model_pricing.credit_cost`), nor a figure shown
 * beside it that the markup can be read from. Which prices can be charged
 * exactly is answered (the nearest ones below), so an admin who asks about
 * many prices in a row can still work the stored price out: a known limit
 * (docs/deployment.md, "What it does not hide").
 *
 * One rule turns a stored price into a charged one: the price sheet's
 * (`chargedOf`, price-sheet.ts), over the table every run is priced by
 * (`getChargedPriceTable`). A price typed is stored as the lowest stored price
 * whose charge under that same rule is exactly the price typed; where no stored
 * price is charged exactly that, the save is refused with the nearest prices
 * that are. Nothing here has a formula of its own.
 *
 * A price is typed here only where its charge comes from its own row: the
 * table reads the row as the price (`chargedPriceTableFrom`, asked about the row
 * alone at two prices) and the model is not on the alternate route. Any other
 * price (a route's, a metered call's estimate, one priced from other rows, a
 * retired model's spelling) is set by the platform and read only here; a write
 * of it is refused, unless it sends the price as it is.
 */
import { supabase } from "../../lib/supabase.js"
import { chargedPriceTableFrom, getChargedPriceTable, type ChargedPriceTable } from "./credits.js"
import { MAX_CREDIT_COST } from "./model-pricing-save.js"
import { chargedOf } from "./price-sheet.js"

/** What a write of a price the platform sets answers. Neutral: how the platform sets a price is not said. */
export const PRICE_SET_BY_PLATFORM = "This price is set by the platform and cannot be changed here."

/** The nearest prices that can be charged, below and above one that cannot; null where there is none. */
export interface NearestChargedPrices {
  readonly below: number | null
  readonly above: number | null
}

/** What a charged price typed for a row stores. */
export type ChargedEntry =
  /** The stored price whose charge is exactly the price typed. */
  | { readonly kind: "base"; readonly base: number }
  /** A price the platform sets, sent as it is charged now: the stored price is left as it is. */
  | { readonly kind: "unchanged" }
  /** No stored price is charged exactly the price typed. */
  | ({ readonly kind: "unreachable" } & NearestChargedPrices)
  /** The platform sets this price: it is not typed here. */
  | { readonly kind: "fixed" }

/** The price list in charged prices, by the rule every run is charged by. */
export interface ChargedPricing {
  /** What a run of `id` is charged with `base` stored for it (the sheet's rule); null when it cannot be priced. */
  charged(id: string, base: number): number | null
  /** Whether the price of `id` is typed on the admin screens: its charge comes from its own row. */
  editable(id: string): boolean
  /** What the charged price `wanted`, typed for `id`, stores. `currentBase`: the stored price now, for a price the platform sets. */
  entryFor(id: string, wanted: number, currentBase?: number): ChargedEntry
}

/** The two prices a row is asked about: a table that reads the row as the price answers each as it is. */
const PROBE_PRICES: readonly number[] = [1, 2]
/** No markup: only how the table reads the row is asked, never what it charges. */
const PROBE_SETTINGS: Parameters<typeof chargedPriceTableFrom>[1] = { cost_markup_percent: 0 }

/** Whether the price table reads `id`'s own row as its price, asked about that row alone by the table's own rule. */
function pricedByItsRow(id: string): boolean {
  try {
    return PROBE_PRICES.every((price) => chargedPriceTableFrom(new Map([[id, price]]), PROBE_SETTINGS).base(id) === price)
  } catch {
    // A table that cannot read the id does not price it from its row.
    return false
  }
}

/** The lowest stored price (0 up to the column's limit) whose charge is at least `wanted`; past the limit when none is. A charge never falls as the price rises. */
function lowestBaseReaching(chargeOf: (base: number) => number, wanted: number): number {
  let low = 0
  let high = MAX_CREDIT_COST + 1
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2)
    if (chargeOf(mid) >= wanted) high = mid
    else low = mid + 1
  }
  return low
}

/** The price list in charged prices over `table` (`getChargedPriceTable()`). Pure. */
export function chargedPricingOf(table: ChargedPriceTable): ChargedPricing {
  const charged = (id: string, base: number): number | null => chargedOf(table, id, base).charged
  const editable = (id: string): boolean => table.routes?.(id) !== true && pricedByItsRow(id)
  return {
    charged,
    editable,
    entryFor: (id, wanted, currentBase) => {
      if (!editable(id)) return currentBase !== undefined && charged(id, currentBase) === wanted ? { kind: "unchanged" } : { kind: "fixed" }
      // A price typed here is never on the route, so the sheet's rule always prices it; one it could not is reached by nothing.
      const chargeOf = (base: number): number => charged(id, base) ?? Number.POSITIVE_INFINITY
      const base = lowestBaseReaching(chargeOf, wanted)
      if (base <= MAX_CREDIT_COST && chargeOf(base) === wanted) return { kind: "base", base }
      const above = base <= MAX_CREDIT_COST ? chargeOf(base) : null
      return {
        kind: "unreachable",
        below: base > 0 ? chargeOf(base - 1) : null,
        // A price above what a price may be is offered nowhere: it could not be typed.
        above: above !== null && above <= MAX_CREDIT_COST ? above : null,
      }
    },
  }
}

/** The price list in charged prices now. */
export async function loadChargedPricing(): Promise<ChargedPricing> {
  return chargedPricingOf(await getChargedPriceTable())
}

/** What the charged price `wanted`, typed for `identifier`, stores; a price the platform sets is read as it is stored now. */
export async function storedPriceFor(
  pricing: ChargedPricing,
  identifier: string,
  wanted: number,
): Promise<ChargedEntry | { readonly kind: "unread"; readonly message: string }> {
  if (pricing.editable(identifier)) return pricing.entryFor(identifier, wanted)
  const { data, error } = await supabase.from("model_pricing").select("credit_cost").eq("model_identifier", identifier).maybeSingle()
  if (error) return { kind: "unread", message: error.message }
  const current = (data as { readonly credit_cost?: unknown } | null)?.credit_cost
  return pricing.entryFor(identifier, wanted, typeof current === "number" ? current : undefined)
}

const amount = (n: number): string => n.toLocaleString("en-US")
const creditsWords = (n: number): string => `${amount(n)} ${n === 1 ? "credit" : "credits"}`

/** Why a price that cannot be charged exactly is refused, with the nearest prices that can be. */
export function unreachablePriceMessage(wanted: number, nearest: NearestChargedPrices): string {
  const exactly = `A price of exactly ${creditsWords(wanted)} cannot be charged here.`
  const { below, above } = nearest
  if (below !== null && above !== null) return `${exactly} The nearest prices are ${amount(below)} and ${creditsWords(above)}.`
  const one = below ?? above
  return one === null ? exactly : `${exactly} The nearest price is ${creditsWords(one)}.`
}

/** The 400 of a price that cannot be charged exactly: the nearest prices that can be, said and as fields. */
export function unreachablePriceBody(wanted: number, nearest: NearestChargedPrices) {
  return {
    error: { code: "validation_error", message: unreachablePriceMessage(wanted, nearest), nearest: { below: nearest.below, above: nearest.above } },
  }
}

/** The 400 of a write of a price the platform sets. */
export function platformPriceBody() {
  return { error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } }
}

/** What a save of a charged price does: store a price (`base`; none: the price is left as it is), or answer a 400. */
export type ChargedSave =
  | { readonly kind: "store"; readonly base: number | undefined }
  | { readonly kind: "refuse"; readonly body: ReturnType<typeof unreachablePriceBody> | ReturnType<typeof platformPriceBody> }
  | { readonly kind: "unread"; readonly message: string }

/** What a save of the charged price `wanted` for `identifier` does. */
export async function chargedSaveOf(pricing: ChargedPricing, identifier: string, wanted: number): Promise<ChargedSave> {
  const entry = await storedPriceFor(pricing, identifier, wanted)
  if (entry.kind === "unread") return entry
  if (entry.kind === "fixed") return { kind: "refuse", body: platformPriceBody() }
  if (entry.kind === "unreachable") return { kind: "refuse", body: unreachablePriceBody(wanted, entry) }
  return { kind: "store", base: entry.kind === "base" ? entry.base : undefined }
}
