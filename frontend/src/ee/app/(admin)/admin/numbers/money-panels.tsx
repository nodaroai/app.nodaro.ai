import { count, minor, momentWords, monthWords, NONE, percent, signedMinor, usd } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Panel, Table, Tile } from "@/ee/components/admin/numbers/parts"
import type { Numbers, RevenueMonth } from "@/ee/components/admin/numbers/types"
import { countedAt, lastWholeMonth, moneyOf, moneyUntil, monthBars, monthsOf, type Period } from "./derive"

/** The money of the company: the tiles, what last month's customers pay now, and net revenue by month. */

/** Said where the payment provider could not be read for a night or more: what came in since is not in the money, and nobody is taken to have left. */
export function MoneyFromBefore({ numbers }: { readonly numbers: Numbers }) {
  const { say } = useNumbersLanguage()
  const until = moneyUntil(numbers)
  if (until === null) return null
  return (
    <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
      {say({
        en: `The payments are from ${momentWords(until, "en")}: the payment provider could not be read since.`,
        he: `התשלומים נכונים ל־${momentWords(until, "he")}: מאז לא ניתן היה לקרוא מחברת הסליקה.`,
      })}
    </p>
  )
}

/**
 * The money of the chosen period; the model cost and the margin only
 * `withCost` (not where the deployment hides its provider details, where the
 * server sends no cost).
 */
export function MoneyTiles({ numbers, period, withCost }: { readonly numbers: Numbers; readonly period: Period; readonly withCost: boolean }) {
  const { say } = useNumbersLanguage()
  const money = moneyOf(numbers.money ?? [], numbers.costs ?? [], monthsOf(period, countedAt(numbers.asOf)))
  const month = lastWholeMonth(numbers.revenue?.months ?? [])
  const overview = numbers.overview
  return (
    <dl className={`grid grid-cols-2 gap-3 ${withCost ? "lg:grid-cols-5" : "lg:grid-cols-3"}`}>
      <Tile
        label={say({ en: "Net revenue", he: "הכנסה נטו" })}
        value={usd(money.net)}
        note={say({ en: `after ${usd(money.fees)} fees and ${usd(money.returned)} returned`, he: `אחרי ${usd(money.fees)} עמלות ו־${usd(money.returned)} שהוחזרו` })}
      />
      <Tile label={say({ en: "Paying customers", he: "לקוחות משלמים" })} value={overview ? count(overview.payingNow) : NONE} note={overview ? say({ en: `${count(overview.everPaid)} have ever paid`, he: `${count(overview.everPaid)} שילמו אי פעם` }) : undefined} />
      {withCost && (
        <>
          <Tile label={say({ en: "Model cost", he: "עלות המודלים" })} value={usd(money.cost)} note={say({ en: "what the customers' runs cost us; our own are left out", he: "מה שעלו לנו ההרצות של הלקוחות, בלי שלנו" })} />
          <Tile label={say({ en: "Gross margin", he: "רווח גולמי" })} value={money.margin === null ? NONE : percent(money.margin)} tone={money.margin !== null && money.margin < 0 ? "bad" : undefined} note={say({ en: "customers' revenue left after model cost", he: "מה שנשאר מהכנסות הלקוחות אחרי עלות המודלים" })} />
        </>
      )}
      <Tile
        label={say({ en: "Revenue kept", he: "הכנסה שנשמרה" })}
        value={percent(month?.netRetention ?? null)}
        note={
          month
            ? say({
                en: `the customers of the month before, in ${monthWords(month.month, "en")}${month.open ? " so far" : ""}`,
                he: `לקוחות החודש הקודם, ב${monthWords(month.month, "he")}${month.open ? " עד עכשיו" : ""}`,
              })
            : undefined
        }
      />
    </dl>
  )
}

interface Step {
  readonly key: string
  readonly words: Words
  readonly minor: number
  readonly kind: "base" | "up" | "down"
}

function stepsOf(m: RevenueMonth): readonly Step[] {
  const same = m.startMinor + m.expansionMinor - m.contractionMinor - m.churnMinor - m.failedPaymentMinor
  return [
    { key: "start", words: { en: "At the start of the month", he: "בתחילת החודש" }, minor: m.startMinor, kind: "base" },
    { key: "up", words: { en: "Pay more", he: "משלמים יותר" }, minor: m.expansionMinor, kind: "up" },
    { key: "down", words: { en: "Pay less", he: "משלמים פחות" }, minor: -m.contractionMinor, kind: "down" },
    { key: "churn", words: { en: "Stopped paying", he: "הפסיקו לשלם" }, minor: -m.churnMinor, kind: "down" },
    { key: "failed", words: { en: "Payment failed", he: "התשלום נכשל" }, minor: -m.failedPaymentMinor, kind: "down" },
    { key: "same", words: m.open ? { en: "The same customers, now", he: "אותם לקוחות, עכשיו" } : { en: "The same customers, at its end", he: "אותם לקוחות, בסוף החודש" }, minor: same, kind: "base" },
    { key: "new", words: { en: "New customers", he: "לקוחות חדשים" }, minor: m.newMinor, kind: "up" },
    { key: "returned", words: { en: "Customers who came back", he: "לקוחות שחזרו" }, minor: m.returnedMinor, kind: "up" },
    { key: "end", words: m.open ? { en: "Everyone, now", he: "כולם, עכשיו" } : { en: "Everyone, at its end", he: "כולם, בסוף החודש" }, minor: m.endMinor, kind: "base" },
  ]
}

const STEP_BAR = { base: "bg-blue-500", up: "bg-green-500", down: "bg-red-500" } as const
const STEP_TEXT = { base: "", up: "text-green-700 dark:text-green-400", down: "text-red-700 dark:text-red-400" } as const

/** From the start of a month to its end, step by step. */
function Steps({ month }: { readonly month: RevenueMonth }) {
  const { say } = useNumbersLanguage()
  const steps = stepsOf(month)
  const most = Math.max(1, ...steps.map((s) => Math.abs(s.minor)))
  return (
    <div className="min-w-0 space-y-4">
      <ul className="space-y-2 text-sm">
        {steps.map((s) => (
          // A phone has no room for the bar beside its words: it has a line of its own there.
          <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:gap-3 sm:grid-cols-[minmax(0,11rem)_1fr_auto]">
            <span className={s.kind === "base" ? "font-medium" : "text-muted-foreground"}>{say(s.words)}</span>
            <span className="order-last col-span-2 h-2 overflow-hidden rounded-full bg-muted sm:order-none sm:col-span-1" aria-hidden>
              <span className={`block h-full ${STEP_BAR[s.kind]}`} style={{ width: `${(Math.abs(s.minor) / most) * 100}%` }} />
            </span>
            <span dir="ltr" className={`text-end font-mono tabular-nums ${s.minor === 0 ? "text-muted-foreground" : STEP_TEXT[s.kind]}`}>
              {s.kind === "base" ? minor(s.minor) : signedMinor(s.minor)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        <strong className="text-lg">{percent(month.netRetention)}</strong> {say({ en: "of the revenue at the start of the month is still here; ", he: "מההכנסה של תחילת החודש עדיין כאן; " })}
        {percent(month.grossRetention)} {say({ en: "without what grew.", he: "בלי מה שגדל." })}
      </p>
    </div>
  )
}

function MonthTable({ months }: { readonly months: readonly RevenueMonth[] }) {
  const { say, lang } = useNumbersLanguage()
  return (
    <div className="min-w-0">
      <Table
        label={say({ en: "Month by month", he: "חודש אחרי חודש" })}
        head={[
          { key: "month", label: say({ en: "Month", he: "חודש" }) },
          { key: "end", label: say({ en: "Revenue at its end", he: "הכנסה בסופו" }), end: true },
          { key: "payers", label: say({ en: "Paying", he: "משלמים" }), end: true },
          { key: "left", label: say({ en: "Left", he: "עזבו" }), end: true },
          { key: "net", label: say({ en: "Kept", he: "נשמר" }), end: true, hint: say({ en: "Net revenue retention", he: "שימור הכנסה נטו" }) },
          { key: "gross", label: say({ en: "Without growth", he: "בלי צמיחה" }), end: true, hint: say({ en: "Gross revenue retention", he: "שימור הכנסה ברוטו" }) },
        ]}
      >
        {[...months].reverse().slice(0, 12).map((m) => (
          <tr key={m.month} className="border-t">
            <td className="whitespace-nowrap px-3 py-1.5">
              {monthWords(m.month, lang)}
              {m.open && <span className="block text-xs text-muted-foreground">{say({ en: "until now", he: "עד עכשיו" })}</span>}
            </td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{minor(m.endMinor)}</td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{count(m.payersEnd)}</td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{count(m.payersLeft)}</td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{percent(m.netRetention)}</td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{percent(m.grossRetention)}</td>
          </tr>
        ))}
      </Table>
    </div>
  )
}

/** What the customers of the month before pay a month now, step by step. */
export function RevenueKept({ numbers }: { readonly numbers: Numbers }) {
  const { say } = useNumbersLanguage()
  const months = numbers.revenue?.months ?? []
  const month = lastWholeMonth(months)
  const title = say({ en: "Revenue kept from paying customers", he: "הכנסה שנשמרה מלקוחות משלמים" })
  if (!month) {
    return (
      <Panel title={title}>
        <p className="text-sm text-muted-foreground">{say({ en: "No plan has been paid for yet.", he: "עוד לא שולם על אף מנוי." })}</p>
      </Panel>
    )
  }
  const hint: Words = {
    en: `Monthly plan revenue over ${monthWords(month.month, "en")}${month.open ? ", which is not over," : ","} from what was paid.`,
    he: `הכנסה חודשית ממנויים לאורך ${monthWords(month.month, "he")}${month.open ? ", שעוד לא נגמר" : ""}, לפי מה ששולם.`,
  }
  return (
    <Panel title={title} hint={say(hint)}>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Steps month={month} />
        <MonthTable months={months} />
      </div>
    </Panel>
  )
}

/** Net revenue of each of the last twelve months. */
export function NetByMonth({ numbers }: { readonly numbers: Numbers }) {
  const { say, lang } = useNumbersLanguage()
  const bars = monthBars(numbers.money ?? [], monthsOf("12", countedAt(numbers.asOf)))
  const most = Math.max(1, ...bars.map((b) => Math.abs(b.net)))
  return (
    <Panel title={say({ en: "Net revenue by month", he: "הכנסה נטו לפי חודש" })} hint={say({ en: "After payment fees, refunds and disputes.", he: "אחרי עמלות סליקה, החזרים ומחלוקות." })}>
      <div dir="ltr" className="flex items-end gap-1 pt-2 sm:gap-2" role="img" aria-label={bars.map((b) => `${monthWords(b.month, lang)}: ${usd(b.net)}`).join(", ")}>
        {bars.map((b, i) => (
          // A phone has room for the newest six.
          <div key={b.month} className={`min-w-0 flex-1 flex-col items-center gap-1 text-xs ${i < bars.length - 6 ? "hidden sm:flex" : "flex"}`}>
            <span className="font-mono tabular-nums">{Math.abs(b.net) >= 1 ? `${b.net < 0 ? "−" : ""}$${count(Math.round(Math.abs(b.net)))}` : "$0"}</span>
            <span className={`w-full rounded-t ${b.net < 0 ? "bg-red-500" : "bg-green-600"}`} style={{ height: `${Math.max(2, (Math.abs(b.net) / most) * 120)}px` }} />
            <span className="text-muted-foreground">{monthWords(b.month, lang).split(" ")[0]}</span>
          </div>
        ))}
      </div>
    </Panel>
  )
}
