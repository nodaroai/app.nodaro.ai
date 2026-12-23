// Which engines and choices Nodaro Tools shows (GET and PUT /v1/admin/video-remake/tools-shown): ShownInToolsSection.tsx.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { fetchVideoRemakeToolsShown, saveVideoRemakeToolsShown } from "@/lib/api"
import { hasAdmin } from "@/lib/edition"

const queryKey = ["admin", "video-remake-tools-shown"] as const

export function useVideoRemakeToolsShown() {
  return useQuery({ queryKey, queryFn: fetchVideoRemakeToolsShown, enabled: hasAdmin(), staleTime: 30_000 })
}

export function useSaveVideoRemakeToolsShown() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: saveVideoRemakeToolsShown,
    onSuccess: (view) => client.setQueryData(queryKey, view),
  })
}
