/**
 * Admin → Content Check: the content check's settings for this environment,
 * the kept charges whose settle has not landed (with credits), and what it
 * recorded over a range of local days (at most 31): a summary
 * with a chart per day, every check (filtered, paged, reviewable), and the
 * accounts with the most flagged checks.
 *
 * Read from the platform (`/v1/admin/content-check/*`). What a checker looks
 * for, and its own settings, are the installed checker's: the page draws what
 * the server answers.
 *
 * - One range for the three reports; changing it goes back to the first page.
 * - A range the page refuses asks for nothing and says why.
 * - The bottom's 80 px are the fixed accessibility button's.
 * - Where the deployment hides its provider details, no card names a supplier
 *   or says what the checks cost upstream (`useSuppliersNamed`).
 */
import { useId, useState } from "react"
import { Input } from "@/components/ui/input"
import { AccountsCard } from "./accounts-card"
import { ChecksCard } from "./checks-card"
import { DEFAULT_FILTERS, type CheckFilters } from "./filters-bar"
import { defaultRange, localTimeZone, rangeProblem, rangeToIso } from "./format"
import { SettingsCard } from "./settings-card"
import { StuckChargesCard } from "./stuck-charges-card"
import { SummaryCard } from "./summary-card"
import { useSuppliersNamed } from "./supplier-labels"

const LABEL = "text-xs font-medium text-muted-foreground"

export default function AdminContentCheck() {
  const [days, setDays] = useState(() => defaultRange(new Date()))
  const [filters, setFilters] = useState<CheckFilters>(DEFAULT_FILTERS)
  const [offset, setOffset] = useState(0)
  const [timeZone] = useState(localTimeZone)
  const fromId = useId()
  const toId = useId()
  const suppliersNamed = useSuppliersNamed()

  const rangeError = rangeProblem(days.fromDay, days.toDay)
  const range = rangeError === null ? rangeToIso(days.fromDay, days.toDay) : null

  function changeDays(patch: Partial<typeof days>) {
    setDays((prev) => ({ ...prev, ...patch }))
    setOffset(0)
  }

  function changeFilters(next: CheckFilters) {
    setFilters(next)
    setOffset(0)
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl space-y-6 px-4 pb-20 pt-4 sm:px-6 sm:pt-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold">Content Check</h1>
        <p className="text-sm text-muted-foreground">
          {suppliersNamed
            ? "Whether the content check runs on the generations sent to each supplier, and what it recorded."
            : "Whether the content check runs on generations, and what it recorded."}
        </p>
      </header>

      <SettingsCard />

      <StuckChargesCard />

      <section aria-label="Reports" className="space-y-4">
        <div className="space-y-2">
          <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
            <div className="flex min-w-0 flex-col gap-1 sm:w-40">
              <label htmlFor={fromId} className={LABEL}>From</label>
              <Input id={fromId} type="date" className="h-11" value={days.fromDay} max={days.toDay || undefined} onChange={(e) => changeDays({ fromDay: e.target.value })} aria-invalid={rangeError !== null || undefined} />
            </div>
            <div className="flex min-w-0 flex-col gap-1 sm:w-40">
              <label htmlFor={toId} className={LABEL}>To</label>
              <Input id={toId} type="date" className="h-11" value={days.toDay} min={days.fromDay || undefined} onChange={(e) => changeDays({ toDay: e.target.value })} aria-invalid={rangeError !== null || undefined} />
            </div>
          </div>
          {rangeError !== null && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{rangeError}</p>
          )}
        </div>

        <SummaryCard range={range} timeZone={timeZone} onShowSevere={() => changeFilters({ ...DEFAULT_FILTERS, decision: "all", severe: true })} />
        <ChecksCard range={range} filters={filters} offset={offset} onFilters={changeFilters} onPage={setOffset} />
        <AccountsCard range={range} onShowChecks={(user) => changeFilters({ ...filters, user })} />
      </section>
    </div>
  )
}
