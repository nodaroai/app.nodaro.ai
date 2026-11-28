import { useState } from "react"
import { money } from "@/ee/components/admin/journey/format"
import { useUserProfit } from "./api"
import { PROFIT_PERIOD_LABELS } from "./format"
import { Section, SectionState, Segmented, Stat } from "./section"
import { ByKindTable, CreditsUsedBar, TrendBars } from "./profit-charts"
import { PROFIT_PERIODS, type ProfitPeriod, type ProfitResponse } from "./types"

const PERIOD_OPTIONS = PROFIT_PERIODS.map((value) => ({ value, label: PROFIT_PERIOD_LABELS[value] }))

/** Cloud only: the page does not render it elsewhere. */
export function ProfitSection({ userId }: { readonly userId: string }) {
  const [period, setPeriod] = useState<ProfitPeriod>("this-month")
  const q = useUserProfit(userId, period)
  return (
    <Section
      id="profit"
      title="Profitability"
      tone="green"
      aside={<Segmented label="Profit period" value={period} options={PERIOD_OPTIONS} onChange={setPeriod} />}
    >
      <SectionState isLoading={q.isLoading} error={q.error} unavailable={q.data?.unavailable}>
        {q.data && <ProfitBody p={q.data} />}
      </SectionState>
    </Section>
  )
}

function margin(p: ProfitResponse): string | null {
  return p.netRevenue > 0 ? `${Math.round((p.profit / p.netRevenue) * 100)}% margin` : null
}

function ProfitBody({ p }: { readonly p: ProfitResponse }) {
  const m = (n: number) => money(n, p.currency)
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="They paid" value={m(p.revenue)} hint={p.refunds > 0 ? `${m(p.refunds)} refunded` : undefined} />
        <Stat label="Cost to us" value={m(p.cost.total)} hint="What their jobs cost us in models" />
        <Stat
          label="Profit"
          value={m(p.profit)}
          tone={p.profit >= 0 ? "good" : "bad"}
          hint={[margin(p), "before payment fees"].filter(Boolean).join(" · ")}
        />
        <FreeCreditsStat p={p} />
      </div>

      <LineByLine p={p} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <CreditsUsedBar p={p} />
        <ByKindTable p={p} />
      </div>

      <TrendBars p={p} />

      {(p.revenueUnverified > 0 || p.testPaymentsExcluded > 0 || p.truncated) && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {p.revenueUnverified > 0 && (
            <li>
              {m(p.revenueUnverified)} of what they paid is not proven to be a real (live) payment: no live payment was recorded for it (from before
              payments were tracked, or the record was not written). It is counted above; the Payments list says which.
            </li>
          )}
          {p.testPaymentsExcluded > 0 && <li>{p.testPaymentsExcluded} test payment(s) are left out.</li>}
          {p.truncated && <li>The account has more records than one answer reads; the oldest are not counted.</li>}
        </ul>
      )}
    </div>
  )
}

/** What their free credits cost; for an account that has not paid, all of it, said plainly. */
function FreeCreditsStat({ p }: { readonly p: ProfitResponse }) {
  if (p.freeCreditCostBasis === "not-paid-yet") {
    return <Stat label="Free credits cost us" value={money(p.freeCreditCost, p.currency)} hint="All of it: they have not paid yet" />
  }
  return <Stat label="Free credits cost us" value={money(p.freeCreditCost, p.currency)} hint="An approximation: what their jobs before their first payment cost us" />
}

function LineByLine({ p }: { readonly p: ProfitResponse }) {
  const m = (n: number) => money(n, p.currency)
  const rows: readonly { readonly label: string; readonly value: string; readonly note?: string; readonly sign: "+" | "-" }[] = [
    { label: "They paid", value: m(p.revenue), sign: "+" },
    {
      label: "Payment fees",
      value: p.fees === null ? "not recorded" : m(p.fees),
      note: p.fees === null ? p.feesNote : undefined,
      sign: "-",
    },
    { label: "Models for jobs that worked", value: m(p.cost.succeeded), sign: "-" },
    { label: "Models for jobs that failed", value: m(p.cost.failed), sign: "-" },
    ...(p.cost.open > 0 ? [{ label: "Models for jobs still running", value: m(p.cost.open), sign: "-" as const }] : []),
    { label: "Refunds", value: m(p.refunds), sign: "-" },
  ]
  return (
    <div className="rounded-lg border bg-background">
      <h3 className="border-b px-4 py-2.5 text-sm font-semibold">The real cost, line by line</h3>
      <dl className="divide-y text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-4 px-4 py-2">
            <dt>
              <span className="me-2 inline-block w-3 font-mono text-muted-foreground">{r.sign === "+" ? "" : "−"}</span>
              {r.label}
              {r.note && <span className="block ps-5 text-xs text-muted-foreground">{r.note}</span>}
            </dt>
            <dd className="font-mono tabular-nums">{r.value}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 px-4 py-2.5 font-semibold">
          <dt>
            <span className="me-2 inline-block w-3 font-mono">=</span>Real profit
            {p.fees === null && <span className="block ps-5 text-xs font-normal text-muted-foreground">Before payment fees</span>}
          </dt>
          <dd className={`font-mono tabular-nums ${p.profit >= 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
            {m(p.fees === null ? p.profit : p.profit - p.fees)}
          </dd>
        </div>
      </dl>
    </div>
  )
}
