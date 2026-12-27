/** The most items any List takes on an app's page. */
const APP_LIST_MOST_ITEMS = 20
/** A List whose creator set no "Max items in app mode". */
const APP_LIST_DEFAULT_ITEMS = 10

/**
 * How many items an app's page lets its user enter into a List: what its
 * creator set (a number, or one written as text, as an imported workflow may
 * hold it), up to 20. The page's cards stop there, and the listing's price per
 * further item asks here how far the List can grow.
 */
export function appListItemLimit(data: unknown): number {
  const set = (data as { readonly maxItems?: unknown } | null | undefined)?.maxItems
  const items = typeof set === "number" || (typeof set === "string" && set.trim() !== "") ? Number(set) : NaN
  return Math.min(Number.isFinite(items) ? items : APP_LIST_DEFAULT_ITEMS, APP_LIST_MOST_ITEMS)
}
