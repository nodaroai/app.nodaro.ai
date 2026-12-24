import { useQuery } from "@tanstack/react-query"
import { getTiktokCreatorInfo } from "@/lib/api"
import { queryKeys } from "@/lib/query-keys"

/** Read fresh each time the settings open: TikTok requires the account's current limits on screen. */
export function useTiktokCreatorInfo(connectionId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.social.tiktokCreatorInfo(connectionId ?? ""),
    queryFn: () => getTiktokCreatorInfo(connectionId as string),
    enabled: !!connectionId,
    staleTime: 0,
    retry: false,
  })
}
