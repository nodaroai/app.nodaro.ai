import { useQueries } from "@tanstack/react-query"
import { hasCredits } from "@/lib/edition"
import { modelCreditCostQuery } from "@/hooks/use-model-credit-cost"

/**
 * The sum of the prices of these ids: what one press of Run costs on a node
 * that runs once on each of several models (`useSeveralModelsPriceIds`).
 *
 * 0 until every one of them is known: a part of the sum is no price.
 */
export function useProvidersCreditsSum(ids: readonly string[]): number {
  // An id given more than once (every run on one mapped model) is asked once and counted for each run.
  const asked = [...new Set(ids)]
  const queries = useQueries({
    queries: asked.map((id) => ({ ...modelCreditCostQuery(id), enabled: hasCredits(), gcTime: 30 * 60_000 })),
  })
  return queries.every((q) => q.data !== undefined) ? ids.reduce((sum, id) => sum + (queries[asked.indexOf(id)]?.data ?? 0), 0) : 0
}
