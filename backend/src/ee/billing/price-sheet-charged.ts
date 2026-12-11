/**
 * The price sheet's answers in charged prices (charged-price-entry.ts), where
 * the deployment hides its provider details:
 *
 *   - the sheet: per row what a run is charged, the price "go back to the price
 *     the system sets" would charge, the lock, whether the price is typed here
 *     (`priceEditable`) and the plan yields; no stored price and no stored
 *     seeded price;
 *   - one price at a charged price being typed: the plan yields at it, or, when
 *     it cannot be charged exactly, the nearest prices that can be;
 *   - the history: each change's price before and after it, as what it is
 *     charged under the rule in force now (`charged_at_current_rule`); none for
 *     a price the platform sets, whose stored price is not what it charges;
 *   - an undo of a price, guarded by the charged price the screen showed.
 *
 * The sheet a plugin reads (`tk.adminPricing.sheet()`, price-sheet-read.ts) is
 * not this one: it stays whole.
 */
import { discoveryText } from "../../lib/discovery-text.js"
import { supabase } from "../../lib/supabase.js"
import type { ChargedPricing, NearestChargedPrices } from "./charged-price-entry.js"
import { priceIdNamesLane } from "./model-pricing-served.js"
import type { ModelPricingChange } from "./model-pricing-history.js"
import type { ModelPricingWrite } from "./model-pricing-write.js"
import { planMonthlyCredits, planYields, type PlanCreditsSource, type PlanMonthlyCredits } from "./plan-yields.js"
import type { PriceSheet } from "./price-sheet-read.js"
import type { PriceSheetWhat } from "./price-sheet-what.js"

/** A row of the sheet in charged prices. */
export interface ChargedSheetRow {
  readonly id: string
  readonly category: string | null
  readonly what: PriceSheetWhat | null
  readonly isEnabled: boolean
  /** What a run is charged; null when it cannot be priced. Where `priceEditable`, the price an admin types. */
  readonly chargedCredits: number | null
  /** What a run would be charged at the price the system sets; null where there is none, or the price is not typed here. */
  readonly seededChargedCredits: number | null
  readonly adminLocked: boolean
  /** The price is typed here; false: the platform sets it, and the row is read only. */
  readonly priceEditable: boolean
  readonly yields: Readonly<Record<string, number | null>>
}

/** The sheet in charged prices (`prices: "charged"` tells it from the sheet in stored prices). */
export interface ChargedPriceSheet {
  readonly prices: "charged"
  readonly plans: ReadonlyArray<PlanMonthlyCredits>
  readonly plansFrom: PlanCreditsSource
  readonly rows: ReadonlyArray<ChargedSheetRow>
}

/**
 * What a price id prices, as the charged sheet serves it: its model's name as
 * discovery text (lib/discovery-text.ts: "Runway (via X)" reads "Runway"),
 * since the sheet is served so only where provider details are hidden. The
 * same object when the name is unchanged.
 */
function whatServed(what: PriceSheetWhat | null): PriceSheetWhat | null {
  if (what === null) return null
  const modelName = discoveryText(what.modelName)
  return modelName === what.modelName ? what : { ...what, modelName }
}

/** The sheet as read (price-sheet-read.ts) in charged prices: the same rows, in their order, without a stored price, without a price id named for a lane, and each model named with no provider. */
export function chargedSheetOf(sheet: PriceSheet, pricing: ChargedPricing): ChargedPriceSheet {
  return {
    prices: "charged",
    plans: sheet.plans,
    plansFrom: sheet.plansFrom,
    rows: sheet.rows.filter((row) => !priceIdNamesLane(row.id)).map((row): ChargedSheetRow => {
      const editable = pricing.editable(row.id)
      return {
        id: row.id,
        category: row.category,
        what: whatServed(row.what),
        isEnabled: row.isEnabled,
        chargedCredits: row.chargedCredits,
        seededChargedCredits: editable && row.seededBaseCredits !== null ? pricing.charged(row.id, row.seededBaseCredits) : null,
        adminLocked: row.adminLocked,
        priceEditable: editable,
        yields: row.yields,
      }
    }),
  }
}

/** One price weighed at a charged price being typed. */
export interface ChargedOpenPrice {
  readonly id: string
  /** The charged price weighed: the price typed. */
  readonly chargedCredits: number
  /** By plan id, how many results the plan's monthly credits give at it; null for each where it cannot be charged exactly. */
  readonly yields: Readonly<Record<string, number | null>>
  /** Null: the price typed can be charged exactly. Else the nearest prices that can be. */
  readonly nearest: NearestChargedPrices | null
}

/**
 * The price-list row `identifier` weighed at the charged price `wanted`: `none`
 * where the list has no such row, `fixed` where the platform sets its price.
 * Read only: nothing is saved by asking.
 */
export async function readChargedOpenPrice(
  identifier: string,
  wanted: number,
  pricing: ChargedPricing,
): Promise<
  | { readonly kind: "price"; readonly price: ChargedOpenPrice }
  | { readonly kind: "none" }
  | { readonly kind: "fixed" }
  | { readonly kind: "unread"; readonly message: string }
> {
  const { data, error } = await supabase.from("model_pricing").select("model_identifier, credit_cost").eq("model_identifier", identifier).maybeSingle()
  if (error) return { kind: "unread", message: error.message }
  // A row with no price is no row of the sheet either (price-sheet.ts skips it).
  if (!data || typeof (data as { readonly credit_cost?: unknown }).credit_cost !== "number") return { kind: "none" }
  if (!pricing.editable(identifier)) return { kind: "fixed" }
  const entry = pricing.entryFor(identifier, wanted)
  const nearest = entry.kind === "unreachable" ? { below: entry.below, above: entry.above } : null
  const plans = await planMonthlyCredits()
  return { kind: "price", price: { id: identifier, chargedCredits: wanted, yields: planYields(nearest ? null : wanted, plans.plans), nearest } }
}

/** A change of the history in charged prices. */
export type ChargedPriceChange = ModelPricingChange & {
  /** Every price of the change is what it is charged under the rule in force now, not what was charged then. */
  readonly charged_at_current_rule: true
}

/**
 * A page of the history in charged prices: each price before and after a
 * change as what it is charged now (`charged_at_current_rule`), so an undo
 * puts back the price that charges what the line says. A price the platform
 * sets has none: its stored price is not what it charges.
 */
export function chargedChanges(rows: ReadonlyArray<ModelPricingChange>, pricing: ChargedPricing): ReadonlyArray<ChargedPriceChange> {
  return rows.filter((row) => !priceIdNamesLane(row.model_identifier)).map((row): ChargedPriceChange => {
    const editable = pricing.editable(row.model_identifier)
    const at = (base: number | null): number | null => (editable && typeof base === "number" ? pricing.charged(row.model_identifier, base) : null)
    return { ...row, old_credit_cost: at(row.old_credit_cost), new_credit_cost: at(row.new_credit_cost), charged_at_current_rule: true }
  })
}

/**
 * What an undo of a price is guarded by where the screen shows charged prices:
 * the stored price whose charge is the price shown (`guard`); `fixed` for a
 * price the platform sets; `moved` when no stored price is charged what was
 * shown (the rule changed since the screen read it: the price changed meanwhile).
 */
export type ChargedRevertGuard = { readonly kind: "guard"; readonly base: number } | { readonly kind: "fixed" } | { readonly kind: "moved" }

export function chargedRevertGuardOf(pricing: ChargedPricing, identifier: string, shown: number): ChargedRevertGuard {
  if (!pricing.editable(identifier)) return { kind: "fixed" }
  const entry = pricing.entryFor(identifier, shown)
  return entry.kind === "base" ? { kind: "guard", base: entry.base } : { kind: "moved" }
}

/** Whether a write sets a row's price: a price the platform sets is never written from the charged screens. */
export function writesPrice(write: ModelPricingWrite): boolean {
  return write.fields?.credit_cost !== undefined
}
