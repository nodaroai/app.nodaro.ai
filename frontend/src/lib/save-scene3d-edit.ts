import type { Scene3DV2EditOperation } from "@nodaro/shared/scene3d"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { nodaroClient } from "@/lib/nodaro-client"
import { planRevisionId } from "@/lib/scene3d/plan-view"
import { resolveSceneCompletion } from "@/lib/scene3d/revisions"
import { nodeOf } from "@/lib/workflow-node"

/** Persist first; adopt against the current node rather than a captured panel snapshot. */
export async function saveScene3DEdit(nodeId: string, edit: {
  operations: Scene3DV2EditOperation[]; expectedRevisionId: string; expectedContentHash: string;
}): Promise<void> {
  const initial = useWorkflowStore.getState()
  // Only a 3D scene node opens this editor (scene3d-configs.tsx).
  const node = nodeOf(initial.nodes.find((candidate) => candidate.id === nodeId), "generate-3d-scene", "edit-3d-scene")
  if (!node || initial.readOnlyReason) throw new Error("Scene editing is unavailable")
  const data = node.data
  if (planRevisionId(data.scenePlan) !== edit.expectedRevisionId) throw new Error("The scene changed before this edit was saved")
  const lockedObjectIds = data.lockedObjectIds ? [...data.lockedObjectIds] : undefined
  const result = await nodaroClient.scene3d.applyEdits(edit.expectedRevisionId, {
    newRevisionId: crypto.randomUUID(), expectedContentHash: edit.expectedContentHash,
    operations: edit.operations, lockedObjectIds,
  })
  const latest = useWorkflowStore.getState()
  if (latest.workflowId !== initial.workflowId || latest.loadGeneration !== initial.loadGeneration || latest.readOnlyReason) return
  const currentNode = nodeOf(latest.nodes.find((candidate) => candidate.id === nodeId), "generate-3d-scene", "edit-3d-scene")
  if (!currentNode) return
  const current = currentNode.data
  const { patch } = resolveSceneCompletion({
    current: current.scenePlan, baseRevisionId: edit.expectedRevisionId,
    incoming: result.scenePlan as unknown as Record<string, unknown>,
    changeSummary: result.changeSummary, history: current.sceneHistory, source: "manual",
    context: { lockedObjectIds },
  })
  // A free manual edit must not clear another authoring job's resume marker.
  const { sceneJobBaseRevisionId: _authoringMarker, ...scenePatch } = patch
  latest.updateNodeData(nodeId, scenePatch)
}
