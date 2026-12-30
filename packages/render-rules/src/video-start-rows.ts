/**
 * The rows of a list, as a price asked before the run reads them
 * (`video-start-outputs.ts`): the values it holds, one per row; or, of a list
 * the run makes, how many items it has and one of them. The items of such a
 * list are all alike, and lists made of lists multiply to millions, so they are
 * counted and never written out. A list whose length nothing says before the
 * run is counted at the fewest items it can have, and marked open.
 */
import { resolveListFanOut, selectListItems, type SelectorFields } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { drivingLinkMedium } from "./driving-item"
import { keepsAsManyOfLonger, mostSelectedUpTo, namesTooManyToWrite, selectedItemCount } from "./selected-count"
import { listWireDefault, wireModeOf, type WirePick } from "./wire-reading"

/** A list the run makes: so many items, each of them `item`. */
export interface MadeRows {
  readonly count: number
  readonly item: string
  /** Set when nothing says before the run how many items there are: so many at least. */
  readonly open?: boolean
  /** How many of an open list a price counts, where the graph names more than are there for sure (`pricedAtLeast`). */
  readonly priced?: number
  /** Set on an open list of which `priced` is the most there can be: a list step keeps some of the items it is handed, or all (`list-step-rows.ts`). */
  readonly capped?: boolean
  /** The rows such a list held last time, "" in a blank one: what the run finds there if it finds the same again. */
  readonly held?: readonly string[]
}

/** A value per row, "" in a row with none; or a list the run makes. */
export type Rows = readonly string[] | MadeRows

/** What stands for a text the run makes. */
export const MADE_WORDS = "made"

/** Generate Text's `items` and a script's `images`: the two pips that are a list although their node hands on one text. */
export const isItemsPip = (type: string, pip: string | null | undefined): boolean =>
  (type === "llm-chat" && pip === "items") || (type === "generate-script" && pip === "images")

/** The input for the cut that a node renders: it does not run without one. On any other input a plan that keeps no clip is one value less. */
export const CUTS_CLIPS = "edl"

export const hasText = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""

/** What `read` finds; nothing where it throws. A saved value or setting of another kind than its field's stops a run that reads it, not the price of one. */
export function readable<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

const isMade = (rows: Rows): rows is MadeRows => "count" in rows
export const isMadeRows = isMade

/** Whether it may turn out longer than it is counted. */
export const isOpen = (rows: Rows): boolean => isMade(rows) && rows.open === true

/** Whether it may turn out longer than it is counted, and yet not than it is priced. */
export const isCapped = (rows: Rows): boolean => isMade(rows) && rows.open === true && rows.capped === true

export const rowCount = (rows: Rows): number => (isMade(rows) ? rows.count : rows.length)

/** How many of its rows hold a value. */
export const valueCount = (rows: Rows): number => (isMade(rows) ? rows.count : rows.filter(hasText).length)

/** How many values of it a price counts: as many as it has or, of a list that may turn out longer, at the fewest it can have, or as many as the graph names. */
export const pricedCount = (rows: Rows): number => (isMade(rows) ? Math.max(rows.count, rows.priced ?? 0) : valueCount(rows))

/** A list that may turn out longer, counted at `count` items or more where a price is asked; not one that cannot have as many. */
export const pricedAtLeast = (rows: Rows, count: number): Rows => (isMade(rows) && rows.open && !rows.capped && count > pricedCount(rows) ? { ...rows, priced: count } : rows)

export const withoutBlanks = (rows: Rows): Rows => (!isMade(rows) ? rows.filter(hasText) : rows.held ? { ...rows, held: rows.held.filter(hasText) } : rows)

/** The rows a list held last time, where it says; else as they are. */
export const asLastTime = (rows: Rows): Rows => (isMade(rows) && rows.held && rows.held.length > 0 ? rows.held : rows)

export const valueAt = (rows: Rows, row: number): string | undefined => (isMade(rows) ? (row >= 0 && row < rows.count ? rows.item : undefined) : rows[row])

/** An item that stands for all of a list: a picture only where all are pictures, since one drives a run as nothing else does. */
export function itemFor(rows: Rows): string {
  if (isMade(rows)) return rows.item
  return rows.find((item) => hasText(item) && drivingLinkMedium(item) !== "image") ?? rows.find(hasText) ?? MADE_WORDS
}

/** The rows a selector picks of a list that is written out. They are counted, blank ones among them at the most, where it names too many. */
function pickedOfWritten(rows: readonly string[], selector: SelectorFields | undefined): Rows {
  if (!namesTooManyToWrite(rows.length, selector)) return selectListItems([...rows], selector)
  const [count, item] = [selectedItemCount(rows.length, selector), itemFor(rows)]
  return rows.every(hasText) ? { count, item } : { count: 1, item, open: true, priced: count, capped: true }
}

/** Whether a selector keeps nothing of a long list, and at the most one item of any. */
const picksOneOrNothing = (selector: SelectorFields | undefined): boolean =>
  selectedItemCount(Number.MAX_SAFE_INTEGER, selector) === 0 && mostSelectedUpTo(Number.MAX_SAFE_INTEGER, selector) <= 1

/** The items a wire picks of a list (its range), "" kept in its row. Of one that may turn out longer it may pick more; where nothing at all counts it, no pick says how many. */
export function picked(rows: Rows, wire: FanOutGraphEdge): Rows {
  const selector = (wire.data ?? undefined) as SelectorFields | undefined
  return readable((): Rows => {
    if (!isMade(rows)) return pickedOfWritten(rows, selector)
    // From the second to the first: nothing, but the item of a list of one. A price counts that one as a run that may be handed nothing.
    if (rows.open && (rows.count === 1 || rows.held) && picksOneOrNothing(selector)) return { count: 1, item: "", open: true, priced: 1, capped: true }
    const last = rows.held && pickedOfWritten(rows.held, selector)
    const held = last && { held: isMade(last) ? undefined : last }
    // Some of the rows it picks may be blank ones, as they were last time.
    if (last && !rows.held!.every(hasText)) return { ...rows, ...held, count: Math.max(1, valueCount(last)) }
    // It may keep more of a shorter list than of the longest there can be.
    const priced = rows.priced !== undefined && { priced: mostSelectedUpTo(rows.priced, selector) }
    if (rows.open && rows.count === 1) return { ...rows, ...held, ...priced }
    return { ...rows, ...held, ...priced, count: selectedItemCount(rows.count, selector), ...(rows.open && { open: !keepsAsManyOfLonger(rows.count, selector) }) }
  }) ?? rows
}

/** The mode set on a wire: Selected (`last`), an item, Each or Bundle (`all`). */
export const modeOf = (wire: FanOutGraphEdge): unknown => (wire.data as { readonly outputMode?: unknown } | null | undefined)?.outputMode

/** Whether the node a wire lands on runs once on each item it brings: by what is set on the wire, else its output's own mode. */
export const runsEachItem = (wire: FanOutGraphEdge, { type }: { readonly type?: string | null }): boolean =>
  wireModeOf((wire.data ?? undefined) as WirePick | undefined, listWireDefault(type ?? "", wire.sourceHandle)) === "each"

/** A list that runs a node once per item of it, by the input its wire ends on. */
export interface RowsOnInput {
  readonly targetHandle: string | null | undefined
  readonly rows: Rows
}

/** The runs a node's lists make of it, in order. */
export interface ListRuns {
  readonly count: number
  /** The item a run is given, "" where the list that drives it has none. */
  readonly item: (run: number) => string
  /** The row a run reads its other wires in. */
  readonly row: (run: number) => number
  /** Which of the lists has the last word on what a run is given. */
  readonly driver: number
  /** Whether only lists the run makes are behind them: every row has a run, and the same item. */
  readonly made: boolean
}

/**
 * The runs of a node by the rule both engines share (`resolveListFanOut`): the
 * list that holds the most values makes them, with every other of as many rows.
 * A list the run makes has an item in every row, so beside one that is written
 * out it is written out as far as that one goes, and among lists of its own
 * kind one row stands for them all.
 */
export function runsOfLists(lists: readonly RowsOnInput[], nodeType: string): ListRuns | undefined {
  if (lists.length === 0) return undefined
  const longest = lists.reduce((best, list) => (valueCount(list.rows) > valueCount(best.rows) ? list : best))
  const count = rowCount(longest.rows)
  const beside = lists.flatMap((list, place) => (rowCount(list.rows) === count ? [{ ...list, wireId: String(place) }] : []))
  const written = beside.map(({ rows }) => rows).find((rows): rows is readonly string[] => !isMade(rows))
  const aligned = (rows: Rows): readonly string[] => (isMade(rows) ? (written ?? [""]).map(() => rows.item) : rows)
  const { items = [], rowIndices = [], wireIds } = resolveListFanOut(beside.map(({ targetHandle, wireId, rows }) => ({ targetHandle, wireId, aligned: aligned(rows) })), nodeType) ?? {}
  const driver = Number(wireIds?.at(-1) ?? 0)
  return written
    ? { count: items.length, item: (run) => items[run] ?? "", row: (run) => rowIndices[run] ?? run, driver, made: false }
    : { count, item: () => items[0] ?? "", row: (run) => run, driver, made: true }
}
