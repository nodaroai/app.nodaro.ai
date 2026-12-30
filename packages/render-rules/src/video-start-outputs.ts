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
 * What a wire hands on of a list is one rule for both run engines
 * (`counted-list.ts`), and so is what a list step keeps (`list-step-rows.ts`).
 *
 * Each output is read once, however many wires leave it, and after those behind
 * it (`readBehind`): the walk grows with the graph, a chain of thousands is no
 * call inside a call, and one that comes back on itself ends with nothing.
 */
import { getOutputType } from "@nodaro/shared/apps"
import { resolveEffectiveSourceType } from "@nodaro/shared/entities"
import { declaredJsonOutput, FAN_OUT_EACH_TYPES, listResultsServeHandle, ownsItsList } from "@nodaro/shared/nodes"
import { listColumnMediaType } from "@nodaro/shared/video"
import { isCollectInEdge, liveRowColumn, NO_SPLIT_DELIMITER, parseGroupHandle, splitByLoopDelimiter, VARIABLES_HANDLE_ID } from "@nodaro/shared/workflow"
import type { EditPlanOutputReader, EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { pickOf, rowsGathered, rowsHandedOn, rowsIntoColumn, unsetOn, type CountedList } from "./counted-list"
import { runningNodeIdsOf } from "./measured-wire-length"
import { itemsOfOneRun, PRODUCER_FAN_OUT } from "./node-fan-out"
import { isListStep, listStepRows, oneAfterAnother } from "./list-step-rows"
import { itemsBundled, listWiresOf, outputsListed, runsOfNode, type ListedRuns, type ListWire } from "./node-run-lists"
import { ENTITY_PICTURE_TYPES, isPictureSet, outputMedium } from "./output-medium"
import { holdsFirstRunJson, isOneObject, listOutputBehind, writesJsonAlone } from "./run-batch-outputs"
import { savedListRows } from "./saved-string-list"
import { bypassTeleports, isTeleportNodeType, teleportOrigins, type TeleportOrigin } from "./teleport-bypass"
import type { UseCaseChain } from "./use-case-expand"
import { usecaseResultIsText } from "./use-case-registry"
import { CUTS_CLIPS, hasText, isCapped, isItemsPip, isMadeRows, isOpen, MADE_WORDS, modeOf, picked, pricedAtLeast, pricedCount, readable, rowCount, runsEachItem, valueAt, valueCount, withoutBlanks, type MadeRows, type Rows } from "./video-start-rows"
import { isOneText, namesOneValue, type OutputList } from "./wire-reading"
import { withSettingsWired } from "./wired-settings"

/** A graph node as this rule reads it: a Group's members name it in `parentId`, the steps an estimate reads a use-case node as name that one in `partOf`. */
export interface VideoStartGraphNode extends EstimateGraphNode {
  readonly parentId?: string | null
  readonly partOf?: UseCaseChain
}

/** How the engine that will run the graph reads the node a wire comes from. What its wires hand on is one rule for both (`counted-list.ts`). */
export interface VideoStartReaders {
  /** Whether a node of this type is run to make its output. An upload, a List or a picker never is, though a run's set may name it. */
  readonly makesOutput: (type: string) => boolean
  /** What a node that does not run hands on from this pip: the engine's own reading. */
  readonly heldOutput: (source: VideoStartGraphNode, sourceHandle: string | null | undefined) => string | undefined
  /** The list such a node holds on this pip: the engine's own reading; none where it reads the one value. `gatheredBy`: the type of a step that takes in a whole list. */
  readonly heldList?: (source: VideoStartGraphNode, sourceHandle: string | null | undefined, gatheredBy?: string) => OutputList | undefined
  /** The picture made for a scene of such a script, by the place of the scene. */
  readonly scenePicture?: (script: VideoStartGraphNode, scene: number) => string | undefined
  /** Whether the run waits for this input to be filled (a picture an app's user adds): given, though it is empty now. */
  readonly filledBeforeRun?: (source: VideoStartGraphNode) => boolean
  /** How many rows the user of an app is taken to write in this List in place of those it holds: words in each, and no picture or clip. */
  readonly rowsToCome?: (list: VideoStartGraphNode) => number | undefined
  /** Whether the start of the run clears the cells of this List that a wire filled last time, as the editor's does. Else it is made from them, where the wire brings nothing. */
  readonly clearsCells?: (list: VideoStartGraphNode) => boolean
  /** What an Edit Plan that does not run hands on, where its cut says how long a clip is: the one saved in it when this is left out. */
  readonly planOutputOf?: EditPlanOutputReader
  /** Whether the run sends the characters, places and objects that a Scene names beside what it hands on, as the server does. */
  readonly sendsSceneCast?: boolean
}

/** What the one value of an output is that the run writes. */
export type Written = "words" | "json"

/** What one output hands on. */
export interface HandedOn {
  /** Its one value: what a wire takes that goes through no list. */
  readonly one: () => string | undefined
  /** The list it holds, by row; none for an output of one value. `gatheredBy`: the type of a step that takes in a whole list. */
  readonly list: (gatheredBy?: string) => CountedList | undefined
  /** What its one value is, where the run writes it: a List's column may split it into rows that nothing counts before. */
  readonly written: () => Written | undefined
}

/** The graph as the rule reads it, indexed once for every video node in it. */
export interface StartGraph {
  /** The wires of the graph, a live Teleport pair as the wire behind it. */
  readonly edges: readonly FanOutGraphEdge[]
  readonly nodeOf: (nodeId: string) => VideoStartGraphNode | undefined
  /** The wires into a node. A live Teleport pair is the wire behind it, so one that still leaves a Teleport leaves a frozen pair. */
  readonly wiresInto: (nodeId: string) => readonly FanOutGraphEdge[]
  /** The wire a drawn one is read as: the one behind the live Teleport pair it leaves, or a use-case node's own in place of its step's, else itself. */
  readonly wireOf: (drawn: FanOutGraphEdge) => FanOutGraphEdge
  /** The wire of the canvas that a wire of this graph is. */
  readonly drawnOf: (wire: FanOutGraphEdge) => FanOutGraphEdge
  /** The node, and its pip, that feeds a frozen pair. */
  readonly behindPair: (nodeId: string) => TeleportOrigin | null
  readonly outputOf: (nodeId: string, pip: string | null | undefined) => HandedOn
  /** What a node shows that a setting names and no wire brings. One that this run makes may not have run by then: what it shows before. */
  readonly shownBy: (nodeId: string) => string | undefined
  /** The picture of a scene of a script that this run does not make. */
  readonly scenePicture: (nodeId: string, scene: number) => string | undefined
  /** The outputs one hands on what it has from: a Group's or a Collect's image members, the wires into a List's column, what feeds a frozen pair. */
  readonly readsFrom: (nodeId: string, pip: string | null | undefined) => readonly OutputPip[]
  /** Reads these outputs, and all behind them first: no answer about them is then a call inside a call, however long the chain. */
  readonly readBehind: (outputs: readonly OutputPip[]) => void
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

/** The text, the picture or the clip of the posts a scrape found: a value per post. */
const isPartOfAPost = (type: string, pip: string | null | undefined): boolean => (type === "meta-ads-scrape" || type === "instagram-scrape") && (pip === "text" || pip === "image" || pip === "video")

/** Extract Field, a Selector, Site Capture, …: a run gives them as many items as it finds, so only the list they hold now says how many. */
const listsWhatItFinds = (type: string, pip: string | null | undefined): boolean =>
  ownsItsList(type) || (type === "ugc-clips" && (!pip || pip === "clips")) || (FAN_OUT_EACH_TYPES.has(type) && !Object.hasOwn(PRODUCER_FAN_OUT, type)) || listsInJson(type, pip)

/** How the engines read the list of an output that the run makes, as `outputListOf` tells the ones they hold. */
type ListKind = Omit<CountedList, "rows"> & {
  /** Whether it is a list though it holds a single item. */
  readonly ofOne: boolean
}
const kind = (selected: CountedList["selected"], alone: CountedList["alone"], ofOne: boolean, itemCounts: CountedList["itemCounts"] = "values"): ListKind => ({ selected, alone, itemCounts, ofOne })
const OF_A_LIST = kind("last", "first", true)
const OF_ITEMS = kind("shown", "first", true)
const OF_RESULTS = kind("shown", "shown", false)

const MAKES_ITEMS: ReadonlySet<string> = new Set(["split-text", "content-ideas"])
/** Steps that join what they gather, and take a script's words scene by scene. */
const JOINS_WHAT_IT_GATHERS: ReadonlySet<string> = new Set(["combine-text", "split-text", "extract-field"])

function kindOf(type: string, pip: string | null | undefined): ListKind {
  if (isItemsPip(type, pip)) return type === "llm-chat" ? kind("last", "shown", true) : OF_A_LIST
  if (type === "edit-plan") return kind("shown", "first", true, "rows")
  if (isListStep(type) || MAKES_ITEMS.has(type) || ownsItsList(type)) return OF_ITEMS
  if (listOutputBehind(type, pip) === pip && pip) return OF_ITEMS
  return type === "split-media" || listsInJson(type, pip) || listOutputBehind(type, pip) !== undefined ? kind("shown", "shown", true) : OF_RESULTS
}

/** An Extract Field that takes one text of what it reads, whatever it finds: neither its list nor its JSON, an array of which is a list. */
const takesOneText = (source: VideoStartGraphNode): boolean => source.type === "extract-field" && !["list", "json"].includes(dataOf(source).outputType as string)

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
  /** The place of a column by its handle: a wire that names none of them leaves the first. */
  readonly placeOf: (pip: string | null | undefined) => number
  readonly rows: readonly string[][]
  /** How many rows there are when one stands for them all (`rowsToCome`). */
  readonly alike?: number
}

/** A List's table as a run finds it: with the cells a wire filled last time, unless its start clears them (`clears`). The oldest Lists hold one text, an item per line. */
function tableOf(list: VideoStartGraphNode, clears: boolean, toCome?: number): ListTable {
  const data = (list.data ?? {}) as { readonly columns?: unknown; readonly rows?: unknown; readonly items?: unknown }
  const columns = Array.isArray(data.columns) ? data.columns.map((column) => (column ?? {}) as ListColumn) : undefined
  const places = new Map((columns ?? []).map((column, i) => [column.handleId, i] as const).reverse())
  const placeOf = (pip: string | null | undefined): number => places.get(pip) ?? 0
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

/** What is typed into a column of a List, by row. */
function cellsOf({ rows, alike }: ListTable, column: number): Rows {
  if (alike !== undefined) return hasText(rows[0]?.[column]) ? { count: alike, item: rows[0]![column]! } : []
  return liveRowColumn(rows, column)
}

/** An output that is not a List's. */
const handing = (one: HandedOn["one"], list: HandedOn["list"] = () => undefined, written: HandedOn["written"] = () => undefined): HandedOn => ({ one, list, written })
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
  const drawnBehind = once(() => {
    const drawn = new Map(edges === drawnEdges ? [] : drawnEdges.map((wire, i) => [edges[i]!, wire] as const))
    if (chains.length === 0) return drawn
    const read = edges.filter((wire) => !chainOf.has(wire.target) || isInside(wire))
    return new Map([...drawn, ...read.map((wire, i) => [wires[i]!, drawn.get(wire) ?? wire] as const)])
  }, new Map<FanOutGraphEdge, FanOutGraphEdge>())
  const wiresInto = grouped(wires, (e) => e.target)
  const behindDrawn = once(() => new Map(edges === drawnEdges ? [] : drawnEdges.map((drawn, i) => [drawn, edges[i]!] as const)), new Map<FanOutGraphEdge, FanOutGraphEdge>())
  const childrenOf = grouped(drawnNodes, (n) => n.parentId)
  const behindPair = teleportOrigins((id) => nodeOf(id)?.type, wires)
  const running = runningNodeIdsOf(drawnNodes, chains.length === 0 ? rerunIds : new Set([...rerunIds].flatMap((id) => [id, chainOf.get(id)?.node.id ?? id])))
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
    if (readers.filledBeforeRun?.(source)) {
      // A List's column is filled with what it is for: files of its kind, else words.
      const item = type === "list" ? MADE[listColumnMediaType(type, source.data, pip) ?? ""] ?? MADE_WORDS : MADE.image!
      return handing(() => item, () => (FAN_OUT_EACH_TYPES.has(type) ? { ...(type === "list" ? OF_A_LIST : OF_ITEMS), rows: oneAtLeast(item) } : undefined))
    }
    if (type === "list") return columnOutput(source, pip)
    if (type === "group" || type === "collect") return membersOutput(source, pip)
    if (!isMade(source)) return heldNow(source, pip)
    if (isTeleportNodeType(type)) return throughPair(source.id)
    return leavesEmpty(source, pip) ? NOTHING : madeByRun(source, pip)
  }

  const heldNow = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const lists = new Map<string | undefined, CountedList | undefined>()
    const list = (gatheredBy?: string) => {
      if (!lists.has(gatheredBy)) lists.set(gatheredBy, readable(() => readers.heldList?.(source, pip, gatheredBy)))
      return lists.get(gatheredBy)
    }
    return handing(once(() => readable(() => readers.heldOutput(source, pip)), undefined), list)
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
    const fed = () => outputOf(origin.nodeId, origin.sourceHandle)
    const first = () => {
      const list = nodeOf(origin.nodeId)?.type === "list" ? fed().list() : undefined
      return (list && valueAt(withoutBlanks(list.rows), 0)) ?? fed().one()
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

  /** The wires a list step takes its items from, in the order they are wired. The one that fills in its settings is none. */
  const gatheredBy = (step: VideoStartGraphNode): readonly ListWire[] => listWiresOf(graph, step.id).filter(({ edge }) => edge.targetHandle !== VARIABLES_HANDLE_ID)

  /** What one of them brings: all its source lists, whatever is set on the wire, or its one value. */
  const itemsGathered = (stepType: string) => ({ edge, output }: ListWire): Rows => {
    const taken = rowsGathered({ wire: edge, list: output.list(stepType) }, stepType)
    if (typeof taken !== "string") return taken
    const one = taken === "shown" ? output.one() : undefined
    if (!hasText(one)) return []
    return one === MADE_WORDS ? { count: 1, item: one } : [one]
  }

  /** What a list step hands on: as many items as its rule keeps of those wired to it. Where nothing says how many go in, or nothing is wired, as many as it holds from its last run at least. */
  const listedByStep = (step: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const rows = once((): Rows => {
      const last = heldNow(step, pip).list()?.rows ?? []
      const again: MadeRows = { count: Math.max(1, valueCount(last)), item: valueAt(withoutBlanks(last), 0) ?? madeOn(step, pip), open: true }
      const wired = gatheredBy(step)
      if (wired.length === 0) return again
      readBehind(wired.map(({ source, pip }) => ({ source: source.id, sourceHandle: pip })))
      const kept = readable(() => listStepRows(withSettingsWired(step, nodes, edges), pip, wired.map(itemsGathered(step.type ?? "")))) ?? again
      return isMadeRows(kept) && isOpen(kept) && !isCapped(kept) ? { ...kept, count: Math.max(kept.count, again.count) } : kept
    }, [])
    const one = () => {
      const items = rows()
      return isMadeRows(items) ? items.item : items[0]
    }
    const listed = once((): CountedList | undefined => (rowCount(rows()) > 0 ? { ...OF_ITEMS, rows: rows() } : undefined), undefined)
    return handing(one, listed, () => (one() === MADE_WORDS ? "words" : undefined))
  }

  const madeByRun = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const type = source.type ?? ""
    if (isListStep(type)) return listedByStep(source, pip)
    const held = listsWhatItFinds(type, pip) ? heldNow(source, pip) : NOTHING
    const last = held.list()?.rows
    const listsRecords = RECORD_TYPES.has(type) && declaredJsonOutput(type, pip) === undefined
    // Each record a scrape finds is a picture, a clip or a text on its other outputs: as many, and not the record itself.
    const found = !last || valueCount(last) === 0 ? undefined : listsRecords ? { count: rowCount(last), item: madeOn(source, pip) } : last
    const item = (found && valueAt(withoutBlanks(found), 0)) ?? madeOn(source, pip)
    const listed = (isGathered: boolean) => once((): CountedList | undefined => {
      if (takesOneText(source)) return undefined
      const rows = rowsMade(source, pip, isGathered, found, item)
      const { ofOne, ...kind } = kindOf(type, pip)
      // One item is no list, but where the run makes a list whatever it holds (a split image's layers), or to a step that takes in whole lists.
      return rowCount(rows) > 1 || isOpen(rows) || ofOne || isGathered ? { ...kind, rows } : undefined
    }, undefined)
    const [onWire, gathered] = [listed(false), listed(true)]
    // A list step takes a script as the text it is.
    const isOneText = (gatheredBy: string) => type === "generate-script" && isItemsPip(type, pip) && !JOINS_WHAT_IT_GATHERS.has(gatheredBy)
    const list = (gatheredBy?: string) => (gatheredBy === undefined ? onWire() : isOneText(gatheredBy) ? undefined : gathered())
    const written = found || item !== MADE_WORDS ? undefined : handsOnJson(type, pip) ? "json" : "words"
    return handing(found && !listsRecords ? held.one : () => item, list, () => written)
  }

  const madeInOneRun = (source: VideoStartGraphNode, pip: string | null | undefined, clips: (wire: FanOutGraphEdge) => number) =>
    itemsOfOneRun(source, pip, nodes, edges, rerunIds, readers.planOutputOf, clips)
  const clipsOnWire = (wire: FanOutGraphEdge): number => itemsBundled(graph, wire)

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
  const rowsMade = (source: VideoStartGraphNode, pip: string | null | undefined, gathers: boolean, found: Rows | undefined, item: string): Rows => {
    const type = source.type ?? ""
    const some = (count: number, open = false, priced = count, capped = false): MadeRows => ({ count, item, open, ...(priced > count && { priced }), ...(open && capped && { capped }) })
    const again = (): MadeRows => ({ ...some(found ? valueCount(found) : 1, true), ...(found && !isMadeRows(found) && { held: found }) })
    // What one text lists is read off the first run, however many there were.
    if (isItemsPip(type, pip)) return again()
    const list = listOutputBehind(type, pip)
    const ofOneRun = madeInOneRun(source, list ?? pip, clipsOnWire)
    if (type === "split-media") return some(ofOneRun ?? 1)
    const times = runsOf(source)
    if (gathers && list === undefined && !holdsFirstRunJson(type, pip)) {
      // A list step takes a value of each run in, whichever output its wire leaves.
      if (times.varies) return some(times.least, true, Math.max(times.count, found ? valueCount(found) : 1), !times.open && !listsWhatItFinds(type, pip))
      if (times.count > 1) return some(times.count)
    }
    // Every run's list, one after the other.
    if (list !== undefined) {
      const ofEach = ofOneRun ?? 1
      return some(times.least * ofEach, times.varies, times.count * ofEach, !times.open)
    }
    if (isPictureSet(type, pip) || isOneObject(type, pip)) return some(1)
    // The parts of the posts it found, of the first run where there were several.
    if (isPartOfAPost(type, pip) && times.count > 1) return again()
    if (holdsFirstRunJson(type, pip) || !listResultsServeHandle(type, pip)) return listsInJson(type, pip) ? again() : some(1)
    const inOneRun = found ? valueCount(found) : ofOneRun ?? 1
    const alone = writesJsonAlone(type)
    if (times.varies) {
      // It runs as often as is known, at least, and maybe as often as it took to make the list it holds.
      return alone ? some(1, true, inOneRun) : some(Math.max(times.least, found ? inOneRun : Math.min(2, inOneRun)), true, Math.max(times.count, inOneRun), !times.open && !listsWhatItFinds(type, pip))
    }
    if (times.count > 1 && !alone) return some(times.count)
    if (times.count > 1) return listsInJson(type, pip) ? again() : some(1)
    return found || (ofOneRun === undefined && listsWhatItFinds(type, pip)) ? again() : some(ofOneRun ?? 1)
  }

  /** The members of a Group or a Collect that are of the medium its pip names. */
  const membersOf = (source: VideoStartGraphNode, pip: string | null | undefined): readonly FanOutGraphEdge[] => {
    const medium = parseGroupHandle(pip)
    const members = source.type === "group"
      ? childrenOf(source.id).map((n): FanOutGraphEdge => ({ source: n.id, target: source.id }))
      : wiresInto(source.id).filter(isCollectInEdge)
    return members.filter((member) => medium !== undefined && getOutputType(nodeOf(member.source)?.type ?? undefined) === medium)
  }

  /** What they hold: of a Group's each its one value, of a Collect's what each wire hands on by what is set on it. An empty one is left out. */
  const membersOutput = (source: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const rowsOf = (member: FanOutGraphEdge): Rows => {
      const output = outputOf(member.source, member.sourceHandle)
      const type = nodeOf(member.source)?.type
      const taken = source.type === "group" ? "shown" : rowsHandedOn({ wire: member, list: output.list(), unset: unsetOn(type, member.sourceHandle) })
      if (typeof taken !== "string") return withoutBlanks(taken)
      const one = taken === "shown" ? output.one() : undefined
      return !hasText(one) ? [] : one === MADE_WORDS ? { count: 1, item: one } : [one]
    }
    const rows = once(() => oneAfterAnother(membersOf(source, pip).map(rowsOf)), [])
    return handing(() => valueAt(rows(), 0), () => (rowCount(rows()) > 0 ? { ...OF_ITEMS, rows: rows() } : undefined))
  }

  /** The wires that fill a List's column: its own, and the older `in` one. Where the List has no columns nothing does. */
  const wiresIntoColumn = (list: VideoStartGraphNode, { columns, placeOf }: ListTable, pip: string | null | undefined): readonly FanOutGraphEdge[] => {
    const column = columns?.[placeOf(pip)]
    return (column ? [`${column.handleId}_in`, "in"] : []).flatMap((handle) => wiresOnInput(keyOf(list.id, handle))[0] ?? [])
  }

  /** The outputs behind one: those it hands on, or whose lists say how often the run makes it. */
  const behindOf = ({ source, sourceHandle }: OutputPip): readonly OutputPip[] => {
    const node = nodeOf(source)
    const handedOn = node?.type === "group" || node?.type === "collect" ? membersOf(node, sourceHandle) : readsFrom(source, sourceHandle)
    return [...handedOn, ...(node && isMade(node) ? (isListStep(node.type) ? gatheredBy(node).map(({ source, pip }) => ({ source: source.id, sourceHandle: pip })) : outputsListed(graph, node)) : []), ...(node?.type === "split-media" && isMade(node) ? joinedBefore(node, sourceHandle) : [])]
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
        output.list()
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

  /** A List's column, by row: what the wire into it brings, else the older `in` one, else the cells typed into it. To a list step the typed cells come ahead of the older wire. */
  const columnOutput = (list: VideoStartGraphNode, pip: string | null | undefined): HandedOn => {
    const table = tableIn(list)
    const { columns, placeOf, rows } = table
    const place = placeOf(pip)
    const read = (cellsBeforeIn: boolean): Rows => {
      readBehind(readsFrom(list.id, pip))
      const cells = cellsOf(table, place)
      const typed = valueCount(cells) > 0 ? cells : []
      for (const wire of wiresIntoColumn(list, table, pip)) {
        if (cellsBeforeIn && wire.targetHandle === "in" && valueCount(typed) > 0) return typed
        const brought = broughtBy(wire, columns)
        // A wire that may bring nothing leaves the List with the cells it holds. As many as it has rows is what a price counts of a list that nothing measures.
        if (brought) return pricedAtLeast(mayBringNone(wire) ? orAsHeld(brought, cells) : brought, rowsIn(list))
      }
      return typed
    }
    const [onWire, inAListStep] = [once(() => read(false), []), once(() => read(true), [])]
    return handing(() => rows[0]?.[place], (gatheredBy) => ({ ...OF_A_LIST, rows: (isListStep(gatheredBy) ? inAListStep : onWire)() }))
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

  const rowsIn = (list: VideoStartGraphNode): number => {
    const { rows, alike } = tableIn(list)
    return alike ?? rows.length
  }

  /** What a wire brings a List's column: the rows of the list its source holds (`columnRows`), or its one value, split by the column's delimiter where the wire does not name that one. */
  const broughtBy = (wire: FanOutGraphEdge, columns: readonly ListColumn[] | undefined): Rows | undefined => {
    const output = outputOf(wire.source, wire.sourceHandle)
    const list = output.list()
    const single = list && !isMadeRows(list.rows) && isOneText({ ...list, rows: list.rows }, nodeOf(wire.source) ?? {}, wire.sourceHandle) ? list.rows[0] : undefined
    const taken = single === undefined ? rowsIntoColumn({ wire, list }) : "shown"
    if (taken === "none") return undefined
    if (taken !== "shown") {
      // The pick keeps none of the fewest items there can be, and some of more.
      return rowCount(taken) === 0 && isOpen(taken) ? pricedAtLeast(oneAtLeast(valueAt(output.list()!.rows, 0) ?? MADE_WORDS), pricedCount(taken)) : taken
    }
    const one = single ?? output.one()
    if (!hasText(one)) return undefined
    if (namesOneValue(pickOf(wire))) return [one]
    if (splitsWritten(columns, single === MADE_WORDS ? "words" : output.written())) return oneAtLeast(MADE_WORDS)
    const parts = picked(splitByLoopDelimiter(one, columns), wire)
    return rowCount(parts) > 0 ? parts : undefined
  }

  const readsFrom = (nodeId: string, pip: string | null | undefined): readonly OutputPip[] => {
    const source = nodeOf(nodeId)
    if (source?.type === "list") return wiresIntoColumn(source, tableIn(source), pip)
    if (source?.type === "group" || source?.type === "collect") return membersOf(source, pip)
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
      const clips = outputOf(wire.source, wire.sourceHandle).list()?.rows ?? []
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
    edges,
    nodeOf,
    wiresInto,
    wireOf: (drawn) => leavingNode(behindDrawn().get(drawn) ?? drawn),
    drawnOf: (wire) => drawnBehind().get(wire) ?? wire,
    behindPair,
    outputOf,
    shownBy: (nodeId) => {
      const node = nodeOf(nodeId)
      if (!node) return undefined
      return isMade(node) && !readers.filledBeforeRun?.(node) ? readable(() => readers.heldOutput(node, undefined)) : outputOf(nodeId, undefined).one()
    },
    scenePicture: (nodeId, scene) => {
      const script = nodeOf(nodeId)
      return script && !isMade(script) ? readable(() => readers.scenePicture?.(script, scene)) : undefined
    },
    readsFrom,
    readBehind,
    rowsIn,
    isStopped: (nodeId) => stopped().has(nodeId),
    useCaseOf: (nodeId) => chainOf.get(nodeId)?.node,
  }
  return graph
}
