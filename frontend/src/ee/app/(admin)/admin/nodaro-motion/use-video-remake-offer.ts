// The `video_remake_offer` setting's GET and PUT for the admin Video Remake page (video-remake-offer.ts). One query,
// shared by the "Offered in" section and every engine's note (EngineRunsNote.tsx), so the page asks once.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { fetchVideoRemakeOffer, saveVideoRemakeOffer } from "@/lib/api"
import { hasAdmin } from "@/lib/edition"

const queryKey = ["admin", "video-remake-offer"] as const

export function useVideoRemakeOffer() {
  return useQuery({ queryKey, queryFn: fetchVideoRemakeOffer, enabled: hasAdmin(), staleTime: 30_000 })
}

export function useSaveVideoRemakeOffer() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: saveVideoRemakeOffer,
    onSuccess: (view) => client.setQueryData(queryKey, view),
  })
}
