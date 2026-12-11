/**
 * A price-list row (`model_pricing`) as an admin answer serves it. Where the
 * deployment hides its provider details (`HIDE_PROVIDER_DETAILS`,
 * lib/provider-details.ts), a row goes without what the platform pays for the
 * model (`provider_cost_usd`); the price users are charged, and every other
 * column, stay. Off, the row is served as it was read: the same object.
 *
 * Serve-side only: every route that answers with price-list rows passes them
 * here (Admin -> Models, the price list's own routes, the price sheet's writes).
 * Nothing that prices, holds or charges reads this.
 *
 * Those routes answer in charged prices where provider details are hidden
 * (charged-price-entry.ts): `chargedPricingRow` serves a row so.
 */
import type { LlmCreditRung } from "@nodaro/shared/llm-models"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import type { ChargedPricing } from "./charged-price-entry.js"

/** The price-list columns that say what a generation costs the platform. */
export const PROVIDER_COST_COLUMNS: readonly string[] = ["provider_cost_usd"]

/**
 * The rungs that price a call by the lane that serves it rather than by its
 * model: `premium-direct` is a premium model served on its maker's own API.
 * A lane is a provider detail, so where those are hidden (lib/provider-details.ts)
 * the admin screens leave these rungs out, and the price ids named for them
 * (`<feature>:premium-direct`); what a call is charged is unchanged.
 */
export const PROVIDER_LANE_RUNGS: readonly LlmCreditRung[] = ["premium-direct"]

/** Whether a price id is named for a lane (`<feature>:<lane rung>`): left out of the admin price lists where provider details are hidden. */
export function priceIdNamesLane(id: string): boolean {
  return PROVIDER_LANE_RUNGS.some((rung) => id.endsWith(`:${rung}`))
}

/** A PostgREST `like` pattern for each lane-named price id, for a list query that leaves them out. */
export const LANE_PRICE_ID_PATTERNS: readonly string[] = PROVIDER_LANE_RUNGS.map((rung) => `%:${rung}`)

/** The column a row's stored price is kept in: before the markup, so never served where provider details are hidden. */
const PRICE_COLUMN = "credit_cost"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** One row as served: without the cost columns where provider details are hidden; else the same row. */
export function servedPricingRow<T>(row: T): T {
  if (!isRecord(row) || !PROVIDER_COST_COLUMNS.some((column) => column in row)) return row
  if (!providerDetailsHidden()) return row
  return Object.fromEntries(Object.entries(row).filter(([column]) => !PROVIDER_COST_COLUMNS.includes(column))) as T
}

/** Rows as served, each by `servedPricingRow`; the same array where provider details are shown. */
export function servedPricingRows<T>(rows: T[]): T[] {
  return providerDetailsHidden() ? rows.map(servedPricingRow) : rows
}

/**
 * One row as served in charged prices (where provider details are hidden):
 * `credit_cost` is what a run is charged (null where it cannot be priced) in
 * place of the stored price, the cost columns are left out, and
 * `price_editable` says whether the price is typed on the admin screens
 * (false: the platform sets it). Every other column as read, in its order. A
 * value that is not a row passes as it is.
 */
export function chargedPricingRow(row: unknown, pricing: ChargedPricing): unknown {
  if (!isRecord(row)) return row
  const id = typeof row.model_identifier === "string" ? row.model_identifier : null
  const columns = Object.entries(row).flatMap(([column, value]): Array<[string, unknown]> => {
    if (PROVIDER_COST_COLUMNS.includes(column)) return []
    if (column !== PRICE_COLUMN) return [[column, value]]
    return [[column, id !== null && typeof value === "number" ? pricing.charged(id, value) : null]]
  })
  return { ...Object.fromEntries(columns), price_editable: id !== null && pricing.editable(id) }
}

/** Rows as served in charged prices, each by `chargedPricingRow`, in their order, without a price id named for a lane (`priceIdNamesLane`). */
export function chargedPricingRows(rows: ReadonlyArray<unknown>, pricing: ChargedPricing): unknown[] {
  return rows.filter((row) => !(isRecord(row) && typeof row.model_identifier === "string" && priceIdNamesLane(row.model_identifier))).map((row) => chargedPricingRow(row, pricing))
}

const chargedOfServed = (row: unknown): number | null => (isRecord(row) && typeof row[PRICE_COLUMN] === "number" ? row[PRICE_COLUMN] : null)
const idOfServed = (row: unknown): string => (isRecord(row) && typeof row.model_identifier === "string" ? row.model_identifier : "")

/**
 * Rows as Admin -> Models lists them in charged prices: by what a run is
 * charged, highest first (none last), then by id. Never in the stored prices'
 * order, which would tell how the markup differs between models.
 */
export function chargedPricingRowsByPrice(rows: ReadonlyArray<unknown>, pricing: ChargedPricing): unknown[] {
  return [...chargedPricingRows(rows, pricing)].sort((a, b) => {
    const charged = [chargedOfServed(a), chargedOfServed(b)] as const
    if (charged[0] !== charged[1]) return charged[0] === null ? 1 : charged[1] === null ? -1 : charged[1] - charged[0]
    const ids = [idOfServed(a), idOfServed(b)] as const
    return ids[0] < ids[1] ? -1 : ids[0] > ids[1] ? 1 : 0
  })
}
