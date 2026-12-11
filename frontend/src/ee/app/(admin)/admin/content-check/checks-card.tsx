/**
 * Admin → Content Check: the checks card. The page owns the range and the
 * filters (the summary's banner and the Accounts card set them too); this
 * card turns them into the request, pages, and sends an admin's review.
 *
 * - A filter change goes back to the first page.
 * - A failure the server answered is said in its own words, in place of the
 *   table (the 503 while the database lacks the reports included).
 * - Where the page names no supplier (`useSuppliersNamed`), there is no
 *   Supplier filter or column, and no request asks for one.
 */
import { AlertTriangle, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { hasCredits } from "@/lib/edition"
import { useContentCheckModels, useContentChecks, useReviewContentCheck } from "@/ee/hooks/queries/use-content-check"
import { CONTENT_CHECK_DECISIONS, type ContentCheckListParams, type ContentCheckRange } from "@/ee/lib/content-check-api"
import { ChecksTable } from "./checks-table"
import { FiltersBar, type CheckFilters } from "./filters-bar"
import { useSuppliersNamed } from "./supplier-labels"

export const PAGE_SIZE = 50

function decisionParamsOf(decision: CheckFilters["decision"]): Pick<ContentCheckListParams, "decisions" | "errored"> {
  switch (decision) {
    case "flagged":
      return {}
    case "all":
      return { decisions: CONTENT_CHECK_DECISIONS }
    case "skipped_error":
      return { decisions: ["skipped"], errored: true }
    default:
      return { decisions: [decision] }
  }
}

/** The request for a page: a filter on its default is no key at all. */
export function listParamsOf(f: CheckFilters, range: ContentCheckRange, offset: number): ContentCheckListParams {
  return {
    ...range,
    ...decisionParamsOf(f.decision),
    ...(f.hook !== "all" ? { hook: f.hook } : {}),
    ...(f.supplier !== "all" ? { supplier: f.supplier } : {}),
    ...(f.model !== "" ? { model: f.model } : {}),
    ...(f.user !== null ? { userId: f.user.id } : {}),
    ...(f.severe ? { severe: true } : {}),
    ...(f.disagree ? { disagree: true } : {}),
    ...(f.unreviewed ? { unreviewed: true } : {}),
    offset,
    limit: PAGE_SIZE,
  }
}

const messageOf = (error: unknown): string => (error instanceof Error && error.message !== "" ? error.message : "Something went wrong.")

export function ChecksCard({
  range,
  filters,
  offset,
  onFilters,
  onPage,
}: {
  range: ContentCheckRange | null
  filters: CheckFilters
  offset: number
  onFilters(next: CheckFilters): void
  onPage(offset: number): void
}) {
  const suppliersNamed = useSuppliersNamed()
  // A supplier picked before the page knew it names none is never asked for.
  const shown: CheckFilters = suppliersNamed ? filters : { ...filters, supplier: "all" }
  const params = range === null ? null : listParamsOf(shown, range, offset)
  const list = useContentChecks(params)
  const models = useContentCheckModels(range)
  const review = useReviewContentCheck(params, { onFailed: (e) => toast.error(messageOf(e)) })
  const loading = params === null || list.isError ? null : list.data === undefined ? "Loading checks…" : list.isFetching ? "Updating…" : null

  return (
    <section aria-labelledby="content-check-checks" className="space-y-4 rounded-lg border p-4">
      <h2 id="content-check-checks" className="text-lg font-semibold">Checks</h2>
      <FiltersBar value={shown} models={models.data ?? []} showSupplier={suppliersNamed} onChange={onFilters} />
      <p role="status" className="flex min-h-5 items-center gap-2 text-sm text-muted-foreground">
        {loading !== null && (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {loading}
          </>
        )}
      </p>
      {params === null ? null : list.isError ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/5 p-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-700 dark:text-red-400" aria-hidden="true" />
          <p className="min-w-0 break-words text-sm text-red-700 dark:text-red-400">{messageOf(list.error)}</p>
        </div>
      ) : list.data === undefined ? null : (
        <ChecksTable
          rows={list.data.rows}
          total={list.data.total}
          offset={offset}
          limit={PAGE_SIZE}
          showCharge={hasCredits()}
          showSupplier={suppliersNamed}
          reviewingId={review.isPending ? (review.variables?.id ?? null) : null}
          onPage={onPage}
          onReview={(id, value) => review.mutate({ id, review: value })}
          onOnlyAccount={(user) => onFilters({ ...shown, user })}
        />
      )}
    </section>
  )
}
