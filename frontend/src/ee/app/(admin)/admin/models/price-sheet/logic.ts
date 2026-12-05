import type { PriceChange, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { detectCategory } from "../../pricing/pricing-data"

/**
 * The price sheet's reckoning, pure: which rows a filter shows, what a typed
 * price reads as, the mark beside a price, and how a recorded change is shown.
 * Nothing here decides whether a price may be saved: every price is.
 */

/** The type filter: every price, or the video or the image ones. */
export type KindFilter = "all" | "video" | "image"

/** The row's category as the price list keeps it; where it keeps none, read from its id as the Models table reads it. */
export function categoryOf(row: Pick<PriceSheetRow, "id" | "category">): string {
  return row.category && row.category.trim() !== "" ? row.category : detectCategory(row.id)
}

/** The rows of `kind` whose id holds the search, in their order. */
export function filterRows(rows: readonly PriceSheetRow[], kind: KindFilter, query: string): PriceSheetRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter((row) => (kind === "all" || categoryOf(row) === kind) && (q === "" || row.id.toLowerCase().includes(q)))
}

/** A typed price as credits: a whole number, 0 or more. Anything else is no price (null). */
export function parsePrice(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isSafeInteger(value) ? value : null
}

/**
 * The mark beside a price: below the floor, or not (at the floor counts as not
 * below), by how many credits. No floor, or no price, is no mark. A mark is
 * only shown: it never refuses or changes a save.
 */
export type Mark =
  | { readonly level: "below"; readonly gap: number }
  | { readonly level: "above"; readonly gap: number }
  | { readonly level: "none" }

export function markOf(price: number | null, floor: number | null): Mark {
  if (price === null || floor === null) return { level: "none" }
  return price < floor ? { level: "below", gap: floor - price } : { level: "above", gap: price - floor }
}

/**
 * The price the mark weighs against the floor: for a model on the alternate
 * route, the route's price (what is charged); else the price as typed.
 */
export function markedPrice(row: { readonly routed: boolean; readonly routeBaseCredits: number | null }, typed: number | null): number | null {
  return row.routed ? row.routeBaseCredits : typed
}

/** A change the price's history shows: one that moved the price, or its lock. A switch or a tier restriction alone is not a price change. */
export function isPriceChange(change: PriceChange): boolean {
  return change.old_credit_cost !== change.new_credit_cost || change.old_admin_locked !== change.new_admin_locked
}

/**
 * What "Undo" can do for a change, as the server undoes it (only what the
 * change moved, and each only while it still holds what the change left):
 *   - `undo`: the price is still the one the change set (it goes back), or the
 *     change cleared a lock the row has not been given again (it is locked again);
 *   - `at-price`: the price is already the one before the change;
 *   - `changed-since`: the price changed again since: an undo would keep it;
 *   - `none`: nothing to undo here (the change only locked the row, or it
 *     created the row: turning that back would delete it).
 */
export type UndoState = "undo" | "at-price" | "changed-since" | "none"

export function undoStateOf(change: PriceChange, row: { readonly baseCredits: number; readonly adminLocked: boolean }): UndoState {
  const { old_credit_cost: before, new_credit_cost: after } = change
  if (change.change_kind === "updated" && before !== null && after !== null && before !== after) {
    if (row.baseCredits === before) return "at-price"
    return row.baseCredits === after ? "undo" : "changed-since"
  }
  const lockCleared = change.change_kind === "updated" && change.old_admin_locked === true && change.new_admin_locked !== true
  return lockCleared && !row.adminLocked ? "undo" : "none"
}

/** Whose change it was: the system's (a release's seed, anything else), or an admin's. */
export function isSystemChange(change: PriceChange): boolean {
  return change.source === "seed" || change.source === "system"
}

const TIME_ZONE = "Asia/Jerusalem"
const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/** A moment in Israel time, as "3.12.2026, 16:52". */
export function whenWords(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const written = parts.formatToParts(date)
  const of = (type: Intl.DateTimeFormatPartTypes): string => written.find((p) => p.type === type)?.value ?? ""
  return `${Number(of("day"))}.${Number(of("month"))}.${of("year")}, ${of("hour")}:${of("minute")}`
}

/** The number written for the screen: "1,250". */
export const amount = (n: number): string => n.toLocaleString("en-US")
