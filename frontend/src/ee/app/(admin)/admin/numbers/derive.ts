import type { Words } from "@/ee/components/admin/numbers/language"
import { dayWords, monthWords, percent, usd } from "@/ee/components/admin/numbers/format"
import { paymentsFrom } from "@/ee/components/admin/numbers/payments-from"
import type { Check, CostMonth, ExperimentResult, ExperimentSettings, MoneyMonth, Numbers, RevenueMonth } from "@/ee/components/admin/numbers/types"

/** What the Numbers page works out from what the server counted. Pure. */

export type Period = "1" | "3" | "12"

/** The months of a period, this one the last: `2026-11`. */
export function monthsOf(period: Period, now: Date): readonly string[] {
  const count = Number(period)
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1 - i), 1)).toISOString().slice(0, 7))
}

/** The moment the numbers speak of: their count, not today when nights have failed since. */
export const countedAt = (asOf: string | null): Date => (asOf === null ? new Date() : new Date(`${asOf}T12:00:00Z`))

export interface MoneyOfPeriod {
  readonly net: number
  readonly fees: number
  /** Refunded, and lost in disputes. */
  readonly returned: number
  readonly cost: number
  /** What is left of the net after the models; null without revenue. */
  readonly margin: number | null
}

const dollars = (minor: number): number => Math.round(minor) / 100

export function moneyOf(money: readonly MoneyMonth[], costs: readonly CostMonth[], months: readonly string[]): MoneyOfPeriod {
  const within = new Set(months)
  const rows = money.filter((m) => m.currency === "usd" && within.has(m.month))
  const net = dollars(rows.reduce((sum, m) => sum + m.netMinor, 0))
  const cost = Math.round(costs.filter((c) => within.has(c.month)).reduce((sum, c) => sum + c.usd, 0) * 100) / 100
  return {
    net,
    fees: dollars(rows.reduce((sum, m) => sum + m.feesMinor, 0)),
    returned: dollars(rows.reduce((sum, m) => sum + m.returnedMinor + m.disputedMinor, 0)),
    cost,
    margin: net > 0 ? (net - cost) / net : null,
  }
}

/** The last month that is over; the one that runs when none is. */
export function lastWholeMonth(months: readonly RevenueMonth[]): RevenueMonth | null {
  return [...months].reverse().find((m) => !m.open) ?? months[months.length - 1] ?? null
}

/** Net revenue of each month, for a chart of bars. */
export function monthBars(money: readonly MoneyMonth[], months: readonly string[]): readonly { readonly month: string; readonly net: number }[] {
  return months.map((month) => ({ month, net: dollars(money.filter((m) => m.currency === "usd" && m.month === month).reduce((sum, m) => sum + m.netMinor, 0)) }))
}

const MONTH = /^\d{4}-\d{2}$/

/** A month that is over and waits for its answer; the one still open waits for its end. */
const isOwed = (c: Check, openMonth: string): boolean => c.ok === null && MONTH.test(c.period) && c.period < openMonth

/**
 * The checks to show: of each, its newest periods that have an answer, and the
 * months after them that are over and still wait for one. While none has an
 * answer, the newest month that is over; with none over, the one that runs.
 */
export function newestChecks(checks: readonly Check[], openMonth: string, perName = 2): readonly Check[] {
  const byName = new Map<string, Check[]>()
  for (const c of [...checks].sort((a, b) => b.period.localeCompare(a.period) || b.checkedAt.localeCompare(a.checkedAt))) {
    byName.set(c.name, [...(byName.get(c.name) ?? []), c])
  }
  return [...byName.values()].flatMap((list) => {
    const answered = list.filter((c) => c.ok !== null)
    const newest = answered[0]
    if (!newest) return [list.find((c) => isOwed(c, openMonth)) ?? list[0]].filter((c) => c !== undefined)
    return [...list.filter((c) => isOwed(c, openMonth) && c.period > newest.period), ...answered.slice(0, perName)]
  })
}

const CHECK_TITLES: Readonly<Record<string, Words>> = {
  revenue: { en: "Revenue against the payment provider", he: "הכנסות מול חברת הסליקה" },
  payments: { en: "Every payment is in the app", he: "כל תשלום מופיע באפליקציה" },
  recurring: { en: "Plan revenue: what was paid against what runs", he: "הכנסה ממנויים: מה ששולם מול מה שפעיל" },
  "model-cost": { en: "Model cost against provider invoices", he: "עלות המודלים מול חשבוניות הספקים" },
  "cost-agrees": { en: "Cost, counted two ways", he: "עלות, בשתי ספירות" },
  "old-credits": { en: "Credits from before the unit changed", he: "קרדיטים מלפני שינוי היחידה" },
  risk: { en: "At risk really leave more", he: "מי שבסיכון באמת עוזבים יותר" },
}

const ORDER = Object.keys(CHECK_TITLES)

/** The checks of what the runs cost the platform: not shown where the deployment hides its provider details. */
const COST_CHECKS: ReadonlySet<string> = new Set(["model-cost", "cost-agrees"])

/** The checks to tell of: without the cost checks where the deployment hides its provider details. */
export function checksTold<T extends Pick<Check, "name">>(checks: readonly T[], providerDetailsHidden: boolean): readonly T[] {
  return providerDetailsHidden ? checks.filter((c) => !COST_CHECKS.has(c.name)) : checks
}

/** The checks there is no answer of at all: they were never made. */
export const missingChecks = (checks: readonly Pick<Check, "name">[], providerDetailsHidden = false): readonly string[] =>
  ORDER.filter((name) => !checks.some((c) => c.name === name) && !(providerDetailsHidden && COST_CHECKS.has(name)))

/** The day a check was last made, when it was not made with the numbers; null when it was. A month that is over for long is not checked again. */
export function lastMade(c: Pick<Check, "period" | "checkedAt">, asOf: string | null): string | null {
  const day = c.checkedAt.slice(0, 10)
  if (asOf === null || day >= asOf) return null
  const lastMonth = monthsOf("3", countedAt(asOf))[1] ?? ""
  return MONTH.test(c.period) && c.period < lastMonth ? null : day
}

export const checkTitle = (name: string): Words => CHECK_TITLES[name] ?? { en: name, he: name }
export const byCheckOrder = (a: Check, b: Check): number => ORDER.indexOf(a.name) - ORDER.indexOf(b.name)

export type CheckState = "holds" | "fails" | "waits"
export const checkState = (c: Pick<Check, "ok">): CheckState => (c.ok === true ? "holds" : c.ok === false ? "fails" : "waits")

export const STATE_WORDS: Readonly<Record<CheckState, Words>> = {
  holds: { en: "Matches", he: "תואם" },
  fails: { en: "Does not match", he: "לא תואם" },
  waits: { en: "Waiting", he: "מחכה" },
}

const detailNumber = (c: Check, name: string): number => Number(c.detail[name] ?? 0)

/** The payment provider's kinds of movement, in words. */
const MOVEMENTS: Readonly<Record<string, Words>> = {
  charge: { en: "payments", he: "תשלומים" },
  charge_failure: { en: "payments that failed", he: "תשלומים שנכשלו" },
  refund: { en: "refunds", he: "החזרים" },
  refund_failure: { en: "refunds that failed", he: "החזרים שנכשלו" },
  partial_capture_reversal: { en: "payments taken in part", he: "תשלומים שנגבו בחלקם" },
  dispute: { en: "disputes", he: "מחלוקות" },
  dispute_reversal: { en: "disputes that were won", he: "מחלוקות שהוכרעו לטובתנו" },
  fee: { en: "fees", he: "עמלות" },
  network_cost: { en: "network fees", he: "עמלות רשת" },
  tax: { en: "taxes", he: "מסים" },
  payout: { en: "payouts", he: "העברות לבנק" },
  payout_reversal: { en: "payouts that came back", he: "העברות לבנק שחזרו" },
  topup: { en: "money put in", he: "הפקדות" },
  topup_reversal: { en: "money put in and taken back", he: "הפקדות שבוטלו" },
  other_adjustment: { en: "other corrections", he: "תיקונים אחרים" },
}
const ANOTHER_MOVEMENT: Words = { en: "another kind", he: "סוג אחר" }

/** The kinds of movement a revenue check found different, each once: the totals alone may agree by chance. */
function differentIn(c: Check): readonly Words[] {
  const list = Array.isArray(c.detail.differences) ? (c.detail.differences as readonly { readonly category?: unknown }[]) : []
  const found = list.map((d) => MOVEMENTS[String(d.category ?? "")] ?? ANOTHER_MOVEMENT)
  return [...new Set(found)]
}

function differenceWords(c: Check): Words {
  const kinds = differentIn(c)
  if (kinds.length === 0) return { en: "", he: "" }
  return { en: `; different in: ${kinds.map((k) => k.en).join(", ")}`, he: `; שונה ב: ${kinds.map((k) => k.he).join(", ")}` }
}

/** What a check found that is not there, by its id at the payment provider. */
export function examplesOf(c: Check): readonly string[] {
  return c.name === "payments" && c.ok === false && Array.isArray(c.detail.examples) ? c.detail.examples.map(String) : []
}

/** A check's period in words: a month by its name. */
const periodWords = (period: string): Words => (MONTH.test(period) ? { en: monthWords(period, "en"), he: monthWords(period, "he") } : { en: period, he: period })

/** The last day a comparison reached, where it is not the month's own last: the provider's report ends before today. */
function reachedOf(c: Check): string | null {
  const until = typeof c.detail.until === "string" ? Date.parse(c.detail.until) : Number.NaN
  if (!Number.isFinite(until)) return null
  const last = new Date(until - 1).toISOString().slice(0, 10)
  return new Date(until).toISOString().slice(0, 7) === c.period ? last : null
}

/** When the payments were read last, where a night or more went by without; null where they are the night's own. */
export const moneyUntil = (numbers: Pick<Numbers, "computedAt" | "revenue">): string | null => paymentsFrom(numbers.computedAt, numbers.revenue?.until)

/** A month, and the day a comparison of it reached. */
function stretchWords(c: Check): Words {
  const on = periodWords(c.period)
  const last = reachedOf(c)
  return last === null ? on : { en: `${on.en}, until ${dayWords(last, "en", false)}`, he: `${on.he}, עד ${dayWords(last, "he", false)}` }
}

function revenueWords(c: Check): Words {
  const on = stretchWords(c)
  const ours = usd(c.ours)
  if (!c.ok) {
    return {
      en: `${on.en}: ${ours} here, ${usd(c.theirs)} at the provider${differenceWords(c).en}`,
      he: `${on.he}: ${ours} אצלנו, ${usd(c.theirs)} אצל חברת הסליקה${differenceWords(c).he}`,
    }
  }
  return {
    en: `${on.en}: ${ours} net here and in the provider's balance report, to the cent (every account, the company's own too)`,
    he: `${on.he}: ${ours} נטו אצלנו ובדוח היתרה של חברת הסליקה, עד הסנט (כל החשבונות, גם של החברה)`,
  }
}

function paymentsWords(c: Check): Words {
  if (c.ok === null) return { en: "No payments to look for yet", he: "עוד אין תשלומים לחפש" }
  const missing = detailNumber(c, "missing")
  const days = detailNumber(c, "days")
  const within: Words = days > 0 ? { en: ` of the last ${days} days`, he: ` מ־${days} הימים האחרונים` } : { en: "", he: "" }
  const all = c.theirs ?? 0
  if (missing === 0) {
    if (all === 1) return { en: `The one payment${within.en} is there`, he: `התשלום היחיד${within.he} נמצא` }
    return { en: `All ${all} payments${within.en} are there`, he: `כל ${all} התשלומים${within.he} נמצאים` }
  }
  const lost = usd(detailNumber(c, "missingUsd"))
  if (missing === 1) return { en: `One payment${within.en} is missing (${lost})`, he: `תשלום אחד${within.he} חסר (${lost})` }
  return { en: `${missing} payments${within.en} are missing (${lost})`, he: `${missing} תשלומים${within.he} חסרים (${lost})` }
}

function recurringWords(c: Check): Words {
  if (c.ok === null) {
    // There are plans, and what they were paid by was not read since.
    if (c.theirs !== null) return { en: "Their invoices were not read since the plans were", he: "החשבוניות עוד לא נקראו מאז שנקראו המנויים" }
    return { en: "Nothing was paid for yet", he: "עוד לא שולם כלום" }
  }
  const [ours, theirs] = [usd(c.ours), usd(c.theirs)]
  return {
    en: `${ours} a month by what was paid for, ${theirs} by the plans that run: price-list amounts, before any code`,
    he: `${ours} בחודש לפי מה ששולם, ${theirs} לפי המנויים הפעילים, במחירי מחירון לפני קודי הנחה`,
  }
}

/** What a check found, in a sentence. */
export function checkDetail(c: Check): Words {
  const ours = usd(c.ours)
  const theirs = usd(c.theirs)
  const on = periodWords(c.period)
  switch (c.name) {
    case "revenue":
      return revenueWords(c)
    case "payments":
      return paymentsWords(c)
    case "recurring":
      return recurringWords(c)
    case "model-cost":
      return c.ok === null
        ? { en: `${on.en}: no invoices were entered`, he: `${on.he}: לא הוזנו חשבוניות` }
        : { en: `${on.en}: ${ours} here, ${theirs} on the invoices`, he: `${on.he}: ${ours} אצלנו, ${theirs} בחשבוניות` }
    case "cost-agrees":
      return { en: `${ours} by account and ${theirs} by model, over the last four weeks`, he: `${ours} לפי חשבונות ו־${theirs} לפי מודלים, בארבעת השבועות האחרונים` }
    case "old-credits":
      return c.ok === null ? { en: "The unit never changed here", he: "היחידה לא השתנתה כאן" } : { en: `${(c.ours ?? 0).toLocaleString("en-US")} by the ledger, ${(c.theirs ?? 0).toLocaleString("en-US")} held`, he: `${(c.ours ?? 0).toLocaleString("en-US")} לפי הרישום, ${(c.theirs ?? 0).toLocaleString("en-US")} לפי מה ששוריין` }
    case "risk":
      return c.ok === null
        ? { en: "Too few people to say yet", he: "עדיין מעט מדי אנשים כדי לומר" }
        : { en: `Flagged high: ${percent(c.ours)} left. Everyone else: ${percent(c.theirs)}`, he: `סומנו בסיכון גבוה: ${percent(c.ours)} עזבו. כל השאר: ${percent(c.theirs)}` }
    default:
      return { en: `${c.ours ?? "—"} against ${c.theirs ?? "—"}`, he: `${c.ours ?? "—"} מול ${c.theirs ?? "—"}` }
  }
}

const VERDICTS: Readonly<Record<string, Words>> = {
  "not-started": { en: "Has not started", he: "עוד לא התחיל" },
  running: { en: "Running: not enough people yet to say", he: "פועל: עוד אין מספיק אנשים כדי לומר" },
  ending: { en: "Stopped: the last 14 days are still being counted", he: "הסתיים: 14 הימים האחרונים עוד נספרים" },
  stopped: { en: "Stopped before there were enough people to say", he: "הסתיים לפני שהיו מספיק אנשים כדי לומר" },
  "counted-tonight": { en: "Running: it is first counted tonight", he: "פועל: הספירה הראשונה תהיה הלילה" },
  helps: { en: "The message helps, and it is not chance", he: "ההודעה עוזרת, וזה לא מקרי" },
  hurts: { en: "The message hurts, and it is not chance", he: "ההודעה מזיקה, וזה לא מקרי" },
  "no-difference": { en: "No difference was found", he: "לא נמצא הבדל" },
}

export const verdictWords = (verdict: string): Words => VERDICTS[verdict] ?? { en: verdict, he: verdict }

/** The experiment's result, when it is of the experiment as it is set now: the settings are live, and the result is the last night's. */
export function resultOf(settings: ExperimentSettings, last: ExperimentResult | null): ExperimentResult | null {
  return last && last.key === settings.key && last.startedOn === settings.startedOn ? last : null
}

/** What to say of the experiment now. Stopped, it does not run, whatever the last night said. */
export function verdictNow(settings: ExperimentSettings, result: ExperimentResult | null): string {
  if (settings.startedOn === null) return "not-started"
  if (settings.endedOn !== null && (result === null || result.verdict === "running")) return "ending"
  return result?.verdict ?? "counted-tonight"
}

const FINAL: ReadonlySet<string> = new Set(["stopped", "helps", "hurts", "no-difference"])

/** It was stopped, and a night after that gave its answer and counted everybody in it: another, which draws again, may begin. */
export const isAnswered = (settings: ExperimentSettings, result: ExperimentResult | null): boolean =>
  settings.endedOn !== null && result !== null && result.endedOn === settings.endedOn && result.counted === result.members && FINAL.has(result.verdict)
