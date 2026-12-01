import { useState } from "react"
import { hasAdmin, hasCredits } from "@/lib/edition"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Loaded, NumbersPage, Waiting } from "@/ee/components/admin/numbers/parts"
import { usePaymentChecks } from "@/ee/hooks/queries/use-admin-payment-checks"
import { useDebouncedValue } from "@/ee/hooks/queries/use-admin-user-lookup"
import { LEDE, NOT_READY, TITLE, TRUNCATED } from "./copy"
import { PaymentCheckFilters, type FilterState } from "./filters"
import { dayEndIso, dayStartIso, presetRange } from "./period"
import { PurchaseDetail } from "./purchase-detail"
import { PurchaseList } from "./purchase-list"

/**
 * Admin → Payment checks: every purchase of a period with the path its payment
 * attempts took through the purchase-lock rules (backend/src/ee/routes/
 * admin-payment-checks.ts, ee/billing/payment-guard). Pick a purchase to see
 * each question's answer and the same path on the chart, to release its lock,
 * or to block the account. Cloud only. In Hebrew or English, like the numbers.
 *
 * DIRECTION: logical Tailwind properties only; emails, amounts and moments are
 * kept left to right.
 */

/** How long typing rests before a search is sent. */
const SEARCH_REST_MS = 300

/** Opens on the last 7 days, every outcome. */
function initialFilters(now: Date): FilterState {
  return { q: "", ...presetRange("week", now), outcome: "all" }
}

export default function AdminPaymentChecksPage() {
  const { say } = useNumbersLanguage()
  const [filters, setFilters] = useState<FilterState>(() => initialFilters(new Date()))
  const [pickedRef, setPickedRef] = useState<string | null>(null)
  const q = useDebouncedValue(filters.q.trim(), SEARCH_REST_MS)
  const { data, isLoading, isPlaceholderData, error } = usePaymentChecks({
    from: dayStartIso(filters.fromDay),
    to: dayEndIso(filters.toDay),
    outcome: filters.outcome,
    q,
  })

  if (!hasAdmin() || !hasCredits()) return null

  const purchases = data?.purchases ?? []
  // The purchase picked, while the filters still list it; otherwise the newest.
  const picked = purchases.find((p) => p.ref === pickedRef) ?? purchases[0] ?? null

  return (
    <NumbersPage title={say(TITLE)} subtitle={say(LEDE)}>
      {data && !data.ready ? (
        // The database has no payment-check tables yet: nothing to filter, and nothing went wrong.
        <p className="text-sm">{say(NOT_READY)}</p>
      ) : (
        <>
          <PaymentCheckFilters state={filters} counts={data?.counts} now={new Date()} onChange={setFilters} />
          <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
            {data && (
              // The list of the filters before is dimmed until the new one comes.
              <Waiting on={isPlaceholderData}>
                {data.truncated && (
                  <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                    {say(TRUNCATED)}
                  </p>
                )}
                <div className="flex flex-wrap items-start gap-6">
                  <PurchaseList purchases={purchases} pickedRef={picked?.ref ?? null} onPick={setPickedRef} />
                  {picked && <PurchaseDetail key={picked.ref} purchase={picked} vocabulary={data.vocabulary} />}
                </div>
              </Waiting>
            )}
          </Loaded>
        </>
      )}
    </NumbersPage>
  )
}
