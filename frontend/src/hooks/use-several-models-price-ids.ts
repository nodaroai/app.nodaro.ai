import { useShallow } from "zustand/react/shallow"
import { nodeProviders } from "@nodaro/render-rules"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { carriedEdges } from "@/components/editor/workflow-editor/carried-edges"
import { nodeRunCount, providerVariants } from "@/components/editor/workflow-editor/node-run-count"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useStoredImageSizesVersion } from "@/hooks/use-stored-image-sizes-version"

const NONE: readonly string[] = []

/**
 * What each model of one press of Run is priced at, of a node that names
 * several: the ids the run's estimate asks for, with the pictures wired into the
 * node. Its Run buttons show the sum of their prices. None when the run reads
 * the node's own model alone, as with a list of more than one item
 * (`providersOfRun`); the button then shows that one's price, once per item.
 */
export function useSeveralModelsPriceIds(nodeId: string): readonly string[] {
  // Read again when a stored picture's size becomes known.
  useStoredImageSizesVersion()
  return useWorkflowStore(useShallow((s) => {
    const node = s.nodes.find((n) => n.id === nodeId)
    // Every node asks on every change of the graph: the list is counted for one that names several.
    if (!node || !nodeProviders(node.type, node.data as Record<string, unknown>)) return NONE
    const edges = carriedEdges(s.nodes, s.edges)
    const variants = providerVariants(node, s.nodes, edges, nodeRunCount(node, s.nodes, edges))
    if (variants.length < 2) return NONE
    return variants.map((variant) => getModelIdentifier(variant, edges, s.nodes))
  }))
}
