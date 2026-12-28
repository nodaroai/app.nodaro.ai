/**
 * What a price of a run says of that run: which nodes it executes and which
 * engine makes it (`@/lib/run-engine`), and the cells it finds in its Lists.
 */
import { withNodeData } from "@/lib/workflow-node"
import type { WorkflowNode } from "@/types/nodes"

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
