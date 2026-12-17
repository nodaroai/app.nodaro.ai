/**
 * A canvas graph that leaves the editor by hand: the text a copy (or a cut)
 * puts on the clipboard, and the graph "Import as new" writes into a new
 * workflow's row. Neither is a save, so neither passes the save's strip, and
 * both can reach other people (a clipboard pastes anywhere; a new workflow is
 * shared like any other). So both drop what a deployment's external wallet
 * said about a run, with the strip every save and publish applies
 * (`nodesWithoutWalletRefusals`, `@nodaro/shared/workflow`), and keep
 * everything else as it stands.
 */
import { nodesWithoutWalletRefusals } from "@nodaro/shared/workflow"
import { withListedReferenceTaskTypes } from "@nodaro/shared/nodes"
import type { Json } from "@/types/database.types"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/** The clipboard text a canvas copy writes: the workflow's name, the nodes picked and the edges between them. */
export function canvasClipboardText(name: string, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): string {
  return JSON.stringify({ __nodaro_clipboard: true, name, nodes: nodesWithoutWalletRefusals(nodes), edges })
}

/** What "Import as new" writes into the new workflow's row: its columns, as plain JSON. */
export interface ImportedWorkflowGraph {
  readonly nodes: Json
  readonly edges: Json
}

/** A value as the plain JSON a row's column stores. */
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json

/**
 * The graph "Import as new" writes into the new workflow's row, as plain JSON.
 * A stored reference task type no model the node runs lists is removed
 * (`withListedReferenceTaskTypes`).
 */
export function importedWorkflowGraph(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): ImportedWorkflowGraph {
  return {
    nodes: asJson(withListedReferenceTaskTypes(nodesWithoutWalletRefusals(nodes))),
    edges: asJson(edges),
  }
}
