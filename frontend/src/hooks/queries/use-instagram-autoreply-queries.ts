import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/hooks/use-auth"
import {
  createAutoReplyRule,
  deleteAutoReplyRule,
  getAutoReplyStats,
  getAutoReplyStatus,
  listAutoReplyAccounts,
  listAutoReplyRules,
  listAutoReplySends,
  resubscribeAutoReplyAccount,
  testAutoReplyRule,
  updateAutoReplyRule,
  type AutoReplyRuleInput,
  type AutoReplyRulePatch,
} from "@/lib/instagram-autoreply-api"

export const autoReplyKeys = {
  all: ["instagram-autoreply"] as const,
  status: () => ["instagram-autoreply", "status"] as const,
  accounts: () => ["instagram-autoreply", "accounts"] as const,
  rules: (connectionId: string) => ["instagram-autoreply", "rules", connectionId] as const,
  sends: (connectionId: string) => ["instagram-autoreply", "sends", connectionId] as const,
  stats: (connectionId: string) => ["instagram-autoreply", "stats", connectionId] as const,
}

/** Whether auto-replies are offered to this person, and the month's usage. Always answers 200. */
export function useAutoReplyStatus(enabled = true) {
  const { user } = useAuth()
  return useQuery({
    queryKey: autoReplyKeys.status(),
    queryFn: getAutoReplyStatus,
    enabled: enabled && !!user,
    staleTime: 60_000,
    retry: 1,
  })
}

export function useAutoReplyAccounts(enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: autoReplyKeys.accounts(),
    queryFn: listAutoReplyAccounts,
    enabled: enabled && !!user,
    staleTime: 30_000,
  })
}

export function useAutoReplyRules(connectionId: string | null) {
  return useQuery({
    queryKey: autoReplyKeys.rules(connectionId ?? ""),
    queryFn: () => listAutoReplyRules(connectionId!),
    enabled: !!connectionId,
    staleTime: 15_000,
  })
}

export function useAutoReplySends(connectionId: string | null) {
  return useQuery({
    queryKey: autoReplyKeys.sends(connectionId ?? ""),
    queryFn: () => listAutoReplySends(connectionId!),
    enabled: !!connectionId,
    staleTime: 15_000,
  })
}

export function useAutoReplyStats(connectionId: string | null) {
  return useQuery({
    queryKey: autoReplyKeys.stats(connectionId ?? ""),
    queryFn: () => getAutoReplyStats(connectionId!),
    enabled: !!connectionId,
    staleTime: 15_000,
  })
}

/** Create (no id) or update (id) a rule; the account's rule list and stats are re-read either way. */
export function useSaveAutoReplyRule(connectionId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { id: string | null; input: AutoReplyRuleInput }) => {
      if (args.id === null) return createAutoReplyRule(args.input)
      const { connectionId: _omit, ...patch } = args.input
      return updateAutoReplyRule(args.id, patch)
    },
    onSuccess: () => invalidateAccount(qc, connectionId),
  })
}

export function useToggleAutoReplyRule(connectionId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { id: string; patch: AutoReplyRulePatch }) => updateAutoReplyRule(args.id, args.patch),
    onSuccess: () => invalidateAccount(qc, connectionId),
  })
}

export function useDeleteAutoReplyRule(connectionId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteAutoReplyRule(id),
    onSuccess: () => invalidateAccount(qc, connectionId),
  })
}

export function useTestAutoReplyRule() {
  return useMutation({
    mutationFn: (args: { id: string; text: string; mediaId?: string }) =>
      testAutoReplyRule(args.id, args.mediaId ? { text: args.text, mediaId: args.mediaId } : { text: args.text }),
  })
}

export function useResubscribeAutoReplyAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) => resubscribeAutoReplyAccount(connectionId),
    onSuccess: () => qc.invalidateQueries({ queryKey: autoReplyKeys.accounts() }),
  })
}

function invalidateAccount(qc: ReturnType<typeof useQueryClient>, connectionId: string | null) {
  if (!connectionId) return Promise.resolve()
  return Promise.all([
    qc.invalidateQueries({ queryKey: autoReplyKeys.rules(connectionId) }),
    qc.invalidateQueries({ queryKey: autoReplyKeys.stats(connectionId) }),
  ])
}
