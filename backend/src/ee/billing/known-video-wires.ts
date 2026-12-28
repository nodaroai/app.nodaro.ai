/**
 * What the wires into a video hand on, as far as a graph says it before the
 * runs start. What the run itself makes, and what is filled in before it
 * starts, is not known.
 */
import { oncePerGraph, savedListRows } from "@nodaro/render-rules"
import { parseHandleId } from "@nodaro/shared/apps"
import { defaultEdgeOutputMode } from "@nodaro/shared/nodes"
import { pro3DRenderShotStills } from "@nodaro/shared/scene3d"
import { listColumnMediaType } from "@nodaro/shared/video"
import { isFanOutUrlItem, liveRowColumn, resolveIndex, selectListItems, type SelectorFields } from "@nodaro/shared/workflow"
import { runsInALevel, TEXT_SOURCE_TYPES } from "../../services/workflow-engine/execution-graph.js"
import { extractSourceNodeOutputAsList, heldNodeOutput, heldOutputOf, unitListPipItemsFor } from "../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { heldNodeList, scenePicturesFor, scenePromptsFor, wireListsFor } from "../../services/workflow-engine/wire-lists.js"
import type { EstimateEdge, EstimateNode } from "./credits.js"

/** What a node hands on through a wire. */
interface Held {
  readonly one?: string
  readonly rows: readonly string[]
  readonly named?: string
}

/** A wire into a video, or into a Text wired to it, and what it hands on, read when it is asked for. */
export class VideoWire {
  private held?: Held
  private set?: readonly string[]

  constructor(
    readonly edge: SimpleEdge,
    /** The node it comes from: the same object for each of that node's wires. */
    readonly source: SimpleNode,
    /** Whether what it hands on is still to come: made by the run, or filled in before it starts. */
    readonly toCome: boolean,
    /** Whether a wire fills the List's column that it leaves. */
    readonly isFilledByWire = false,
  ) {}

  /** What a single run reads of it, where that is known. */
  get one(): string | undefined { return this.known().one }
  /** What the runs of a list read of it, each in its row: "" in a row with none. */
  get rows(): readonly string[] { return this.known().rows }
  /** What its source's name in a prompt stands for. */
  get named(): string | undefined { return this.known().named }
  /** The pictures it hands on together, all of them to every run: as many as its source holds now. */
  get pictureSet(): readonly string[] { return (this.set ??= pictureSetOf(this.source, this.edge, this.toCome)) }

  /**
   * Whether whoever fills in what is still to come writes words there. A List's
   * column takes both, whatever its type: one saved with links gets links again.
   * What a wire brings the column is for the rule that says what a video starts from.
   */
  get comesAsWords(): boolean {
    const { source, edge } = this
    return handsOnWords(source, edge.sourceHandle) && !this.isFilledByWire && !(source.type === "list" && heldBy(source, edge).rows.some((value) => isFanOutUrlItem(value)))
  }

  private known(): Held { return (this.held ??= this.toCome ? { rows: [] } : heldBy(this.source, this.edge)) }
}

export const simpleNode = (n: EstimateNode): SimpleNode => ({ id: n.id ?? "", type: n.type, data: n.data ?? {}, ...(n.parentId ? { parentId: n.parentId } : {}) })
const simpleEdge = (e: EstimateEdge, i: number): SimpleEdge =>
  ({ id: `${i}`, source: e.source ?? "", target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data: e.data as SimpleEdge["data"] })

/** What a run makes, and what is filled in before it starts. */
export interface StillToCome {
  /** The nodes the run executes. */
  readonly rerunIds: ReadonlySet<string>
  /** Those filled in before it starts, and the ports of a component's Sub-workflow Input that are (`ComponentHandle.id`). */
  readonly givenIds: ReadonlySet<string> | undefined
}

/** Whether what a node hands on, from `pip` where that is known, is still to come. */
export const isToCome = (node: Pick<EstimateNode, "id" | "type" | "data">, { rerunIds, givenIds }: StillToCome, pip?: string | null): boolean =>
  givenIds?.has(node.id ?? "") === true || isPortToCome(node, givenIds, pip) || (rerunIds.has(node.id ?? "") && runsInALevel(node.type))

/** Whether a component's port brings what is filled in before its run starts: one that nothing is known of, while any of its node's is given. An empty one reads another. */
const isPortToCome = ({ id, type, data }: Pick<EstimateNode, "id" | "type" | "data">, givenIds: StillToCome["givenIds"], pip: string | null | undefined): boolean =>
  type === "sub-workflow-input" && givenIds !== undefined &&
  !(data?.__injectedPortValues as Record<string, unknown> | undefined)?.[pip ?? ""] &&
  [...givenIds].some((given) => parseHandleId(given).nodeId === id)

/** A graph as the run's own code reads it, and what of it is still to come. */
export interface RunGraph extends StillToCome {
  readonly nodes: SimpleNode[]
  readonly edges: SimpleEdge[]
}
const simpleNodes = oncePerGraph((nodes: ReadonlyArray<EstimateNode>) => nodes.map(simpleNode))
const simpleEdges = oncePerGraph((edges: ReadonlyArray<EstimateEdge>) => edges.map(simpleEdge))

export const runGraph = (nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>, { rerunIds, givenIds }: StillToCome): RunGraph =>
  ({ nodes: simpleNodes(nodes), edges: simpleEdges(edges), rerunIds, givenIds })

export const hasText = (text: string | undefined): text is string => text !== undefined && text.trim() !== ""

/**
 * The wires into `targets` from the nodes of their graph. The one input an older
 * video node names `in` takes what a wire on no named input of Generate Video does.
 */
export function wiresInto(targets: readonly SimpleNode[], graph: RunGraph): VideoWire[] {
  const typeOf = new Map(targets.map(({ id, type }) => [id, type]))
  const into = graph.edges.filter((e) => typeOf.has(e.target))
  if (into.length === 0) return []
  const from = new Set(into.map((e) => e.source))
  const sources = new Map(graph.nodes.filter((n) => from.has(n.id)).map((n) => [n.id, n]))
  return into.flatMap((e, i) => {
    const source = sources.get(e.source)
    if (!source) return []
    const targetHandle = e.targetHandle === "in" && typeOf.get(e.target) !== "generate-video" ? null : e.targetHandle
    // A column of a List that a wire fills holds what the wire brings, whatever is typed there.
    const filledBy = columnOf(source, e.sourceHandle)?.connectedSourceId
    const maker = filledBy === undefined ? undefined : graph.nodes.find((n) => n.id === filledBy)
    return [new VideoWire({ ...e, id: `${i}`, targetHandle }, source, isToCome(maker ?? source, graph, maker ? undefined : e.sourceHandle), maker !== undefined)]
  })
}

const NO_PLACE: ReadonlySet<string> = new Set(["", "prompt", "assets"])
/** Whether a wire lands on an input that names no place for what it brings, which goes by its kind then: words to the prompt. */
export const namesNoPlace = ({ targetHandle }: SimpleEdge): boolean => NO_PLACE.has(targetHandle ?? "")

/** Whether an output hands on words, on an input for pictures too. Of a List, any column but one of files. */
export const handsOnWords = ({ type, data }: SimpleNode, pip: string | null | undefined): boolean =>
  type === "list" ? listColumnMediaType(type, data, pip) === undefined : TEXT_SOURCE_TYPES.has(type)

/** The pictures an output hands on as one set: a Reference Sheet's panels, a 3D render's stills, those of a script's scenes, the files of a list on a Bundle wire. */
function pictureSetOf(source: SimpleNode, edge: SimpleEdge, toCome: boolean): readonly string[] {
  const { sourceHandle: pip, data } = edge
  if (source.type === "reference-sheet") return (pip === "panels" && heldOutputOf(source)?.panelUrls) || []
  if (source.type === "pro-3d-render") return pip === "stills" ? pro3DRenderShotStills(heldOutputOf(source)).map(({ url }) => url) : []
  // They come beside the words of the scenes; a new script has none.
  if (source.type === "generate-script") return pip === "images" && !toCome && namesNoPlace(edge) ? scenePicturesFor(seededFromSavedData(heldOutputOf(source)), edge) : []
  return data?.outputMode === "all" ? selectListItems([...(unitListPipItemsFor(source, undefined, pip)?.items ?? [])], data as SelectorFields).filter(Boolean) : []
}

interface ListColumn {
  readonly handleId?: unknown
  /** The node whose wire fills the column. */
  readonly connectedSourceId?: unknown
}

const columnsOf = (source: SimpleNode): readonly (ListColumn | null)[] => (source.type === "list" && Array.isArray(source.data.columns) ? source.data.columns : [])
const columnOf = (source: SimpleNode, pip: string | null | undefined) => columnsOf(source).find((column) => column?.handleId === pip)

function heldBy(source: SimpleNode, edge: SimpleEdge): Held {
  const { sourceHandle, data } = edge
  const picked = (items: readonly string[] = []) => selectListItems([...items], data as SelectorFields | undefined)
  const { outputMode, itemIndex } = (data ?? {}) as { readonly outputMode?: string; readonly itemIndex?: string }
  if (source.type === "list") return heldByList(source, edge, outputMode, picked)

  const one = heldNodeOutput(source, sourceHandle)
  const state = seededFromSavedData(heldOutputOf(source))
  // A script's scenes make a run each on any mode. What a run reads besides is all their prompts together, on an input for pictures the first.
  if (source.type === "generate-script" && sourceHandle === "images") {
    const prompts = picked(scenePromptsFor(state))
    return { one: namesNoPlace(edge) ? prompts.join("\n") : one, rows: prompts, named: one }
  }
  // Generate Text's items are a list on any mode but a pick of one.
  const ofText = source.type === "llm-chat" && sourceHandle === "items"
  const mode = outputMode ?? (ofText ? "each" : defaultEdgeOutputMode(source.type, sourceHandle))
  const rows = ofText || mode === "each" ? picked(heldNodeList(source, sourceHandle, "runs")) : []
  // A wire set to one item, or to all of them, reads the list its node holds: all the results of an image node.
  const listed = ofText ? rows : wireListsFor(source, sourceHandle, state).items ?? []
  const at = mode === "item" ? `item:${resolveIndex(itemIndex ?? "1", listed.length)}` : mode
  // "Selected" is the result a node shows, but of Generate Text's items the last one.
  const item = ofText || at !== "last" ? itemBy(at, listed) : undefined
  const all = !ofText && mode === "all" ? picked(listed).join(", ") : ""
  return { one: item ?? (all || one), rows: item === undefined ? rows : [], named: one }
}

/**
 * A List hands on the column a wire leaves from, by row, whatever the wire's
 * mode. By its name, or on a wire that brings the prompt words and is set to one
 * item or to all of them, it is the words of its first column.
 */
function heldByList(list: SimpleNode, edge: SimpleEdge, mode: string | undefined, picked: (items: readonly string[]) => string[]): Held {
  const { sourceHandle: pip } = edge
  const table = savedListRows(list.data.rows)
  const items = extractSourceNodeOutputAsList(list) ?? [heldNodeOutput(list, undefined) ?? ""]
  const words = (table.length > 0 ? table.map(([first = ""]) => first) : items).filter(hasText)
  const set = mode === "all" ? words.join(", ") : itemBy(mode, words)
  const column = columnsOf(list).findIndex((c) => c?.handleId === pip)
  const cells = column < 0 ? items : liveRowColumn(table, column)
  // The words a wire is set to come in each row that has a value of its own.
  const asSet = (values: readonly string[]) =>
    set !== undefined && handsOnWords(list, pip) && namesNoPlace(edge) ? values.map((value) => (hasText(value) ? set : "")) : values
  // A run of no list picks among the cells that hold something.
  return { one: asSet(picked(cells.filter(hasText)))[0], rows: asSet(picked(cells)), named: set ?? words[0] }
}

/** The item that a mode names: the last, or the one in its place (`item:N`, from 0), else the first. None on Each. */
function itemBy(mode: string | undefined, items: readonly string[]): string | undefined {
  if (mode === "last") return items.at(-1)
  return mode?.startsWith("item:") ? items[Number.parseInt(mode.slice("item:".length), 10)] ?? items[0] : undefined
}

/** What the run that reads `row` of the lists, or the only run, reads of a wire: a shorter list starts over. */
export const valueIn = ({ one, rows, source }: VideoWire, row: number | undefined): string | undefined =>
  row !== undefined && rows.length > 0 && source.type !== "generate-script" ? rows[row % rows.length] : one
