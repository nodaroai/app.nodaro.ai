/**
 * What the wires into a video hand on, as far as a graph says it before the
 * runs start. What the run itself makes, and what is filled in before it
 * starts, is not known.
 */
import { namesTooManyToWrite, oncePerGraph, savedScenes, type FanOutGraphEdge } from "@nodaro/render-rules"
import { parseHandleId } from "@nodaro/shared/apps"
import { pro3DRenderShotStills } from "@nodaro/shared/scene3d"
import { selectListItems, type SelectorFields } from "@nodaro/shared/workflow"
import { runsInALevel } from "../../services/workflow-engine/execution-graph.js"
import { heldOutputOf, unitListPipItemsFor } from "../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { scenePicturesFor } from "../../services/workflow-engine/wire-lists.js"
import type { EstimateNode } from "./credits.js"

/** A wire into a video, and what it hands on, read when it is asked for. */
export class VideoWire {
  private set?: readonly string[]

  constructor(
    readonly edge: SimpleEdge,
    /** The node it comes from: the same object for each of that node's wires. */
    readonly source: SimpleNode,
    /** The wire as it is drawn, which the counter of a graph's runs is asked by. */
    readonly drawn: FanOutGraphEdge,
    /** Whether what it hands on is still to come: made by the run, or filled in before it starts. */
    readonly toCome: boolean,
  ) {}

  /** The pictures its output holds as one set, all of them for every run: as many as its source holds now. */
  get pictureSet(): readonly string[] { return (this.set ??= pictureSetOf(this.source, this.edge, this.toCome)) }
}

export const simpleNode = (n: EstimateNode): SimpleNode => ({ id: n.id ?? "", type: n.type, data: n.data ?? {}, ...(n.parentId ? { parentId: n.parentId } : {}) })
const simpleEdge = (e: FanOutGraphEdge, i: number): SimpleEdge =>
  ({ id: `${i}`, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data: e.data as SimpleEdge["data"] })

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
  /** The same wires as they are drawn, each in the place of its own. */
  readonly drawn: readonly FanOutGraphEdge[]
}
const simpleNodes = oncePerGraph((nodes: ReadonlyArray<EstimateNode>) => nodes.map(simpleNode))
const simpleEdges = oncePerGraph((edges: readonly FanOutGraphEdge[]) => edges.map(simpleEdge))

export const runGraph = (nodes: ReadonlyArray<EstimateNode>, edges: readonly FanOutGraphEdge[], { rerunIds, givenIds }: StillToCome): RunGraph =>
  ({ nodes: simpleNodes(nodes), edges: simpleEdges(edges), drawn: edges, rerunIds, givenIds })

/**
 * The wires into a video from the nodes of its graph. The one input an older
 * video node names `in` takes what a wire on no named input of Generate Video does.
 */
export function wiresInto(video: SimpleNode, graph: RunGraph): VideoWire[] {
  const into = graph.edges.flatMap((edge, i) => (edge.target === video.id ? [{ edge, drawn: graph.drawn[i]! }] : []))
  if (into.length === 0) return []
  const from = new Set(into.map(({ edge }) => edge.source))
  const sources = new Map(graph.nodes.filter((n) => from.has(n.id)).map((n) => [n.id, n]))
  return into.flatMap(({ edge, drawn }) => {
    const source = sources.get(edge.source)
    if (!source) return []
    const targetHandle = edge.targetHandle === "in" && video.type !== "generate-video" ? null : edge.targetHandle
    // A column of a List that a wire fills holds what the wire brings, whatever is typed there.
    const filledBy = columnOf(source, edge.sourceHandle)?.connectedSourceId
    const maker = filledBy === undefined ? undefined : graph.nodes.find((n) => n.id === filledBy)
    return [new VideoWire({ ...edge, targetHandle }, source, drawn, isToCome(maker ?? source, graph, maker ? undefined : edge.sourceHandle))]
  })
}

const NO_PLACE: ReadonlySet<string> = new Set(["", "prompt", "assets"])
/** Whether a wire lands on an input that names no place for what it brings, which goes by its kind then: words to the prompt. */
export const namesNoPlace = ({ targetHandle }: SimpleEdge): boolean => NO_PLACE.has(targetHandle ?? "")

/** The pictures an output hands on as one set: a Reference Sheet's panels, a 3D render's stills, those of a script's scenes, the files of a list on a Bundle wire. */
function pictureSetOf(source: SimpleNode, edge: SimpleEdge, toCome: boolean): readonly string[] {
  const { sourceHandle: pip, data } = edge
  if (source.type === "reference-sheet") return (pip === "panels" && heldOutputOf(source)?.panelUrls) || []
  if (source.type === "pro-3d-render") return pip === "stills" ? pro3DRenderShotStills(heldOutputOf(source)).map(({ url }) => url) : []
  // They come beside the words of the scenes; a new script has none.
  if (source.type === "generate-script") {
    if (pip !== "images" || toCome || !namesNoPlace(edge)) return []
    const script = seededFromSavedData(heldOutputOf(source))
    const all = scenePicturesFor(script, {})
    return data && namesTooManyToWrite(savedScenes(source.data).length, data as SelectorFields) ? all : scenePicturesFor(script, edge)
  }
  if (data?.outputMode !== "all") return []
  const items = unitListPipItemsFor(source, undefined, pip)?.items ?? []
  // Each picture once is all that a pick of very many names comes to.
  return (namesTooManyToWrite(items.length, data as SelectorFields) ? items : selectListItems([...items], data as SelectorFields)).filter(Boolean)
}

interface ListColumn {
  readonly handleId?: unknown
  /** The node whose wire fills the column. */
  readonly connectedSourceId?: unknown
}

const columnsOf = (source: SimpleNode): readonly (ListColumn | null)[] => (source.type === "list" && Array.isArray(source.data.columns) ? source.data.columns : [])
const columnOf = (source: SimpleNode, pip: string | null | undefined) => columnsOf(source).find((column) => column?.handleId === pip)
