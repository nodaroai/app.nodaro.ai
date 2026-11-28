import { money } from "@/ee/components/admin/journey/format"
import { monthLabel } from "./format"
import type { ProfitResponse } from "./types"

const ORIGINS = [
  { key: "plan", label: "Plan", color: "bg-purple-500" },
  { key: "topUps", label: "Top-ups", color: "bg-pink-500" },
  { key: "freeGrant", label: "Free credits", color: "bg-teal-500" },
  { key: "other", label: "Other", color: "bg-slate-400" },
] as const

/** Credits used of the credits they had in the period, and where those came from. */
export function CreditsUsedBar({ p }: { readonly p: ProfitResponse }) {
  const r = p.credits.received
  const had = r.plan + r.topUps + r.freeGrant + r.other
  const usedPct = had > 0 ? Math.min(100, (p.credits.used / had) * 100) : 0
  return (
    <div className="rounded-lg border bg-background p-4 space-y-3">
      <h3 className="text-sm font-semibold">Credits used</h3>
      <p className="text-2xl font-semibold tabular-nums">
        {p.credits.used.toLocaleString("en-US")}
        <span className="text-base font-normal text-muted-foreground"> of {had.toLocaleString("en-US")} received</span>
      </p>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full bg-green-500" style={{ width: `${usedPct}%` }} />
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        {ORIGINS.map((o) => (
          <div key={o.key} className={`h-full ${o.color}`} style={{ width: had > 0 ? `${(r[o.key] / had) * 100}%` : "0%" }} />
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {ORIGINS.map((o) => (
          <li key={o.key} className="flex items-center gap-1.5">
            <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${o.color}`} />
            <span className="text-muted-foreground">{o.label}</span>
            <span className="ms-auto font-mono tabular-nums">{r[o.key].toLocaleString("en-US")}</span>
          </li>
        ))}
      </ul>
      {had === 0 && p.credits.used > 0 && (
        <p className="text-xs text-muted-foreground">They used credits received before this period.</p>
      )}
    </div>
  )
}

const KIND_LABELS: Readonly<Record<string, string>> = { image: "Images", video: "Videos", audio: "Audio", other: "Other" }

export function ByKindTable({ p }: { readonly p: ProfitResponse }) {
  return (
    <div className="rounded-lg border bg-background overflow-hidden">
      <h3 className="border-b px-4 py-2.5 text-sm font-semibold">By kind</h3>
      {p.byKind.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No jobs in this period.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-start font-medium">Kind</th>
              <th className="px-4 py-2 text-end font-medium">Jobs</th>
              <th className="px-4 py-2 text-end font-medium">Credits</th>
              <th className="px-4 py-2 text-end font-medium">Cost to us</th>
            </tr>
          </thead>
          <tbody>
            {p.byKind.map((k) => (
              <tr key={k.kind} className="border-t">
                <td className="px-4 py-2">{KIND_LABELS[k.kind] ?? k.kind}</td>
                <td className="px-4 py-2 text-end font-mono tabular-nums">{k.count.toLocaleString("en-US")}</td>
                <td className="px-4 py-2 text-end font-mono tabular-nums">{k.credits.toLocaleString("en-US")}</td>
                <td className="px-4 py-2 text-end font-mono tabular-nums">{money(k.cost, p.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** Six months, paid vs cost, as paired bars. */
export function TrendBars({ p }: { readonly p: ProfitResponse }) {
  const max = Math.max(1, ...p.trend.flatMap((t) => [t.revenue - t.refunds, t.cost]))
  return (
    <div className="rounded-lg border bg-background p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Month by month</h3>
        <div className="flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-2 w-2 rounded-sm bg-green-500" />
            Paid
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-2 w-2 rounded-sm bg-red-400" />
            Cost to us
          </span>
        </div>
      </div>
      <div className="grid h-40 grid-cols-6 items-end gap-3" data-testid="profit-trend">
        {p.trend.map((t) => {
          const paid = Math.max(0, t.revenue - t.refunds)
          return (
            <div key={t.month} className="flex h-full flex-col items-center justify-end gap-1">
              <div className="flex h-full w-full items-end justify-center gap-1">
                <div
                  className="w-1/3 rounded-t bg-green-500"
                  style={{ height: `${(paid / max) * 100}%` }}
                  title={`Paid ${money(paid, p.currency)}`}
                />
                <div
                  className="w-1/3 rounded-t bg-red-400"
                  style={{ height: `${(t.cost / max) * 100}%` }}
                  title={`Cost ${money(t.cost, p.currency)}`}
                />
              </div>
              <span className="text-xs text-muted-foreground">{monthLabel(t.month)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
