import type { UniquePeriod, UniqueView } from "@/ee/components/admin/journey/types"
import { dayLabel } from "./funnel-copy"

const fmt = (n: number) => n.toLocaleString("en-US")

const monthLabel = (start: string): string =>
  new Date(`${start}T00:00:00.000Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })

const periodLabel = (p: UniquePeriod): string => (p.period === "week" ? `Week of ${dayLabel(p.start)}` : monthLabel(p.start))

/** A period's signed-out browsers: a dash when none was counted, and the day it started when it is not whole. */
function visitorsText(p: UniquePeriod): string {
  if (p.visitors === null) return "—"
  return p.visitorsFrom ? `${fmt(p.visitors)} (from ${dayLabel(p.visitorsFrom)})` : fmt(p.visitors)
}

/**
 * The different people behind the visitor-days: the accounts that were active,
 * known exactly by their account, and the signed-out browsers of each UTC week
 * and month, counted without cookies. Null when it could not be read.
 */
export function UniquePeople({ unique }: { readonly unique: UniqueView | null | undefined }) {
  if (unique === undefined) return null
  if (unique === null) return <p className="text-sm text-muted-foreground">The different visitors per week and month cannot be read right now.</p>
  const { range, accountsFrom, periods } = unique
  const anyVisitors = periods.some((p) => p.visitors !== null)
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Different people</h3>
      {accountsFrom === null ? (
        <p className="text-sm text-muted-foreground">No account's activity is recorded yet.</p>
      ) : (
        <p className="text-sm">
          {fmt(range.accounts)} different accounts were active in these days, on {fmt(range.accountDays)} account-days; {fmt(range.returning)} of them signed up before these days.
          <span className="text-muted-foreground"> Recorded from {dayLabel(accountsFrom)}.</span>
        </p>
      )}
      {periods.length > 0 && (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Different people per week and month</caption>
            <thead>
              <tr className="border-b text-muted-foreground">
                <th scope="col" className="px-3 py-2 text-start font-medium">Week or month (UTC)</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">Signed-out browsers</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">Active accounts</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">Signed up before</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={`${p.period}-${p.start}`} className="border-b last:border-b-0">
                  <th scope="row" className="px-3 py-2 text-start font-medium">{periodLabel(p)}</th>
                  <td className="px-3 py-2 text-end tabular-nums">{visitorsText(p)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(p.accounts)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(p.returning)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        A week or month is shown whole, also where it reaches past the days picked. Active accounts are exact: an account counts once, however many days or devices it used; our own accounts are left out.
        Signed-out browsers are counted without cookies, from the network, the browser and its language: a person who changes network counts again, and people who share a network and a browser count as one.
        A person who visited signed out and later signed in is in both columns.
        {!anyVisitors && " Signed-out browsers are not counted per week and month: the setting site_steps_unique_periods is off."}
      </p>
    </div>
  )
}
