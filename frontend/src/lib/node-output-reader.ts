/**
 * What a node hands on to the node wired after it, for the readers in `src/lib`
 * that must not import the editor's execution graph (it sits in the editor's
 * import cycle). `execution-graph.ts` registers its readers here when it loads,
 * and `node-refs.ts` the one of a Text; until then (a module loaded on its own)
 * an output is unknown and a Text says what is typed in it.
 */
import type { AggregationBuckets } from "@nodaro/shared/workflow"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

export interface CanvasGraph {
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
}

type NodeOutputReader = (node: WorkflowNode, sourceHandle?: string) => string | undefined
/** The members of a Group or a Collect by kind; without a graph, on the canvas as a run reads it. */
type MembersReader = (node: WorkflowNode, graph?: CanvasGraph) => AggregationBuckets
type WordsInRowReader = (text: WorkflowNode, row: number, graph: CanvasGraph) => string

let reader: NodeOutputReader | undefined
let membersReader: MembersReader | undefined
let wordsReader: WordsInRowReader | undefined

export function registerNodeOutputReader(read: NodeOutputReader, readMembers: MembersReader): void {
  reader = read
  membersReader = readMembers
}

export function registerWordsInRowReader(read: WordsInRowReader): void {
  wordsReader = read
}

/** The node's output on `sourceHandle`, or undefined while no reader is registered. */
export function readNodeOutput(node: WorkflowNode, sourceHandle?: string): string | undefined {
  return reader?.(node, sourceHandle)
}

export function readMembers(node: WorkflowNode, graph?: CanvasGraph): AggregationBuckets | undefined {
  return membersReader?.(node, graph)
}

/** The words of a Text in one row of the list behind it: every name in it is filled in for that row. */
export function readWordsInRow(text: WorkflowNode, row: number, graph: CanvasGraph): string {
  return wordsReader?.(text, row, graph) ?? (text.data as { readonly text?: string }).text?.trim() ?? ""
}
