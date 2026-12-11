import { useState } from "react"
import { money } from "@/ee/components/admin/journey/format"
import { dayWords, signKept } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { useUserProfit } from "./api"
import { PROFIT_PERIOD_LABELS } from "./format"
import { Section, SectionState, Segmented, Stat } from "./section"
import { ByKindTable, CreditsUsedBar, TrendBars } from "./profit-charts"
import { PROFIT_PERIODS, type CostedProfit, type ProfitPeriod, type ProfitResponse } from "./types"

/**
 * The answer as told: with what their jobs cost, where it is in it. Where the
 * deployment hides its provider details the server leaves the cost out, and
 * none of it is told even if some came.
 */
export function costedOf(p: ProfitResponse, providerDetailsHidden: boolean): CostedProfit | null {
  if (providerDetailsHidden || p.cost === undefined || p.cost === null) return null
  return typeof p.profit === "number" && typeof p.freeCreditCost === "number" ? (p as CostedProfit) : null
}

/**
 * Cloud only: the page does not render it elsewhere. Where the deployment hides
 * its provider details it is what they paid alone: nothing of what their jobs
 * cost, nor of the profit worked out from it.
 */
export function ProfitSection({ userId }: { readonly userId: string }) {
  const { say, dir, lang } = useNumbersLanguage()
  const hidden = useProviderDetailsHidden()
  const [period, setPeriod] = useState<ProfitPeriod>("this-month")
  const q = useUserProfit(userId, period)
  const costed = q.data ? costedOf(q.data, hidden) : null
  // Before the first answer, the title is read from the deployment's alone.
  const withCost = q.data ? costed !== null : !hidden
  return (
    <Section
      id="profit"
      title={say(withCost ? { en: "Profitability", he: "רווחיות" } : { en: "Revenue", he: "הכנסות" })}
      tone="green"
      dir={dir}
      lang={lang}
      aside={
        <Segmented
          label={say(withCost ? { en: "Profit period", he: "תקופה" } : { en: "Period", he: "תקופה" })}
          value={period}
          options={PROFIT_PERIODS.map((value) => ({ value, label: say(PROFIT_PERIOD_LABELS[value]) }))}
          onChange={setPeriod}
        />
      }
    >
      <SectionState isLoading={q.isLoading} error={q.error} ready={q.data !== undefined} isOtherPeriod={q.isPlaceholderData} unavailable={q.data?.unavailable} lang={lang}>
        {q.data && <ProfitBody p={q.data} costed={costed} />}
      </SectionState>
    </Section>
  )
}

/** The profit with the payment fees off, where they are known. */
const afterFees = (p: CostedProfit): number => p.profit - (p.fees ?? 0)

/** What they paid, less refunds and the payment fees where they are known. */
const netAfterFees = (p: ProfitResponse): number => p.netRevenue - (p.fees ?? 0)

function margin(p: CostedProfit): Words | null {
  if (p.netRevenue <= 0) return null
  const pct = signKept(`${Math.round((afterFees(p) / p.netRevenue) * 100)}%`)
  return { en: `${pct} margin`, he: `${pct} רווח` }
}

/** Whether what the app recorded of them is what the payment provider has. */
function ProviderChip({ p }: { readonly p: ProfitResponse }) {
  const { say, lang } = useNumbersLanguage()
  if (!p.provider) return null
  const m = (n: number) => signKept(money(n, p.currency))
  const { matches, recorded, provider, until } = p.provider
  const day = dayWords(until, lang)
  return (
    <p>
      <span
        className={`inline-block rounded-full px-3 py-1 text-sm font-medium ${
          matches ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
        }`}
      >
        {matches
          ? say({ en: `Matches the payment provider to the cent (${day})`, he: `תואם לספק התשלומים עד הסנט (${day})` })
          : say({
              en: `Does not match the payment provider: ${m(provider)} there, ${m(recorded)} here (${day})`,
              he: `לא תואם לספק התשלומים: ${m(provider)} אצלו, ${m(recorded)} אצלנו (${day})`,
            })}
      </span>
    </p>
  )
}

function ProfitBody({ p, costed }: { readonly p: ProfitResponse; /** The same, where what their jobs cost is told. */ readonly costed: CostedProfit | null }) {
  const { say } = useNumbersLanguage()
  const m = (n: number) => money(n, p.currency)
  const fees: Words = p.fees === null ? { en: "before payment fees", he: "לפני עמלות סליקה" } : { en: "after payment fees", he: "אחרי עמלות סליקה" }
  return (
    <div className="space-y-6">
      <ProviderChip p={p} />
      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${costed ? "lg:grid-cols-4" : "lg:grid-cols-2"}`}>
        <Stat label={say({ en: "They paid", he: "שולם" })} value={m(p.revenue)} hint={p.refunds > 0 ? say({ en: `${m(p.refunds)} refunded`, he: `הוחזרו ${m(p.refunds)}` }) : undefined} />
        {costed ? (
          <CostStats p={costed} fees={fees} />
        ) : (
          <Stat label={say({ en: "Net revenue", he: "הכנסה נטו" })} value={m(netAfterFees(p))} hint={say({ en: `After refunds, ${fees.en}`, he: `אחרי החזרים, ${fees.he}` })} />
        )}
      </div>

      {costed && <LineByLine p={costed} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <CreditsUsedBar p={p} />
        <ByKindTable p={p} withCost={costed !== null} />
      </div>

      <TrendBars p={p} withCost={costed !== null} />

      <Notes p={p} />
    </div>
  )
}

/** What their jobs cost us, the profit left, and what their free credits cost. */
function CostStats({ p, fees }: { readonly p: CostedProfit; readonly fees: Words }) {
  const { say } = useNumbersLanguage()
  const m = (n: number) => money(n, p.currency)
  const left = margin(p)
  return (
    <>
      <Stat label={say({ en: "Cost to us", he: "העלות לנו" })} value={m(p.cost.total)} hint={say({ en: "What their jobs cost us in models", he: "כמה עלו לנו המודלים של ההרצות" })} />
      <Stat label={say({ en: "Profit", he: "רווח" })} value={m(afterFees(p))} tone={afterFees(p) >= 0 ? "good" : "bad"} hint={[left ? say(left) : null, say(fees)].filter(Boolean).join(" · ")} />
      <FreeCreditsStat p={p} />
    </>
  )
}

function Notes({ p }: { readonly p: ProfitResponse }) {
  const { say } = useNumbersLanguage()
  if (p.revenueUnverified === 0 && p.testPaymentsExcluded === 0 && !p.truncated) return null
  const unverified = money(p.revenueUnverified, p.currency)
  return (
    <ul className="space-y-1 text-xs text-muted-foreground">
      {p.revenueUnverified > 0 && (
        <li>
          {say({
            en: `${unverified} of what they paid is not proven to be a real (live) payment: no live payment was recorded for it (from before payments were tracked, or the record was not written). It is counted above; the Payments list says which.`,
            he: `${unverified} ממה ששולם לא הוכחו כתשלום אמיתי: לא נרשם להם תשלום אמיתי (הם מלפני המעקב, או שהרישום לא נכתב). הם נספרים למעלה; ברשימת התשלומים כתוב אילו.`,
          })}
        </li>
      )}
      {p.testPaymentsExcluded > 0 && <li>{say({ en: `${p.testPaymentsExcluded} test payment(s) are left out.`, he: `${p.testPaymentsExcluded} תשלומי בדיקה לא נספרים.` })}</li>}
      {p.truncated && <li>{say({ en: "The account has more records than one answer reads; the oldest are not counted.", he: "יש בחשבון יותר רשומות ממה שנקרא בפעם אחת; הישנות ביותר לא נספרות." })}</li>}
    </ul>
  )
}

/** What their free credits cost; for an account that has not paid, all of it, said plainly. */
function FreeCreditsStat({ p }: { readonly p: CostedProfit }) {
  const { say } = useNumbersLanguage()
  const hint: Words =
    p.freeCreditCostBasis === "not-paid-yet"
      ? { en: "All of it: they have not paid yet", he: "הכול: עוד לא היה תשלום" }
      : { en: "An approximation: what their jobs before their first payment cost us", he: "הערכה: כמה עלו לנו ההרצות שלפני התשלום הראשון" }
  return <Stat label={say({ en: "Free credits cost us", he: "הקרדיטים החינמיים עלו לנו" })} value={money(p.freeCreditCost, p.currency)} hint={say(hint)} />
}

/** When the fees were read, in the reader's language; the server's own words are English. */
function feesNote(p: ProfitResponse, lang: "en" | "he"): string {
  if (lang === "en") return p.feesNote
  if (p.fees === null) return "העמלות נקראות מספק התשלומים פעם בלילה. הן עוד לא כאן."
  return p.provider ? `נכון ל־${dayWords(p.provider.until, "he")}. עמלה של תשלום מאוחר יותר מתווספת בלילה שאחריו.` : "עמלה של תשלום חדש מתווספת בלילה שאחריו."
}

function LineByLine({ p }: { readonly p: CostedProfit }) {
  const { say, lang } = useNumbersLanguage()
  const m = (n: number) => money(n, p.currency)
  const rows: readonly { readonly key: string; readonly label: Words; readonly value: string; readonly note?: string; readonly sign: "+" | "-" }[] = [
    { key: "paid", label: { en: "They paid", he: "שולם" }, value: m(p.revenue), sign: "+" },
    { key: "fees", label: { en: "Payment fees", he: "עמלות סליקה" }, value: p.fees === null ? say({ en: "not known yet", he: "עוד לא ידוע" }) : m(p.fees), note: feesNote(p, lang), sign: "-" },
    { key: "succeeded", label: { en: "Models for jobs that worked", he: "מודלים של הרצות שהצליחו" }, value: m(p.cost.succeeded), sign: "-" },
    { key: "failed", label: { en: "Models for jobs that failed", he: "מודלים של הרצות שנכשלו" }, value: m(p.cost.failed), sign: "-" },
    ...(p.cost.open > 0 ? [{ key: "open", label: { en: "Models for jobs still running", he: "מודלים של הרצות שעוד רצות" }, value: m(p.cost.open), sign: "-" as const }] : []),
    { key: "refunds", label: { en: "Refunds", he: "החזרים" }, value: m(p.refunds), sign: "-" },
  ]
  return (
    <div className="rounded-lg border bg-background">
      <h3 className="border-b px-4 py-2.5 text-sm font-semibold">{say({ en: "The real cost, line by line", he: "העלות האמיתית, שורה אחרי שורה" })}</h3>
      <dl className="divide-y text-sm">
        {rows.map((r) => (
          <div key={r.key} className="flex items-baseline justify-between gap-4 px-4 py-2">
            <dt>
              <span className="me-2 inline-block w-3 font-mono text-muted-foreground">{r.sign === "+" ? "" : "−"}</span>
              {say(r.label)}
              {r.note && <span className="block ps-5 text-xs text-muted-foreground">{r.note}</span>}
            </dt>
            <dd className="tabular-nums">{r.value}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 px-4 py-2.5 font-semibold">
          <dt>
            <span className="me-2 inline-block w-3 font-mono">=</span>
            {say({ en: "Real profit", he: "הרווח האמיתי" })}
            {p.fees === null && <span className="block ps-5 text-xs font-normal text-muted-foreground">{say({ en: "Before payment fees", he: "לפני עמלות סליקה" })}</span>}
          </dt>
          <dd className={`tabular-nums ${afterFees(p) >= 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
            <span dir="ltr">{m(afterFees(p))}</span>
          </dd>
        </div>
      </dl>
    </div>
  )
}
