/**
 * Admin → Content Check: the settings (GET/PUT), the reports, an admin's
 * review of one check, and one job's checks (`/v1/admin/content-check/*`).
 *
 * An answer is final: a failure the server answered (the 503 while the
 * database lacks the reports, a 400) is shown, never asked again. Only a
 * request that got no answer at all is tried once more. Every key sits under
 * `queryKeys.admin.contentCheck`.
 */
import { useRef } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { hasAdmin, hasCredits } from "@/lib/edition"
import { queryKeys } from "@/lib/query-keys"
import {
  actOnStuckCharge,
  fetchHeldFiles,
  fetchStuckCharges,
  ContentCheckApiError,
  fetchContentCheckAccounts,
  fetchContentCheckDaily,
  fetchContentCheckModels,
  fetchContentCheckSettings,
  fetchContentCheckSummary,
  fetchContentChecks,
  fetchJobContentChecks,
  reviewContentCheck,
  saveContentCheckSettings,
  type ContentCheckList,
  type ContentCheckListParams,
  type ContentCheckRange,
  type ContentCheckReviewValue,
} from "@/ee/lib/content-check-api"

const retryUnanswered = (failures: number, error: unknown): boolean => !(error instanceof ContentCheckApiError) && failures < 1

export function useContentCheckSettings() {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckSettings,
    queryFn: fetchContentCheckSettings,
    enabled: hasAdmin(),
    staleTime: 30_000,
    retry: retryUnanswered,
  })
}

/** A save answers with the whole view as saved, which replaces the cached one. */
export function useSaveContentCheckSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: saveContentCheckSettings,
    onSuccess: (view) => {
      qc.setQueryData(queryKeys.admin.contentCheckSettings, view)
    },
  })
}

/** `range` null (a range the page refuses) asks for nothing. */
export function useContentCheckSummary(range: ContentCheckRange | null) {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckSummary(range),
    queryFn: () => fetchContentCheckSummary(range!),
    enabled: hasAdmin() && range !== null,
    placeholderData: keepPreviousData,
    retry: retryUnanswered,
  })
}

export function useContentCheckDaily(params: (ContentCheckRange & { tz: string }) | null) {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckDaily(params),
    queryFn: () => fetchContentCheckDaily(params!),
    enabled: hasAdmin() && params !== null,
    placeholderData: keepPreviousData,
    retry: retryUnanswered,
  })
}

export function useContentChecks(params: ContentCheckListParams | null) {
  return useQuery({
    queryKey: queryKeys.admin.contentChecks(params),
    queryFn: () => fetchContentChecks(params!),
    enabled: hasAdmin() && params !== null,
    placeholderData: keepPreviousData,
    retry: retryUnanswered,
  })
}

/** The range's models (the model filter): asked once per range, kept while the page pages. */
export function useContentCheckModels(range: ContentCheckRange | null) {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckModels(range),
    queryFn: () => fetchContentCheckModels(range!),
    enabled: hasAdmin() && range !== null,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: retryUnanswered,
  })
}

export function useContentCheckAccounts(range: ContentCheckRange | null) {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckAccounts(range),
    queryFn: () => fetchContentCheckAccounts(range!),
    enabled: hasAdmin() && range !== null,
    placeholderData: keepPreviousData,
    retry: retryUnanswered,
  })
}

/** What a review changed in the cache, so a refused one is put back exactly where it was made. */
interface ReviewContext {
  /** The page's own key when the review was made (the page may have moved on since). */
  key: readonly unknown[]
  id: string
  /** The row's review before this call, on that page. */
  previous: ContentCheckReviewValue | null | undefined
  /** This call's turn for its row: only the newest call on a row may put it back. */
  turn: number
}

/** `list` with one row's review set; the list as it was when the row is not on it. */
function withReview(list: ContentCheckList | undefined, id: string, review: ContentCheckReviewValue | null): ContentCheckList | undefined {
  if (!list || !list.rows.some((row) => row.id === id)) return list
  return { ...list, rows: list.rows.map((row) => (row.id === id ? { ...row, review } : row)) }
}

/**
 * An admin's call on one check, shown at once on the page it was made on
 * (`listParams`, the page's own request). A refused call puts back only that
 * row's review, under the key of the page it was made on, and only when no
 * later call on the same row has been made since, then tells `onFailed`
 * (every refused call, not only the latest). The reports are asked again after.
 */
export function useReviewContentCheck(listParams: ContentCheckListParams | null, { onFailed }: { onFailed?: (error: unknown) => void } = {}) {
  const qc = useQueryClient()
  const listKey = queryKeys.admin.contentChecks(listParams)
  const turns = useRef(new Map<string, number>())
  return useMutation({
    mutationFn: ({ id, review }: { id: string; review: ContentCheckReviewValue | null }) => reviewContentCheck(id, review),
    onMutate: async ({ id, review }): Promise<ReviewContext> => {
      const turn = (turns.current.get(id) ?? 0) + 1
      turns.current.set(id, turn)
      await qc.cancelQueries({ queryKey: listKey })
      const previous = qc.getQueryData<ContentCheckList>(listKey)?.rows.find((row) => row.id === id)?.review
      qc.setQueryData<ContentCheckList>(listKey, (list) => withReview(list, id, review))
      return { key: listKey, id, previous, turn }
    },
    onError: (error, _vars, context) => {
      if (context && context.previous !== undefined && turns.current.get(context.id) === context.turn) {
        qc.setQueryData<ContentCheckList>(context.key, (list) => withReview(list, context.id, context.previous ?? null))
      }
      onFailed?.(error)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [...queryKeys.admin.contentCheck, "summary"] })
      void qc.invalidateQueries({ queryKey: [...queryKeys.admin.contentCheck, "checks"] })
    },
  })
}

/** One job's checks, and the texts a rewritten request sent, for the admin job page. */
export function useJobContentChecks(jobId: string) {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckJob(jobId),
    queryFn: () => fetchJobContentChecks(jobId),
    enabled: hasAdmin() && jobId !== "",
    retry: retryUnanswered,
    staleTime: 30_000,
  })
}

/** The kept charges whose settle has not landed (only with credits: nothing is kept elsewhere). */
export function useStuckCharges() {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckStuckCharges,
    queryFn: fetchStuckCharges,
    enabled: hasAdmin() && hasCredits(),
    staleTime: 30_000,
    retry: retryUnanswered,
  })
}

/** Settle one stuck charge now, or refund it; the list is read again after either. */
export function useStuckChargeAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ checkId, action }: { checkId: string; action: "settle" | "refund" }) => actOnStuckCharge(checkId, action),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.admin.contentCheckStuckCharges })
    },
  })
}

/** A blocked check's held files, read when its dialog opens (`checkId` null: closed, nothing asked). */
export function useHeldFiles(checkId: string | null) {
  return useQuery({
    queryKey: queryKeys.admin.contentCheckHeldFiles(checkId ?? ""),
    queryFn: () => fetchHeldFiles(checkId!),
    enabled: hasAdmin() && checkId !== null,
    staleTime: 30_000,
    retry: retryUnanswered,
  })
}
