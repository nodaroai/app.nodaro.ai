import { Link } from "react-router-dom"
import { clarityRecordingsUrl } from "@/ee/components/admin/journey/format"
import { count } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import type { Finding, WeekSummary } from "@/ee/components/admin/numbers/weekly-api"

const CLARITY_PROJECT_ID = import.meta.env.VITE_CLARITY_ID as string | undefined

/** The finding whose matter is runs opens the runs; every other, its people. */
export const isAboutRuns = (f: Pick<Finding, "kind">): boolean => f.kind === "failed-in-a-row"

export const peoplePath = (week: string, finding: string): string => `/admin/weekly/${week}/people?finding=${encodeURIComponent(finding)}`
export const runsPath = (week: string, finding: string): string => `/admin/weekly/${week}/runs?finding=${encodeURIComponent(finding)}`

export function linkWords(f: Finding): Words {
  if (isAboutRuns(f)) return { en: "All failed runs, by model and by node", he: "לכל ההרצות שנכשלו, לפי מודל ולפי רכיב" }
  if (f.people === 1) return { en: "Who it is, and what they did", he: "מי זה, ומה נעשה בחשבון" }
  return { en: `All ${count(f.people)} people, and what each one did`, he: `לכל ${count(f.people)} האנשים, ומה נעשה בכל חשבון` }
}

function Examples({ summary, finding }: { readonly summary: WeekSummary; readonly finding: string }) {
  const { say } = useNumbersLanguage()
  const people = summary.examples.filter((e) => e.finding === finding)
  if (people.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span className="text-muted-foreground">{say({ en: "Example users:", he: "משתמשים לדוגמה:" })}</span>
      {people.map((e) => (
        <span key={e.userId} className="inline-flex flex-wrap items-center gap-2">
          <span dir="ltr">{e.email ?? e.userId}</span>
          <Link to={`/admin/users/${e.userId}`} className="text-blue-600 underline-offset-2 hover:underline dark:text-blue-400">
            {say({ en: "User page", he: "דף המשתמש" })}
          </Link>
          <a href={clarityRecordingsUrl(CLARITY_PROJECT_ID, e.userId)} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline-offset-2 hover:underline dark:text-blue-400">
            {say({ en: "Recordings", he: "הקלטות" })}
          </a>
        </span>
      ))}
    </div>
  )
}

function Task({ summary, finding, n }: { readonly summary: WeekSummary; readonly finding: Finding; readonly n: number }) {
  const { say, lang } = useNumbersLanguage()
  const words = summary.words?.[lang].findings.find((f) => f.key === finding.key)
  const path = isAboutRuns(finding) ? runsPath(summary.week, finding.key) : peoplePath(summary.week, finding.key)
  return (
    <li className="flex gap-4 rounded-xl border bg-card p-5">
      <span aria-hidden className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-foreground text-sm font-bold text-background">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-lg font-semibold">{words?.title ?? finding.key}</h3>
        {words && <p>{words.why}</p>}
        <Examples summary={summary} finding={finding.key} />
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link to={path} className="font-medium text-blue-600 underline underline-offset-2 dark:text-blue-400">
            {say(linkWords(finding))}
          </Link>
          {isAboutRuns(finding) && (
            <Link to={peoplePath(summary.week, finding.key)} className="text-blue-600 underline underline-offset-2 dark:text-blue-400">
              {say({ en: `The ${count(finding.people)} people`, he: `${count(finding.people)} האנשים` })}
            </Link>
          )}
        </p>
      </div>
    </li>
  )
}

/** What to do this week: the findings as tasks, what matters most first. */
export function Tasks({ summary }: { readonly summary: WeekSummary }) {
  const { say } = useNumbersLanguage()
  const findings = summary.data.findings
  return (
    <section aria-labelledby="todo-head" className="space-y-3">
      <h2 id="todo-head" className="text-lg font-semibold">
        {say({ en: "What to do this week", he: "מה לעשות השבוע" })}
      </h2>
      {findings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say({ en: "Nothing stood out this week.", he: "שום דבר לא בלט השבוע." })}</p>
      ) : (
        <ol className="space-y-3">
          {findings.map((f, i) => (
            <Task key={f.key} summary={summary} finding={f} n={i + 1} />
          ))}
        </ol>
      )}
    </section>
  )
}
