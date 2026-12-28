/**
 * What Component nodes cost on screen (`lib/component-credits.ts`): the figure one
 * node shows, and the prices a run's total counts. Nothing runs on a view-only
 * canvas, nor is there a price on an install without credits, so neither asks one.
 */
import { useMemo } from "react"
import { useQueries, useQuery } from "@tanstack/react-query"
import { useReadOnlyCanvas } from "@/components/nodes/read-only-canvas-context"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { askedComponentRun, componentCreditsNow, componentEstimateQuery, componentPriceQueries } from "@/lib/component-credits"
import { hasCredits } from "@/lib/edition"
import { queryClient } from "@/lib/query-client"
import type { ComponentNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"

/** The credits a Component node shows, in its badge and on its Run buttons. `data` undefined (any other node): none. */
export function useComponentCredits(nodeId: string, data: ComponentNodeData | undefined): number | undefined {
  const readOnly = useReadOnlyCanvas()
  const run = useWorkflowStore((s) => (data ? askedComponentRun(nodeId, data, s.nodes, s.edges) : undefined))
  const { data: priced } = useQuery({ ...componentEstimateQuery(run?.data, run?.empty ?? []), enabled: run !== undefined && !readOnly && hasCredits() }, queryClient)
  return data && run ? componentCreditsNow(data, run, priced) : data?.estimatedCredits
}

/**
 * Keeps the prices of a run set's components asked for, whether or not their nodes
 * are on screen, and returns a value that changes whenever one lands: a total that
 * depends on it is read again then, and never differs from the figure the nodes show.
 * `nodes` is the graph the run reads, what an app's user typed in it included.
 */
export function useComponentPrices(executable: readonly WorkflowNode[], nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], enabled = true): string {
  const readOnly = useReadOnlyCanvas()
  const queries = useMemo(
    () => (enabled && !readOnly && hasCredits() ? componentPriceQueries(executable, nodes, edges) : []),
    [executable, nodes, edges, enabled, readOnly],
  )
  return useQueries({ queries }, queryClient).map((r) => `${r.status}:${r.dataUpdatedAt}`).join("|")
}
