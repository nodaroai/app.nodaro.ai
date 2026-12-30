/**
 * What one press of Run costs on a node whose runs do not all cost the same: a
 * List with a picture missing in one row makes that run start from text, a List
 * of clips makes runs of other lengths. The node's own line of the run's estimate
 * (`estimateRunCreditLines`), with each price in it fetched, so that the button,
 * the panel and the confirm name one figure.
 */
import { useMemo } from "react"
import { isSeedanceRefQuoteKey } from "@/lib/seedance-ref-quote-key"
import { canvasOfUnlikeRuns } from "@/lib/priced-groups"
import type { PricedGraph } from "@/lib/priced-graph"
import { getCachedModelCredits } from "@/hooks/use-model-credit-cost"
import { useRunSetPrice, type RunSetPrice } from "@/hooks/use-run-from-here-credits"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { runModelIds } from "@/components/editor/workflow-editor/estimate-run-credits"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/** The canvas such a node is priced on, the same object while its nodes only move; undefined for a node whose runs all cost the same. */
export function unlikeRunsCanvas(node: WorkflowNode | undefined, nodes: WorkflowNode[], edges: WorkflowEdge[]): PricedGraph | undefined {
  return node && edges.some(({ target }) => target === node.id) ? canvasOfUnlikeRuns(node, nodes, edges) : undefined
}

/** The price of all its runs on that canvas. 0, which shows no figure, while the server has not priced the clips of one: its row is below what it holds. */
export function useUnlikeRunsPrice(nodeId: string, canvas: PricedGraph | undefined): RunSetPrice {
  const { executable, nodes, edges } = useMemo(() => ({
    executable: canvas?.nodes.filter(({ id }) => id === nodeId) ?? [],
    nodes: [...(canvas?.nodes ?? [])],
    edges: [...(canvas?.edges ?? [])],
  }), [nodeId, canvas])
  const price = useRunSetPrice(executable, nodes, edges, "browser")
  const quotes = useMemo(() => (executable.length > 0 ? runModelIds(executable, nodes, edges, "browser").filter(isSeedanceRefQuoteKey) : []), [executable, nodes, edges])
  return quotes.some((key) => getCachedModelCredits(key) === undefined) ? { ...price, credits: 0 } : price
}

/** The same for a node of the canvas: undefined where one run's price × the runs is the price of a press. */
export function useUnlikeRunsOf(nodeId: string): Pick<RunSetPrice, "credits" | "approx"> | undefined {
  const canvas = useWorkflowStore((s) => unlikeRunsCanvas(s.nodes.find((n) => n.id === nodeId), s.nodes, s.edges))
  const price = useUnlikeRunsPrice(nodeId, canvas)
  return canvas && price
}
