/**
 * A node's settings marked as ones whose list count is open: a setting that
 * decides how many items its list output makes is typed by someone else at
 * run time (a published app's user), so the saved value says nothing of the
 * run. A symbol, so no stored workflow (JSON) can carry it and no run, quote
 * or run estimate ever reads one: only a caller that sets it (a listing's
 * "up to") counts by it (decided 2026-12-25).
 *
 * Two readers, both the unit's own rules: an Each wire from the list output
 * counts the output's `listLimit` (node-fan-out.ts `unitListFanOut`), and the
 * unit's own price, where it follows the count, prices the most a run holds
 * (`listCountIsOpen` in its hold rule: object-segment.ts, layer-split.ts). A
 * unit whose price follows its list count reads the mark there, so its own
 * line is an upper bound too.
 */
const OPEN_LIST_COUNT: unique symbol = Symbol("nodaro.openListCount")

/** `data` with its list count open. The settings themselves are unchanged. */
export function withOpenListCount(data: Readonly<Record<string, unknown>> | null | undefined): Record<string, unknown> {
  return { ...(data ?? {}), [OPEN_LIST_COUNT]: true }
}

/** Whether `data`'s list count is open (`withOpenListCount`). */
export function listCountIsOpen(data: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return (data as Readonly<Record<PropertyKey, unknown>> | null | undefined)?.[OPEN_LIST_COUNT] === true
}
