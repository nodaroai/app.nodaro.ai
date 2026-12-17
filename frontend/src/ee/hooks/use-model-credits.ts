import { useQuery } from "@tanstack/react-query"
import { queryClient } from "@/lib/query-client"
import { hasCredits } from "@/lib/edition"
import { supportsExtendRender, resolveGvpAnchorWire, isSeedance2Provider } from "@nodaro/shared/models"
import { estimateSeedanceHdCredits, estimateVideoProCredits, type VideoProEstimateInput } from "@/lib/api"
import { queryKeys } from "@/lib/query-keys"
import type { GenerateVideoProNodeData } from "@/types/nodes"
import { useAuth } from "@/hooks/use-auth"
import { useModelCreditCost, useUserCredits } from "./queries/use-credits-queries"
import { seedanceHdDraftQuery } from "@/hooks/use-model-credit-cost"
import { useReadOnlyCanvas } from "@/components/nodes/read-only-canvas-context"

export { getCachedCredits, prefetchModelCredits, isModelUnpriced } from "./queries/use-credits-queries"
export { useModelCreditCost } from "./queries/use-credits-queries"

/**
 * Backward-compatible wrapper: returns a plain number (matching old signature).
 * Prefer `useModelCreditCost(model)` in new code for full React Query state.
 */
export function useModelCredits(modelIdentifier: string | undefined, fallback: number = 0): number {
  const { data } = useModelCreditCost(modelIdentifier)
  return data ?? fallback
}

export function useAnalysisCredits(id: string): number {
  const price = useModelCredits(id)
  const { user } = useAuth()
  const readOnly = useReadOnlyCanvas()
  const { data } = useUserCredits(!readOnly && id.startsWith("video-analysis:smart:") ? user?.id : undefined)
  const ceiling = data?.analysisOffers?.smartCeiling
  return data && ceiling != null && price < ceiling ? Math.min(price, Math.max(0, data.total)) : price
}

function videoProEstimateInput(data:GenerateVideoProNodeData, hasOpeningVideo = false):VideoProEstimateInput {
  const provider=data.provider||"seedance-2"
  return {provider,...(hasOpeningVideo ? { hasOpeningVideo: true } : {}),resolution:data.resolution||"720p",duration:data.duration??8,aspectRatio:data.aspectRatio,
    segmentMode:data.segmentMode,preferredSegmentSec:data.preferredSegmentSec,segmentDurations:data.segmentDurations,sourceSegmentDurations:data.sourceSegmentDurations,
    renderMethod:data.renderMethod==="keyframes"||!supportsExtendRender(provider)?"keyframes":"extend",anchorMode:resolveGvpAnchorWire(data.anchorMode,provider),
    contextTailSec:data.contextTailSec,planOnly:data.planOnly,generateAudio:data.generateAudio,
  }
}
const videoProEstimateKey=(data:GenerateVideoProNodeData, hasOpeningVideo: boolean)=>["credits","video-pro",videoProEstimateInput(data, hasOpeningVideo)] as const
export function useVideoProCredits(data:GenerateVideoProNodeData, hasOpeningVideo = false) {
  // Nothing runs on a view-only canvas, so it asks no price.
  const readOnly=useReadOnlyCanvas()
  return useQuery({queryKey:videoProEstimateKey(data, hasOpeningVideo),queryFn:()=>estimateVideoProCredits(videoProEstimateInput(data, hasOpeningVideo)),enabled:!readOnly&&hasCredits()&&(data.segmentMode!==undefined||isSeedance2Provider(data.provider??"seedance-2")),staleTime:30_000})
}
export function getCachedVideoProCredits(data:GenerateVideoProNodeData, hasOpeningVideo = false):number|undefined {
  return queryClient.getQueryData<{credits:number}>(videoProEstimateKey(data, hasOpeningVideo))?.credits
}

/**
 * Seedance 2.5 HD (from draft): the credits a finalize of `draftTaskId` will
 * reserve, from the server (the run's own gate and pricing), fetched ONCE per
 * draft — the key is the task id the run sends, so every node wired to the
 * same draft shares one request. `undefined` while loading, when the draft is
 * refused (not a draft, not finished, …), or with no draft wired.
 */
export function useSeedanceHdDraftCredits(draftTaskId: string | undefined, enabled: boolean): number | undefined {
  const readOnly = useReadOnlyCanvas()
  // The query a run estimate that only finalizes this draft reads too (`seedanceHdDraftQuery`).
  const { data } = useQuery({
    ...seedanceHdDraftQuery(draftTaskId ?? ""),
    enabled: !readOnly && enabled && hasCredits() && !!draftTaskId,
    gcTime: 30 * 60_000,
  })
  return data?.credits
}

/**
 * The lowest price any Seedance 2.5 draft can finalize for — the "from N"
 * quoted before a draft is wired. Server-computed: it depends on admin-edited
 * rows and the markup, which only the server knows.
 */
export function useSeedanceHdMinimumCredits(enabled: boolean = true, kling = false): number | undefined {
  const readOnly = useReadOnlyCanvas()
  const { data } = useQuery({
    queryKey: kling ? [...queryKeys.credits.seedanceHdMinimum(), "kling-4-5-preview-hd"] : queryKeys.credits.seedanceHdMinimum(),
    queryFn: () => kling ? estimateSeedanceHdCredits({ minimumProvider: "kling-4-5-preview-hd" }) : estimateSeedanceHdCredits(),
    enabled: !readOnly && enabled && hasCredits(),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  })
  return data?.credits
}
