/**
 * How many images the wires of an image node bring its run (references, a
 * character's views, a place's photos), for the cost pill of a model whose price
 * reads them (GPT Image 2.6, MiniMax H3 Image, Seedream 5.5, FLUX.2, and FLUX 3
 * Klein and Ideogram 4.6 Dev, priced on their edit id when any goes).
 * Read on the wires as they carry, a Teleport pair being the wire behind it: the
 * run and the toolbar's estimate count the same ones.
 */
import { useMemo } from "react"
import { wiredImageCount, type ImageRunGraph } from "@nodaro/render-rules"
import { isKlingImage4 } from "@nodaro/shared/model-catalog"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { oncePerNode, pricedGraph } from "@/lib/priced-graph"

const imagesWired = oncePerNode((node, { nodes, edges }) => wiredImageCount(node, { nodes, edges }))

export function useWiredImageRefCount(nodeId: string): number {
  return useWorkflowStore((s) => {
    const graph = pricedGraph(s.nodes, s.edges)
    const node = graph.nodes.find((n) => n.id === nodeId)
    return node ? imagesWired(node, graph) : 0
  })
}

/**
 * The node and its graph, for a model that counts input items (Kling Image
 * 4.0: a character's views grouped, each image once), else undefined — so no
 * other model's pill re-renders on a graph change.
 */
export function useImageInputGraph(nodeId: string, provider: string | undefined): ImageRunGraph | undefined {
  const counts = isKlingImage4(provider)
  const graph = useWorkflowStore((s) => (counts ? pricedGraph(s.nodes, s.edges) : undefined))
  return useMemo(() => graph && { nodeId, nodes: graph.nodes, edges: graph.edges }, [nodeId, graph])
}
