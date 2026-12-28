/**
 * How often a run executes a node, and how many items a wire hands one that
 * takes them all, for every price the editor shows: `runCounterOf`
 * (`@nodaro/render-rules`), over the canvas as the engine that makes the run
 * reads it (`run-engine.ts` says which run a price is for).
 *
 * `workflow-editor/video-run-start.ts` reads the canvas, and hands its reader
 * in here when it loads. This module imports none of the editor, so what sits in
 * the editor's import cycle, or below the editor, can ask.
 */
import { nodeRepeats, type RunCounter } from "@nodaro/render-rules"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

type RunCounterReader = (nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[] | undefined, rerunIds: ReadonlySet<string>) => RunCounter

let reader: RunCounterReader | undefined

export function registerRunCounter(read: RunCounterReader): void {
  reader = read
}

/** The counter of a run of `rerunIds`. Throws while no reader is there: any count made without one would price another run. */
export const runCounter: RunCounterReader = (...asked) => {
  if (!reader) throw new Error("The runs of a node are counted before video-run-start.ts is loaded")
  return reader(...asked)
}

/** How many items a wire of this graph brings one run, the graph read when it is first asked. */
export const itemsOnWireOf = (nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[] | undefined, rerunIds: ReadonlySet<string>): RunCounter["itemsOnWire"] =>
  (wire) => runCounter(nodes, edges, rerunIds).itemsOnWire(wire)

/** How often the run executes this node: as often as its Repeat says when it is not in the graph. */
export const runsOf = (node: WorkflowNode, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], rerunIds: ReadonlySet<string>): number =>
  runCounter(nodes, edges, rerunIds).nodeRuns(node.id)?.count ?? nodeRepeats(node.type, node.data as Record<string, unknown>)
