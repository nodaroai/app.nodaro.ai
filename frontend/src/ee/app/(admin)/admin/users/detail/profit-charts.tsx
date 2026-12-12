import { money } from "@/ee/components/admin/journey/format"
import { monthWords, NONE } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { monthLabel } from "./format"
import type { ProfitResponse } from "./types"

const ORIGINS = [
  { key: "plan", label: { en: "Plan", he: "מנוי" }, color: "bg-purple-500" },
  { key: "topUps", label: { en: "Top-ups", he: "חבילות" }, color: "bg-pink-500" },
  { key: "freeGrant", label: { en: "Free credits", he: "קרדיטים חינמיים" }, color: "bg-teal-500" },
  { key: "other", label: { en: "Other", he: "אחר" }, color: "bg-slate-400" },
] as const

/** Credits used of the credits they had in the period, and where those came from. */
export function CreditsUsedBar({ p }: { readonly p: ProfitResponse }) {
  const { say } = useNumbersLanguage()
  const r = p.credits.received
  const had = r.plan + r.topUps + r.freeGrant + r.other
  const usedPct = had > 0 ? Math.min(100, (p.credits.used / had) * 100) : 0
  return (
    <div className="rounded-lg border bg-background p-4 space-y-3">
      <h3 className="text-sm font-semibold">{say({ en: "Credits used", he: "קרדיטים שנוצלו" })}</h3>
      <p className="text-2xl font-semibold tabular-nums">
        {p.credits.used.toLocaleString("en-US")}
        <span className="text-base font-normal text-muted-foreground">{say({ en: ` of ${had.toLocaleString("en-US")} received`, he: ` מתוך ${had.toLocaleString("en-US")} שהתקבלו` })}</span>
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
            <span className="text-muted-foreground">{say(o.label)}</span>
            <span className="ms-auto font-mono tabular-nums">{r[o.key].toLocaleString("en-US")}</span>
          </li>
        ))}
      </ul>
      {had === 0 && p.credits.used > 0 && (
        <p className="text-xs text-muted-foreground">{say({ en: "They used credits received before this period.", he: "נוצלו קרדיטים שהתקבלו לפני התקופה הזאת." })}</p>
      )}
    </div>
  )
}

const KIND_LABELS: Readonly<Record<string, Words>> = {
  image: { en: "Images", he: "תמונות" },
  video: { en: "Videos", he: "סרטונים" },
  audio: { en: "Audio", he: "קול" },
  other: { en: "Other", he: "אחר" },
}

/** A kind's or a month's cost; a dash where the answer has none. */
const costText = (cost: number | undefined, currency: string): string => (cost === undefined ? NONE : money(cost, currency))

/** The jobs of each kind; what they cost us only `withCost` (not where the deployment hides its provider details). */
export function ByKindTable({ p, withCost }: { readonly p: ProfitResponse; readonly withCost: boolean }) {
  const { say } = useNumbersLanguage()
  return (
    <div className="rounded-lg border bg-background overflow-hidden">
      <h3 className="border-b px-4 py-2.5 text-sm font-semibold">{say({ en: "By kind", he: "לפי סוג" })}</h3>
      {p.byKind.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">{say({ en: "No jobs in this period.", he: "אין הרצות בתקופה הזאת." })}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 text-start font-medium">{say({ en: "Kind", he: "סוג" })}</th>
              <th scope="col" className="px-4 py-2 text-end font-medium">{say({ en: "Jobs", he: "הרצות" })}</th>
              <th scope="col" className="px-4 py-2 text-end font-medium">{say({ en: "Credits", he: "קרדיטים" })}</th>
              {withCost && <th scope="col" className="px-4 py-2 text-end font-medium">{say({ en: "Cost to us", he: "העלות לנו" })}</th>}
            </tr>
          </thead>
          <tbody>
            {p.byKind.map((k) => (
              <tr key={k.kind} className="border-t">
                <td className="px-4 py-2">{say(KIND_LABELS[k.kind] ?? { en: k.kind, he: k.kind })}</td>
                <td className="px-4 py-2 text-end font-mono tabular-nums">{k.count.toLocaleString("en-US")}</td>
                <td className="px-4 py-2 text-end font-mono tabular-nums">{k.credits.toLocaleString("en-US")}</td>
                {withCost && <td className="px-4 py-2 text-end font-mono tabular-nums">{costText(k.cost, p.currency)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/**
 * Six months, paid vs cost, as paired bars; what was paid alone without
 * `withCost` (where the deployment hides its provider details).
 */
export function TrendBars({ p, withCost }: { readonly p: ProfitResponse; readonly withCost: boolean }) {
  const { say, lang } = useNumbersLanguage()
  const max = Math.max(1, ...p.trend.flatMap((t) => (withCost ? [t.revenue - t.refunds, t.cost ?? 0] : [t.revenue - t.refunds])))
  return (
    <div className="rounded-lg border bg-background p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{say({ en: "Month by month", he: "חודש אחרי חודש" })}</h3>
        <div className="flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-2 w-2 rounded-sm bg-green-500" />
            {say({ en: "Paid", he: "שולם" })}
          </span>
          {withCost && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-2 w-2 rounded-sm bg-red-400" />
              {say({ en: "Cost to us", he: "העלות לנו" })}
            </span>
          )}
        </div>
      </div>
      {/* Time runs left to right in both languages. */}
      <div dir="ltr" className="grid h-40 grid-cols-6 items-end gap-3" data-testid="profit-trend">
        {p.trend.map((t) => {
          const paid = Math.max(0, t.revenue - t.refunds)
          return (
            <div key={t.month} className="flex h-full flex-col items-center justify-end gap-1">
              <div className="flex h-full w-full items-end justify-center gap-1">
                <div
                  className="w-1/3 rounded-t bg-green-500"
                  style={{ height: `${(paid / max) * 100}%` }}
                  title={say({ en: `Paid ${money(paid, p.currency)}`, he: `שולם ${money(paid, p.currency)}` })}
                />
                {withCost && (
                  <div
                    className="w-1/3 rounded-t bg-red-400"
                    style={{ height: `${((t.cost ?? 0) / max) * 100}%` }}
                    title={say({ en: `Cost ${costText(t.cost, p.currency)}`, he: `עלות ${costText(t.cost, p.currency)}` })}
                  />
                )}
              </div>
              <span className="text-xs text-muted-foreground">{lang === "he" ? monthWords(t.month, "he").split(" ")[0] : monthLabel(t.month)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
