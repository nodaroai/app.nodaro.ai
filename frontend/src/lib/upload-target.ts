import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { tx } from "@/lib/i18n"
import { forgetList, indexOfKey, listKeys } from "@/lib/list-keys"
import type { UploadTarget } from "@/lib/upload-tracker"

/**
 * Where an upload's result is written, captured when the file is picked and
 * read again when the upload finishes, which can be much later (a failure
 * waits on screen for Retry). Never the node or the list item a panel shows
 * at that later moment:
 *
 *  - {@link nodeTarget}: the node the file was picked for, in the workflow
 *    open then. The result is written into THAT node's data as it is when the
 *    upload lands ({@link writeNodeData}), and dropped when the node is gone
 *    or another workflow has been opened since (node ids repeat across
 *    workflows).
 *  - {@link nodeListItem}: one item of a list in a node's data (a loop row,
 *    a Kling element), told by an in-memory key rather than its position
 *    (`list-keys`): a row moved elsewhere is followed there, and the result
 *    is dropped when the item is gone. No id is added to the saved data.
 */

/** Which opening of a workflow the canvas shows now (see `openGeneration`). */
const openNow = (): number => useWorkflowStore.getState().openGeneration

/** The node an upload's result is for, in the workflow open when the file was picked. */
export interface NodeTarget {
  readonly nodeId: string
  readonly epoch: number
}

export function nodeTarget(nodeId: string): NodeTarget {
  return { nodeId, epoch: openNow() }
}

/** The node's data now, or null when the node is gone or another workflow is open. */
export function nodeDataNow(target: NodeTarget): Record<string, unknown> | null {
  if (target.epoch !== openNow()) return null
  const node = useWorkflowStore.getState().nodes.find((n) => n.id === target.nodeId)
  return node ? (node.data as Record<string, unknown>) : null
}

/**
 * Writes an upload's result into the node it was for: `build` gets that
 * node's data as it is now and returns the change (null: nothing to write).
 * Returns whether anything was written; nothing is when the node is gone or
 * another workflow is open.
 */
export function writeNodeData(target: NodeTarget, build: (data: Record<string, unknown>) => Record<string, unknown> | null): boolean {
  const data = nodeDataNow(target)
  if (!data) return false
  const change = build(data)
  if (!change) return false
  useWorkflowStore.getState().updateNodeData(target.nodeId, change)
  return true
}

/** Where an upload for the node waits for Retry, as `retryWhere` words it: its settings, by the node's name. */
export function nodeSettingsPlace(target: NodeTarget): () => string {
  return () => tx("upload.whereNodeSettings", { node: nodeNameNow(target) })
}

/** The node's name now (its label), or a plain "its node" when it has none. */
export function nodeNameNow(target: NodeTarget): string {
  const label = nodeDataNow(target)?.label
  return typeof label === "string" && label.trim() ? label.trim() : tx("upload.thisNode")
}

/**
 * The workflow open now, for an upload whose result goes to a place that is
 * not a node of it (a window over the canvas, such as the character studio):
 * `isOpen` says whether it is still the one open when the upload lands, and
 * `target` ends the upload (or dismisses its failure) once another workflow is
 * opened. A failure waits only while it is on screen.
 */
export function openWorkflowUpload(): { readonly isOpen: () => boolean; readonly target: UploadTarget } {
  const epoch = openNow()
  const isOpen = (): boolean => openNow() === epoch
  return { isOpen, target: { exists: () => false, gone: () => !isOpen(), subscribe: subscribeWorkflow } }
}

/** Calls back on every change of the open workflow (a target's `subscribe`). */
export const subscribeWorkflow = (onChange: () => void): (() => void) => useWorkflowStore.subscribe(onChange)

/** The tracker's view of a node target: it waits while the node exists, and ends with it. */
export function nodeUploadTarget(target: NodeTarget): UploadTarget {
  return {
    exists: () => nodeDataNow(target) !== null,
    gone: () => nodeDataNow(target) === null,
    subscribe: subscribeWorkflow,
  }
}

/**
 * One item of a list kept in a node's data (a loop's rows, a Kling node's
 * elements), told by its key ({@link listKeys}) rather than its position.
 * `read` picks the list out of the node's data.
 */
export interface NodeListItem {
  readonly node: NodeTarget
  readonly read: (data: Record<string, unknown>) => readonly unknown[] | undefined
  readonly key: string
}

/** The node lists keyed so far, by list id, with the node each belongs to. */
const keyedLists = new Map<string, NodeTarget>()
let stopPruning: (() => void) | undefined

/**
 * Forgets the keys of node lists nothing can use any more: those of another
 * opening of a workflow, and those of a node that is gone. Watches the store
 * while any node list is keyed.
 */
function pruneKeyedLists(): void {
  const { openGeneration, nodes } = useWorkflowStore.getState()
  const present = new Set(nodes.map((n) => n.id))
  for (const [listId, node] of keyedLists) {
    if (node.epoch === openGeneration && present.has(node.nodeId)) continue
    keyedLists.delete(listId)
    forgetList(listId)
  }
  if (keyedLists.size === 0) {
    stopPruning?.()
    stopPruning = undefined
  }
}

/** The id under which a node's list is keyed: one per opening of the workflow, so another workflow's node of the same id never shares it. */
export function nodeListId(node: NodeTarget, list: string): string {
  const listId = `${node.epoch}:${node.nodeId}:${list}`
  if (!keyedLists.has(listId)) {
    keyedLists.set(listId, node)
    if (!stopPruning) {
      let seen = useWorkflowStore.getState()
      stopPruning = useWorkflowStore.subscribe((state) => {
        if (state.nodes === seen.nodes && state.openGeneration === seen.openGeneration) return
        seen = state
        pruneKeyedLists()
      })
    }
  }
  return listId
}

/** The key of the item at `index` of `items`, the node's list as a component shows it (for an upload's id). */
export function listItemKeyAt(node: NodeTarget, list: string, items: readonly unknown[], index: number): string | undefined {
  const key = listKeys(nodeListId(node, list), items)[index]
  return key === undefined ? undefined : `${list}:${key}`
}

/** The item at `index` of the node's list now (the list is read from the store), or null when there is none. */
export function nodeListItem(node: NodeTarget, list: string, read: NodeListItem["read"], index: number): NodeListItem | null {
  const data = nodeDataNow(node)
  const key = data ? listItemKeyAt(node, list, read(data) ?? [], index) : undefined
  return key === undefined ? null : { node, read, key }
}

function listOf(item: NodeListItem): { listId: string; key: string } {
  const at = item.key.indexOf(":")
  return { listId: nodeListId(item.node, item.key.slice(0, at)), key: item.key.slice(at + 1) }
}

/** Where the item is in its list now, or -1 when it (or its node) is gone. */
export function nodeListIndex(item: NodeListItem): number {
  const data = nodeDataNow(item.node)
  if (!data) return -1
  const { listId, key } = listOf(item)
  return indexOfKey(listId, item.read(data) ?? [], key)
}

/**
 * Writes an upload's result into its list item, wherever the item is now:
 * `build` gets the node's data and the item's position and returns the
 * change. Nothing is written when the item, its node or its workflow is gone.
 */
export function writeNodeListItem(item: NodeListItem, build: (data: Record<string, unknown>, index: number) => Record<string, unknown> | null): boolean {
  return writeNodeData(item.node, (data) => {
    const { listId, key } = listOf(item)
    const index = indexOfKey(listId, item.read(data) ?? [], key)
    return index < 0 ? null : build(data, index)
  })
}

/** The tracker's view of a list item in a node: it waits while the node exists, and ends when the item is gone. */
export function nodeListItemUploadTarget(item: NodeListItem): UploadTarget {
  return {
    exists: () => nodeDataNow(item.node) !== null,
    gone: () => nodeListIndex(item) < 0,
    subscribe: subscribeWorkflow,
  }
}
