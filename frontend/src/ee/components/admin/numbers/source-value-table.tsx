import { useState } from "react"
import { SourceDot } from "@/ee/components/admin/journey/source-badge"
import { isUnknownSource } from "@/ee/components/admin/journey/sources"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { AmountsDialog } from "./amounts-dialog"
import { useAmounts, useSourcesValue } from "./api"
import { count, dayWords, momentWords, NONE, percent, usd } from "./format"
import { LanguageToggle, useNumbersLanguage, type Words } from "./language"
import { Loaded, Table, type Column } from "./parts"
import { paymentsFrom } from "./payments-from"
import { sourceWords } from "./source-names"
import type { Retention, SourcesValueResponse, SourceValue } from "./types"

/** Fewer paying customers than this can still swing a lot. */
export const FEW_PAYERS = 5
/** The third stretch of thirty days after signing up: days 60 to 89, as "Month 3" of the retention table. */
const THIRD_MONTH = 2
/** A share of fewer people than this says nothing. */
const FEW_ASKED = 10

export function paybackWords(s: SourceValue): Words {
  if (s.spend === null) return { en: NONE, he: NONE }
  if (s.spend === 0) return s.payers > 0 ? { en: "at once", he: "מיד" } : { en: NONE, he: NONE }
  if (s.neverPaysBack) return { en: "never at this rate", he: "אף פעם בקצב הזה" }
  // Absent, as null, where the deployment hides its provider details: payback is read from what runs cost.
  if (s.paybackMonths === null || s.paybackMonths === undefined) return { en: NONE, he: NONE }
  const months = s.paybackMonths < 10 ? s.paybackMonths.toFixed(1) : String(Math.round(s.paybackMonths))
  return { en: months, he: months }
}

function activeInThird(retention: Retention | null, source: string): string {
  const share = retention?.bySource.find((r) => r.key === source)?.stretches[THIRD_MONTH]
  return share && share.of >= FEW_ASKED ? percent(share.share) : NONE
}

/**
 * The columns read from what the runs cost the platform: the cost, what is left
 * after it, and the months until an ad dollar is back out of what is left. Not
 * shown where the deployment hides its provider details.
 */
const COST_COLUMNS: ReadonlySet<string> = new Set(["cost", "value", "margin", "payback"])

function Row({ s, retention, withCost }: { readonly s: SourceValue; readonly retention: Retention | null; readonly withCost: boolean }) {
  const { say } = useNumbersLanguage()
  const few = s.payers > 0 && s.payers < FEW_PAYERS
  const cell = "whitespace-nowrap px-3 py-2 text-end font-mono tabular-nums"
  return (
    <tr className="border-t">
      <th scope="row" className="px-3 py-2 text-start font-medium">
        <span className="flex items-center gap-2 whitespace-nowrap">
          {!isUnknownSource(s.source) && <SourceDot sourceKey={s.source} />}
          {say(sourceWords(s.source))}
        </span>
        <span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">{say({ en: `${count(s.signedUp)} signed up`, he: `${count(s.signedUp)} נרשמו` })}</span>
        {few && <span className="mt-1 inline-block whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">{say({ en: "Few customers yet", he: "עדיין מעט לקוחות" })}</span>}
      </th>
      <td className={cell}>{count(s.payers)}</td>
      <td className={cell}>{usd(s.net)}</td>
      {withCost && (
        <>
          <td className={cell}>{usd(s.cost)}</td>
          <td className={cell}>{usd(s.value)}</td>
          <td className={cell}>{usd(s.marginPerPayer)}</td>
        </>
      )}
      <td className={cell}>{s.spend === null ? NONE : usd(s.spend)}</td>
      <td className={cell}>{s.spend === 0 && s.payers > 0 ? usd(0) : usd(s.costPerPayer)}</td>
      {withCost && <td className="px-3 py-2 text-end tabular-nums">{say(paybackWords(s))}</td>}
      <td className={cell}>{activeInThird(retention, s.source)}</td>
    </tr>
  )
}

function headOf(say: (words: Words) => string, withCost: boolean): readonly Column[] {
  return allColumns(say).filter((c) => withCost || !COST_COLUMNS.has(c.key))
}

function allColumns(say: (words: Words) => string): readonly Column[] {
  return [
    { key: "source", label: say({ en: "Channel", he: "ערוץ" }) },
    { key: "payers", label: say({ en: "Ever paid", he: "שילמו אי פעם" }), end: true, hint: say({ en: "How many of them paid at least once", he: "כמה מהם שילמו לפחות פעם אחת" }) },
    { key: "net", label: say({ en: "Net revenue", he: "הכנסה נטו" }), end: true, hint: say({ en: "After payment fees and refunds", he: "אחרי עמלות סליקה והחזרים" }) },
    { key: "cost", label: say({ en: "Model cost", he: "עלות המודלים" }), end: true, hint: say({ en: "What the providers charged for all its accounts' runs, the free ones too", he: "מה שהספקים גבו על כל ההרצות של החשבונות שלו, גם החינמיים" }) },
    { key: "value", label: say({ en: "Value", he: "ערך" }), end: true, hint: say({ en: "Net revenue less model cost, of everyone it brought", he: "הכנסה נטו פחות עלות המודלים, של כל מי שהגיעו ממנו" }) },
    { key: "margin", label: say({ en: "Left per paying customer", he: "נשאר ללקוח משלם" }), end: true, hint: say({ en: "Net revenue less the paying customers' own model cost, per paying customer", he: "הכנסה נטו פחות עלות המודלים של הלקוחות המשלמים עצמם, ללקוח משלם" }) },
    { key: "spend", label: say({ en: "Ad spend", he: "הוצאות פרסום" }), end: true },
    { key: "cac", label: say({ en: "Cost per customer", he: "עלות גיוס לקוח" }), end: true, hint: say({ en: "Ad spend over those who signed up in the months it was spent in, and paid", he: "הוצאות הפרסום חלקי מי שנרשמו בחודשים שבהם הוצאו, ושילמו" }) },
    { key: "payback", label: say({ en: "Months to pay back", he: "חודשים עד ההחזר" }), end: true, hint: say({ en: "Months of paying until a customer has left as much behind as it cost to bring them", he: "חודשי תשלום עד שמה שנשאר מלקוח מכסה את עלות הגיוס" }) },
    { key: "active", label: say({ en: "Ran something in month 3", he: "הריצו משהו בחודש השלישי" }), end: true, hint: say({ en: "Of those who signed up long enough ago", he: "מתוך מי שנרשמו מספיק זמן קודם" }) },
  ]
}

const INTRO: Words = {
  en: "Since the beginning, whatever period is chosen on this page. Customers by where they first came from: what they brought in, what their runs cost us, and how fast an ad dollar comes back.",
  he: "מאז ההתחלה, לא משנה איזו תקופה נבחרה בדף. לקוחות לפי המקום שממנו הגיעו בהתחלה: כמה הם הכניסו, כמה עלו לנו ההרצות שלהם, ותוך כמה זמן דולר של פרסום חוזר.",
}

/** The same, where there is no cost to tell of. */
const INTRO_WITHOUT_COST: Words = {
  en: "Since the beginning, whatever period is chosen on this page. Customers by where they first came from: what they brought in, and what the ads spent for each paying customer.",
  he: "מאז ההתחלה, לא משנה איזו תקופה נבחרה בדף. לקוחות לפי המקום שממנו הגיעו בהתחלה: כמה הם הכניסו, וכמה הוצא על פרסום לכל לקוח משלם.",
}

/** The table's title, what it is of, when ad spend was last entered, and the button that enters it. */
function Head({ entered, onEnter, withLanguage, withCost }: { readonly entered: string; readonly onEnter: () => void; readonly withLanguage: boolean; readonly withCost: boolean }) {
  const { say } = useNumbersLanguage()
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h2 className="text-lg font-semibold">{say({ en: "Value by channel", he: "ערך לפי ערוץ" })}</h2>
        <p className="text-sm text-muted-foreground">{say(withCost ? INTRO : INTRO_WITHOUT_COST)}</p>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <span className="text-muted-foreground">
          {say({ en: "Ad spend last entered: ", he: "הוצאות פרסום הוזנו לאחרונה: " })}
          {entered}
        </span>
        <button type="button" onClick={onEnter} className="rounded-md border px-3 py-1.5 font-medium hover:bg-muted">
          {say({ en: "Enter ad spend", he: "הזנת הוצאות פרסום" })}
        </button>
        {withLanguage && <LanguageToggle />}
      </div>
    </div>
  )
}

/** The day the numbers are of, and since when the payments are not, where a night or more could not read them. */
function asOfWords(data: SourcesValueResponse | undefined): Words {
  if (!data?.asOf) return { en: "", he: "" }
  const until = paymentsFrom(data.computedAt, data.until)
  const money: Words = until === null ? { en: "", he: "" } : { en: `; the payments are from ${momentWords(until, "en")}`, he: `; התשלומים נכונים ל־${momentWords(until, "he")}` }
  return { en: ` As of ${dayWords(data.asOf, "en")}${money.en}.`, he: ` נכון ל־${dayWords(data.asOf, "he")}${money.he}.` }
}

/**
 * Whether what the runs cost is told. Not where the deployment hides its
 * provider details; the server then sends the sources without their cost, so an
 * answer without it is read the same way, should the deployment's own answer
 * come after it.
 */
const tellsCost = (providerDetailsHidden: boolean, data: SourcesValueResponse | undefined): boolean =>
  !providerDetailsHidden && (data === undefined || data.sources.every((s) => s.cost !== undefined))

/** What the figures under the table say of how they are made. */
function footnote(data: SourcesValueResponse | undefined, withCost: boolean): Words {
  const asOf = asOfWords(data)
  const needs: Words = withCost
    ? { en: "Cost per customer and payback need the ad spend of the channel; until it is entered they show a dash.", he: "עלות גיוס והחזר דורשים את הוצאות הפרסום של הערוץ; עד שמזינים אותן מופיע קו." }
    : { en: "Cost per customer needs the ad spend of the channel; until it is entered it shows a dash.", he: "עלות גיוס דורשת את הוצאות הפרסום של הערוץ; עד שמזינים אותן מופיע קו." }
  return {
    en: `Net revenue is after payment fees and refunds. ${needs.en} A channel with fewer than ${FEW_PAYERS} paying customers is marked: its numbers can still swing a lot.${asOf.en}`,
    he: `ההכנסה נטו היא אחרי עמלות סליקה והחזרים. ${needs.he} ערוץ עם פחות מ־${FEW_PAYERS} לקוחות משלמים מסומן, כי המספרים שלו עוד יכולים להשתנות הרבה.${asOf.he}`,
  }
}

/**
 * "Value by channel": what the customers each source brought are worth, what
 * they cost us, and how fast an ad dollar comes back. One table for the Users,
 * the Funnel and the Numbers page, from the same numbers. Where the deployment
 * hides its provider details it tells no cost and nothing read from it.
 */
export function SourceValueTable({ withLanguage = false }: { /** Shows the language switch, on a page that has none of its own. */ readonly withLanguage?: boolean }) {
  const { say, dir, lang } = useNumbersLanguage()
  const hidden = useProviderDetailsHidden()
  const { data, isLoading, error } = useSourcesValue()
  const withCost = tellsCost(hidden, data)
  const amounts = useAmounts("ad-spend")
  const [entering, setEntering] = useState(false)
  const newest = amounts.data?.map((a) => a.updatedAt).sort().at(-1)
  const entered = amounts.data === undefined ? NONE : newest ? dayWords(newest, lang) : say({ en: "never", he: "אף פעם" })
  return (
    <section dir={dir} lang={lang} aria-label={say({ en: "Value by channel", he: "ערך לפי ערוץ" })} className="space-y-3">
      <Head entered={entered} onEnter={() => setEntering(true)} withLanguage={withLanguage} withCost={withCost} />
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        {data && data.sources.length > 0 ? (
          <Table label={say({ en: "Value by channel", he: "ערך לפי ערוץ" })} head={headOf(say, withCost)}>
            {data.sources.map((s) => (
              <Row key={s.source} s={s} retention={data.retention} withCost={withCost} />
            ))}
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">{say({ en: "The numbers have not been counted yet: they are counted every night.", he: "המספרים עוד לא חושבו. הם מחושבים כל לילה." })}</p>
        )}
      </Loaded>
      <p className="text-xs text-muted-foreground">{say(footnote(data, withCost))}</p>
      {entering && <AmountsDialog book="ad-spend" onClose={() => setEntering(false)} known={data?.sources.map((s) => s.source) ?? []} />}
    </section>
  )
}
