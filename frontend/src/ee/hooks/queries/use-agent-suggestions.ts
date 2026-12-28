import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { adminError } from "@/ee/hooks/queries/use-admin-queries"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin } from "@/lib/edition"
import { queryKeys } from "@/lib/query-keys"

/** Admin → Suggestions from agents (`/v1/admin/agent-suggestions`). */
export type SuggestionStatus = "new" | "reviewed" | "resolved" | "dismissed"
export type SuggestionType = "missing" | "problem" | "unclear" | "idea"

export interface SentSuggestion {
  readonly id: string
  readonly title: string
  readonly createdAt: string
  readonly userId: string | null
  readonly email: string | null
  readonly details: string
  readonly agent: string | null
  readonly tool: string | null
  readonly runId: string | null
  readonly link: string | null
}

export interface SuggestionGroup {
  readonly type: SuggestionType
  readonly title: string
  readonly status: SuggestionStatus
  /** Newest first. */
  readonly sent: readonly SentSuggestion[]
}

export interface AgentSuggestions {
  readonly groups: readonly SuggestionGroup[]
  readonly read: number
  readonly total: number
}

const URL = "/v1/admin/agent-suggestions"

export function useAgentSuggestions() {
  return useQuery({
    queryKey: queryKeys.admin.agentSuggestions(),
    queryFn: async (): Promise<AgentSuggestions> => {
      const res = await fetch(URL, { headers: await getAuthHeaders() })
      if (!res.ok) throw await adminError(res, "Failed to load suggestions")
      return res.json()
    },
    enabled: hasAdmin(),
  })
}

export function useMarkSuggestions() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (mark: { readonly ids: readonly string[]; readonly status: SuggestionStatus }) => {
      const res = await fetch(URL, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify(mark),
      })
      if (!res.ok) throw await adminError(res, "Failed to save the status")
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.admin.agentSuggestions() }),
  })
}
