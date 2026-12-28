/**
 * How often its lists run a node, for a price of a run (`@/lib/run-engine` says
 * which run it is for).
 *
 * It imports none of the editor, so `types.ts`, which counts a node's runs and
 * sits in the editor's import cycle, can read here how often its lists run it.
 */
import type { NodeRuns } from "@nodaro/render-rules"
import { withNodeData } from "@/lib/workflow-node"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

export { NO_RERUNS, runIdsOf, runsInBrowser, type RunEngine } from "@/lib/run-engine"

/**
 * Set to true on a List of a PRICED VIEW of a graph, never stored or sent: the
 * run is made from the cells it holds, those a wire filled last time included.
 * Only the editor clears them, as it starts a run.
 */
export const RUN_READS_SAVED_CELLS = "__runReadsSavedCells"

/** `nodes` as a run finds them that is not started in the editor, or is before it clears anything: an app's, a component's, a failed one continued. */
export const withSavedCells = (nodes: readonly WorkflowNode[]): WorkflowNode[] =>
  nodes.map((n) => (n.type === "list" ? withNodeData(n, { ...n.data, [RUN_READS_SAVED_CELLS]: true } as typeof n.data) : n))

type NodeRunsReader = (
  nodeId: string,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
) => NodeRuns | undefined

let nodeRunsReader: NodeRunsReader | undefined

/** `video-run-start.ts` hands its reader in when it loads. Everything that prices a run loads it. */
export function registerNodeRunsReader(read: NodeRunsReader): void {
  nodeRunsReader = read
}

/** How often its lists run a node. Throws while no reader is there: any count made without one would price another run. */
export const readNodeRuns: NodeRunsReader = (...asked) => {
  if (!nodeRunsReader) throw new Error("The runs of a node's lists are counted before video-run-start.ts is loaded")
  return nodeRunsReader(...asked)
}
