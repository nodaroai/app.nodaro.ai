/**
 * What the steps that take lists and hand one on (Filter List, Sort List, Merge
 * Lists, Deduplicate, Selector) make of what is wired to them, for a price asked
 * before the run: how many items, found from the lists that go in. The rules are
 * the executors' own (`runSelector`, `resolveListExpression`,
 * `spreadJsonArrayIfSingleton`), asked of the items where the graph holds them,
 * and of their number where the run makes them.
 *
 * Which items a condition, a duplicate or a searched value keeps is not known
 * before the run. As many as went in is the most: that is what is priced, and
 * the run may make fewer.
 */
import { listExpressionTerms, resolveListExpression, runSelector, spreadJsonArrayIfSingleton, type SelectorConfig } from "@nodaro/shared/workflow"
import { drivingLinkMedium } from "./driving-item"
import { selectedItemCount } from "./selected-count"
import { isCapped, isMadeRows, isOpen, MADE_WORDS, pricedCount, rowCount, valueCount, withoutBlanks, type MadeRows, type Rows } from "./video-start-rows"

const LIST_STEP_TYPES: ReadonlySet<string> = new Set(["filter-list", "sort-list", "merge-lists", "deduplicate", "selector"])
/** Whether a node of this type hands on a list made of the lists wired to it. */
export const isListStep = (type: string | null | undefined): boolean => LIST_STEP_TYPES.has(type ?? "")

/** The most rows of several lists that are written out as one: longer, they are counted. */
const WRITTEN_AT_MOST = 1_000
/** The most places a selector's expression names that are told apart: of more, as many as it names. */
const PLACES_AT_MOST = 10_000

const bounded = (count: number): number => Math.min(count, Number.MAX_SAFE_INTEGER)

/** So many items for sure, and `most` where a price counts them; `open` when there may be more yet. */
function between(least: number, most: number, item: string, open: boolean): Rows {
  if (!open && most <= least) return most > 0 ? { count: most, item } : []
  return { count: Math.max(1, least), item, open: true, priced: Math.max(1, most), ...(!open && { capped: true }) }
}

/** Fewer than went in, or all of them. */
function upTo(rows: Rows): Rows {
  if (!isOpen(rows) && rowCount(rows) < 2) return rows
  return between(1, pricedCount(rows), itemIn([rows]), isOpen(rows) && !isCapped(rows))
}

/** An item that stands for those of several lists: a picture only where all are pictures, since one drives a run as nothing else does. */
function itemIn(lists: readonly Rows[]): string {
  const items = lists.flatMap((rows) => (isMadeRows(rows) ? [rows.item] : withoutBlanksOf(rows).slice(0, 1)))
  return items.find((item) => drivingLinkMedium(item) !== "image") ?? items[0] ?? MADE_WORDS
}
const withoutBlanksOf = (rows: Rows): readonly string[] => {
  const written = withoutBlanks(rows)
  return isMadeRows(written) ? [] : written
}

/** One item that is a JSON list is that list. Of one text the run writes, nothing says whether it is. */
function spread(rows: Rows): Rows {
  if (!isMadeRows(rows)) return rows.length === 1 ? spreadJsonArrayIfSingleton([...rows]) : rows
  return rows.count === 1 && !rows.open && rows.item === MADE_WORDS ? { ...rows, open: true } : rows
}

/** The lists one after the other. */
function joined(lists: readonly Rows[]): Rows {
  const filled = lists.filter((rows) => rowCount(rows) > 0)
  if (filled.length < 2) return spread(filled[0] ?? [])
  const total = (countOf: (rows: Rows) => number) => bounded(filled.reduce((sum, rows) => sum + countOf(rows), 0))
  if (!filled.some(isMadeRows) && total(rowCount) <= WRITTEN_AT_MOST) return filled.flatMap((rows) => (isMadeRows(rows) ? [] : rows))
  return between(total(valueCount), total(pricedCount), itemIn(filled), filled.some((rows) => isOpen(rows) && !isCapped(rows)))
}

/** The lists side by side: as many rows as the longest has, each joined of one item of every list. */
function zipped(lists: readonly Rows[]): Rows {
  const filled = lists.map(spread).filter((rows) => rowCount(rows) > 0)
  if (filled.length < 2) return filled[0] ?? []
  const most = (countOf: (rows: Rows) => number) => Math.max(...filled.map(countOf))
  return between(most(rowCount), most((rows) => Math.max(rowCount(rows), pricedCount(rows))), MADE_WORDS, filled.some((rows) => isOpen(rows) && !isCapped(rows)))
}

/** How many of `n` items a selector picks, by its settings alone. Undefined where it goes by what they hold. */
function pickedOf(n: number, config: SelectorConfig): number | undefined {
  if (n === 0) return 0
  switch (config.mode) {
    case "item":
    case "modulo":
      return 1
    case "range":
      return selectedItemCount(n, { selectorMode: "range", rangeFrom: config.rangeFrom, rangeTo: config.rangeTo, rangeStep: config.rangeStep })
    case "list": {
      const terms = listExpressionTerms(config.listExpression ?? "")
      if (!terms || terms.length === 0) return n
      // An item named twice is handed on once.
      const named = selectedItemCount(n, { selectorMode: "list", listExpression: config.listExpression })
      return named > PLACES_AT_MOST ? Math.min(n, named) : new Set(resolveListExpression(config.listExpression ?? "", n)).size
    }
    case "random":
      return Math.max(0, Math.min(Math.floor(config.randomCount ?? 1) || 0, n))
    case "predicate":
    case "named-key":
      return undefined
    default:
      return 0
  }
}

/** Whether a selector looks for the first item that fits, and hands on that one alone. */
const picksFirstFit = ({ mode, predicateMatch }: SelectorConfig): boolean => mode === "named-key" || predicateMatch !== "all"

/** One of a selector's two outputs: the items it picks, or the rest of them. */
function selected(rows: Rows, config: SelectorConfig, rest: boolean): Rows {
  const n = rowCount(rows)
  if (n === 0) return []
  const picks = pickedOf(n, config)
  const item = itemIn([rows])
  if (picks === undefined) return rest || !picksFirstFit(config) ? upTo(rows) : between(1, 1, item, false)
  // Which ones a random pick takes is not known, how many it takes is.
  if (!isMadeRows(rows) && config.mode !== "random") return runSelector([...rows], config)[rest ? "rest" : "picked"]
  const kept = (of: number) => (rest ? of - (pickedOf(of, config) ?? 0) : pickedOf(of, config) ?? 0)
  if (!isOpen(rows)) return between(kept(n), kept(n), item, false)
  if (!rest && (config.mode === "item" || config.mode === "modulo")) return between(1, 1, item, false)
  const most = pricedCount(rows)
  // A pick from the end of a longer list may be shorter: then the fewest is no more than either.
  return between(Math.min(kept(n), kept(most)), Math.max(kept(n), kept(most)), item, !isCapped(rows))
}

interface ListStep {
  readonly type?: string | null
  readonly data?: unknown
}

/** Whether a filter holds a condition: without one it keeps every item. */
const hasConditions = ({ conditions }: { readonly conditions?: unknown }): boolean =>
  Array.isArray(conditions) && conditions.some((condition: { readonly operator?: unknown } | null) => Boolean(condition?.operator))

/** The list such a node hands on from this output, made of the `lists` its wires bring it, in the order they are wired. */
export function listStepRows({ type, data }: ListStep, pip: string | null | undefined, lists: readonly Rows[]): Rows {
  const settings = (data ?? {}) as { readonly conditions?: unknown; readonly mode?: unknown; readonly deduplicate?: unknown; readonly config?: SelectorConfig }
  switch (type) {
    case "selector":
      return selected(joined(lists), settings.config ?? { mode: "item" }, pip === "rest")
    case "merge-lists": {
      const merged = settings.mode === "zip" ? zipped(lists) : joined(lists)
      return settings.deduplicate === true ? upTo(merged) : merged
    }
    case "filter-list":
      return hasConditions(settings) ? upTo(joined(lists)) : joined(lists)
    case "deduplicate":
      return upTo(joined(lists))
    default:
      return joined(lists)
  }
}
