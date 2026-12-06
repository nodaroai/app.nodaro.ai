// @registry-enumerates lists every price row with its seeded base (STATIC_CREDIT_COSTS) and its charged price (getChargedPriceTable), so a node unit's new price row changes what it lists
/**
 * The admin price sheet as read now: the one read behind both
 * `GET /v1/admin/model-pricing/sheet` (ee/routes/admin-price-sheet.ts) and a
 * plugin's `tk.adminPricing.sheet()`, so the two never show different figures.
 * The rows are the price list's rows, in id order, each with what its id
 * prices (price-sheet-what.ts) and priced as a run is priced
 * (`getChargedPriceTable`, routing included: price-sheet.ts says what each
 * figure is); the plans are the paid plans with their monthly credits
 * (plan-yields.ts). Data only: nothing here saves or refuses anything.
 *
 * `readOpenPrice` answers one row the same way at a price an admin is typing
 * (`GET /v1/admin/model-pricing/sheet/price`): what a run would be charged at
 * it and what each plan's credits would give, by the same pricing and the same
 * count as the sheet's, so the screen never marks a price up itself.
 *
 * Neither read asks a plugin for the words it offers beside the prices
 * (price-sheet-beside.ts): the routes do. A plugin reads this sheet through
 * `tk.adminPricing.sheet()` to answer that very question, and would be asked
 * again without end.
 */
import { supabase } from "../../lib/supabase.js"
import { readAllRows } from "../../lib/postgrest-read-all.js"
import type { PluginPriceSheetAskRow } from "../../lib/private-plugins/types.js"
import { STATIC_CREDIT_COSTS, getChargedPriceTable } from "./credits.js"
import { planMonthlyCredits, planYields, type PlanCreditsSource, type PlanMonthlyCredits } from "./plan-yields.js"
import { chargedOf, priceFloorOf, priceSheetRows, type PriceSheetRow } from "./price-sheet.js"
import { priceSheetWhatOf } from "./price-sheet-what.js"

/** The sheet: every price-list row with what an admin weighs beside it, and the plans its yields count in. */
export interface PriceSheet {
  readonly plans: ReadonlyArray<PlanMonthlyCredits>
  readonly plansFrom: PlanCreditsSource
  readonly rows: ReadonlyArray<PriceSheetRow>
}

/** The base the platform's own price list seeds an id with, or undefined (STATIC_CREDIT_COSTS, held to the latest seed migration). */
export function seededBaseOf(id: string): number | undefined {
  const seeded = (STATIC_CREDIT_COSTS as Readonly<Record<string, number | undefined>>)[id]
  return typeof seeded === "number" ? seeded : undefined
}

/** The sheet, or why the price list could not be read (the database's own message: for a log, never for a screen). */
export async function readPriceSheet(): Promise<{ readonly ok: true; readonly sheet: PriceSheet } | { readonly ok: false; readonly message: string }> {
  const { data, error } = await readAllRows((from, to) =>
    supabase.from("model_pricing").select("*").order("model_identifier", { ascending: true }).range(from, to),
  )
  if (error) return { ok: false, message: error.message }
  const [table, plans] = await Promise.all([getChargedPriceTable(), planMonthlyCredits()])
  // As a run is priced: a model the admin put on the alternate route is charged the route's price.
  const rows = priceSheetRows({
    rows: (data ?? []) as Array<Record<string, unknown>>,
    prices: table,
    seeded: seededBaseOf,
    floor: priceFloorOf,
    what: priceSheetWhatOf,
    plans: plans.plans,
  })
  return { ok: true, sheet: { plans: plans.plans, plansFrom: plans.source, rows } }
}

/** One price of the sheet at a base an admin is typing: what would be charged at it and what the plans would give. */
export interface OpenPrice {
  readonly id: string
  /** The base weighed: the price typed, not the row's saved one. */
  readonly baseCredits: number
  /** What a run would be charged at it; for a model on the alternate route, the route's price whatever is typed; null when it cannot be priced. */
  readonly chargedCredits: number | null
  /** The model is on the alternate route: the route sets what is charged, so the price typed does not move it. */
  readonly routed: boolean
  /** By plan id: how many results the plan's monthly credits give at `chargedCredits` (null when it is unknown or 0). */
  readonly yields: Readonly<Record<string, number | null>>
}

/**
 * The open price as a loaded plugin is asked for its words beside it
 * (`PluginPriceSheetService.open`, price-sheet-beside.ts): the row at the
 * price typed, and its saved price with what a run is charged at that.
 */
export interface OpenPriceAsk {
  readonly row: PluginPriceSheetAskRow
  readonly saved: { readonly baseCredits: number; readonly chargedCredits: number | null }
}

/**
 * The price-list row `identifier` weighed at `baseCredits` instead of its saved
 * price, with what a plugin is asked about it (`ask`; the route asks, never
 * this read); `price` null when the list has no such row. Read only: no price
 * is saved and no cache is touched.
 */
export async function readOpenPrice(
  identifier: string,
  baseCredits: number,
): Promise<
  | { readonly ok: true; readonly price: OpenPrice; readonly ask: OpenPriceAsk }
  | { readonly ok: true; readonly price: null }
  | { readonly ok: false; readonly message: string }
> {
  const { data, error } = await supabase.from("model_pricing").select("*").eq("model_identifier", identifier).maybeSingle()
  if (error) return { ok: false, message: error.message }
  const row = (data ?? null) as Record<string, unknown> | null
  // A row with no price is no row of the sheet either (price-sheet.ts skips it).
  const savedBase = row?.credit_cost
  if (!row || typeof savedBase !== "number") return { ok: true, price: null }
  const [table, plans] = await Promise.all([getChargedPriceTable(), planMonthlyCredits()])
  const typed = chargedOf(table, identifier, baseCredits)
  const seeded = seededBaseOf(identifier)
  return {
    ok: true,
    price: { id: identifier, baseCredits, chargedCredits: typed.charged, routed: typed.routed, yields: planYields(typed.charged, plans.plans) },
    ask: {
      row: {
        id: identifier,
        category: typeof row.category === "string" ? row.category : null,
        what: priceSheetWhatOf(identifier),
        baseCredits,
        chargedCredits: typed.charged,
        routed: typed.routed,
        routeBaseCredits: typed.routeBase,
        seededBaseCredits: typeof seeded === "number" ? seeded : null,
      },
      saved: { baseCredits: savedBase, chargedCredits: chargedOf(table, identifier, savedBase).charged },
    },
  }
}
