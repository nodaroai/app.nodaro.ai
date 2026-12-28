/**
 * The lists that run a node once per item of theirs, in a run that has not
 * started: those its Each wires bring it or, without any, one that fills in a
 * Text Prompt wired to it. Read off the graph (`video-start-outputs.ts`) as the
 * engine that will run it reads them (`run-engine-reading.ts`): for a Generate
 * Video node (`video-run-start.ts`), and for a node the run makes, which hands
 * on as many items as it has runs.
 */
import { FAN_OUT_EACH_TYPES, isFanInNodeType } from "@nodaro/shared/nodes"
import { planFanOut, VARIABLES_HANDLE_ID } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodeRepeats, PRODUCER_FAN_OUT } from "./node-fan-out"
import { listsItsBatch } from "./run-batch-outputs"
import type { HandedOn, OutputPip, StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import { CUTS_CLIPS, isCapped, isOpen, MADE_WORDS, modeOf, picked, pricedAtLeast, pricedCount, readable, rowCount, runsEachItem, runsOfLists, valueCount, type Rows, type RowsOnInput } from "./video-start-rows"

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

/** Whether the list on a wire may run the node it lands on: on every input but, in one engine, the one for the values its conditions name. */
export const runsOnInput = ({ engine }: StartGraph, { targetHandle }: FanOutGraphEdge): boolean => engine.runsOnVariables || targetHandle !== VARIABLES_HANDLE_ID

/** A wire into a node, none when its source is not in the graph. */
export function listWireOf(graph: StartGraph, edge: FanOutGraphEdge): ListWire | undefined {
  const pair = graph.behindPair(edge.source)
  const source = graph.nodeOf(pair ? pair.nodeId : edge.source)
  if (!source) return undefined
  const pip = pair ? pair.sourceHandle : edge.sourceHandle
  const each = runsEachItem({ ...edge, sourceHandle: pip }, source)
  return { edge, source, pip, output: graph.outputOf(source.id, pip), each, makesRuns: each && !pair && runsOnInput(graph, edge) }
}

/** The wires into a node whose source is in the graph. */
export const listWiresOf = (graph: StartGraph, nodeId: string): readonly ListWire[] =>
  graph.wiresInto(nodeId).flatMap((edge) => listWireOf(graph, edge) ?? [])

/** Whether the graph says how many items a list has. */
export const isMeasured = ({ rows }: RowsOnInput): boolean => !isOpen(rows)

/**
 * The clips of a plan that the run does not make and the graph does not hold,
 * for a node that renders them: a run that finishes an earlier one, on the plan
 * of that one. Nothing here says how many it kept: it is priced at as many as
 * the plan asks for.
 */
function clipsToCome({ edge, source, output }: ListWire): Rows | undefined {
  if (source.type !== "edit-plan" || edge.targetHandle !== CUTS_CLIPS || output.one() !== undefined) return undefined
  const asked = PRODUCER_FAN_OUT[source.type]!(dataOf(source), true)
  return asked > 1 ? { count: 1, item: MADE_WORDS, open: true, priced: asked } : undefined
}

/** The lists that make the runs of a node: those on its Each wires that hold more than one item, else one that fills in a Text Prompt wired to it. None: one run. Asked of some of its `wires`, those that would make them by themselves. */
export function runListsOf(graph: StartGraph, nodeId: string, wires: readonly ListWire[] = listWiresOf(graph, nodeId)): readonly RowsOnInput[] {
  const { engine } = graph
  const itemsOn = (wire: FanOutGraphEdge, source: VideoStartGraphNode, rows: Rows = []): Rows => {
    const type = source.type ?? ""
    // A script's one scene is no list to pick from, on either engine. Where a list is counted before it is picked from, nor is
    // one part of a recording or a batch of one. The one idea of a run is: its JSON is a list.
    const isOne = type === "generate-script" ||
      (engine.countsBeforePick && (type === "split-media" || listsItsBatch(type, wire.sourceHandle) || (FAN_OUT_EACH_TYPES.has(type) && type !== "content-ideas")))
    return isOne && rowCount(rows) < 2 && !isOpen(rows) ? [] : picked(rows, wire)
  }
  const making = wires.filter((wire) => wire.makesRuns)
  const several = making
    .map((wire) => ({ targetHandle: wire.edge.targetHandle, rows: itemsOn(wire.edge, wire.source, wire.output.list("runs") ?? clipsToCome(wire)) }))
    .filter(({ rows }) => valueCount(rows) > 1 || isOpen(rows))
  // One that nothing measures may have a value in every row of a List beside it, the blank ones too: it is priced at no less.
  const rowsOn = ({ edge, source }: ListWire) => (source.type === "list" ? rowCount(itemsOn(edge, source, { count: graph.rowsIn(source), item: MADE_WORDS })) : 0)
  const beside = several.every(isMeasured) ? 0 : Math.max(...making.map(rowsOn))
  const direct = several.map(({ rows, targetHandle }) => ({ targetHandle, rows: pricedAtLeast(rows, beside) }))
  // One that may turn out to hold a single item leaves the runs to a Text Prompt's then.
  if (direct.some(({ rows }) => valueCount(rows) > 1)) return direct

  const throughText = wires
    .map(({ edge }) => edge)
    .filter((wire) => graph.nodeOf(wire.source)?.type === "text-prompt" && runsOnInput(graph, wire))
    .flatMap((wire) => graph.wiresInto(wire.source).flatMap((into): readonly RowsOnInput[] => {
      const source = graph.nodeOf(into.source)
      if (!source || !engine.textPromptLists.has(source.type ?? "") || (modeOf(into) ?? "each") !== "each") return []
      // Read as no output is named: a List's first column. Its items are words of the prompt, whatever they are.
      const rows = itemsOn(into, source, source.type === "list" ? graph.typedTexts(source) : graph.outputOf(source.id, undefined).list("runs"))
      return rowCount(rows) > 1 || isOpen(rows) ? [{ targetHandle: wire.targetHandle, rows: { count: rowCount(rows), item: MADE_WORDS, open: isOpen(rows), ...(isOpen(rows) && { priced: pricedCount(rows), capped: isCapped(rows) }) } }] : []
    }))
  const lengthOf = ({ rows }: RowsOnInput) => rowCount(rows)
  const most = engine.longestTextPromptList ? Math.max(...throughText.map(lengthOf)) : undefined
  const lists = throughText.filter((list) => most === undefined || lengthOf(list) === most)
  const [first] = lists
  if (!first) return direct
  // One that nothing measures may turn out to hold a single item: it is priced at no less than the one the runs are left to then.
  const upToMeasured = lists.slice(0, lists.findIndex(isMeasured) + 1 || undefined)
  return [...direct, { ...first, rows: pricedAtLeast(first.rows, Math.max(...upToMeasured.map(({ rows }) => pricedCount(rows)))) }]
}

/** How often a node runs in one run of its workflow. */
export interface NodeRuns {
  /**
   * Once per item that holds a value, each as often as the node's Repeat says;
   * once, or per repeat, without a list; 0 for a node that does not run. While
   * `open`, as many as a price counts: the fewest there can be, or as many as
   * the graph names.
   */
  readonly count: number
  /** Whether a list that nothing measures before the run may make more. */
  readonly open: boolean
}

/** The same, with the runs there are for sure: what the runs of another node are found by. */
export interface ListedRuns extends NodeRuns {
  readonly least: number
  /** Whether there may turn out to be more than those. While the node is not `open`, never more than `count`. */
  readonly varies: boolean
}

/** How often a node runs without a list of several items: once per model of it, each as often as its Repeat says. */
const runsAlone = (node: Pick<VideoStartGraphNode, "type" | "data">): number => readable(() => planFanOut(undefined, node.type ?? "", dataOf(node))?.items.length) ?? 1

/** How often its lists run a node, of one model. One that nothing measures runs it once for each item it has at least. */
export function nodeRunsBy(lists: readonly RowsOnInput[], node: Pick<VideoStartGraphNode, "type" | "data">): ListedRuns {
  const measured = runsOfLists(lists.filter(isMeasured), node.type ?? "")?.count ?? 1
  const repeats = nodeRepeats(node.type, dataOf(node))
  const longest = (itemsIn: (rows: Rows) => number) => lists.reduce((most, { rows }) => (isOpen(rows) ? Math.max(most, itemsIn(rows)) : most), measured)
  const [varies, count] = [!lists.every(isMeasured), longest(pricedCount) * repeats]
  // A list that turns out to hold one item runs every model of the node, which may be more.
  const mayRunModels = () => measured === 1 && runsAlone(node) > count
  return { least: longest(rowCount) * repeats, count, varies, open: varies && (lists.some(({ rows }) => isOpen(rows) && !isCapped(rows)) || mayRunModels()) }
}

/**
 * The rows a Bundle brings. Out of a List they are the texts typed into its
 * first column, whichever the wire names, where the engine follows the wire's
 * mode. Where it does not, the List hands on its column row by row all the
 * same, one row to a run.
 */
function bundledOn(graph: StartGraph, { source, sourceHandle }: FanOutGraphEdge): Rows {
  const node = graph.nodeOf(source)
  if (node?.type === "list") return graph.engine.followsListModes ? graph.typedTexts(node) : []
  return graph.outputOf(source, sourceHandle).list("row") ?? []
}

/** How many items a Bundle hands the node it lands on in one of its runs: all that its list has, one at least. */
export function itemsBundled(graph: StartGraph, drawn: FanOutGraphEdge): number {
  const wire = graph.wireOf(drawn)
  // A run of a use-case node takes one item, whichever of its steps reads it.
  const useCase = graph.useCaseOf(wire.target)
  if (useCase && graph.useCaseOf(wire.source) !== useCase) return 1
  graph.readBehind([wire])
  return Math.max(1, pricedCount(picked(bundledOn(graph, wire), wire)))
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
export function runsOfNode(graph: StartGraph, node: VideoStartGraphNode): ListedRuns {
  const lists = listsRunning(graph, node)
  const byList = nodeRunsBy(lists, node)
  const repeats = nodeRepeats(node.type, dataOf(node))
  if (lists.some(isMeasured) || byList.least > repeats) return byList
  const alone = runsAlone(node)
  if (!byList.varies) return { least: alone, count: alone, varies: false, open: false }
  // Its list may hold one item, which runs every model, or two, which run its own alone.
  const least = Math.min(alone, 2 * repeats)
  return { ...byList, least, count: Math.max(least, byList.count) }
}
