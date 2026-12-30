/**
 * An app's List as its run reads it: the rows its user entered in place of the
 * ones it was saved with. Every price on an app's page that counts a List's
 * rows takes them here, by the server's own rule (`enteredListRows`).
 */
import { mergeNodeInputOverrides } from "@nodaro/shared/apps"
import { enteredListRows } from "@nodaro/render-rules"
import { withNodeData } from "@/lib/workflow-node"
import type { WorkflowNode } from "@/types/nodes"

/** A node's merged data with the items entered into a List as its rows; any other data as it is. */
export function withEnteredRows(data: Record<string, unknown>): Record<string, unknown> {
  const rows = enteredListRows(data)
  if (!rows) return data
  const asRun: Record<string, unknown> = { ...data, rows }
  delete asRun.items
  return asRun
}

/** `nodes` with each List holding the rows a run was given for it; every other node as it is. */
export function withListsAsEntered(
  nodes: readonly WorkflowNode[],
  inputValues: Readonly<Record<string, Record<string, unknown>>> | null | undefined,
): WorkflowNode[] {
  return nodes.map((n) => {
    const entered = n.type === "list" ? inputValues?.[n.id] : undefined
    return entered ? withNodeData(n, withEnteredRows(mergeNodeInputOverrides(n.type, n.data as Record<string, unknown>, entered))) : n
  })
}
