/**
 * The lists that run a node once per item of theirs, in a run that has not
 * started: those its Each wires bring it or, without any, one that fills in a
 * Text Prompt wired to it. Read off the graph (`video-start-outputs.ts`) as the
 * engine that will run it reads them (`run-engine-reading.ts`): for a Generate
 * Video node (`video-run-start.ts`), and for a node the run makes, which hands
 * on as many items as it has runs.
 */
import { FAN_OUT_EACH_TYPES, isFanInNodeType } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodeProviders, nodeRepeats } from "./node-fan-out"
import type { HandedOn, OutputPip, StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import { isOpen, MADE_WORDS, modeOf, picked, readable, rowCount, runsEachItem, runsOfLists, valueCount, type Rows, type RowsOnInput } from "./video-start-rows"

const dataOf = (node: { readonly data?: unknown }): Record<string, unknown> => (node.data ?? {}) as Record<string, unknown>

/** One wire into a node, read past a frozen Teleport pair it comes through. */
export interface ListWire {
  readonly edge: FanOutGraphEdge
  readonly source: VideoStartGraphNode
  /** The pip of `source` it leaves from. */
  readonly pip: string | null | undefined
  readonly output: HandedOn
  /** Whether each run takes its own item of the list this wire hands on. */
  readonly each: boolean
  /** Whether that list also says how many runs there are: not one that comes through a frozen pair. */
  readonly makesRuns: boolean
}

/** The wires into a node whose source is in the graph. */
export function listWiresOf(graph: StartGraph, nodeId: string): readonly ListWire[] {
  return graph.wiresInto(nodeId).flatMap((edge): readonly ListWire[] => {
    const pair = graph.behindPair(edge.source)
    const source = graph.nodeOf(pair ? pair.nodeId : edge.source)
    if (!source) return []
    const pip = pair ? pair.sourceHandle : edge.sourceHandle
    const each = runsEachItem({ ...edge, sourceHandle: pip }, source)
    return [{ edge, source, pip, output: graph.outputOf(source.id, pip), each, makesRuns: each && !pair }]
  })
}

/** Whether the graph says how many items a list has. */
export const isMeasured = ({ rows }: RowsOnInput): boolean => !isOpen(rows)

/** The lists that make the runs of a node: those on its Each wires that hold more than one item, else one that fills in a Text Prompt wired to it. None: one run. */
export function runListsOf(graph: StartGraph, nodeId: string, wires: readonly ListWire[] = listWiresOf(graph, nodeId)): readonly RowsOnInput[] {
  const { engine } = graph
  const itemsOn = (wire: FanOutGraphEdge, source: VideoStartGraphNode, rows: Rows = []): Rows => {
    // A script's one scene is no list to pick from, on either engine. The one idea of a run is: its JSON is a list.
    const isOne = source.type === "generate-script" || (engine.countsBeforePick && FAN_OUT_EACH_TYPES.has(source.type ?? "") && source.type !== "content-ideas")
    return isOne && rowCount(rows) < 2 && !isOpen(rows) ? [] : picked(rows, wire)
  }
  const direct = wires
    .filter((wire) => wire.makesRuns)
    .map(({ edge, source, output }) => ({ targetHandle: edge.targetHandle, rows: itemsOn(edge, source, output.list("runs")) }))
    .filter(({ rows }) => valueCount(rows) > 1 || isOpen(rows))
  // One that may turn out to hold a single item leaves the runs to a Text Prompt's then.
  if (direct.some(({ rows }) => valueCount(rows) > 1)) return direct

  const throughText = graph.wiresInto(nodeId)
    .filter((wire) => graph.nodeOf(wire.source)?.type === "text-prompt")
    .flatMap((wire) => graph.wiresInto(wire.source).flatMap((into): readonly RowsOnInput[] => {
      const source = graph.nodeOf(into.source)
      if (!source || !engine.textPromptLists.has(source.type ?? "") || (modeOf(into) ?? "each") !== "each") return []
      // Read as no output is named: a List's first column. Its items are words of the prompt, whatever they are.
      const rows = itemsOn(into, source, source.type === "list" ? graph.typedTexts(source) : graph.outputOf(source.id, undefined).list("runs"))
      return rowCount(rows) > 1 || isOpen(rows) ? [{ targetHandle: wire.targetHandle, rows: { count: rowCount(rows), item: MADE_WORDS, open: isOpen(rows) } }] : []
    }))
  const lengthOf = ({ rows }: RowsOnInput) => rowCount(rows)
  const most = engine.longestTextPromptList ? Math.max(...throughText.map(lengthOf)) : undefined
  return [...direct, ...throughText.filter((list) => most === undefined || lengthOf(list) === most).slice(0, 1)]
}

/** How often a node's lists run it. */
export interface NodeRuns {
  /** Once per item that holds a value, each as often as the node's Repeat says; once, or per repeat, without a list. */
  readonly count: number
  /** Whether a list that nothing measures before the run may make more. */
  readonly open: boolean
}

/** How often its lists run a node, of one model. One that nothing measures runs it once for each item it has at least. */
export function nodeRunsBy(lists: readonly RowsOnInput[], node: Pick<VideoStartGraphNode, "type" | "data">): NodeRuns {
  const measured = runsOfLists(lists.filter(isMeasured), node.type ?? "")?.count ?? 1
  const items = lists.reduce((most, { rows }) => (isOpen(rows) ? Math.max(most, rowCount(rows)) : most), measured)
  return { count: items * nodeRepeats(node.type, dataOf(node)), open: !lists.every(isMeasured) }
}

/** The lists that run a node of the graph: none one that takes all it is handed in one run. */
export const listsRunning = (graph: StartGraph, node: VideoStartGraphNode): readonly RowsOnInput[] =>
  isFanInNodeType(node.type ?? "") ? [] : runListsOf(graph, node.id)

/** The outputs those lists are read from. */
export function outputsListed(graph: StartGraph, node: VideoStartGraphNode): readonly OutputPip[] {
  if (isFanInNodeType(node.type ?? "")) return []
  return listWiresOf(graph, node.id).flatMap(({ edge, makesRuns }): readonly OutputPip[] => {
    const throughText = graph.nodeOf(edge.source)?.type === "text-prompt" ? graph.wiresInto(edge.source).map(({ source }) => ({ source, sourceHandle: undefined })) : []
    return makesRuns ? [edge, ...throughText] : throughText
  })
}

/**
 * How many times the run runs a node it makes the output of: as its lists say
 * (`nodeRunsBy`); without a list of several items, once per model of the node,
 * each as often as its Repeat says.
 */
export function runsOfNode(graph: StartGraph, node: VideoStartGraphNode): NodeRuns {
  const lists = listsRunning(graph, node)
  const byList = nodeRunsBy(lists, node)
  const repeats = nodeRepeats(node.type, dataOf(node))
  if (lists.some(isMeasured) || byList.count > repeats) return byList
  const alone = readable(() => planFanOut(undefined, node.type ?? "", dataOf(node))?.items.length) ?? 1
  // Its list may hold one item, which runs every model, or two, which run its own alone.
  return byList.open ? { count: Math.min(alone, 2 * repeats), open: true } : { count: alone, open: false }
}

/**
 * How many times a node runs, for its price. `counted` is what every node goes
 * by (`nodeFanOut`), which counts a List's rows and stops at the first list
 * wired. Two are counted as their run makes them (`runsOf`): a Generate Video,
 * whose start is found run by run, and a node that names several models, which
 * runs on its own alone from the second item on (`providersOfRun`). There too
 * `counted` stands for the runs of a list that nothing measures, and for a node
 * that a wire carrying nothing keeps from running.
 */
export function runsCounted(
  node: { readonly id?: string; readonly type?: string | null; readonly data?: unknown },
  counted: number,
  runsOf: (nodeId: string) => NodeRuns | undefined,
): number {
  const byItem = node.type === "generate-video" || nodeProviders(node.type ?? undefined, dataOf(node)) !== undefined
  const runs = counted > 0 && byItem && node.id !== undefined ? runsOf(node.id) : undefined
  if (!runs) return counted
  return runs.open ? Math.max(runs.count, counted) : runs.count
}
