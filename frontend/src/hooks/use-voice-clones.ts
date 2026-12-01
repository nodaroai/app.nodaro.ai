import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getVoiceCloneList, deleteVoiceClone, saveDesignedVoice, type SavedVoicesStatus, type VoiceClone, type VoiceCloneList } from "@/lib/api"

const STALE_TIME = 60_000 // 1 minute

// Module-level, so each hook hands React Query the same selector every render.
const voicesOf = (list: VoiceCloneList): VoiceClone[] => list.voiceClones
const savedVoicesOf = (list: VoiceCloneList): SavedVoicesStatus => list.savedVoices

/**
 * The user's own voices: the designed voices they saved, and the voices they
 * cloned before voice cloning was retired (2026-09-15). One read
 * (`GET /v1/voice-clones`) serves this list and {@link useSavedVoicesStatus}.
 */
export function useVoiceClones(enabled = true) {
  return useQuery({
    queryKey: queryKeys.voices.clones(),
    queryFn: getVoiceCloneList,
    select: voicesOf,
    staleTime: STALE_TIME,
    enabled,
  })
}

/**
 * Whether a designed voice can be saved on this deployment, and how much of
 * the account's room is taken. Undefined until the read lands, which a caller
 * treats as "not offered": a Save action is never drawn and then taken away.
 */
export function useSavedVoicesStatus(enabled = true) {
  return useQuery({
    queryKey: queryKeys.voices.clones(),
    queryFn: getVoiceCloneList,
    select: savedVoicesOf,
    staleTime: STALE_TIME,
    enabled,
  })
}

/** Save a Voice Design result as a voice; the list of own voices is read again after it. */
export function useSaveDesignedVoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ jobId, name }: { jobId: string; name: string }) => saveDesignedVoice(jobId, name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.voices.clones() }),
  })
}

export function useDeleteVoiceClone() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteVoiceClone,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.voices.clones() }),
  })
}
