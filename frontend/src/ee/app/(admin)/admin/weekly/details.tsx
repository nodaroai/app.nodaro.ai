import { useState } from "react"
import { count, NONE, percent } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Panel, Table } from "@/ee/components/admin/numbers/parts"
import type { WeekCheck, WeekData, WeekSummary } from "@/ee/components/admin/numbers/weekly-api"

/** The details of a week: where people came from, how far they got, what the recording tool counted, and the checks. */

const CHANNELS_SHOWN = 8

function Sources({ summary }: { readonly summary: WeekSummary }) {
  const { say } = useNumbersLanguage()
  const [all, setAll] = useState(false)
  const { sources } = summary.data
  const rows = all ? sources : sources.slice(0, CHANNELS_SHOWN)
  const rest = sources.length - CHANNELS_SHOWN
  // The server sends the biggest; what else there was is in the week's own count of sign-ups.
  const others = summary.data.numbers.now.signedUp - sources.reduce((sum, s) => sum + s.signedUp, 0)
  return (
    <Panel title={say({ en: "Where they came from", he: "מאיפה הגיעו" })}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say({ en: "Nobody signed up.", he: "לא היו נרשמים." })}</p>
      ) : (
        <Table
          label={say({ en: "Where they came from", he: "מאיפה הגיעו" })}
          head={[
            { key: "channel", label: say({ en: "Channel", he: "ערוץ" }) },
            { key: "signed", label: say({ en: "Signed up", he: "נרשמו" }), end: true },
            { key: "made", label: say({ en: "Made something", he: "יצרו משהו" }), end: true },
            { key: "before", label: say({ en: "Last week", he: "בשבוע שעבר" }), end: true },
          ]}
        >
          {rows.map((s) => (
            <tr key={s.source} className="border-t">
              <th scope="row" className="px-3 py-1.5 text-start font-medium">
                {say(summary.sourceNames[s.source] ?? { en: s.source, he: s.source })}
              </th>
              <td className="px-3 py-1.5 text-end font-mono tabular-nums">{count(s.signedUp)}</td>
              <td className="px-3 py-1.5 text-end font-mono tabular-nums">{s.signedUp > 0 ? percent(s.made / s.signedUp) : NONE}</td>
              <td className="px-3 py-1.5 text-end font-mono tabular-nums text-muted-foreground">{count(s.before)}</td>
            </tr>
          ))}
        </Table>
      )}
      {rest > 0 && (
        // It stays there once pressed: a button that went would take the keyboard's place with it.
        <button type="button" aria-expanded={all} onClick={() => setAll((on) => !on)} className="text-sm underline underline-offset-2">
          {all ? say({ en: "Fewer channels", he: "פחות ערוצים" }) : say({ en: rest === 1 ? "One more channel" : `${count(rest)} more channels`, he: rest === 1 ? "עוד ערוץ אחד" : `עוד ${count(rest)} ערוצים` })}
        </button>
      )}
      {others > 0 && (
        <p className="text-sm text-muted-foreground">
          {say(
            others === 1
              ? { en: `The ${sources.length} biggest channels; one more signed up through another.`, he: `${sources.length} הערוצים הגדולים; עוד הרשמה אחת הגיעה דרך ערוץ אחר.` }
              : { en: `The ${sources.length} biggest channels; ${count(others)} more signed up through others.`, he: `${sources.length} הערוצים הגדולים; עוד ${count(others)} נרשמו דרך ערוצים אחרים.` },
          )}
        </p>
      )}
    </Panel>
  )
}

const STEP_WORDS: Readonly<Record<string, Words>> = {
  visitors: { en: "Visited", he: "ביקרו" },
  signed_up: { en: "Signed up", he: "נרשמו" },
  credits_claimed: { en: "Took the free credits", he: "קיבלו את הקרדיטים החינמיים" },
  first_generation: { en: "Ran something for the first time", he: "הריצו משהו בפעם הראשונה" },
  checkout_started: { en: "Opened the payment page", he: "פתחו את דף התשלום" },
  paid: { en: "Paid", he: "שילמו" },
}

const stepWords = (key: string): Words => STEP_WORDS[key] ?? { en: key, he: key }

function Funnel({ funnel }: { readonly funnel: NonNullable<WeekData["funnel"]> }) {
  const { say } = useNumbersLanguage()
  const most = Math.max(1, ...funnel.steps.map((s) => s.count))
  const drop = funnel.biggestDrop
  return (
    <Panel title={say({ en: "How far they got", he: "עד איפה הגיעו" })} hint={say({ en: "The Funnel page's own steps, for this week.", he: "הצעדים של דף המשפך, לשבוע הזה." })}>
      <ul className="space-y-2 text-sm">
        {funnel.steps.map((s) => (
          <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:gap-3 sm:grid-cols-[minmax(0,12rem)_1fr_auto]">
            <span>{say(stepWords(s.key))}</span>
            <span className="order-last col-span-2 h-2 overflow-hidden rounded-full bg-muted sm:order-none sm:col-span-1" aria-hidden>
              <span className="block h-full bg-blue-500" style={{ width: `${(s.count / most) * 100}%` }} />
            </span>
            <span className="text-end font-mono tabular-nums">{count(s.count)}</span>
          </li>
        ))}
      </ul>
      {drop && (
        <p className="text-sm">
          {say({
            en: `The biggest drop: ${count(drop.lost)} between “${stepWords(drop.from).en}” and “${stepWords(drop.to).en}”.`,
            he: `הירידה הגדולה ביותר: ${count(drop.lost)} בין "${stepWords(drop.from).he}" לבין "${stepWords(drop.to).he}".`,
          })}
        </p>
      )}
    </Panel>
  )
}

/** The recording tool's own names of channels. */
const TOOL_CHANNELS: Readonly<Record<string, Words>> = {
  Direct: { en: "Direct", he: "כניסה ישירה" },
  OrganicSearch: { en: "Search", he: "חיפוש" },
  PaidSearch: { en: "Search ads", he: "פרסום בחיפוש" },
  Referral: { en: "A link on another site", he: "קישור מאתר אחר" },
  Social: { en: "Social", he: "רשתות חברתיות" },
  OrganicSocial: { en: "Social", he: "רשתות חברתיות" },
  PaidSocial: { en: "Social ads", he: "פרסום ברשתות חברתיות" },
  Email: { en: "Email", he: "דואר אלקטרוני" },
  Display: { en: "Display ads", he: "מודעות באתרים" },
  Affiliates: { en: "Affiliates", he: "שותפים" },
  AIPlatform: { en: "AI assistants", he: "עוזרי בינה מלאכותית" },
  PaidAIPlatform: { en: "AI assistant ads", he: "פרסום אצל עוזרי בינה מלאכותית" },
  Other: { en: "Other", he: "אחר" },
}

function Recordings({ clarity }: { readonly clarity: WeekData["clarity"] }) {
  const { say } = useNumbersLanguage()
  return (
    <Panel title={say({ en: "From the recording tool", he: "מהכלי שמקליט את האתר" })}>
      {!clarity ? (
        <p className="text-sm text-muted-foreground">{say({ en: "It is not connected yet, or has nothing for this week.", he: "הוא עוד לא מחובר, או שאין לו כלום לשבוע הזה." })}</p>
      ) : (
        <div className="space-y-2 text-sm">
          <p>
            {clarity.rage.length === 0
              ? say({ en: "No angry clicks.", he: "לא היו לחיצות עצבניות." })
              : say({ en: "Most angry clicks: ", he: "הכי הרבה לחיצות עצבניות: " })}
            {clarity.rage.map((r, i) => (
              <span key={r.page}>
                {i > 0 && ", "}
                <bdi>{r.page}</bdi> ({count(r.sessions)})
              </span>
            ))}
          </p>
          <p>
            {clarity.dead.length === 0
              ? say({ en: "No clicks that did nothing.", he: "לא היו לחיצות שלא עשו כלום." })
              : say({ en: "Most clicks that did nothing, by where people came from: ", he: "הכי הרבה לחיצות שלא עשו כלום, לפי מאיפה הגיעו: " })}
            {clarity.dead.map((d, i) => (
              <span key={d.from}>
                {i > 0 && ", "}
                <bdi>{say(TOOL_CHANNELS[d.from] ?? { en: d.from, he: d.from })}</bdi> ({count(d.sessions)})
              </span>
            ))}
          </p>
          <p className="text-muted-foreground">{say({ en: `From ${clarity.days} of the 7 days.`, he: `מתוך ${clarity.days} מ־7 הימים.` })}</p>
        </div>
      )}
    </Panel>
  )
}

/** A gap of visits wider than this has its reason beside it. */
const WIDE = 15

function gapReason(c: WeekCheck, gap: number | null): Words {
  if (c.ok === false) return { en: ": some were not counted here", he: ": חלק לא נספרו אצלנו" }
  return gap !== null && gap > WIDE && (c.theirs ?? 0) < (c.ours ?? 0) ? { en: ": who does not allow recording is not in it", he: ": מי שלא מאשרים הקלטה לא מופיעים בו" } : { en: "", he: "" }
}

export function checkWords(c: WeekCheck): Words {
  const gap = c.ours !== null && c.theirs !== null && c.ours > 0 ? Math.round((Math.abs(c.ours - c.theirs) / c.ours) * 100) : null
  switch (c.name) {
    case "funnel":
      return c.ok === null
        ? { en: "Sign-ups against the Funnel page: not there yet", he: "ההרשמות מול דף המשפך: עוד אין" }
        : { en: `Signed up: ${count(c.ours ?? 0)} here, ${count(c.theirs ?? 0)} on the Funnel page`, he: `נרשמו: ${count(c.ours ?? 0)} אצלנו, ${count(c.theirs ?? 0)} בדף המשפך` }
    case "recordings":
      return c.ok === null
        ? { en: "Our visits against the recording tool's: waiting for a whole week of it", he: "הביקורים שלנו מול הכלי שמקליט: מחכה לשבוע שלם שלו" }
        : {
            en: `Visits: ${count(c.ours ?? 0)} here, ${count(c.theirs ?? 0)} in the recording tool${gap === null ? "" : ` (${gap}% apart)`}${gapReason(c, gap).en}`,
            he: `ביקורים: ${count(c.ours ?? 0)} אצלנו, ${count(c.theirs ?? 0)} בכלי שמקליט${gap === null ? "" : ` (פער של ${gap} אחוז)`}${gapReason(c, gap).he}`,
          }
    case "links":
      return c.ok === null
        ? { en: "No example links this week", he: "אין קישורים לדוגמה השבוע" }
        : { en: `${count(c.ours ?? 0)} of ${count(c.theirs ?? 0)} example links open the right person`, he: `${count(c.ours ?? 0)} מתוך ${count(c.theirs ?? 0)} הקישורים לדוגמה פותחים את החשבון הנכון` }
    default:
      return { en: c.name, he: c.name }
  }
}

const CHECK_TONES = {
  pass: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  fail: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  wait: "bg-muted text-muted-foreground",
} as const

function Checks({ checks }: { readonly checks: readonly WeekCheck[] }) {
  const { say } = useNumbersLanguage()
  const state = (c: WeekCheck): { readonly tone: string; readonly words: Words } =>
    c.ok === true ? { tone: CHECK_TONES.pass, words: { en: "PASS", he: "עבר" } } : c.ok === false ? { tone: CHECK_TONES.fail, words: { en: "FAIL", he: "נכשל" } } : { tone: CHECK_TONES.wait, words: { en: "WAITING", he: "מחכה" } }
  return (
    <Panel title={say({ en: "Checks", he: "בדיקות" })}>
      <ul className="space-y-2 text-sm">
        {checks.map((c) => (
          <li key={c.name} className="flex flex-wrap items-baseline gap-2">
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${state(c).tone}`}>{say(state(c).words)}</span>
            <span>{say(checkWords(c))}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export function Details({ summary }: { readonly summary: WeekSummary }) {
  const { say } = useNumbersLanguage()
  const { data } = summary
  return (
    <section aria-labelledby="details-head" className="space-y-3">
      <h2 id="details-head" className="text-lg font-semibold">
        {say({ en: "Details", he: "פרטים" })}
      </h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Sources summary={summary} />
        {data.funnel && <Funnel funnel={data.funnel} />}
        <Recordings clarity={data.clarity} />
        <Checks checks={data.checks} />
      </div>
    </section>
  )
}
