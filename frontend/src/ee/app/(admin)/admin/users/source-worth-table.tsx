import type { SourceRevenue, SourcesResponse } from "@/ee/components/admin/journey/source-api"
import { SourceBadge } from "@/ee/components/admin/journey/source-badge"
import { shareText } from "./source-bar"

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 2 }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`
  }
}

/** What a paying customer paid on average, per currency: "$24.00", "$24.00 · €9.00". */
export function averageRevenueText(revenue: readonly SourceRevenue[]): string {
  const parts = revenue.filter((r) => r.customers > 0).map((r) => money(r.amount / r.customers, r.currency))
  return parts.length > 0 ? parts.join(" · ") : "-"
}

function Share({ part, whole, empty }: { readonly part: number; readonly whole: number; readonly empty: string }) {
  if (whole <= 0) return <span className="text-muted-foreground" title={empty}>-</span>
  return (
    <span className="tabular-nums">
      {part.toLocaleString()} <span className="text-muted-foreground">({shareText(part, whole)})</span>
    </span>
  )
}

/**
 * "What each source is worth": per source of the accounts that signed up in
 * the range, how many became paying, how many still visit 30 days on, and
 * what a paying customer paid on average (gross: a refund is stored against
 * its refund id and is not tied back to a source). Only what the journey
 * stores: live payments (test-mode ones are never recorded), visits to the
 * production sites.
 */
export function SourceWorthTable({ data }: { readonly data: SourcesResponse | undefined }) {
  if (!data || data.unavailable || data.total === 0) return null
  return (
    <section className="mb-4" aria-label="What each source is worth">
      <h2 className="mb-1.5 text-sm font-semibold">What each source is worth</h2>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-xs">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-3 py-1.5 text-left font-medium">Source</th>
              <th className="px-3 py-1.5 text-right font-medium">Signed up</th>
              <th className="px-3 py-1.5 text-right font-medium">Became paying</th>
              <th className="px-3 py-1.5 text-right font-medium" title="Of those who signed up 30 days ago or more: a visit 30 days or more after signing up">
                Still active after 30 days
              </th>
              <th className="px-3 py-1.5 text-right font-medium" title="Gross: what they paid, refunds not taken off">
                Avg gross revenue per customer
              </th>
            </tr>
          </thead>
          <tbody>
            {data.sources.map((row) => (
              <tr key={row.key} className="border-t">
                <td className="px-3 py-1.5">
                  <SourceBadge sourceKey={row.key} short />
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">{row.users.toLocaleString()}</td>
                <td className="px-3 py-1.5 text-right">
                  <Share part={row.paid} whole={row.users} empty="Nobody signed up" />
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Share part={row.active} whole={row.eligible} empty="Nobody here signed up 30 days ago or more" />
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">{averageRevenueText(row.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Paying and revenue count live payments recorded since the journey began, gross (refunds are not taken off); still
        active counts visits to the production sites, out of those who signed up 30 days ago or more.
      </p>
    </section>
  )
}
