/**
 * What the steps that take lists and hand one on (Filter List, Sort List, Merge
 * Lists, Deduplicate, Selector) make of what is wired to them, for a price asked
 * before the run: how many items, found from the lists that go in. The rules are
 * the executors' own (`runSelector`, `spreadJsonArrayIfSingleton`), asked of the
 * items where the graph holds them, and of their number (`selected-count.ts`)
 * where the run makes them, or where a selector names more than are written out.
 *
 * Which items a condition, a duplicate or a searched value keeps is not known
 * before the run. As many as went in is the most: that is what is priced, and
 * the run may make fewer.
 */
import { runSelector, spreadJsonArrayIfSingleton, type SelectorConfig, type SelectorFields } from "@nodaro/shared/workflow"
import { drivingLinkMedium } from "./driving-item"
import { mostPlacesUpTo, namesTooManyToWrite, selectedPlaces } from "./selected-count"
import { hasText, isCapped, isMadeRows, isOpen, itemFor, MADE_WORDS, pricedCount, rowCount, valueCount, type Rows } from "./video-start-rows"

const LIST_STEP_TYPES: ReadonlySet<string> = new Set(["filter-list", "sort-list", "merge-lists", "deduplicate", "selector"])
/** Whether a node of this type hands on a list made of the lists wired to it. */
export const isListStep = (type: string | null | undefined): boolean => LIST_STEP_TYPES.has(type ?? "")

/** The most rows of several lists that are written out as one: longer, they are counted. */
const WRITTEN_AT_MOST = 1_000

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

/** An item that stands for those of several lists: a picture only where all are pictures (`itemFor`). */
function itemIn(lists: readonly Rows[]): string {
  const items = lists.filter((rows) => isMadeRows(rows) || rows.some(hasText)).map(itemFor)
  return items.find((item) => drivingLinkMedium(item) !== "image") ?? items[0] ?? MADE_WORDS
}

/** One item that is a JSON list is that list. Of one text the run writes, nothing says whether it is. */
function spread(rows: Rows): Rows {
  if (!isMadeRows(rows)) return rows.length === 1 ? spreadJsonArrayIfSingleton([...rows]) : rows
  return rows.count === 1 && !rows.open && rows.item === MADE_WORDS ? { ...rows, open: true } : rows
}

/** The lists one after the other, as a Group's members and a Collect's wires are handed on. */
export function oneAfterAnother(lists: readonly Rows[]): Rows {
  const filled = lists.filter((rows) => rowCount(rows) > 0)
  if (filled.length < 2) return filled[0] ?? []
  const total = (countOf: (rows: Rows) => number) => bounded(filled.reduce((sum, rows) => sum + countOf(rows), 0))
  if (!filled.some(isMadeRows) && total(rowCount) <= WRITTEN_AT_MOST) return filled.flatMap((rows) => (isMadeRows(rows) ? [] : rows))
  return between(total(valueCount), total(pricedCount), itemIn(filled), filled.some((rows) => isOpen(rows) && !isCapped(rows)))
}

/** The same, as a step takes them in: a single list that is one JSON is what that JSON lists. */
function joined(lists: readonly Rows[]): Rows {
  const filled = lists.filter((rows) => rowCount(rows) > 0)
  return filled.length < 2 ? spread(filled[0] ?? []) : oneAfterAnother(filled)
}

/** The lists side by side: as many rows as the longest has, each joined of one item of every list. */
function zipped(lists: readonly Rows[]): Rows {
  const filled = lists.map(spread).filter((rows) => rowCount(rows) > 0)
  if (filled.length < 2) return filled[0] ?? []
  const most = (countOf: (rows: Rows) => number) => Math.max(...filled.map(countOf))
  return between(most(rowCount), most((rows) => Math.max(rowCount(rows), pricedCount(rows))), MADE_WORDS, filled.some((rows) => isOpen(rows) && !isCapped(rows)))
}

/** The items a selector picks by their place alone, as a wire's range names them; undefined for one that picks in another way. */
function placesNamed({ mode, listExpression, rangeFrom, rangeTo, rangeStep }: SelectorConfig): SelectorFields | undefined {
  if (mode === "list") return { selectorMode: "list", listExpression }
  return mode === "range" ? { selectorMode: "range", rangeFrom, rangeTo, rangeStep } : undefined
}

/** How many items a selector that names no places picks of `n`, by its settings alone: of a longer list never fewer, nor fewer left. */
function pickedOf(n: number, { mode, randomCount }: SelectorConfig): number {
  if (mode === "item" || mode === "modulo") return Math.min(1, n)
  return mode === "random" ? Math.max(0, Math.min(Math.floor(randomCount ?? 1) || 0, n)) : 0
}

/** Whether a selector goes by what the items hold, so that nothing says before the run which it picks. */
const goesByValue = ({ mode }: SelectorConfig): boolean => mode === "predicate" || mode === "named-key"
/** Whether such a one looks for the first item that fits, and hands on that one alone. */
const picksFirstFit = ({ mode, predicateMatch }: SelectorConfig): boolean => mode === "named-key" || predicateMatch !== "all"

/** One of a selector's two outputs: the items it picks, or the rest of them. */
function selected(rows: Rows, config: SelectorConfig, rest: boolean): Rows {
  const n = rowCount(rows)
  if (n === 0) return []
  const item = itemFor(rows)
  if (goesByValue(config)) return rest || !picksFirstFit(config) ? upTo(rows) : between(1, 1, item, false)
  const places = placesNamed(config)
  // Which ones a random pick takes is not known, how many it takes is.
  if (!isMadeRows(rows) && config.mode !== "random" && !(places && namesTooManyToWrite(n, places))) return runSelector([...rows], config)[rest ? "rest" : "picked"]
  if (!isOpen(rows)) {
    const { least, most } = places ? selectedPlaces(n, places) : { least: pickedOf(n, config), most: pickedOf(n, config) }
    return rest ? between(n - most, n - least, item, false) : between(least, most, item, false)
  }
  if (!rest && (config.mode === "item" || config.mode === "modulo")) return between(1, 1, item, false)
  // The list may turn out of any length up to so many: each output is priced at its own most.
  const longest = pricedCount(rows)
  const picked = pickedOf(longest, config)
  const most = places ? mostPlacesUpTo(longest, places) : { picked, rest: longest - picked }
  return between(1, rest ? most.rest : most.picked, item, !isCapped(rows))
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
