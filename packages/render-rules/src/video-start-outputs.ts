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
import { resolveEffectiveSourceType } from "@nodaro/shared/entities"
import { declaredJsonOutput, FAN_OUT_EACH_TYPES, listResultsServeHandle, ownsItsList } from "@nodaro/shared/nodes"
import { listColumnMediaType } from "@nodaro/shared/video"
import { isCollectInEdge, liveRowColumn, NO_SPLIT_DELIMITER, parseGroupHandle, resolveSourceThroughConnectedList, splitByLoopDelimiter, VARIABLES_HANDLE_ID } from "@nodaro/shared/workflow"
import type { EditPlanOutputReader, EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { runningNodeIdsOf } from "./measured-wire-length"
import { EACH_WIRE_FAN_OUT, itemsOfOneRun, PRODUCER_FAN_OUT } from "./node-fan-out"
import { isListStep, listStepRows } from "./list-step-rows"
import { itemsBundled, outputsListed, runsOfNode, type ListedRuns } from "./node-run-lists"
import { ENTITY_PICTURE_TYPES, isPictureSet, outputMedium } from "./output-medium"
import { holdsFirstRunJson, listOutputBehind, writesJsonAlone } from "./run-batch-outputs"
import type { RunEngineReading } from "./run-engine-reading"
import { savedListRows, savedStringList } from "./saved-string-list"
import { bypassTeleports, isTeleportNodeType, teleportOrigins, type TeleportOrigin } from "./teleport-bypass"
import type { UseCaseChain } from "./use-case-expand"
import { usecaseResultIsText } from "./use-case-registry"
import { CUTS_CLIPS, hasText, isCapped, isItemsPip, isMadeRows, isOpen, itemOf, MADE_WORDS, modeOf, picked, picksOne, pricedAtLeast, pricedCount, readable, rowCount, runsEachItem, valueAt, valueCount, withoutBlanks, type MadeRows, type Rows } from "./video-start-rows"
import { withSettingsWired } from "./wired-settings"

/** A graph node as this rule reads it: a Group's members name it in `parentId`, the steps an estimate reads a use-case node as name that one in `partOf`. */
export interface VideoStartGraphNode extends EstimateGraphNode {
  readonly parentId?: string | null
  readonly partOf?: UseCaseChain
}

/**
 * What a list is read for: how many runs an Each wire makes (`runs`), the value
 * one of them takes (`row`), the rows it fills a List's column with (`column`),
 * or the items a list step takes in, whatever the wire's mode (`gathered`). An
 * engine may read each from another place.
 */
export type ListRead = "runs" | "row" | "column" | "gathered"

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
  /** What an Edit Plan that does not run hands on, where its cut says how long a clip is: the one saved in it when this is left out. */
  readonly planOutputOf?: EditPlanOutputReader
}

/** What the one value of an output is that the run writes. */
export type Written = "words" | "json"

/** What one output hands on. */
export interface HandedOn {
  /** Its one value: what a wire takes that goes through no list. */
  readonly one: () => string | undefined
  readonly list: (read: ListRead) => Rows | undefined
  /** The list that a run takes one value of: the blanks are left out of it, and of each List it comes through. */
  readonly values: () => Rows | undefined
  /** What its one value is, where the run writes it: a List's column may split it into rows that nothing counts before. */
  readonly written: () => Written | undefined
}

/** The graph as the rule reads it, indexed once for every video node in it. */
export interface StartGraph {
  readonly engine: RunEngineReading
  readonly nodeOf: (nodeId: string) => VideoStartGraphNode | undefined
  /** The wires into a node. A live Teleport pair is the wire behind it, so one that still leaves a Teleport leaves a frozen pair. */
  readonly wiresInto: (nodeId: string) => readonly FanOutGraphEdge[]
  /** The wire a drawn one is read as: the one behind the live Teleport pair it leaves, or a use-case node's own in place of its step's, else itself. */
  readonly wireOf: (drawn: FanOutGraphEdge) => FanOutGraphEdge
  /** The node, and its pip, that feeds a frozen pair. */
  readonly behindPair: (nodeId: string) => TeleportOrigin | null
  readonly outputOf: (nodeId: string, pip: string | null | undefined) => HandedOn
  /** The outputs one hands on what it has from: a Group's or a Collect's image members, the wires into a List's column, what feeds a frozen pair. */
  readonly readsFrom: (nodeId: string, pip: string | null | undefined) => readonly OutputPip[]
  /** Reads these outputs, and all behind them first: no answer about them is then a call inside a call, however long the chain. */
  readonly readBehind: (outputs: readonly OutputPip[]) => void
  /** The texts typed into a List's first column: what both engines read of it where they follow no wire. */
  readonly typedTexts: (list: VideoStartGraphNode) => Rows
  /** How many rows a List has, the blank ones too. */
  readonly rowsIn: (list: VideoStartGraphNode) => number
  /** Whether a node does not run for want of a clip: it cuts those of a clips plan that keeps none, or is behind one that does. */
  readonly isStopped: (nodeId: string) => boolean
  /** The use-case node that a node is a step of. */
  readonly useCaseOf: (nodeId: string) => VideoStartGraphNode | undefined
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

/** The frame of each shot of a clip, on the two outputs of a cut list: as many as it has shots. */
const listsShots = (pip: string | null | undefined): boolean => pip === "firstFrames" || pip === "lastFrames"

/** The scrapers, whose JSON is a list of the records they find. */
const RECORD_TYPES: ReadonlySet<string> = new Set(["web-scrape", "meta-ads-scrape", "instagram-scrape"])

/** A JSON that lists what the run finds: records, chapters, the frames of shots. It is a list to an Each wire, from whichever output of the node: a run each. A List's column takes one value there. */
const listsInJson = (type: string, pip: string | null | undefined): boolean => RECORD_TYPES.has(type) || usecaseResultIsText(type) || listsShots(pip)

/** Extract Field, a Selector, Site Capture, …: a run gives them as many items as it finds, so only the list they hold now says how many. */
const listsWhatItFinds = (type: string, pip: string | null | undefined): boolean =>
  ownsItsList(type) || (type === "ugc-clips" && (!pip || pip === "clips")) || (FAN_OUT_EACH_TYPES.has(type) && !Object.hasOwn(PRODUCER_FAN_OUT, type)) || listsInJson(type, pip)

/** The lists that an Each wire reads as one though they hold a single item, so that a pick which names it twice makes two runs of it. */
const listsOne = (type: string, pip: string | null | undefined, read: ListRead): boolean =>
  read !== "column" && (listOutputBehind(type, pip) !== undefined || Object.hasOwn(EACH_WIRE_FAN_OUT, type) || listsInJson(type, pip) || (read === "runs" && type === "content-ideas"))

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
  return listsShots(pip) && data.frames !== true
}

/** The nodes that hand a wire which names none of their outputs the words they have beside their JSON. */
const WORDS_WHEN_UNNAMED: ReadonlySet<string> = new Set(["collection-read", "competitor-read", "content-recipe", "inspiration-read", "telegram-channel-feed", "transcribe"])

const handsOnJson = (type: string, pip: string | null | undefined): boolean =>
  declaredJsonOutput(type, pip) !== undefined && !(!pip && WORDS_WHEN_UNNAMED.has(type))

/** What a run makes on this pip, one of it. */
function madeOn({ type, data }: VideoStartGraphNode, pip: string | null | undefined): string {
  // The transcript or the edit beside a render's clip is no clip.
  if (pip && declaredJsonOutput(type, pip) !== undefined) return MADE_WORDS
  const medium = outputMedium({ type: resolveEffectiveSourceType(type, pip), data }, pip)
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

/** Whether a List's column may find several rows in what the run writes: not where it splits no text, nor where it splits at a line break and gets a JSON, which is one line. */
function splitsWritten(columns: readonly ListColumn[] | undefined, written: Written | undefined): boolean {
  const delimiter = columns?.find(({ type }) => (type ?? "text") === "text")?.splitDelimiter ?? "\n"
  return written !== undefined && delimiter !== NO_SPLIT_DELIMITER && !(written === "json" && delimiter.includes("\n"))
}

/** What is typed into a column of a List: by row, or its values alone. */
function cellsOf({ rows, alike }: ListTable, column: number, byRow: boolean): Rows {
  const values = rows.map((row) => row[column] ?? "").filter(hasText)
  if (alike !== undefined) return values.length > 0 ? { count: alike, item: values[0]! } : []
  return byRow ? liveRowColumn(rows, column) : values
}

/** An output that is not a List's. */
const handing = (one: HandedOn["one"], list: HandedOn["list"] = () => undefined, written: HandedOn["written"] = () => undefined): HandedOn => ({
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
  // The steps an estimate reads a use-case node as are inside it: the wires onto and out of them are that node's, as it is drawn.
  const chainOf = new Map(nodes.flatMap((n) => (n.partOf ? [[n.id, n.partOf] as const] : [])))
  const chains = [...new Set(chainOf.values())]
  const drawnNodes: readonly VideoStartGraphNode[] = chains.length === 0 ? nodes : [...nodes, ...chains.map(({ node }) => node)]
  const nodeById = new Map(drawnNodes.map((n) => [n.id, n] as const))
  const nodeOf = (nodeId: string) => nodeById.get(nodeId)
  const edges = bypassTeleports(nodes, chains.length === 0 ? drawnEdges : [...drawnEdges, ...chains.flatMap(({ wires }) => wires)])
  const isInside = ({ source, target }: FanOutGraphEdge) => chainOf.get(source) === chainOf.get(target)
  const leavingNode = (wire: FanOutGraphEdge): FanOutGraphEdge => {
    const chain = isInside(wire) ? undefined : chainOf.get(wire.source)
    const output = chain?.outputs.find(({ step, stepPip }) => step === wire.source && stepPip === (wire.sourceHandle ?? null))
    return chain && output ? { ...wire, source: chain.node.id, sourceHandle: output.pip } : wire
  }
  const wires = chains.length === 0 ? edges : edges.filter((wire) => !chainOf.has(wire.target) || isInside(wire)).map(leavingNode)
  const wiresInto = grouped(wires, (e) => e.target)
  const behindDrawn = once(() => new Map(edges === drawnEdges ? [] : drawnEdges.map((drawn, i) => [drawn, edges[i]!] as const)), new Map<FanOutGraphEdge, FanOutGraphEdge>())
  const childrenOf = grouped(drawnNodes, (n) => n.parentId)
  const behindPair = teleportOrigins((id) => nodeOf(id)?.type, wires)
  const running = runningNodeIdsOf(drawnNodes, chains.length === 0 ? rerunIds : new Set([...rerunIds].flatMap((id) => [id, chainOf.get(id)?.node.id ?? id])))
  const { engine } = readers
  const outputs = new Map<string, HandedOn>()
  /** The outputs `readBehind` has come by, and those of them that wait for what is behind them. */
  const behindRead = new Set<string>()
  const waiting = new Set<string>()
  const runs = new Map<string, () => ListedRuns>()
  /** Each List's table is read once, whichever of its columns are asked for. */
  const tables = new Map<string, ListTable>()
  const tableIn = (list: VideoStartGraphNode): ListTable => {
    const table = tables.get(list.id) ?? tableOf(list, readers.clearsCells?.(list) ?? false, readers.rowsToCome?.(list))
    tables.set(list.id, table)
    return table
  }
  const keyOf = (nodeId: string, pip: string | null | undefined) => JSON.stringify([nodeId, pip ?? ""])
  const wiresOnInput = grouped(wires, (e) => (nodeOf(e.target)?.type === "list" ? keyOf(e.target, e.targetHandle) : undefined))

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
    const lists = { runs: listFor("runs"), row: listFor("row"), column: listFor("column"), gathered: listFor("gathered") }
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
    return handing(once(first, undefined), undefined, once(() => fed().written(), undefined))
  }

  /** How many times the run runs a node. Asked of one that waits for itself: once. */
  const runsOf = (source: VideoStartGraphNode): ListedRuns => {
    const read = runs.get(source.id) ?? once<ListedRuns>(() => {
      readBehind(outputsListed(graph, source))
      return runsOfNode(graph, withSettingsWired(source, nodes, edges))
    }, { least: 1, count: 1, varies: false, open: false })
    runs.set(source.id, read)
    return read()
  }

  /** What each List hands a list step on from: its own cells, or the wire on its older `in` input while it holds none (`resolveSourceThroughConnectedList`). */
  const gatheredThrough = new Map<string, OutputPip>()
  const behindList = (wire: OutputPip): OutputPip => {
    const passed: string[] = []
    let from = wire
    for (let list = nodeOf(from.source); list?.type === "list"; list = nodeOf(from.source)) {
      const known = gatheredThrough.get(list.id)
      if (known) from = known
      if (known || passed.includes(list.id)) break
      passed.push(list.id)
      // Asked of one List at a time: a walk over the whole graph for each would grow with its square.
      const cells = { id: list.id, type: "list", data: { rows: tableIn(list).rows } }
      const [older] = wiresOnInput(keyOf(list.id, "in"))
      const next = older ? resolveSourceThroughConnectedList<FanOutGraphEdge, { id: string; type: string; data: Record<string, unknown> }>({ ...from, target: "" }, [cells], [older]) : from
      if (next.source === from.source) break
      from = next
    }
    for (const id of passed) gatheredThrough.set(id, from)
    return from
  }

  /** The outputs a list step takes its items from, in the order they are wired. The wire that fills in its settings is none. */
  const gatheredBy = (step: VideoStartGraphNode): readonly OutputPip[] =>
    wiresInto(step.id).filter(({ targetHandle }) => targetHandle !== VARIABLES_HANDLE_ID).map(behindList)

  /** What a list step takes in from one output: all it lists, whatever the wire's mode, or its one value. Of a List with cells of its own the server hands it the first one alone. */
  const itemsGathered = ({ source, sourceHandle }: OutputPip): Rows => {
    const node = nodeOf(source)
    const output = outputOf(source, sourceHandle)
    const list = node?.type === "list" ? undefined : output.list("gathered")
    if (list) return list
    const one = node?.type === "list" ? tableIn(node).rows[0]?.[0] : output.one()
    if (!hasText(one)) return []
    return one === MADE_WORDS ? { count: 1, item: one } : [one]
  }

  /** What a list step hands on: as many items as its rule keeps of those wired to it. Where nothing says how many go in, or nothing is wired, as many as it holds from its last run at least. */
  const listedByStep = (step: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const rows = once((): Rows => {
      const last = heldNow(step, pip).list("runs") ?? []
      const again: MadeRows = { count: Math.max(1, valueCount(last)), item: valueAt(withoutBlanks(last), 0) ?? madeOn(step, pip), open: true }
      const wired = gatheredBy(step)
      if (wired.length === 0) return again
      readBehind(wired)
      const kept = readable(() => listStepRows(withSettingsWired(step, nodes, edges), pip, wired.map(itemsGathered))) ?? again
      return isMadeRows(kept) && isOpen(kept) && !isCapped(kept) ? { ...kept, count: Math.max(kept.count, again.count) } : kept
    }, [])
    const one = () => {
      const items = rows()
      return isMadeRows(items) ? items.item : items[0]
    }
    const listed = (read: ListRead): Rows | undefined => {
      const items = rows()
      return read === "gathered" || isOpen(items) || (read === "runs" ? valueCount(items) : rowCount(items)) > 1 ? items : undefined
    }
    return handing(one, listed, () => (one() === MADE_WORDS ? "words" : undefined))
  }

  const madeByRun = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const type = source.type ?? ""
    if (isListStep(type)) return listedByStep(source, pip)
    const held = listsWhatItFinds(type, pip) ? heldNow(source, pip) : NOTHING
    const last = held.list("runs")
    const listsRecords = RECORD_TYPES.has(type) && declaredJsonOutput(type, pip) === undefined
    // A scrape runs an Each wire once per record from its other outputs too: the records count those runs, and are not what it hands on there.
    const found = !last || valueCount(last) === 0 ? undefined : listsRecords ? { count: rowCount(last), item: madeOn(source, pip) } : last
    const item = (found && valueAt(withoutBlanks(found), 0)) ?? madeOn(source, pip)
    const listed = (read: ListRead) => once((): Rows | undefined => {
      const rows = rowsMade(source, pip, read, found, item)
      // One item is no list, but where the run makes a list whatever it holds (a split image's layers). The runs are counted by the rows that have one.
      const count = read === "runs" ? valueCount(rows) : rowCount(rows)
      return count > 1 || isOpen(rows) || listsOne(type, pip, read) ? rows : undefined
    }, undefined)
    // A List's column is filled with the clips of UGC Clips, whichever of its outputs the wire leaves.
    const column = type === "ugc-clips" && !listsWhatItFinds(type, pip) ? () => outputOf(source.id, "clips").list("column") : listed("column")
    const lists = { runs: listed("runs"), row: listed("row"), column, gathered: listed("gathered") }
    const written = found || item !== MADE_WORDS ? undefined : handsOnJson(type, pip) ? "json" : "words"
    return handing(found && !listsRecords ? held.one : () => item, (read) => lists[read](), () => written)
  }

  const madeInOneRun = (source: VideoStartGraphNode, pip: string | null | undefined, clips: (wire: FanOutGraphEdge) => number) =>
    itemsOfOneRun(source, pip, nodes, edges, rerunIds, readers.planOutputOf, clips)
  const clipsOnWire = (wire: FanOutGraphEdge): number => (modeOf(wire) === "all" ? itemsBundled(graph, wire) : 1)

  /** The outputs whose clips are joined into the recording that is split: how many there are decides how many parts it has. */
  const joinedBefore = (split: VideoStartGraphNode, pip: string | null | undefined): readonly OutputPip[] => {
    const joined: OutputPip[] = []
    madeInOneRun(split, pip, (wire) => (modeOf(wire) === "all" && joined.push(graph.wireOf(wire)), 1))
    return joined
  }

  /**
   * The rows a node that the run makes hands on, each of them `item`: a value of
   * each of its runs when there are several (`run-batch-outputs.ts` says which
   * outputs hold the first run's all the same), else the list its one run makes.
   * Open when nothing says before the run how many there are: then a price
   * counts as many as the graph names, and at least as many as it found last
   * time (`found`) where it lists what it finds.
   */
  const rowsMade = (source: VideoStartGraphNode, pip: string | null | undefined, read: ListRead, found: Rows | undefined, item: string): Rows => {
    const type = source.type ?? ""
    const some = (count: number, open = false, priced = count, capped = false): MadeRows => ({ count, item, open, ...(priced > count && { priced }), ...(open && capped && { capped }) })
    const again = (): MadeRows => ({ ...some(found ? valueCount(found) : 1, true), ...(found && !isMadeRows(found) && { held: found }) })
    const gathers = read === "gathered"
    if (!gathers && listsFirstRun(source, pip, read, found)) return again()
    const list = listOutputBehind(type, pip)
    const ofOneRun = madeInOneRun(source, list ?? pip, clipsOnWire)
    // Its parts are no list to a list step, which takes the first.
    if (type === "split-media") return some(gathers ? 1 : ofOneRun ?? 1)
    const times = runsOf(source)
    if (gathers && list === undefined && !holdsFirstRunJson(type, pip)) {
      // A list step takes a value of each run in, whichever output its wire leaves.
      if (times.varies) return some(times.least, true, Math.max(times.count, found ? valueCount(found) : 1), !times.open && !listsWhatItFinds(type, pip))
      if (times.count > 1) return some(times.count)
      if (listsFirstRun(source, pip, "row", found)) return again()
    }
    // Every run's list, one after the other; of each run a List's column takes one item.
    if (list !== undefined) {
      const ofEach = read === "column" ? 1 : ofOneRun ?? 1
      return some(times.least * ofEach, times.varies, times.count * ofEach, !times.open)
    }
    if (read !== "column" && (holdsFirstRunJson(type, pip) || !listResultsServeHandle(type, pip))) return listsInJson(type, pip) ? again() : some(1)
    const inOneRun = found ? valueCount(found) : ofOneRun ?? 1
    const alone = writesJsonAlone(type)
    if (times.varies) {
      // It runs as often as is known, at least, and maybe as often as it took to make the list it holds.
      return alone ? some(1, true, inOneRun) : some(Math.max(times.least, found ? inOneRun : Math.min(2, inOneRun)), true, Math.max(times.count, inOneRun), !times.open && !listsWhatItFinds(type, pip))
    }
    if (times.count > 1 && !alone) return some(times.count)
    if (times.count > 1) return read === "runs" && listsInJson(type, pip) ? again() : some(1)
    if (read === "column" && listsInJson(type, pip)) return some(1)
    if (takesOneText(source)) return found ?? some(1)
    return found || (ofOneRun === undefined && listsWhatItFinds(type, pip)) ? again() : some(ofOneRun ?? 1)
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
      return { one: () => values()[0], list: values, values, written: () => undefined }
    }
    const first = once(() => held().find((output) => hasText(output.one())), undefined)
    return handing(() => first()?.one(), undefined, () => first()?.written())
  }

  /** The wires that fill a List's column: its own, and the older `in` one where the engine reads it. */
  const wiresIntoColumn = (list: VideoStartGraphNode, { columns, placeOf }: ListTable, pip: string | null | undefined) => {
    const on = (handle: string) => wiresOnInput(keyOf(list.id, handle))[0]
    return { own: placeOf.has(pip) ? on(`${pip}_in`) : undefined, older: engine.listsOlderWire || (columns && pip) ? on("in") : undefined }
  }

  /** The outputs behind one: those it hands on, or whose lists say how often the run makes it. */
  const behindOf = ({ source, sourceHandle }: OutputPip): readonly OutputPip[] => {
    const node = nodeOf(source)
    const handedOn = node?.type === "group" || node?.type === "collect" ? membersOf(node, sourceHandle) : readsFrom(source, sourceHandle)
    return [...handedOn, ...(node && isMade(node) ? (isListStep(node.type) ? gatheredBy(node) : outputsListed(graph, node)) : []), ...(node?.type === "split-media" && isMade(node) ? joinedBefore(node, sourceHandle) : [])]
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
      const ofOwn = own && broughtBy(own, columns, byRow)
      const brought = ofOwn ?? (older && broughtBy(older, columns, false))
      // A wire that may bring nothing leaves the List with the cells it holds. As many as it has rows is what a price counts of a list that nothing measures.
      if (brought) return pricedAtLeast(mayBringNone(ofOwn ? own : older) ? orAsHeld(brought, named < 0 ? [] : cellsOf(table, named, false)) : brought, rowsIn(list))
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
      written: () => undefined,
    }
  }

  /** Whether a run may leave this output empty: words or a JSON it writes, a picture a scrape finds, what a list step keeps. */
  const mayBringNone = (wire: OutputPip | undefined): boolean => {
    const source = wire && nodeOf(wire.source)
    if (!wire || !source || !isMade(source)) return false
    return isListStep(source.type) || RECORD_TYPES.has(source.type ?? "") || outputOf(wire.source, wire.sourceHandle).written() !== undefined
  }

  /** These rows, or as many as there are `held` cells where they are fewer. */
  const orAsHeld = (rows: Rows, held: Rows): Rows =>
    valueCount(held) > pricedCount(rows) ? { count: Math.max(1, rowCount(rows)), item: valueAt(withoutBlanks(rows), 0) ?? MADE_WORDS, open: true, priced: valueCount(held) } : rows

  const typedTexts = (list: VideoStartGraphNode): Rows => cellsOf(tableIn(list), 0, false)
  const rowsIn = (list: VideoStartGraphNode): number => {
    const { rows, alike } = tableIn(list)
    return alike ?? rows.length
  }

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
    if (isOpen(taken)) return pricedAtLeast(oneAtLeast(valueAt(rows, 0) ?? MADE_WORDS), pricedCount(taken))
    if (splitsWritten(columns, output.written())) return oneAtLeast(MADE_WORDS)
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

  /**
   * The nodes that a clips plan with no clip kept leaves without a run: those
   * that cut its clips and, as they make nothing then, those on their Each
   * wires, and on. A plan the run makes keeps every clip. A list operator lists
   * what it is handed all the same.
   */
  const stopped = once((): ReadonlySet<string> => {
    const found = new Set<string>()
    const plans = nodes.filter((n) => n.type === "edit-plan" && !isMade(n))
    if (plans.length === 0) return found
    const wiresFrom = grouped(wires, (e) => e.source)
    const eachFrom = (node: VideoStartGraphNode) => wiresFrom(node.id).filter((wire) => runsEachItem(wire, node))
    const keepsNone = (wire: FanOutGraphEdge) => {
      const clips = outputOf(wire.source, wire.sourceHandle).list("runs") ?? []
      return rowCount(clips) > 0 && valueCount(picked(clips, wire)) === 0
    }
    const open = plans.flatMap(eachFrom).filter((wire) => wire.targetHandle === CUTS_CLIPS && keepsNone(wire))
    for (let wire = open.pop(); wire; wire = open.pop()) {
      const node = nodeOf(wire.target)
      if (!node || found.has(node.id)) continue
      found.add(node.id)
      const type = node.type ?? ""
      if (isMade(node) && !FAN_OUT_EACH_TYPES.has(type)) open.push(...eachFrom(node).filter((next) => listResultsServeHandle(type, next.sourceHandle)))
    }
    return found
  }, new Set())

  const graph: StartGraph = {
    engine,
    nodeOf,
    wiresInto,
    wireOf: (drawn) => leavingNode(behindDrawn().get(drawn) ?? drawn),
    behindPair,
    outputOf,
    readsFrom,
    readBehind,
    typedTexts,
    rowsIn,
    isStopped: (nodeId) => stopped().has(nodeId),
    useCaseOf: (nodeId) => chainOf.get(nodeId)?.node,
  }
  return graph
}
