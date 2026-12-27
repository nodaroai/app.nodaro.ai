/**
 * The lists that run a node once per item of theirs, in a run that has not
 * started: those its Each wires bring it or, without any, one that fills in a
 * Text Prompt wired to it. Read off the graph (`video-start-outputs.ts`) as the
 * engine that will run it reads them (`run-engine-reading.ts`): for a Generate
 * Video node (`video-run-start.ts`), and for a node the run makes, which hands
 * on as many items as it has runs.
 */
import { defaultEdgeOutputMode, FAN_OUT_EACH_TYPES, isFanInNodeType } from "@nodaro/shared/nodes"
import { getEffectiveRepeatCount, planFanOut, REPEATABLE_NODE_TYPES } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import type { HandedOn, StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import { isItemsPip, MADE_WORDS, modeOf, picked, picksOne, readable, rowCount, runsOfLists, valueCount, type HandedRows, type RowsOnInput } from "./video-start-rows"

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
    const each = handsOnEach(source.type ?? "", pip, edge)
    return [{ edge, source, pip, output: graph.outputOf(source.id, pip), each, makesRuns: each && !pair }]
  })
}

/** Whether a wire hands its items on one run each: as both engines read its own mode, else its output's. */
function handsOnEach(type: string, pip: string | null | undefined, wire: FanOutGraphEdge): boolean {
  // A script's scenes on any mode, Generate Text's items on all but a pick of one.
  if (isItemsPip(type, pip)) return type === "generate-script" || !picksOne(wire)
  return (modeOf(wire) ?? defaultEdgeOutputMode(type, pip)) === "each"
}

/** A list that runs a node once per item: its items by row, or "unknown" when nothing measures it before the run. */
export interface RunList {
  readonly targetHandle: string | null | undefined
  readonly rows: HandedRows
}

/** Whether the graph says how many items a list has. */
export const isMeasured = (list: RunList): list is RowsOnInput => list.rows !== "unknown"

/** The lists that make the runs of a node: those on its Each wires that hold more than one item, else one that fills in a Text Prompt wired to it. None: one run. */
export function runListsOf(graph: StartGraph, nodeId: string, wires: readonly ListWire[] = listWiresOf(graph, nodeId)): readonly RunList[] {
  const { engine } = graph
  const itemsOn = (wire: FanOutGraphEdge, source: VideoStartGraphNode, rows: HandedRows = []): HandedRows => {
    if (rows === "unknown") return rows
    // A script's one scene is no list to pick from, on either engine.
    const isOne = source.type === "generate-script" || (engine.countsBeforePick && FAN_OUT_EACH_TYPES.has(source.type ?? ""))
    return isOne && rowCount(rows) < 2 ? [] : picked(rows, wire)
  }
  const direct = wires
    .filter((wire) => wire.makesRuns)
    .map(({ edge, source, output }) => ({ targetHandle: edge.targetHandle, rows: itemsOn(edge, source, output.list("runs")) }))
    .filter(({ rows }) => rows === "unknown" || valueCount(rows) > 1)
  if (direct.length > 0) return direct

  const throughText = graph.wiresInto(nodeId)
    .filter((wire) => graph.nodeOf(wire.source)?.type === "text-prompt")
    .flatMap((wire) => graph.wiresInto(wire.source).flatMap((into): readonly RunList[] => {
      const source = graph.nodeOf(into.source)
      if (!source || !engine.textPromptLists.has(source.type ?? "") || (modeOf(into) ?? "each") !== "each") return []
      // Read as no output is named: a List's first column. Its items are words of the prompt, whatever they are.
      const rows = itemsOn(into, source, source.type === "list" ? graph.typedTexts(source) : graph.outputOf(source.id, undefined).list("runs"))
      if (rows === "unknown") return [{ targetHandle: wire.targetHandle, rows }]
      return rowCount(rows) > 1 ? [{ targetHandle: wire.targetHandle, rows: { count: rowCount(rows), item: MADE_WORDS } }] : []
    }))
  const lengthOf = ({ rows }: RunList) => (rows === "unknown" ? 0 : rowCount(rows))
  const most = engine.longestTextPromptList ? Math.max(...throughText.map(lengthOf)) : undefined
  return throughText.filter((list) => most === undefined || lengthOf(list) === most).slice(0, 1)
}

/**
 * How many times the run runs a node it makes the output of: once per item of
 * its lists that holds a value, each as often as its Repeat says; without a
 * list, once per model of the node, or per repeat. "unknown" when a list that
 * nothing measures before the run says.
 */
export function runsOfNode(graph: StartGraph, node: VideoStartGraphNode): number | "unknown" {
  const type = node.type ?? ""
  const data = (node.data ?? {}) as Record<string, unknown>
  const lists = isFanInNodeType(type) ? [] : runListsOf(graph, node.id)
  const byLists = runsOfLists(lists.filter(isMeasured), type)?.count
  if (byLists !== undefined) return byLists * (REPEATABLE_NODE_TYPES.has(type) ? getEffectiveRepeatCount(data) : 1)
  if (lists.length > 0) return "unknown"
  return readable(() => planFanOut(undefined, type, data)?.items.length) ?? 1
}
