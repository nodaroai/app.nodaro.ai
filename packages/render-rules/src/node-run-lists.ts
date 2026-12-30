/**
 * The lists that run a node once per item of theirs, in a run that has not
 * started: those its Each wires bring it or, without any, one that fills in a
 * Text Prompt wired to it. Read off the graph (`video-start-outputs.ts`), each by
 * what is set on its wire (`counted-list.ts`), as both run engines read them.
 */
import { isFanInNodeType } from "@nodaro/shared/nodes"
import { planFanOut, VARIABLES_HANDLE_ID } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { modeOn, pickOf, rowsGathered, rowsHandedOn, rowsRunningOn, unsetOn } from "./counted-list"
import { nodeRepeats, PRODUCER_FAN_OUT } from "./node-fan-out"
import type { HandedOn, OutputPip, StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import { CUTS_CLIPS, isCapped, isOpen, MADE_WORDS, pricedAtLeast, pricedCount, readable, rowCount, runsOfLists, valueCount, type Rows, type RowsOnInput } from "./video-start-rows"
import { pickOnWire } from "./wire-landing"
import type { WireDefault } from "./wire-reading"

const dataOf = (node: { readonly data?: unknown }): Record<string, unknown> => (node.data ?? {}) as Record<string, unknown>

/** One wire into a node, read past a frozen Teleport pair it comes through. */
export interface ListWire {
  /** The wire, as it is read: with the pick that its input gives it (`pickOnWire`). */
  readonly edge: FanOutGraphEdge
  /** The same wire, as it is on the canvas. */
  readonly drawn: FanOutGraphEdge
  readonly source: VideoStartGraphNode
  /** The pip of `source` it leaves from. */
  readonly pip: string | null | undefined
  readonly output: HandedOn
  /** The mode of the wire when none is set on it. */
  readonly unset: WireDefault
  /** Whether each run takes its own item of the list this wire hands on. */
  readonly each: boolean
  /** Whether that list also says how many runs there are: not one that comes through a frozen pair, nor one of the values that a condition names. */
  readonly makesRuns: boolean
}

/** A wire into a node, none when its source is not in the graph. */
export function listWireOf(graph: StartGraph, drawn: FanOutGraphEdge): ListWire | undefined {
  const pair = graph.behindPair(drawn.source)
  const source = graph.nodeOf(pair ? pair.nodeId : drawn.source)
  if (!source) return undefined
  const pip = pair ? pair.sourceHandle : drawn.sourceHandle
  const [type, target] = [source.type ?? "", graph.nodeOf(drawn.target)?.type ?? ""]
  const pick = pickOnWire({ type }, { type: target, handle: drawn.targetHandle }, pickOf(drawn))
  const edge = pick === pickOf(drawn) ? drawn : { ...drawn, data: pick }
  const unset = unsetOn(type, pip)
  const each = modeOn({ wire: edge, unset }) === "each"
  const namesValues = drawn.targetHandle === VARIABLES_HANDLE_ID && target !== "text-prompt"
  return { edge, drawn: graph.drawnOf(drawn), source, pip, output: graph.outputOf(source.id, pip), unset, each, makesRuns: each && !pair && !namesValues }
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

/** The rows that a wire brings to the count of the runs. */
const rowsOnWire = ({ edge, unset }: ListWire, list = undefined as ReturnType<HandedOn["list"]>): Rows => rowsRunningOn({ wire: edge, list, unset })

/** A list that runs a node, and the wire it is on: the node's own, or one into a Text Prompt. */
export interface RunningList extends RowsOnInput {
  readonly wire: ListWire
}

/** The lists on these wires, each on the input it runs the node by. */
function severalOn(graph: StartGraph, wires: ReadonlyArray<{ readonly wire: ListWire; readonly targetHandle: string | null | undefined }>): readonly RunningList[] {
  const making = wires.filter(({ wire }) => wire.makesRuns)
  const several = making.flatMap(({ wire, targetHandle }) => {
    const list = wire.output.list()
    const rows = list ? rowsOnWire(wire, list) : clipsToCome(wire) ?? []
    return rowCount(rows) > 0 ? [{ targetHandle, rows, wire }] : []
  })
  if (several.every(isMeasured)) return several
  // One that nothing measures may have a value in every row of a List beside it, the blank ones too: it is priced at no less.
  const rowsOf = ({ wire }: (typeof making)[number]) => {
    const list = wire.source.type === "list" ? wire.output.list() : undefined
    return list ? rowCount(rowsOnWire(wire, { ...list, rows: { count: Math.max(graph.rowsIn(wire.source), rowCount(list.rows)), item: MADE_WORDS } })) : 0
  }
  const beside = Math.max(...making.map(rowsOf))
  return several.map((one) => ({ ...one, rows: pricedAtLeast(one.rows, beside) }))
}

/** The lists that make the runs of a node: those on its Each wires that hold more than one item, else those that fill in a Text Prompt wired to it. None: one run. Asked of some of its `wires`, those that would make them by themselves. */
export function runListsOf(graph: StartGraph, nodeId: string, wires: readonly ListWire[] = listWiresOf(graph, nodeId)): readonly RunningList[] {
  const own = severalOn(graph, wires.map((wire) => ({ wire, targetHandle: wire.edge.targetHandle })))
  // One that may turn out to hold a single item leaves the runs to those of a Text Prompt then.
  if (own.some(({ rows }) => valueCount(rows) > 1)) return own
  const behindTexts = severalOn(graph, wires
    .filter(({ edge }) => graph.nodeOf(edge.source)?.type === "text-prompt" && edge.targetHandle !== VARIABLES_HANDLE_ID)
    .flatMap(({ edge }) => listWiresOf(graph, edge.source).map((wire) => ({ wire, targetHandle: edge.targetHandle }))))
  return own.length === 0 ? behindTexts : [...own, ...behindTexts]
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

/** How many items a wire hands the node it lands on in one of its runs: all that its list has on a Bundle, or where the node gathers its lists; one at least. */
export function itemsBundled(graph: StartGraph, drawn: FanOutGraphEdge): number {
  const asRead = graph.wireOf(drawn)
  // A run of a use-case node takes one item, whichever of its steps reads it.
  const useCase = graph.useCaseOf(asRead.target)
  if (useCase && graph.useCaseOf(asRead.source) !== useCase) return 1
  const wire = listWireOf(graph, asRead)
  const target = graph.nodeOf(asRead.target)?.type ?? ""
  const gathers = isFanInNodeType(target)
  if (!wire || !(gathers || modeOn({ wire: wire.edge, unset: wire.unset }) === "all")) return 1
  graph.readBehind([asRead])
  const taken = gathers
    ? rowsGathered({ wire: wire.edge, list: wire.output.list(target) }, target)
    : rowsHandedOn({ wire: wire.edge, list: wire.output.list(), unset: wire.unset })
  return typeof taken === "string" ? 1 : Math.max(1, pricedCount(taken))
}

/** The lists that run a node of the graph: none one that takes all it is handed in one run. */
export const listsRunning = (graph: StartGraph, node: VideoStartGraphNode): readonly RunningList[] =>
  isFanInNodeType(node.type ?? "") ? [] : runListsOf(graph, node.id)

/** The outputs those lists are read from. */
export function outputsListed(graph: StartGraph, node: VideoStartGraphNode): readonly OutputPip[] {
  if (isFanInNodeType(node.type ?? "")) return []
  return listWiresOf(graph, node.id).flatMap(({ edge, makesRuns }): readonly OutputPip[] => {
    const throughText = graph.nodeOf(edge.source)?.type === "text-prompt" ? listWiresOf(graph, edge.source).flatMap((wire) => (wire.makesRuns ? [wire.edge] : [])) : []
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
