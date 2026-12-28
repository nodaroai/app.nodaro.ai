/**
 * How many items an edge's selector keeps of a list, counted without building
 * the list: the estimate's count of a fan-out (`selectedFanOutCount`), which
 * may be read off a setting or multiplied through nested fan-outs, so it must
 * cost the same however long the list it stands for is.
 */
import {
  isDefaultSelectorConfig,
  listExpressionTerms,
  resolveIndex,
  selectorRangeStep,
  type SelectorFields,
} from "@nodaro/shared/workflow"

/**
 * How many positions a stepped walk from `from` to `to` visits, as the
 * selector walks them (`applyRange`, `resolveListExpression`): forward for a
 * positive step, backward for a negative one, none when the direction does not
 * reach `to`. `step` is a whole number, never 0.
 */
function steppedCount(from: number, to: number, step: number): number {
  if (step > 0) return from > to ? 0 : Math.floor((to - from) / step) + 1
  return from < to ? 0 : Math.floor((from - to) / -step) + 1
}

/** What a selector keeps of a list of `n` items, 1 at least: by each term of a list expression, else at once. */
function keptByTerm(n: number, edgeData: SelectorFields | undefined): readonly number[] {
  if (isDefaultSelectorConfig(edgeData)) return [n]
  if (edgeData?.selectorMode === "list") {
    const terms = listExpressionTerms(edgeData.listExpression ?? "")
    if (!terms || terms.length === 0) return [n]
    return terms.map((term) => (term.kind === "index" ? 1 : steppedCount(resolveIndex(term.from, n), resolveIndex(term.to, n), term.step)))
  }
  return [
    steppedCount(
      resolveIndex(edgeData?.rangeFrom ?? "1", n, "1"),
      resolveIndex(edgeData?.rangeTo ?? "last", n, "last"),
      selectorRangeStep(edgeData?.rangeStep),
    ),
  ]
}

/**
 * How many items `selectListItems` keeps of a list of `length` items, counted
 * without building the list: the same rules (a range as `applyRange` walks it,
 * its step read by `selectorRangeStep`; a list expression term by term; a
 * malformed or empty expression as every item), in arithmetic. Equal to
 * `selectListItems(items, edgeData).length` for any `items` of that length. A
 * length that is not a number of at least 1 counts as none; one past the
 * largest exact integer counts as that integer.
 */
export function selectedItemCount(length: number, edgeData: SelectorFields | undefined): number {
  const n = length > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : length >= 1 ? Math.floor(length) : 0
  return n === 0 ? 0 : keptByTerm(n, edgeData).reduce((sum, kept) => sum + kept, 0)
}

/**
 * Whether a selector keeps as many items of every longer list as of one of
 * `length`, 1 at least. A term that keeps as many of the longest list there is
 * keeps as many of each one between. Each is asked by itself: one may gain
 * what another loses.
 */
export function keepsAsManyOfLonger(length: number, edgeData: SelectorFields | undefined): boolean {
  const ofLongest = keptByTerm(Number.MAX_SAFE_INTEGER, edgeData)
  return keptByTerm(length, edgeData).every((kept, term) => kept === ofLongest[term])
}

/**
 * Whether a selector keeps no more items of any shorter list than of one of
 * `length`, 1 at least: each term walks toward the end of the list, or stays
 * where it is.
 */
export function keepsMoreOfLonger(length: number, edgeData: SelectorFields | undefined): boolean {
  const ofLongest = keptByTerm(Number.MAX_SAFE_INTEGER, edgeData)
  return keptByTerm(length, edgeData).every((kept, term) => kept >= 1 && kept <= ofLongest[term]!)
}
