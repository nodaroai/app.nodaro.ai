import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { dayWords } from "@/ee/components/admin/numbers/format"
import { kindIn, modelIn } from "@/ee/components/admin/numbers/kind-names"
import { RISK_WORDS, RunId } from "@/ee/components/admin/numbers/parts"
import type { AhaView, ExperimentView, FailedRunLink, HealthView } from "./types"

/** What the customer numbers add to the dashboard's health: the risk of leaving, the score's last weeks, the runs behind a reason, and the experiment. */

const RISK_TONES = {
  high: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  medium: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  low: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
} as const

export function RiskChip({ health }: { readonly health: HealthView }) {
  const { say } = useNumbersLanguage()
  if (health.stage === "left") {
    return <span className="rounded-full bg-muted px-2.5 py-0.5 text-sm font-medium">{say({ en: "Left: nothing for 30 days", he: "עזיבה: 30 יום בלי פעילות" })}</span>
  }
  if (!health.risk) return null
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${RISK_TONES[health.risk]}`}>
      {say({ en: "Risk of leaving: ", he: "סיכון לעזוב: " })}
      {say(RISK_WORDS[health.risk])}
    </span>
  )
}

const WIDTH = 280
const HEIGHT = 56
const PAD = 4

const DAY_MS = 86_400_000
const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS

/** The score's line over the days it was kept, each at its own day, where there are enough of them to be a line. */
export function ScoreLine({ days }: { readonly days: HealthView["days"] }) {
  const { say, lang } = useNumbersLanguage()
  if (!days || days.length < 2) return null
  const first = days[0]!
  const last = days[days.length - 1]!
  const from = dayNumber(first.day)
  const span = Math.max(1, dayNumber(last.day) - from)
  const x = (day: string) => PAD + ((dayNumber(day) - from) / span) * (WIDTH - 2 * PAD)
  const y = (score: number) => PAD + ((100 - score) / 100) * (HEIGHT - 2 * PAD)
  const label = say({
    en: `Score from ${first.score} on ${dayWords(first.day, "en")} to ${last.score} on ${dayWords(last.day, "en")}`,
    he: `ציון מ־${first.score} ב־${dayWords(first.day, lang)} ל־${last.score} ב־${dayWords(last.day, lang)}`,
  })
  return (
    <div dir="ltr" className="space-y-1">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label} className="h-14 w-full max-w-[280px]">
        <polyline points={days.map((d) => `${x(d.day).toFixed(1)},${y(d.score).toFixed(1)}`).join(" ")} fill="none" strokeWidth="2" strokeLinejoin="round" className="stroke-foreground/70" />
        <circle cx={x(last.day)} cy={y(last.score)} r="3" className="fill-foreground" />
      </svg>
      <p dir={lang === "he" ? "rtl" : "ltr"} className="text-xs text-muted-foreground">
        {say({ en: `Score, ${dayWords(first.day, "en", false)} to ${dayWords(last.day, "en", false)}`, he: `הציון מ־${dayWords(first.day, "he", false)} עד ${dayWords(last.day, "he", false)}` })}
      </p>
    </div>
  )
}

/** The runs a reason about failures points at, each by its id. */
export function FailedRunLinks({ runs }: { readonly runs: readonly FailedRunLink[] }) {
  const { say, lang } = useNumbersLanguage()
  if (runs.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="text-muted-foreground">{say({ en: "Run IDs", he: "מספרי הרצות" })}</span>
      {runs.map((r) => (
        <span key={r.id} title={`${kindIn(r.ran, lang)} · ${modelIn(r.model, lang)} · ${say(r.what)}`}>
          <RunId id={r.id} />
        </span>
      ))}
    </div>
  )
}

/** The experiment the account is in now, if it is in one that runs. */
export const runningExperiment = (experiments: readonly ExperimentView[] | undefined): ExperimentView | null => experiments?.find((e) => e.running) ?? null

/** In the comparison group no message is suggested: comparing is how the message is proven. */
export function ComparisonGroup({ experiment }: { readonly experiment: ExperimentView }) {
  const { say, lang } = useNumbersLanguage()
  return (
    <div className="space-y-1 rounded-lg border border-dashed p-3 text-sm">
      <p className="font-medium">{say({ en: "In the comparison group", he: "בקבוצת ההשוואה" })}</p>
      <p className="text-muted-foreground">
        {say({
          en: `No message is suggested for this account while the experiment runs (since ${dayWords(experiment.enteredOn, lang)}). Comparing it with the accounts that get one is how we prove the message works.`,
          he: `לא מציעים הודעה לחשבון הזה כל עוד הניסוי רץ (מאז ${dayWords(experiment.enteredOn, lang)}). ההשוואה לחשבונות שכן מקבלים הודעה היא הדרך להוכיח שההודעה עובדת.`,
        })}
      </p>
    </div>
  )
}

export function MessageGroupChip() {
  const { say } = useNumbersLanguage()
  return <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{say({ en: "Experiment: message group", he: "ניסוי: קבוצת ההודעה" })}</span>
}

/**
 * The dashboard's milestone that is the step: only where both say the same.
 * Coming back (a visit) is not running something on a second day, ten results in
 * a week are not ten results, and a workflow the app made is a saved one only here.
 */
const MILESTONE_OF: Readonly<Record<string, string>> = {
  "first-result": "madeSomething",
  "first-video": "firstVideo",
  shared: "sharedResult",
  invited: "invitedTeammate",
}

export const milestoneOfAha = (aha: AhaView | undefined): string | null => (aha?.step ? (MILESTONE_OF[aha.step] ?? null) : null)

/** "The aha moment", or that it is only the best candidate so far. */
export function AhaMark({ aha }: { readonly aha: AhaView }) {
  const { say } = useNumbersLanguage()
  const words: Words = aha.proven ? { en: "The aha moment", he: "רגע ה\"וואו\"" } : { en: "Best candidate so far", he: "המועמד הטוב ביותר עד עכשיו" }
  return <span className="inline-block rounded-full bg-pink-600 px-2 py-0.5 text-[11px] font-semibold text-white">{say(words)}</span>
}

/** What is known of the step that goes with staying. */
export function AhaNote({ aha }: { readonly aha: AhaView }) {
  const { say, dir } = useNumbersLanguage()
  if (!aha.step || !aha.words) return null
  const reached = aha.reached === true ? { en: "Reached.", he: "הגיעו אליו." } : { en: "Not reached yet.", he: "עוד לא הגיעו אליו." }
  const why = aha.proven
    ? { en: "Accounts that did this in their first week paid more often, and that is not chance.", he: "חשבונות שעשו את זה בשבוע הראשון שילמו יותר, וזה לא מקרי." }
    : { en: "It goes with coming back. That it goes with paying is not proven yet: too few accounts have paid.", he: "מי שעשו את זה חזרו יותר. עוד לא הוכח שזה הולך עם תשלום: עדיין שילמו מעט מדי חשבונות." }
  return (
    <p dir={dir} className="text-sm">
      <span className="font-medium">{say({ en: "The step that goes with staying: ", he: "הצעד שהולך עם הישארות: " })}</span>
      {say(aha.words)}. {say(reached)} <span className="text-muted-foreground">{say(why)}</span>
    </p>
  )
}
