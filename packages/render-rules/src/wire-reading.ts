/**
 * What one wire hands one run of the node it goes into. A run has one row; every
 * wire out of a list is read here for that row, by what is set on the wire, so the
 * two run engines, the count of a node's runs and a price asked before the run
 * cannot read it differently. Where the values land is `wire-landing.ts`.
 */
import { defaultEdgeOutputMode, isFanInNodeType, LEGACY_SOURCE_HANDLE_ALIASES } from "@nodaro/shared/nodes"
import { isDefaultSelectorConfig, resolveIndex, resolveListFanOut, selectListItems, VARIABLES_HANDLE_ID, type ListFanOut, type SelectorFields } from "@nodaro/shared/workflow"

/** What is set on a wire, as it is saved in its data. */
export interface WirePick extends SelectorFields {
  readonly outputMode?: string
  readonly itemIndex?: string | number
}

/** The mode of a wire that has none set. */
export type WireDefault = "each" | "last"

/** The list that one output holds, as its engine reads it. */
export interface OutputList {
  /** A value per row; "" is a row without one. */
  readonly rows: readonly string[]
  /** What Selected hands on: the result the source shows (of a Group its first member), or the last value. */
  readonly selected: "shown" | "last"
  /** What an Each wire without a range hands a run that has no row. */
  readonly alone: "first" | "shown"
  /** What Item, and a range on a Bundle, count. Rows only for an Edit Plan's clips: a dropped clip keeps its number. */
  readonly itemCounts: "values" | "rows"
  /** Of a script's Images: the index of the scene whose words each row holds, by which its picture is found. */
  readonly sceneOf?: readonly number[]
}

export type WireReading =
  /** This run gets nothing from the wire. The engine never falls back to another value. */
  | { readonly kind: "none" }
  /** The one value the source shows: the engine reads it as it always has. */
  | { readonly kind: "shown" }
  /**
   * These values, in order. None is blank, but for a List's column and a list step behind an
   * Edit Plan, where a row keeps its place. `scenes` is the scene of each, of a list that has them.
   */
  | { readonly kind: "values"; readonly values: readonly string[]; readonly scenes?: readonly number[] }

const NONE: WireReading = { kind: "none" }
const SHOWN: WireReading = { kind: "shown" }

const EACH_BY_THEMSELVES: ReadonlyMap<string, string> = new Map([["generate-script", "images"], ["llm-chat", "items"]])

/** The mode of a wire that has none set: a script's scenes and a writer's items are handed on one by one too. */
export function listWireDefault(sourceType: string, pip: string | null | undefined): WireDefault {
  return pip && EACH_BY_THEMSELVES.get(sourceType) === pip ? "each" : defaultEdgeOutputMode(sourceType, pip)
}

/** Whether a wire names a part of what its source holds: an item of it, or a range. */
export const namesAPart = (pick: WirePick | undefined): boolean =>
  pick?.outputMode === "item" || pick?.outputMode?.startsWith("item:") === true || !isDefaultSelectorConfig(pick)

/**
 * Whether a step that joins or splits texts takes the one text a source writes about
 * its records (a feed's digest, a collection's headlines): its wire leaves the `text`
 * pip, names no part, and `list` is those very records, a JSON row each. The values of
 * a step that ran once per row are not that list.
 */
export function takesTheDigest(sourceType: string, pip: string | null | undefined, records: unknown, list: readonly string[] | undefined, pick: WirePick | undefined): boolean {
  if (!pip || !list || !Array.isArray(records) || namesAPart(pick)) return false
  if ((LEGACY_SOURCE_HANDLE_ALIASES[sourceType]?.[pip] ?? pip) !== "text") return false
  return list.length === records.length && list.every((item, place) => item === JSON.stringify(records[place]))
}

export type WireMode = "each" | "item" | "last" | "all"
type Mode = WireMode
const MODES: ReadonlySet<string> = new Set<Mode>(["each", "item", "last", "all"])

/** The mode a wire runs in and the item it names. `item:N`, the older spelling, counts from 0; a mode nobody knows hands on one value. */
function modeOf(pick: WirePick | undefined, unset: WireDefault): { readonly mode: Mode; readonly item: string } {
  const saved = String(pick?.outputMode ?? unset)
  if (saved.startsWith("item:")) return { mode: "item", item: String((parseInt(saved.slice(5), 10) || 0) + 1) }
  return { mode: MODES.has(saved) ? (saved as Mode) : "last", item: String(pick?.itemIndex ?? "1") }
}

/** The mode a wire runs in: what is set on it, else its source's own. */
export const wireModeOf = (pick: WirePick | undefined, unset: WireDefault): WireMode => modeOf(pick, unset).mode

const holds = (value: string | undefined): boolean => typeof value === "string" && value.trim().length > 0
const placesOf = (rows: readonly string[]): number[] => rows.map((_, place) => place)
const filled = (rows: readonly string[]): number[] => rows.flatMap((value, place) => (holds(value) ? [place] : []))

/** Of `places`, those that the wire's range, or its list of numbers, names; each counts by where it stands. */
const named = (places: readonly number[], pick: WirePick | undefined): readonly number[] =>
  isDefaultSelectorConfig(pick) ? places : selectListItems(places.map(String), pick).map(Number)

/** The values in these rows, without the blank ones unless a row keeps its place. */
function handOn({ rows, sceneOf }: OutputList, places: readonly number[], keepsBlank = false): WireReading {
  const kept = keepsBlank ? places : places.filter((place) => holds(rows[place]))
  if (kept.length === 0) return NONE
  const values = kept.map((place) => rows[place] ?? "")
  return sceneOf ? { kind: "values", values, scenes: kept.map((place) => sceneOf[place]!) } : { kind: "values", values }
}

/** The place an Each wire reads in `row`: past its end it starts over. */
function placeAt(list: OutputList, pick: WirePick | undefined, row: number): number | undefined {
  // Asked once per run: a wire without a range lists nothing.
  if (isDefaultSelectorConfig(pick)) return list.rows.length > 0 ? row % list.rows.length : undefined
  const places = named(placesOf(list.rows), pick)
  return places.length > 0 ? places[row % places.length] : undefined
}

/** What a wire hands one run. `row` is undefined for a run that no list makes; a source with one value hands it on in every mode. */
export function readWire(list: OutputList | undefined, pick: WirePick | undefined, unset: WireDefault, row: number | undefined): WireReading {
  if (!list) return SHOWN
  const { mode, item } = modeOf(pick, unset)
  if (mode === "last") return list.selected === "shown" ? SHOWN : handOn(list, filled(list.rows).slice(-1))
  if (mode === "each") {
    // On an Each wire the range counts rows.
    if (row !== undefined) {
      const place = placeAt(list, pick, row)
      return place === undefined ? NONE : handOn(list, [place])
    }
    if (list.alone === "shown" && isDefaultSelectorConfig(pick)) return SHOWN
    return handOn(list, named(placesOf(list.rows), pick).filter((place) => holds(list.rows[place])).slice(0, 1))
  }
  const counted = list.itemCounts === "rows" ? placesOf(list.rows) : filled(list.rows)
  // A range left on an Item wire is not read.
  if (mode === "item") return counted.length > 0 ? handOn(list, [counted[resolveIndex(item, counted.length)]!]) : NONE
  return handOn(list, named(counted, pick))
}

/** The row of the list from which a wire takes the value it hands the run of `row`; undefined where that is no one row of it. */
export function placeOnWire(list: OutputList, pick: WirePick | undefined, unset: WireDefault, row: number): number | undefined {
  const { mode, item } = modeOf(pick, unset)
  if (mode === "each") return placeAt(list, pick, row)
  const counted = list.itemCounts === "rows" ? placesOf(list.rows) : filled(list.rows)
  return mode === "item" && counted.length > 0 ? counted[resolveIndex(item, counted.length)] : undefined
}

/** The rows an Each wire brings to the count of a node's runs, blank ones kept; undefined when it has no part in it. */
export function rowsThatRun(list: OutputList | undefined, pick: WirePick | undefined, unset: WireDefault): readonly string[] | undefined {
  if (!list || modeOf(pick, unset).mode !== "each") return undefined
  const rows = isDefaultSelectorConfig(pick) ? list.rows : named(placesOf(list.rows), pick).map((place) => list.rows[place] ?? "")
  let values = 0
  for (const value of rows) if (holds(value) && ++values > 1) return rows
  return undefined
}

/** One wire into a node, with what its engine reads on it. */
export interface WireIntoNode {
  readonly wireId: string
  readonly targetHandle: string | null | undefined
  readonly list: OutputList | undefined
  readonly pick: WirePick | undefined
  readonly unset: WireDefault
  /** The words a run gets where the wire comes from a Text that the list stands behind: that text at the row. */
  readonly itemOf?: (value: string, row: number) => string
}

/** The list that makes a node's runs, from all the wires into it; undefined for a node that runs once. */
export function listFanOutOf(wires: readonly WireIntoNode[], nodeType: string | null | undefined): ListFanOut | undefined {
  if (isFanInNodeType(nodeType)) return undefined
  const candidates = wires.flatMap(({ wireId, targetHandle, list, pick, unset }) => {
    const aligned = targetHandle === VARIABLES_HANDLE_ID ? undefined : rowsThatRun(list, pick, unset)
    return aligned ? [{ wireId, targetHandle, aligned }] : []
  })
  const fanOut = resolveListFanOut(candidates, nodeType)
  if (!fanOut || fanOut.items.length < 2) return undefined
  const driver = fanOut.wireIds?.at(-1)
  const itemOf = wires.find(({ wireId }) => wireId === driver)?.itemOf
  return itemOf ? { ...fanOut, items: fanOut.items.map((value, k) => itemOf(value, fanOut.rowIndices[k]!)) } : fanOut
}

/** Steps that gather a list and take of it what the wire names. */
const TAKES_WHAT_ITS_WIRE_NAMES: ReadonlySet<string> = new Set(["combine-text", "split-text", "extract-field"])
/** Steps that gather a list and read no range of its wire: theirs is on the step. */
const TAKES_EVERY_ROW: ReadonlySet<string> = new Set(["filter-list", "deduplicate", "merge-lists", "sort-list", "selector"])

/** What such a step takes of the list on a wire: what the wire names, every item whatever is set on it, or those in the wire's range. */
export const takenBy = (targetType: string): "named" | "every" | "range" =>
  TAKES_WHAT_ITS_WIRE_NAMES.has(targetType) ? "named" : TAKES_EVERY_ROW.has(targetType) ? "every" : "range"

/**
 * What one wire hands a node that gathers a list in one run: all of it, whatever
 * the wire's mode, after its range (which the list steps do not read either).
 * Combine Text, Split Text and Extract Field take what the wire names. `unset` is
 * how they read a wire without a mode: "each" hands on everything, while Split
 * Text, asked with `listWireDefault`, takes the text that a step shows which ran
 * several times.
 */
export function gatherWire(list: OutputList | undefined, pick: WirePick | undefined, targetType: string, unset: WireDefault = "each"): WireReading {
  if (!list) return SHOWN
  const takes = takenBy(targetType)
  if (takes === "named") {
    return readWire(list, modeOf(pick, unset).mode === "each" ? { ...pick, outputMode: "all" } : pick, unset, undefined)
  }
  const keepsRows = list.itemCounts === "rows"
  const held = keepsRows ? placesOf(list.rows) : filled(list.rows)
  const isWhole = takes === "every"
  const taken = handOn(list, isWhole ? held : named(held, pick), isWhole && keepsRows)
  if (taken.kind !== "none") return taken
  // Nothing is left: the value the source shows. A List shows none of its own.
  return list.selected === "last" && list.alone === "first" ? NONE : SHOWN
}

/** Whether the wire is set to one value: Item or Selected. A List's column then takes what it brings whole and never splits it. */
export function namesOneValue(pick: WirePick | undefined): boolean {
  const saved = pick?.outputMode
  return saved === "last" || saved === "item" || saved?.startsWith("item:") === true
}

/** Steps whose output is items, however many it holds: a List's column never splits one of them. */
const HANDS_ON_ITEMS: ReadonlySet<string> = new Set(["list", "split-text", "json-process", "filter-list", "deduplicate", "merge-lists", "sort-list", "group", "collect"])

/** Whether the only value an output holds is one text, which a List's column splits into its rows, and not the one item of a list. */
export function isOneText(list: OutputList | undefined, source: { readonly type?: string | null; readonly data?: unknown }, pip: string | null | undefined): boolean {
  if (list?.rows.length !== 1 || list.sceneOf || HANDS_ON_ITEMS.has(source.type ?? "")) return false
  if (source.type === "llm-chat" && pip === "items") return false
  return source.type !== "extract-field" || (source.data as { readonly outputType?: unknown } | undefined)?.outputType !== "list"
}

/** The rows a wire gives a List's column, blank ones kept. "shown" is one text, which the column splits by its own delimiter unless `namesOneValue`. */
export function columnRows(list: OutputList | undefined, pick: WirePick | undefined): WireReading {
  if (!list || namesOneValue(pick)) return readWire(list, pick, "last", undefined)
  return handOn(list, named(placesOf(list.rows), pick), true)
}
