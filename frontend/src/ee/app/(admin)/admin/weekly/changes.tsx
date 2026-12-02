import { changeWords, count, dayWords, NONE, signKept } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import type { WeekNumbers, WeekSummary } from "@/ee/components/admin/numbers/weekly-api"

/**
 * What changed since last week, step by step from a visit to a first payment:
 * once as numbers, and once as shares of the week's visitors, so the steps
 * inside the product can be compared whatever brought more or fewer visitors.
 */

const TONES = { up: "text-green-700 dark:text-green-400", down: "text-red-700 dark:text-red-400", same: "text-muted-foreground" } as const

/** A step's number: undefined in a week written before it was counted, null where it was not counted that week. */
type Value = number | null | undefined

interface Step {
  readonly key: string
  readonly label: Words
  readonly now: Value
  readonly before: Value
  /** The day it is counted from, when that fell inside the week. */
  readonly from?: string | null
}

const NOT_KEPT: Words = { en: "not in this week's summary", he: "לא נספר בסיכום של השבוע הזה" }
const NOT_COUNTED: Words = { en: "not counted yet", he: "עוד לא נספר" }
const BEFORE_NOT_COUNTED: Words = { en: "last week: not counted", he: "בשבוע שעבר: לא נספר" }

function stepsOf(summary: WeekSummary): readonly Step[] {
  const { now, before } = summary.data.numbers
  const aha = summary.data.aha
  const step = (key: keyof WeekNumbers, label: Words, from?: string | null): Step => ({ key, label, now: now[key] as Value, before: before[key] as Value, from })
  return [
    step("visited", { en: "Visited", he: "ביקרו" }, now.visitedFrom),
    step("signedUp", { en: "Signed up", he: "נרשמו" }),
    step("tookCredits", { en: "Took the free credits", he: "לקחו את הקרדיטים החינמיים" }),
    step("firstResult", { en: "Got a first result", he: "יצרו תוצאה ראשונה" }),
    ...(now.aha !== null && before.aha !== null
      ? [step("aha", aha ? { en: `Reached the aha step: ${aha.words.en.toLowerCase()}`, he: `הגיעו לרגע ה"וואו": ${aha.words.he}` } : { en: "Reached the aha step", he: 'הגיעו לרגע ה"וואו"' })]
      : []),
    step("openedPricing", { en: "Opened the payment page", he: "פתחו את עמוד התשלום" }, now.openedPricingFrom),
    step("paid", { en: "Paid for the first time", he: "שילמו בפעם הראשונה" }),
  ]
}

const fromWords = (day: string): Words => ({ en: `counted from ${dayWords(day, "en", false)}`, he: `נספר מ־${dayWords(day, "he", false)}` })

function Card({ label, value, change, notes }: { readonly label: Words; readonly value: string; readonly change: { readonly words: Words; readonly way: keyof typeof TONES } | null; readonly notes: readonly Words[] }) {
  const { say } = useNumbersLanguage()
  return (
    <div className="min-w-0 space-y-1 rounded-lg border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{say(label)}</dt>
      <dd className="text-3xl font-semibold tabular-nums">{value}</dd>
      {change && <dd className={`text-sm font-medium ${TONES[change.way]}`}>{say(change.words)}</dd>}
      {notes.map((n) => (
        <dd key={n.en} className="text-sm text-muted-foreground">
          {say(n)}
        </dd>
      ))}
    </div>
  )
}

/** A step as a number, against last week's. */
function CountCard({ step }: { readonly step: Step }) {
  const { now, before, from } = step
  if (typeof now !== "number") return <Card label={step.label} value={NONE} change={null} notes={[now === undefined ? NOT_KEPT : NOT_COUNTED]} />
  const notes: Words[] = from ? [fromWords(from)] : []
  if (typeof before !== "number") return <Card label={step.label} value={count(now)} change={null} notes={[...notes, BEFORE_NOT_COUNTED]} />
  return <Card label={step.label} value={count(now)} change={changeWords(now, before)} notes={[...notes, { en: `last week: ${count(before)}`, he: `בשבוע שעבר: ${count(before)}` }]} />
}

/** "41%", "3.2%", "<0.1%": small shares keep a decimal, since that is where the steps after a visit sit. */
export function shareWords(share: number): string {
  const pct = share * 100
  if (pct > 0 && pct < 0.1) return signKept("<0.1%")
  return pct < 10 ? `${pct.toFixed(1).replace(/\.0$/, "")}%` : `${Math.round(pct)}%`
}

/** The change of a share, in percentage points. */
export function pointsWords(now: number, before: number): { readonly words: Words; readonly way: keyof typeof TONES } {
  const diff = (now - before) * 100
  if (Math.abs(diff) < 0.05) return { words: { en: "same as last week", he: "כמו בשבוע שעבר" }, way: "same" }
  const way = diff > 0 ? "up" : "down"
  const by = Math.abs(diff) < 10 ? Math.abs(diff).toFixed(1).replace(/\.0$/, "") : String(Math.round(Math.abs(diff)))
  return {
    words: {
      en: `${way === "up" ? "▲ up" : "▼ down"} ${by} ${by === "1" ? "point" : "points"}`,
      he: `${way === "up" ? "▲ עלייה" : "▼ ירידה"} של ${by === "1" ? "נקודה אחת" : `${by} נקודות`}`,
    },
    way,
  }
}

/** Visits counted all through the week, and some: a share of part of a week's visitors would read as a jump. */
const wholeVisits = (visited: Value, from: string | null | undefined): number | null => (typeof visited === "number" && visited > 0 && !from ? visited : null)

/** A step as a share of the week's visitors, against last week's share. */
function ShareCard({ step, visitors, visitorsBefore }: { readonly step: Step; readonly visitors: number | null; readonly visitorsBefore: number | null }) {
  const { now, before } = step
  if (typeof now !== "number") return <Card label={step.label} value={NONE} change={null} notes={[now === undefined ? NOT_KEPT : NOT_COUNTED]} />
  if (visitors === null) return <Card label={step.label} value={NONE} change={null} notes={[{ en: "no whole week of visitors to compare with", he: "אין שבוע שלם של מבקרים להשוות אליו" }]} />
  const share = now / visitors
  const notes: Words[] = [{ en: `${count(now)} of ${count(visitors)}`, he: `${count(now)} מתוך ${count(visitors)}` }]
  if (typeof before !== "number" || visitorsBefore === null) return <Card label={step.label} value={shareWords(share)} change={null} notes={[...notes, BEFORE_NOT_COUNTED]} />
  const was = before / visitorsBefore
  return <Card label={step.label} value={shareWords(share)} change={pointsWords(share, was)} notes={[...notes, { en: `last week: ${shareWords(was)}`, he: `בשבוע שעבר: ${shareWords(was)}` }]} />
}

export function Changes({ summary }: { readonly summary: WeekSummary }) {
  const { say } = useNumbersLanguage()
  const steps = stepsOf(summary)
  const [visited, ...rest] = steps
  const { now, before } = summary.data.numbers
  const visitors = wholeVisits(now.visited, now.visitedFrom)
  const visitorsBefore = wholeVisits(before.visited, before.visitedFrom)
  return (
    <>
      <section aria-labelledby="change-head" className="space-y-3">
        <h2 id="change-head" className="text-lg font-semibold">
          {say({ en: "What changed since last week", he: "מה השתנה מהשבוע שעבר" })}
        </h2>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {steps.map((s) => (
            <CountCard key={s.key} step={s} />
          ))}
        </dl>
      </section>
      <section aria-labelledby="share-head" className="space-y-3">
        <h2 id="share-head" className="text-lg font-semibold">
          {say({ en: "Out of the week's visitors", he: "מתוך המבקרים של השבוע" })}
        </h2>
        <p className="text-sm text-muted-foreground">
          {say({
            en: "Each step as a share of the visitors, so the steps after a visit can be compared whatever brought more or fewer visitors. A visitor is counted once a day, and each step counts who did it that week, so a share is a guide rather than the same people's way through.",
            he: "כל שלב כחלק מהמבקרים, כדי שאפשר יהיה להשוות את השלבים שאחרי הביקור, בלי קשר למה שהביא יותר או פחות מבקרים. מבקר נספר פעם אחת ביום, וכל שלב סופר את מי שעשו אותו באותו שבוע, כך שהאחוז הוא כיוון ולא הדרך של אותם אנשים.",
          })}
        </p>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {visited && <CountCard step={visited} />}
          {rest.map((s) => (
            <ShareCard key={s.key} step={s} visitors={visitors} visitorsBefore={visitorsBefore} />
          ))}
        </dl>
      </section>
    </>
  )
}
