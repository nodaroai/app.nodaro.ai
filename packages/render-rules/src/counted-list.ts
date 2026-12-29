/**
 * What one wire hands on of a list, for a price asked before the run: the rules
 * of `wire-reading.ts`, asked of a list that may still have to be made. Such a
 * list is counted and never written out (`MadeRows`), and so is one of which a
 * wire names too many items to write (`selected-count.ts`); any other is read by
 * those rules themselves.
 */
import { isDefaultSelectorConfig } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { namesTooManyToWrite } from "./selected-count"
import { isMadeRows, isOpen, picked, rowCount, valueCount, withoutBlanks, type Rows } from "./video-start-rows"
import { columnRows, gatherWire, listWireDefault, readWire, rowsThatRun, takenBy, wireModeOf, type OutputList, type WireDefault, type WireMode, type WirePick, type WireReading } from "./wire-reading"

/** The list that one output holds, or will hold once the run has made it. */
export interface CountedList extends Omit<OutputList, "rows"> {
  readonly rows: Rows
}

/** One wire and the list its source holds; none for a source with one value. */
export interface WireOfList {
  readonly wire: FanOutGraphEdge
  readonly list: CountedList | undefined
  readonly unset: WireDefault
}

/** What the engine reads as it is shown, what it finds nothing in, or the rows it takes. */
export type RowsRead = "shown" | "none" | Rows

/** The fields of a pick that are words, and what each is where it was saved as something else: not set, or a mode nobody knows. */
const WORDS = [["outputMode", "unknown"], ["selectorMode", undefined], ["rangeFrom", undefined], ["rangeTo", undefined], ["listExpression", undefined]] as const
/** What is set on a wire. A price asked for a damaged canvas still has an answer. */
export function pickOf({ data }: FanOutGraphEdge): WirePick | undefined {
  if (typeof data !== "object" || data === null) return undefined
  const saved: Record<string, unknown> = { ...data }
  const odd = WORDS.filter(([field]) => saved[field] !== undefined && saved[field] !== null && typeof saved[field] !== "string")
  return odd.length === 0 ? data : { ...data, ...Object.fromEntries(odd) }
}
export const unsetOn = (type: string | null | undefined, pip: string | null | undefined): WireDefault => listWireDefault(type ?? "", pip)
export const modeOn = ({ wire, unset }: Pick<WireOfList, "wire" | "unset">): WireMode => wireModeOf(pickOf(wire), unset)

/** The list as the engines hold one, where its rows are written out and the wire names no more of them than can be. */
function writtenOut(list: CountedList, wire: FanOutGraphEdge): OutputList | undefined {
  const { rows } = list
  return isMadeRows(rows) || namesTooManyToWrite(rows.length, pickOf(wire)) ? undefined : { ...list, rows }
}

const rowsOf = (reading: WireReading): RowsRead => (reading.kind === "values" ? reading.values : reading.kind)
/** One item of a list the run makes: they are all alike, so it is whichever the wire names. A pick may have left none. */
const oneOf = (rows: Rows): RowsRead => (!isMadeRows(rows) ? rows : rowCount(rows) > 0 ? { count: 1, item: rows.item } : "none")
const pickedOr = (rows: Rows, wire: FanOutGraphEdge): RowsRead => {
  const taken = picked(rows, wire)
  return rowCount(taken) > 0 || isOpen(taken) ? taken : "none"
}

/** The rows an Each wire brings to the count of a node's runs, blank ones kept (`rowsThatRun`); none where it makes no more than one run. One that may turn out longer always takes part. */
export function rowsRunningOn({ wire, list, unset }: WireOfList): Rows {
  if (!list || modeOn({ wire, unset }) !== "each") return []
  const written = writtenOut(list, wire)
  if (written) return rowsThatRun(written, pickOf(wire), unset) ?? []
  const rows = picked(list.rows, wire)
  return valueCount(rows) > 1 || (isMadeRows(rows) && rows.open) ? rows : []
}

/** What a wire hands a run that no list makes (`readWire` without a row). */
export function rowsHandedOn({ wire, list, unset }: WireOfList): RowsRead {
  if (!list) return "shown"
  const written = writtenOut(list, wire)
  if (written) return rowsOf(readWire(written, pickOf(wire), unset, undefined))
  const mode = modeOn({ wire, unset })
  if (mode === "all") return pickedOr(withoutBlanks(list.rows), wire)
  if (mode === "last" && list.selected === "shown") return "shown"
  if (mode !== "each") return oneOf(list.rows)
  if (list.alone === "shown" && isDefaultSelectorConfig(pickOf(wire))) return "shown"
  const taken = pickedOr(withoutBlanks(list.rows), wire)
  return typeof taken === "string" ? taken : oneOf(taken)
}

/** The rows a wire gives a List's column, blank ones kept (`columnRows`). */
export function rowsIntoColumn({ wire, list }: Pick<WireOfList, "wire" | "list">): RowsRead {
  if (!list) return "shown"
  const written = writtenOut(list, wire)
  if (written) return rowsOf(columnRows(written, pickOf(wire)))
  const mode = wireModeOf(pickOf(wire), "each")
  if (mode === "last" && list.selected === "shown") return "shown"
  return mode === "last" || mode === "item" ? oneOf(list.rows) : pickedOr(list.rows, wire)
}

/** What a wire hands a step of `targetType` that gathers a list in one run (`gatherWire`). */
export function rowsGathered({ wire, list }: Pick<WireOfList, "wire" | "list">, targetType: string, unset?: WireDefault): RowsRead {
  if (!list) return "shown"
  const written = writtenOut(list, wire)
  if (written) return rowsOf(gatherWire(written, pickOf(wire), targetType, unset))
  const takes = takenBy(targetType)
  if (takes === "named" && modeOn({ wire, unset: unset ?? "each" }) !== "each") return rowsHandedOn({ wire, list, unset: unset ?? "each" })
  return takes === "every" ? withoutBlanks(list.rows) : pickedOr(withoutBlanks(list.rows), wire)
}
