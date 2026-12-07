import type { AccountStepKey, AccountWeek, Measured } from "@/ee/components/admin/journey/types"
import { ACCOUNT_STEP_LABELS, coverageText, weekBeforeMeasured, weekLabel } from "./funnel-copy"

const COLUMNS: ReadonlyArray<{ readonly key: AccountStepKey; readonly of: (w: AccountWeek) => number | null }> = [
  { key: "signed_up", of: (w) => w.signedUp },
  { key: "credits_granted", of: (w) => w.creditsGranted },
  { key: "first_generation", of: (w) => w.firstGeneration },
  { key: "pricing_opened", of: (w) => w.pricingOpened },
  { key: "checkout_started", of: (w) => w.checkoutStarted },
  { key: "paid", of: (w) => w.paid },
]

/**
 * One row per sign-up week, each step within the window of signing up. A week
 * whose accounts have not all had the whole window yet is grayed: its numbers
 * can still grow. A column recorded only from some day after the first week's
 * Monday says so under the table: `measured` is the server's, from that Monday,
 * not from the range, whose first week starts before it.
 */
export function AccountWeeks({
  weeks,
  days,
  measured,
}: {
  readonly weeks: readonly AccountWeek[]
  readonly days: number
  readonly measured: Readonly<Record<AccountStepKey, Measured>>
}) {
  if (weeks.length === 0) return <p className="text-sm text-muted-foreground">No account signed up in this range.</p>
  const partial = COLUMNS.flatMap(({ key }) => {
    const note = coverageText(measured[key])
    return note ? [`${ACCOUNT_STEP_LABELS[key]} is ${note}: earlier weeks miss it, and show a dash.`] : []
  })
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">Accounts by sign-up week</caption>
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="px-3 py-2 text-start font-medium">Week from</th>
              {COLUMNS.map((c) => (
                <th key={c.key} scope="col" className="px-3 py-2 text-end font-medium">{ACCOUNT_STEP_LABELS[c.key]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr
                key={w.week}
                data-unfinished={w.finished ? undefined : "true"}
                className={`border-b last:border-b-0 ${w.finished ? "" : "text-muted-foreground"}`}
              >
                <th scope="row" className="px-3 py-2 text-start font-medium whitespace-nowrap">
                  {weekLabel(w.week)}
                  {!w.finished && <span className="ms-2 text-xs font-normal">(not finished)</span>}
                </th>
                {COLUMNS.map((c) => {
                  const n = c.of(w)
                  // A week that ended before the step was first recorded has no number: a dash, never a zero.
                  const unrecorded = n === 0 && weekBeforeMeasured(w.week, measured[c.key])
                  return (
                    <td key={c.key} className="px-3 py-2 text-end tabular-nums">
                      {n === null ? <span title="Not counted per week yet">—</span> : unrecorded ? <span title="Not recorded yet in this week">—</span> : n.toLocaleString("en-US")}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        A week is not finished until every account in it has had {days} days since signing up. Until then its numbers can still grow.
      </p>
      <p className="text-xs text-muted-foreground">
        Each row is a whole week, Monday to Sunday in Israel time, so the first and last rows can include sign-ups just outside the range.
      </p>
      {partial.map((line) => (
        <p key={line} className="text-xs text-muted-foreground">{line}</p>
      ))}
      <p className="text-xs text-muted-foreground">This table covers every product, whichever product is picked above.</p>
    </div>
  )
}
