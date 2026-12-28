/**
 * What the outputs of a graph hand on to the wires that leave them, for a run
 * that has not started: what `video-run-start.ts` reads the inputs of a Generate
 * Video node from.
 *
 * An output hands on one value, and some hold a list: a value per row, "" in a
 * row that has none. Either is what the run will find there:
 *  - a node this run makes hands on a value of its medium, and a list when it
 *    makes several (one per run of its own, or as many as its settings ask for),
 *    counted and never written out (`MadeRows`). One whose settings do not say
 *    how many (Extract Field, a list operation, a scrape's records) is taken to
 *    hand on again, while it runs once, the list it holds now, else one item
 *    at least;
 *  - any other node hands on what it holds now, as the run engine reads it;
 *  - a List hands on its column, typed or brought by a wire, a Group or a
 *    Collect what its members of the pip's medium hold;
 *  - a Teleport pair is the wire behind it. A frozen pair cuts that wire: what
 *    still comes through is what the engine reads off its Receive.
 *
 * Where the browser and the server read one graph otherwise than each other is
 * said in `run-engine-reading.ts`, one fact a field, and asked of `engine` here.
 *
 * Each output is read once, however many wires leave it, and after those behind
 * it (`readBehind`): the walk grows with the graph, a chain of thousands is no
 * call inside a call, and one that comes back on itself ends with nothing.
 */
import { getOutputType } from "@nodaro/shared/apps"
import { declaredJsonOutput, FAN_OUT_EACH_TYPES, isListOutputHandle, ownsItsList, withWiredSettings } from "@nodaro/shared/nodes"
import { listColumnMediaType } from "@nodaro/shared/video"
import { isCollectInEdge, liveRowColumn, parseGroupHandle, splitByLoopDelimiter } from "@nodaro/shared/workflow"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { runningNodeIdsOf } from "./measured-wire-length"
import { itemsOfOneRun, PRODUCER_FAN_OUT } from "./node-fan-out"
import { outputsListed, runsOfNode, type NodeRuns } from "./node-run-lists"
import { ENTITY_PICTURE_TYPES, isPictureSet, outputMedium } from "./output-medium"
import type { RunEngineReading } from "./run-engine-reading"
import { savedListRows, savedStringList } from "./saved-string-list"
import { bypassTeleports, isTeleportNodeType, teleportOrigins, type TeleportOrigin } from "./teleport-bypass"
import { hasText, isItemsPip, isOpen, itemOf, MADE_WORDS, modeOf, picked, picksOne, readable, rowCount, valueAt, valueCount, withoutBlanks, type MadeRows, type Rows } from "./video-start-rows"

/** A graph node as this rule reads it: a Group's members name it in `parentId`. */
export interface VideoStartGraphNode extends EstimateGraphNode {
  readonly parentId?: string | null
}

/**
 * What a list is read for: how many runs an Each wire makes (`runs`), the value
 * one of them takes (`row`), or the rows it fills a List's column with
 * (`column`). An engine may read each from another place.
 */
export type ListRead = "runs" | "row" | "column"

/** How the engine that will run the graph reads it: its wires (`engine`), and the node a wire comes from. */
export interface VideoStartReaders {
  readonly engine: RunEngineReading
  /** Whether a node of this type is run to make its output. An upload, a List or a picker never is, though a run's set may name it. */
  readonly makesOutput: (type: string) => boolean
  /** What a node that does not run hands on from this pip: the engine's own reading. */
  readonly heldOutput: (source: VideoStartGraphNode, sourceHandle: string | null | undefined) => string | undefined
  /** The list such a node hands on from this pip, by row: the engine's own reading; none where it reads the one value. */
  readonly heldList?: (source: VideoStartGraphNode, sourceHandle: string | null | undefined, read: ListRead) => readonly string[] | undefined
  /** Whether the run waits for this input to be filled (a picture an app's user adds): given, though it is empty now. */
  readonly filledBeforeRun?: (source: VideoStartGraphNode) => boolean
  /** How many rows the user of an app is taken to write in this List in place of those it holds: words in each, and no picture or clip. */
  readonly rowsToCome?: (list: VideoStartGraphNode) => number | undefined
  /** Whether the start of the run clears the cells of this List that a wire filled last time, as the editor's does. Else it is made from them, where the wire brings nothing. */
  readonly clearsCells?: (list: VideoStartGraphNode) => boolean
}

/** What one output hands on. */
export interface HandedOn {
  /** Its one value: what a wire takes that goes through no list. */
  readonly one: () => string | undefined
  readonly list: (read: ListRead) => Rows | undefined
  /** The list that a run takes one value of: the blanks are left out of it, and of each List it comes through. */
  readonly values: () => Rows | undefined
  /** Whether its one value is a text the run writes: a List's column splits it into rows that nothing counts before. */
  readonly written: () => boolean
}

/** The graph as the rule reads it, indexed once for every video node in it. */
export interface StartGraph {
  readonly engine: RunEngineReading
  /** The wires of the graph, a live Teleport pair as the wire behind it. */
  readonly edges: readonly FanOutGraphEdge[]
  readonly nodeOf: (nodeId: string) => VideoStartGraphNode | undefined
  /** The wires into a node. A live Teleport pair is the wire behind it, so one that still leaves a Teleport leaves a frozen pair. */
  readonly wiresInto: (nodeId: string) => readonly FanOutGraphEdge[]
  /** The node, and its pip, that feeds a frozen pair. */
  readonly behindPair: (nodeId: string) => TeleportOrigin | null
  readonly outputOf: (nodeId: string, pip: string | null | undefined) => HandedOn
  /** The outputs one hands on what it has from: a Group's or a Collect's image members, the wires into a List's column, what feeds a frozen pair. */
  readonly readsFrom: (nodeId: string, pip: string | null | undefined) => readonly OutputPip[]
  /** The texts typed into a List's first column: what both engines read of it where they follow no wire. */
  readonly typedTexts: (list: VideoStartGraphNode) => Rows
}

/** One output of a node. */
export type OutputPip = Pick<FanOutGraphEdge, "source" | "sourceHandle">

/** What stands for a value the run makes: a link where its own is one, since a list of links and a list of words drive a run differently. */
const MADE: Readonly<Record<string, string>> = { image: "https://made/picture.png", video: "https://made/clip.mp4", audio: "https://made/sound.mp3" }

/** A list that nothing counts before the run. */
const oneAtLeast = (item: string): MadeRows => ({ count: 1, item, open: true })

/** Whether an output's picture joins the references of a run where nothing else is said of it: an entity's, and a whole set. */
export const joinsReferences = (type: string, pip: string | null | undefined): boolean => ENTITY_PICTURE_TYPES.has(type) || isPictureSet(type, pip)

const dataOf = (node: VideoStartGraphNode): Readonly<Record<string, unknown>> => (node.data ?? {}) as Readonly<Record<string, unknown>>

/** Extract Field, a Selector, Site Capture, …: a run gives them as many items as it finds, so only the list they hold now says how many. */
const listsWhatItFinds = (type: string, pip: string | null | undefined): boolean =>
  ownsItsList(type) || (FAN_OUT_EACH_TYPES.has(type) && !Object.hasOwn(PRODUCER_FAN_OUT, type)) || listsRecords(type, pip)

/** The nodes whose JSON is a list of the records they find. */
const RECORD_TYPES: ReadonlySet<string> = new Set(["web-scrape", "meta-ads-scrape", "instagram-scrape"])

/** Such a JSON is a list to an Each wire alone: a run each. A List's column takes it as one value. */
const listsRecords = (type: string, pip: string | null | undefined): boolean => RECORD_TYPES.has(type) && declaredJsonOutput(type, pip) !== undefined

/** An Extract Field that takes one text of what it reads, whatever it finds: neither its list nor its JSON, an array of which is a list. */
const takesOneText = (source: VideoStartGraphNode): boolean => source.type === "extract-field" && !["list", "json"].includes(dataOf(source).outputType as string)

/**
 * The outputs that list what one text or one JSON holds, read off the first run
 * of a node that runs several times: Generate Text's `items`, a script's scenes
 * on an Each wire, a Split Text's parts where they say how many runs there are,
 * and an Extract Field's list, unless what it found last time (`found`) shows
 * that it has no row for every record: then each run hands on a value.
 */
function listsFirstRun(source: VideoStartGraphNode, pip: string | null | undefined, read: ListRead, found: Rows | undefined): boolean {
  const type = source.type ?? ""
  if (type === "split-text") return read === "runs"
  if (type === "extract-field") return dataOf(source).outputType === "list" && (!found || savedStringList(dataOf(source).__alignedListResults) !== undefined)
  return isItemsPip(type, pip) && (type === "llm-chat" || read !== "column")
}

/**
 * The outputs a run leaves empty, by the node's own settings: Image Overlay's
 * mask with the mask off, and the frames of a cut list made with Frames off
 * (its default). A Scene is made outside the workflow: its run makes nothing.
 */
function leavesEmpty(source: VideoStartGraphNode, pip: string | null | undefined): boolean {
  const data = dataOf(source)
  if (source.type === "scene") return true
  if (source.type === "image-overlay") return pip === "mask" && data.maskMode === "none"
  return (pip === "firstFrames" || pip === "lastFrames") && data.frames !== true
}

/** What a run makes on this pip, one of it. */
function madeOn(source: VideoStartGraphNode, pip: string | null | undefined): string {
  const medium = outputMedium(source, pip)
  return Object.hasOwn(MADE, medium) ? MADE[medium] : MADE_WORDS
}

interface ListColumn {
  readonly handleId?: unknown
  readonly type?: string
  readonly splitDelimiter?: string
  /** The node whose wire fills the column, as the editor notes it. */
  readonly connectedSourceId?: unknown
}

interface ListTable {
  readonly columns: readonly ListColumn[] | undefined
  /** The place of each column by its handle, the first of two that share one. */
  readonly placeOf: ReadonlyMap<unknown, number>
  readonly rows: readonly string[][]
  /** How many rows there are when one stands for them all (`rowsToCome`). */
  readonly alike?: number
}

/** A List's table as a run finds it: with the cells a wire filled last time, unless its start clears them (`clears`). The oldest Lists hold one text, an item per line. */
function tableOf(list: VideoStartGraphNode, clears: boolean, toCome?: number): ListTable {
  const data = (list.data ?? {}) as { readonly columns?: unknown; readonly rows?: unknown; readonly items?: unknown }
  const columns = Array.isArray(data.columns) ? data.columns.map((column) => (column ?? {}) as ListColumn) : undefined
  const placeOf = new Map((columns ?? []).map((column, i) => [column.handleId, i] as const).reverse())
  const cleared = (rows: readonly string[][]) => rows.map((row) => row.map((cell, index) => (columns?.[index]?.connectedSourceId ? "" : cell)))
  if (toCome !== undefined) {
    const written = (columns?.length ? columns : [{}]).map((column: ListColumn) => (listColumnMediaType("list", data, column.handleId as string) ? "" : MADE_WORDS))
    return { columns, placeOf, rows: cleared([written]), alike: toCome }
  }
  const rows = savedListRows(data.rows)
  if (!columns && rows.length === 0 && typeof data.items === "string") return { columns, placeOf, rows: data.items.split("\n").filter(hasText).map((item) => [item]) }
  return { columns, placeOf, rows: clears ? cleared(rows) : rows }
}

/** What is typed into a column of a List: by row, or its values alone. */
function cellsOf({ rows, alike }: ListTable, column: number, byRow: boolean): Rows {
  const values = rows.map((row) => row[column] ?? "").filter(hasText)
  if (alike !== undefined) return values.length > 0 ? { count: alike, item: values[0]! } : []
  return byRow ? liveRowColumn(rows, column) : values
}

/** An output that is not a List's. */
const handing = (one: HandedOn["one"], list: HandedOn["list"] = () => undefined, written: HandedOn["written"] = () => false): HandedOn => ({
  one,
  list,
  values: () => {
    const rows = list("column")
    return rows && withoutBlanks(rows)
  },
  written,
})
const NOTHING = handing(() => undefined)

/** `read`, asked once. A question that comes back on itself is answered with `meanwhile`. */
function once<T>(read: () => T, meanwhile: T): () => T {
  let answer = meanwhile
  let asked = false
  return () => {
    if (!asked) {
      asked = true
      answer = read()
    }
    return answer
  }
}

/** `items` under the key each one has; an item with none is left out. */
function grouped<T>(items: readonly T[], keyOf: (item: T) => string | null | undefined): (key: string) => readonly T[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    if (!key) continue
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return (key) => groups.get(key) ?? []
}

export function startGraphOf(
  nodes: readonly VideoStartGraphNode[],
  drawnEdges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  readers: VideoStartReaders,
): StartGraph {
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const))
  const nodeOf = (nodeId: string) => nodeById.get(nodeId)
  const edges = bypassTeleports(nodes, drawnEdges)
  const wiresInto = grouped(edges, (e) => e.target)
  const childrenOf = grouped(nodes, (n) => n.parentId)
  const behindPair = teleportOrigins((id) => nodeOf(id)?.type, edges)
  const running = runningNodeIdsOf(nodes, rerunIds)
  const { engine } = readers
  const outputs = new Map<string, HandedOn>()
  /** The outputs `readBehind` has come by, and those of them that wait for what is behind them. */
  const behindRead = new Set<string>()
  const waiting = new Set<string>()
  const runs = new Map<string, () => NodeRuns>()
  /** Each List's table is read once, whichever of its columns are asked for. */
  const tables = new Map<string, ListTable>()
  const tableIn = (list: VideoStartGraphNode): ListTable => {
    const table = tables.get(list.id) ?? tableOf(list, readers.clearsCells?.(list) ?? false, readers.rowsToCome?.(list))
    tables.set(list.id, table)
    return table
  }
  const keyOf = (nodeId: string, pip: string | null | undefined) => JSON.stringify([nodeId, pip ?? ""])
  const wiresOnInput = grouped(edges, (e) => (nodeOf(e.target)?.type === "list" ? keyOf(e.target, e.targetHandle) : undefined))

  const isMade = (source: VideoStartGraphNode): boolean => running.has(source.id) && readers.makesOutput(source.type ?? "")

  const outputOf = (nodeId: string, pip: string | null | undefined): HandedOn => {
    const key = keyOf(nodeId, pip)
    if (waiting.has(key)) return NOTHING
    const known = outputs.get(key)
    if (known) return known
    const source = nodeOf(nodeId)
    const output = source ? readOutput(source, pip) : NOTHING
    outputs.set(key, output)
    return output
  }

  const readOutput = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const type = source.type ?? ""
    if (readers.filledBeforeRun?.(source)) return handing(() => MADE.image, () => (FAN_OUT_EACH_TYPES.has(type) ? oneAtLeast(MADE.image) : undefined))
    if (type === "list") return columnOutput(source, pip)
    if (type === "group" || type === "collect") return membersOutput(source, pip)
    if (!isMade(source)) return heldNow(source, pip)
    if (isTeleportNodeType(type)) return throughPair(source.id)
    return leavesEmpty(source, pip) ? NOTHING : madeByRun(source, pip)
  }

  const heldNow = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const listFor = (read: ListRead) => once(() => readable(() => readers.heldList?.(source, pip, read)), undefined)
    const lists = { runs: listFor("runs"), row: listFor("row"), column: listFor("column") }
    return handing(once(() => readable(() => readers.heldOutput(source, pip)), undefined), (read) => lists[read]())
  }

  /** What feeds the pair of a Receive the run makes, behind a frozen Send, but for a picture that is given as a reference. */
  const pairFedBy = (receiveId: string): TeleportOrigin | undefined => {
    const origin = behindPair(receiveId)
    const type = origin && nodeOf(origin.nodeId)?.type
    return origin && type && !joinsReferences(type, origin.sourceHandle) ? origin : undefined
  }

  /** Such a Receive hands on the first value of what feeds the pair. */
  const throughPair = (receiveId: string): HandedOn => {
    const origin = pairFedBy(receiveId)
    if (!origin) return NOTHING
    const type = nodeOf(origin.nodeId)?.type
    const fed = () => outputOf(origin.nodeId, origin.sourceHandle)
    const first = () => {
      const rows = type === "list" ? fed().list("row") : undefined
      return (rows && valueAt(withoutBlanks(rows), 0)) ?? fed().one()
    }
    return handing(once(first, undefined), undefined, once(() => fed().written(), false))
  }

  /** How many times the run runs a node. Asked of one that waits for itself: once. */
  const runsOf = (source: VideoStartGraphNode): NodeRuns => {
    const read = runs.get(source.id) ?? once<NodeRuns>(() => {
      readBehind(outputsListed(graph, source))
      return runsOfNode(graph, withWiredSettings(source, nodes, wiresInto(source.id)))
    }, { count: 1, open: false })
    runs.set(source.id, read)
    return read()
  }

  const madeByRun = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const type = source.type ?? ""
    const held = listsWhatItFinds(type, pip) ? heldNow(source, pip) : NOTHING
    const last = held.list("runs")
    const found = last && valueCount(last) > 0 ? last : undefined
    const item = (found && valueAt(withoutBlanks(found), 0)) ?? madeOn(source, pip)
    const listed = (read: ListRead) => once((): Rows | undefined => {
      const rows = rowsMade(source, pip, read, found, item)
      // One item is no list, but where one run makes a list (a split image's layers). The runs are counted by the rows that have one.
      const count = read === "runs" ? valueCount(rows) : rowCount(rows)
      return count > 1 || isOpen(rows) || (read !== "column" && isListOutputHandle(type, pip)) || (read === "runs" && type === "content-ideas") ? rows : undefined
    }, undefined)
    const lists = { runs: listed("runs"), row: listed("row"), column: listed("column") }
    // JSON is one value, not a text to split.
    const written = !found && item === MADE_WORDS && declaredJsonOutput(type, pip) === undefined
    return handing(found ? held.one : () => item, (read) => lists[read](), () => written)
  }

  /**
   * The rows a node that the run makes hands on, each of them `item`: a value of
   * each of its runs when there are several, else the list its one run makes,
   * `found` again where it lists what it finds. Open when nothing says before
   * the run how many there are.
   */
  const rowsMade = (source: VideoStartGraphNode, pip: string | null | undefined, read: ListRead, found: Rows | undefined, item: string): Rows => {
    const type = source.type ?? ""
    const some = (count: number, open = false): MadeRows => ({ count, item, open })
    if (listsFirstRun(source, pip, read, found)) return found ?? some(1, true)
    const ofOneRun = itemsOfOneRun(source, pip, nodes, edges, rerunIds)
    if (type === "split-media") return some(ofOneRun ?? 1)
    const times = runsOf(source)
    // Every run's list, one after the other; of each run a List's column takes one item.
    if (isListOutputHandle(type, pip)) return some(read === "column" ? times.count : times.count * (ofOneRun ?? 1), times.open)
    // It runs as often as is known, at least, and maybe as often as it took to make the list it holds.
    if (times.open) return some(Math.max(times.count, found ? valueCount(found) : Math.min(2, ofOneRun ?? 1)), true)
    if (times.count > 1) return some(times.count)
    if (read === "column" && listsRecords(type, pip)) return some(1)
    return found ?? some(ofOneRun ?? 1, ofOneRun === undefined && listsWhatItFinds(type, pip) && !takesOneText(source))
  }

  /** The members of a Group or a Collect that are of the medium its pip names. */
  const membersOf = (source: VideoStartGraphNode, pip: string | null | undefined): readonly OutputPip[] => {
    const medium = parseGroupHandle(pip)
    const members = source.type === "group"
      ? childrenOf(source.id).map((n) => ({ source: n.id, sourceHandle: undefined }))
      : wiresInto(source.id).filter(isCollectInEdge)
    return members.filter((member) => medium !== undefined && getOutputType(nodeOf(member.source)?.type ?? undefined) === medium)
  }

  /** What they hold: all of it, an empty one kept in its place, or the first there is, which a List's column splits as it splits that member's own. */
  const membersOutput = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const held = () => membersOf(source, pip).map((member) => outputOf(member.source, member.sourceHandle))
    if (engine.listsMembers) {
      const values = once(() => held().map((output) => output.one()).filter((value) => value !== undefined), [])
      return { one: () => values()[0], list: values, values, written: () => false }
    }
    const first = once(() => held().find((output) => hasText(output.one())), undefined)
    return handing(() => first()?.one(), undefined, () => first()?.written() ?? false)
  }

  /** The wires that fill a List's column: its own, and the older `in` one where the engine reads it. */
  const wiresIntoColumn = (list: VideoStartGraphNode, { columns, placeOf }: ListTable, pip: string | null | undefined) => {
    const on = (handle: string) => wiresOnInput(keyOf(list.id, handle))[0]
    return { own: placeOf.has(pip) ? on(`${pip}_in`) : undefined, older: engine.listsOlderWire || (columns && pip) ? on("in") : undefined }
  }

  /** The outputs behind one: those it hands on, or whose lists say how often the run makes it. */
  const behindOf = ({ source, sourceHandle }: OutputPip): readonly OutputPip[] => {
    const node = nodeOf(source)
    return [...readsFrom(source, sourceHandle), ...(node && isMade(node) ? outputsListed(graph, node) : [])]
  }

  /** Reads these outputs and all behind them, the farthest first: each has its answer before another asks for it. One that has none behind it is read as it is asked. */
  const readBehind = (behind: readonly OutputPip[]): void => {
    const open: Array<OutputPip & { readonly behindIsRead?: true }> = [...behind]
    for (let next = open.pop(); next; next = open.pop()) {
      const { source, sourceHandle, behindIsRead } = next
      const key = keyOf(source, sourceHandle)
      if (behindIsRead) {
        waiting.delete(key)
        const output = outputOf(source, sourceHandle)
        output.one()
        output.list("column")
        output.values()
        continue
      }
      if (behindRead.has(key)) continue
      behindRead.add(key)
      const further = behindOf(next)
      if (further.length === 0) continue
      waiting.add(key)
      open.push({ source, sourceHandle, behindIsRead: true })
      for (const output of further) open.push(output)
    }
  }

  /** A List's column: what the wire into it brings, else the older `in` one, else the cells typed into it. By row, or its values alone. */
  const columnOutput = (list: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const table = tableIn(list)
    const { columns, placeOf, rows } = table
    const named = (pip ? placeOf.get(pip) : undefined) ?? -1
    const cells = (byRow: boolean): Rows => {
      readBehind(readsFrom(list.id, pip))
      const { own, older } = wiresIntoColumn(list, table, pip)
      const brought = (own && broughtBy(own, columns, byRow)) ?? (older && broughtBy(older, columns, false))
      if (brought) return brought
      if (named < 0) {
        // One text is no list: it is handed on as the first cell.
        const texts = engine.listsFirstColumn ? typedTexts(list) : []
        return rowCount(texts) > 1 ? texts : []
      }
      const typed = cellsOf(table, named, byRow)
      return valueCount(typed) > 0 ? typed : []
    }
    return {
      one: () => (engine.readsFirstCell && named > 0 ? undefined : rows[0]?.[Math.max(named, 0)]),
      list: once(() => cells(true), []),
      values: once(() => cells(false), []),
      written: () => false,
    }
  }

  const typedTexts = (list: VideoStartGraphNode): Rows => cellsOf(tableIn(list), 0, false)

  /** What a wire brings a List's column: the list its source hands on, whole, or its one value, split by the column's delimiter. */
  const broughtBy = (wire: FanOutGraphEdge, columns: readonly ListColumn[] | undefined, byRow: boolean): Rows | undefined => {
    const type = nodeOf(wire.source)?.type ?? ""
    const output = outputOf(wire.source, wire.sourceHandle)
    const one = (engine.readsFirstCell && type === "list" ? outputOf(wire.source, undefined) : output).one()
    const older = wire.targetHandle === "in"
    if (engine.followsListModes && picksOne(wire)) {
      const rows = modeOf(wire) === "last" ? undefined : output.values()
      const item = (rows && itemOf(rows, wire)) ?? one
      return hasText(item) ? [item] : undefined
    }
    const comesWhole = isItemsPip(type, wire.sourceHandle)
    const whole = !older || engine.listsOlderWire || comesWhole
    const rows = (whole ? (byRow ? output.list("column") : output.values()) : undefined) ?? []
    // Counted before it is picked from, a List's one typed cell is its one value, and one blank row is no list. Generate Text's one item is a list still.
    const isOne = engine.countsBeforePick && !comesWhole && rowCount(rows) === 1 && !isOpen(rows) && (valueCount(rows) === 0 || valueAt(rows, 0) === one)
    const taken = isOne ? [] : picked(rows, wire)
    if (rowCount(taken) > 0) return taken
    // The pick keeps none of the fewest items there can be, and some of more.
    if (isOpen(taken)) return oneAtLeast(valueAt(rows, 0) ?? MADE_WORDS)
    if (output.written()) return oneAtLeast(MADE_WORDS)
    const parts = hasText(one) ? splitByLoopDelimiter(one, columns) : []
    const split = older && !engine.listsOlderWire ? picked(parts, wire) : parts
    return rowCount(split) > 0 ? split : undefined
  }

  const readsFrom = (nodeId: string, pip: string | null | undefined): readonly OutputPip[] => {
    const source = nodeOf(nodeId)
    if (source?.type === "list") {
      const { own, older } = wiresIntoColumn(source, tableIn(source), pip)
      return [own, older].filter((wire) => wire !== undefined)
    }
    if (source?.type === "group" || source?.type === "collect") return parseGroupHandle(pip) === "image" ? membersOf(source, pip) : []
    const fedBy = source && isTeleportNodeType(source.type) && isMade(source) ? pairFedBy(nodeId) : undefined
    return fedBy ? [{ source: fedBy.nodeId, sourceHandle: fedBy.sourceHandle }] : []
  }

  const graph: StartGraph = { engine, edges, nodeOf, wiresInto, behindPair, outputOf, readsFrom, typedTexts }
  return graph
}
