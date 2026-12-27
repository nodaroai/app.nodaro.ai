import { useQuery } from "@tanstack/react-query"
import { hasCredits } from "@/lib/edition"
import type { SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"
import { estimateSeedanceHdCredits } from "@/lib/api"
import { queryKeys } from "@/lib/query-keys"
import { videoProQuoteKey } from "@/lib/video-pro-quote"
import type { GenerateVideoProNodeData } from "@/types/nodes"
import { useModelCreditCost } from "./queries/use-credits-queries"
import { seedanceHdDraftQuery, videoProQuoteQuery } from "@/hooks/use-model-credit-cost"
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
  return useModelCredits(id)
}

/** What a Generate Video Pro node's own Run holds: the answer its confirm reads too (`lib/video-pro-quote.ts`). */
export function useVideoProCredits(data: GenerateVideoProNodeData, hasOpeningVideo = false) {
  // Nothing runs on a view-only canvas, so it asks no price.
  const readOnly = useReadOnlyCanvas()
  return useQuery({ ...videoProQuoteQuery(videoProQuoteKey(data, hasOpeningVideo)), enabled: !readOnly && hasCredits() })
}

/**
 * Seedance 2.5 HD (from draft): the credits a finalize of `draftTaskId` at
 * `size` (1080p unless 4K) will reserve, from the server (the run's own gate
 * and pricing), fetched ONCE per draft and size — the key is the task id the
 * run sends, so every node wired to the same draft at the same size shares one
 * request. `undefined` while loading, when the draft is refused (not a draft,
 * not finished, …), or with no draft wired.
 */
export function useSeedanceHdDraftCredits(draftTaskId: string | undefined, enabled: boolean, size?: SeedanceDraftFinalizeSize): number | undefined {
  const readOnly = useReadOnlyCanvas()
  // The query a run estimate that only finalizes this draft reads too (`seedanceHdDraftQuery`).
  const { data } = useQuery({
    ...seedanceHdDraftQuery(draftTaskId ?? "", size),
    enabled: !readOnly && enabled && hasCredits() && !!draftTaskId,
    gcTime: 30 * 60_000,
  })
  return data?.credits
}

/**
 * The lowest price any Seedance 2.5 draft can finalize for — the "from N"
 * quoted before a draft is wired — at `size` (1080p unless 4K; a Kling 4.5
 * Preview HD finish has one size, so `size` is not read for it).
 * Server-computed: it depends on admin-edited rows and the markup, which only
 * the server knows.
 */
export function useSeedanceHdMinimumCredits(enabled: boolean = true, kling = false, size?: SeedanceDraftFinalizeSize): number | undefined {
  const readOnly = useReadOnlyCanvas()
  const fourK = !kling && size === "4k"
  const { data } = useQuery({
    queryKey: kling ? [...queryKeys.credits.seedanceHdMinimum(), "kling-4-5-preview-hd"] : queryKeys.credits.seedanceHdMinimum(fourK ? "4k" : undefined),
    queryFn: () => kling
      ? estimateSeedanceHdCredits({ minimumProvider: "kling-4-5-preview-hd" })
      : fourK ? estimateSeedanceHdCredits({ targetResolution: "4k" }) : estimateSeedanceHdCredits(),
    enabled: !readOnly && enabled && hasCredits(),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  })
  return data?.credits
}
