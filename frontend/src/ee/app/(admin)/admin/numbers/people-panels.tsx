import { Link } from "react-router-dom"
import { count, dayWords, NONE, percent, sureWords, type Share } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Lang, type Words } from "@/ee/components/admin/numbers/language"
import { Panel, RISK_WORDS, Table, Tile } from "@/ee/components/admin/numbers/parts"
import type { AhaModel, Numbers, Overview, RiskCheck } from "@/ee/components/admin/numbers/types"

/** The people: who there is, the step that goes with paying, and whether being flagged means leaving. */

/** What "active" is made of: visits are kept only from a day on. */
function activeNote(visitsSince: string | null, lang: Lang): string {
  if (visitsSince === null) return lang === "en" ? "ran something" : "הריצו משהו"
  const day = dayWords(visitsSince, lang)
  return lang === "en" ? `ran or visited something; visits are kept since ${day}` : `הריצו משהו או ביקרו; ביקורים נשמרים מ־${day}`
}

export function PeopleTiles({ overview }: { readonly overview: Overview }) {
  const { say, lang } = useNumbersLanguage()
  const { stages, risks } = overview
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Tile label={say({ en: "Customers", he: "לקוחות" })} value={count(overview.customers)} note={say({ en: `${count(overview.neverRan)} never ran anything`, he: `${count(overview.neverRan)} לא הריצו כלום אף פעם` })} />
      <Tile label={say({ en: "New, last 30 days", he: "חדשים, 30 יום" })} value={count(overview.newIn30Days)} />
      <Tile label={say({ en: "Active, last 30 days", he: "פעילים, 30 יום" })} value={count(overview.activeIn30Days)} note={activeNote(overview.visitsSince, lang)} />
      <Tile label={say({ en: "Left", he: "עזבו" })} value={count(stages.left)} note={say({ en: "nothing for 30 days", he: "30 יום בלי פעילות" })} />
      <Tile
        label={say({ en: "May leave", he: "עלולים לעזוב" })}
        value={count(risks.high + risks.medium)}
        note={
          <>
            {say({ en: `${count(risks.high)} of them at high risk. `, he: `${count(risks.high)} מהם בסיכון גבוה. ` })}
            <Link to="/admin/users?risk=leaving" className="underline underline-offset-2">
              {say({ en: "See who", he: "לראות מי" })}
            </Link>
          </>
        }
      />
    </dl>
  )
}

function ShareCell({ share }: { readonly share: Share }) {
  const { say } = useNumbersLanguage()
  const sure = sureWords(share)
  return (
    <td className="whitespace-nowrap px-3 py-1.5 text-end font-mono tabular-nums" title={sure ? say(sure) : undefined}>
      {share.of === 0 ? NONE : `${percent(share.share)} `}
      {share.of > 0 && <span className="text-xs text-muted-foreground">({share.count}/{share.of})</span>}
      {/* What is under the pointer is out of a screen reader's reach. */}
      {sure && <span className="sr-only">{say(sure)}</span>}
    </td>
  )
}

const CHANCE = 0.05

/** "not chance" / "may be chance": what a difference's chance means. */
function chanceWords(chance: number | null): Words {
  if (chance === null) return { en: NONE, he: NONE }
  return chance < CHANCE ? { en: "not chance", he: "לא מקרי" } : { en: "may be chance", he: "אולי מקרי" }
}

export function AhaPanel({ aha }: { readonly aha: AhaModel }) {
  const { say } = useNumbersLanguage()
  const known = aha.moment ?? aha.candidate
  const named = aha.rows.find((r) => r.action === known)
  const verdict: Words = aha.moment && named
    ? { en: `${named.words.en} in the first week goes with paying, and that is not chance.`, he: `הצעד שהולך עם תשלום, כשהוא נעשה בשבוע הראשון: ${named.words.he}. זה לא מקרי.` }
    : named
      ? { en: `${named.words.en} is the best candidate: it goes with coming back. With ${count(aha.payers)} paying accounts it is too early to say which step goes with paying.`, he: `המועמד הטוב ביותר: ${named.words.he}. מי שעשו את זה חזרו יותר. עם ${count(aha.payers)} חשבונות משלמים מוקדם לומר איזה צעד הולך עם תשלום.` }
      : { en: "No step stands out yet.", he: "עוד אין צעד שבולט." }
  return (
    <Panel
      title={say({ en: "The aha moment", he: "רגע ה\"וואו\"" })}
      hint={say({ en: `Which first-week step goes with paying, over ${count(aha.people)} accounts. A step after the first payment is not counted.`, he: `איזה צעד בשבוע הראשון הולך עם תשלום, לפי ${count(aha.people)} חשבונות. צעד שבא אחרי התשלום הראשון לא נספר.` })}
    >
      <p className="text-sm font-medium">{say(verdict)}</p>
      <Table
        label={say({ en: "Steps", he: "צעדים" })}
        head={[
          { key: "step", label: say({ en: "First-week step", he: "צעד בשבוע הראשון" }) },
          { key: "paidYes", label: say({ en: "Paid, of those who did", he: "שילמו, ממי שעשו" }), end: true },
          { key: "paidNo", label: say({ en: "Paid, of the rest", he: "שילמו, מכל השאר" }), end: true },
          { key: "paidChance", label: say({ en: "Difference", he: "ההבדל" }) },
          { key: "backYes", label: say({ en: "Came back, of those who did", he: "חזרו, ממי שעשו" }), end: true },
          { key: "backNo", label: say({ en: "Came back, of the rest", he: "חזרו, מכל השאר" }), end: true },
          { key: "backChance", label: say({ en: "Difference", he: "ההבדל" }) },
        ]}
      >
        {aha.rows.map((r) => (
          <tr key={r.action} className={`border-t ${r.action === known ? "bg-pink-500/10 font-medium" : ""}`}>
            <th scope="row" className="px-3 py-1.5 text-start">
              {say(r.words)}
            </th>
            <ShareCell share={r.paid.a} />
            <ShareCell share={r.paid.b} />
            <td className="px-3 py-1.5 text-xs text-muted-foreground">{say(chanceWords(r.paidChance))}</td>
            <ShareCell share={r.back.a} />
            <ShareCell share={r.back.b} />
            <td className="px-3 py-1.5 text-xs text-muted-foreground">{say(chanceWords(r.backChance))}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  )
}

export function RiskPanel({ risk }: { readonly risk: RiskCheck }) {
  const { say } = useNumbersLanguage()
  const verdict: Words =
    risk.holds === true
      ? { en: "It holds: those flagged at high risk really left more, and that is not chance.", he: "זה מתקיים: מי שסומנו בסיכון גבוה באמת עזבו יותר, וזה לא מקרי." }
      : risk.holds === false
        ? (risk.highAgainstRest.difference ?? 0) > 0
          ? { en: "It is not shown: those flagged at high risk left more, but that may be chance.", he: "זה לא הוכח: מי שסומנו בסיכון גבוה עזבו יותר, אבל ייתכן שזה מקרי." }
          : { en: "It does not hold: those flagged at high risk did not leave more.", he: "זה לא מתקיים: מי שסומנו בסיכון גבוה לא עזבו יותר." }
        : { en: "Too few people were flagged, or left, to say yet.", he: "עדיין סומנו או עזבו מעט מדי אנשים כדי לומר." }
  return (
    <Panel
      title={say({ en: "At risk really leave more?", he: "מי שבסיכון באמת עוזבים יותר?" })}
      hint={say({ en: "Everybody's score on past days, against whether they then did nothing for 30 days.", he: "הציון של כולם בימים שעברו, מול השאלה אם אחר כך היו 30 יום בלי פעילות." })}
    >
      <p className="text-sm font-medium">{say(verdict)}</p>
      <Table
        label={say({ en: "Who left, by risk", he: "כמה עזבו, לפי סיכון" })}
        head={[
          { key: "risk", label: say({ en: "Risk", he: "סיכון" }) },
          { key: "left", label: say({ en: "Left in the 30 days after", he: "עזבו ב־30 הימים שאחרי" }), end: true },
        ]}
      >
        {risk.bands.map((b) => (
          <tr key={b.risk} className="border-t">
            <th scope="row" className="px-3 py-1.5 text-start font-medium">
              {say(RISK_WORDS[b.risk])}
            </th>
            <ShareCell share={b.left} />
          </tr>
        ))}
      </Table>
    </Panel>
  )
}

export function PeoplePanels({ numbers }: { readonly numbers: Numbers }) {
  return (
    <>
      {numbers.aha && <AhaPanel aha={numbers.aha} />}
      {numbers.risk && <RiskPanel risk={numbers.risk} />}
    </>
  )
}
