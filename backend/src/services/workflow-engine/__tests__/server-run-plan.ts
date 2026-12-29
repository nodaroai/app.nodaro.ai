/**
 * What the server's own code makes of a graph, for the tests that hold a price
 * to it: the state each node is in when the next one is planned (`statesOf`),
 * the runs the orchestrator makes of a node (`planOf`), and those beside the
 * runs a price counts (`countedAndMade`).
 */
import { bypassTeleports, isTeleportNodeType, providersOfRun } from "@nodaro/render-rules"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"

import type { StartGraph } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { assembleFanOutResult } from "../../../workers/fan-out-result.js"
import { runsInALevel } from "../execution-graph.js"
import { executeDeduplicateList, executeFilterList, executeMergeLists, executeSelector, executeSortList, executeTeleporterPassthrough } from "../inline-executor.js"
import { getListFanOutForNode, resolveNodeInputs } from "../input-resolver.js"
import { extractSavedNodeOutput, fanOutIterationValue, heldOutputOf } from "../output-extractor.js"
import { seededFromSavedData } from "../saved-data.js"
import type { NodeExecutionState, NodeOutput, SimpleEdge, SimpleNode } from "../types.js"
import { serverRunsOf, type HandedOn } from "../video-run-start.js"

/** A graph as the orchestrator loads it: every wire that leaves a Teleport pair re-pointed at the node behind it. */
export interface LoadedGraph {
  readonly nodes: SimpleNode[]
  readonly edges: SimpleEdge[]
}
export function loaded({ nodes: saved, wires }: Pick<StartGraph, "nodes" | "wires">): LoadedGraph {
  const nodes = [...saved] as SimpleNode[]
  return { nodes, edges: bypassTeleports(nodes, wires as readonly SimpleEdge[]) as SimpleEdge[] }
}

/** Whether the run executes this node itself: it is among those that run, of a type that does, and not frozen. */
export const isRun = ({ id, type, data }: SimpleNode, rerunIds: ReadonlySet<string>): boolean =>
  rerunIds.has(id) && runsInALevel(type) && data.skipped !== true

/** The nodes whose list is made of those wired to them: their own executors say what a run makes of it. */
const LIST_STEPS: Readonly<Record<string, typeof executeFilterList>> = {
  "filter-list": executeFilterList,
  "sort-list": executeSortList,
  "merge-lists": executeMergeLists,
  deduplicate: executeDeduplicateList,
  selector: executeSelector,
}

export interface RunResults {
  /** The fields one run writes into each node. */
  readonly made: StartGraph["made"]
  /** What one run of a node leaves, where it is named as the run holds it and not by the fields it writes. */
  readonly outputs?: Readonly<Record<string, NodeOutput>>
}

/** The state a run finds each node in: what a node the run executes made of its runs, what any other holds, or was left by the run it goes on from. A node comes after the ones it reads. */
export function statesOf(results: RunResults, graph: LoadedGraph, rerunIds: ReadonlySet<string>, handedOn?: HandedOn): Record<string, NodeExecutionState> {
  const { nodes, edges } = graph
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    if (n.type === "group" || n.type === "collect") continue
    if (!isRun(n, rerunIds)) states[n.id] = handedOn?.get(n.id) ?? seededFromSavedData(heldOutputOf(n))
    else if (isTeleportNodeType(n.type)) states[n.id] = { status: "completed", output: executeTeleporterPassthrough(n, resolveNodeInputs(n, edges, states, nodes)) }
    // One with nothing wired to it hands on what the test says it does.
    else if (Object.hasOwn(LIST_STEPS, n.type) && edges.some((e) => e.target === n.id)) states[n.id] = { status: "completed", output: LIST_STEPS[n.type]!(withWiredSettings(n, nodes, edges), edges, nodes, states) }
    else states[n.id] = madeBy(n, results, planOf(n, graph, states)?.items.length)
  }
  return states
}

/** The runs the orchestrator makes of a node, undefined for a single one: its lists, its models and its Repeat, the settings wired into it included. */
export const planOf = (n: SimpleNode, { nodes, edges }: LoadedGraph, states: Record<string, NodeExecutionState>) =>
  planFanOut(getListFanOutForNode(n, edges, states, nodes), n.type, withWiredSettings(n, nodes, edges).data)

/** What a node makes of its runs, each of which leaves the same: by its lists, its models or its Repeat there are several (`runs`), and the run puts their results together. */
function madeBy(n: SimpleNode, { made, outputs }: RunResults, runs: number | undefined): NodeExecutionState {
  const fields = made[n.id]
  const output = outputs?.[n.id] ?? (fields && extractSavedNodeOutput({ ...n, data: { ...n.data, ...fields } }))
  const batch = (fields?.__listResults as string[] | undefined) ?? []
  if (!output) return { status: "completed" }
  if (runs === undefined) return { status: "completed", output: { ...output, ...(batch.length > 1 && { listResults: batch }) } }
  const settled = Array.from({ length: runs }, (_, index) => {
    const one = batch[index] === undefined ? output : { ...output, imageUrl: batch[index] }
    return { status: "fulfilled", value: { index, result: { output: one }, resultValue: fanOutIterationValue(one, n.type) } } as const
  })
  return { status: "completed", output: assembleFanOutResult(settled, runs, n.type).output }
}

export interface NodeCount {
  readonly id: string
  readonly type: string
  /** The runs a price counts, over all the node's models. */
  readonly counted: number
  /** Whether nothing says before the run how many there are. */
  readonly open: boolean
  /** The runs the server makes. */
  readonly made: number
}

/** Each node that the run executes, with the runs a price counts of it and those the server makes. */
export function countedAndMade(
  graph: Pick<StartGraph, "nodes" | "wires"> & RunResults,
  rerunIds: ReadonlySet<string> = new Set(graph.nodes.map((n) => n.id)),
  handedOn?: HandedOn,
): readonly NodeCount[] {
  const server = loaded(graph)
  const states = statesOf(graph, server, rerunIds, handedOn)
  const { nodeRuns } = serverRunsOf(graph.nodes, graph.wires, rerunIds, undefined, undefined, handedOn)
  return server.nodes.filter((n) => isRun(n, rerunIds)).map((n) => {
    const { count, open } = nodeRuns(n.id)!
    const models = providersOfRun(n, graph.nodes, graph.wires, count)?.length ?? 1
    return { id: n.id, type: n.type, counted: count * models, open, made: planOf(n, server, states)?.items.length ?? 1 }
  })
}

/** The nodes with a wire that picks some of the records a scrape finds anew: it may find fewer than the last time, and then the pick keeps fewer than a price counts. */
export function pickingOfFound({ nodes, wires }: Pick<StartGraph, "nodes" | "wires">): readonly string[] {
  const scrapes = new Set(nodes.filter(({ type }) => type === "web-scrape").map((n) => n.id))
  return wires.filter(({ source, data }) => scrapes.has(source) && (data as { selectorMode?: string } | undefined)?.selectorMode !== undefined).map(({ target }) => target)
}
