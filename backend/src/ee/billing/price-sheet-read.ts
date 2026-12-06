// @registry-enumerates lists every price row with its seeded base (STATIC_CREDIT_COSTS) and its charged price (getChargedPriceTable), so a node unit's new price row changes what it lists
/**
 * The admin price sheet as read now: the one read behind both
 * `GET /v1/admin/model-pricing/sheet` (ee/routes/admin-price-sheet.ts) and a
 * plugin's `tk.adminPricing.sheet()`, so the two never show different figures.
 * The rows are the price list's rows, in id order, priced as a run is priced
 * (`getChargedPriceTable`, routing included: price-sheet.ts says what each
 * figure is); the plans are the paid plans with their monthly credits
 * (plan-yields.ts). Data only: nothing here saves or refuses anything.
 */
import { supabase } from "../../lib/supabase.js"
import { readAllRows } from "../../lib/postgrest-read-all.js"
import { STATIC_CREDIT_COSTS, getChargedPriceTable } from "./credits.js"
import { planMonthlyCredits, type PlanCreditsSource, type PlanMonthlyCredits } from "./plan-yields.js"
import { priceFloorOf, priceSheetRows, type PriceSheetRow } from "./price-sheet.js"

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
    plans: plans.plans,
  })
  return { ok: true, sheet: { plans: plans.plans, plansFrom: plans.source, rows } }
}
