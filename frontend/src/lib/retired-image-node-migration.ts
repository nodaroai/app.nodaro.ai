import { retiredEditImageNodeType } from "@nodaro/render-rules"
import { createWorkflowNode } from "@/lib/workflow-node"
import type { SceneNodeType, WorkflowNode } from "@/types/nodes"

/**
 * The retired image node types, `edit-image` and `image-to-image`, load as the
 * node that runs the same operation (restructured 2026-03-30; the split kept,
 * decided 2026-12-01):
 * - `image-to-image` → `modify-image` (the same data fields and handle ids);
 * - `edit-image` by its provider (`retiredEditImageNodeType`, the rule the
 *   server's load shares): an edit by a prompt that Modify Image also lists
 *   (`nano-banana-edit`, `muse-image-2-i2i`) → `modify-image`,
 *   `recraft-remove-bg` → `remove-background`, anything else (the upscalers,
 *   no provider) → `upscale-image`. A Grok task-chained op (`grok-2-edit`,
 *   `grok-2-segment`) has no node of its own: it lands on Upscale Image, whose
 *   run refuses it with its reason rather than sending it as an upscale.
 *
 * The node keeps its id, position, data (results included) and edges; the
 * backend's `migrateLegacyNodeType` (normalize-node-types.ts) makes the same
 * rewrite before any server run. Every path that reads a saved graph runs it:
 * the editor's load, paste and realtime adoption, the app runner, a shared
 * workflow and a tutorial snapshot. Idempotent; other nodes pass through by
 * reference.
 */
export function retiredImageNodeTarget(type: string | undefined, provider: unknown): SceneNodeType | undefined {
  if (type === "image-to-image") return "modify-image"
  if (type !== "edit-image") return undefined
  return retiredEditImageNodeType(provider)
}

export function migrateRetiredImageNodes(nodes: ReadonlyArray<WorkflowNode>): WorkflowNode[] {
  return nodes.map((node) => {
    const data = node.data as Record<string, unknown> | undefined
    const target = retiredImageNodeTarget(node.type as string | undefined, data?.provider)
    // The retired node's data moves over as it was saved, not yet as the new
    // type's: a node of any type (SceneNodeType), its data any type's.
    return target ? createWorkflowNode<SceneNodeType>(target, node.data, node) : node
  })
}
