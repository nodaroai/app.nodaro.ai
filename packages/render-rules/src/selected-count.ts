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
  if (n === 0) return 0
  if (isDefaultSelectorConfig(edgeData)) return n
  if (edgeData?.selectorMode === "list") {
    const terms = listExpressionTerms(edgeData.listExpression ?? "")
    if (!terms || terms.length === 0) return n
    let count = 0
    for (const term of terms) {
      count += term.kind === "index" ? 1 : steppedCount(resolveIndex(term.from, n), resolveIndex(term.to, n), term.step)
    }
    return count
  }
  return steppedCount(
    resolveIndex(edgeData?.rangeFrom ?? "1", n, "1"),
    resolveIndex(edgeData?.rangeTo ?? "last", n, "last"),
    selectorRangeStep(edgeData?.rangeStep),
  )
}
