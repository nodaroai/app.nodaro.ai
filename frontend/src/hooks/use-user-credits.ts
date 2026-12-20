import { useQuery } from "@tanstack/react-query"
import { getUserCredits, type UserBalance } from "@/lib/api"
import { hasCredits } from "@/lib/edition"
import { queryKeys } from "@/lib/query-keys"

export function useUserCredits(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.credits.balance(userId ?? ""),
    queryFn: async () => {
      const result = await getUserCredits(userId!)
      const data = result.data ?? (result as unknown as UserBalance)
      return data
    },
    enabled: !!userId && hasCredits(),
    refetchInterval: 30_000,
    staleTime: 30_000,
  })
}
