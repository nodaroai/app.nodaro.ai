import { Fragment, useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ChevronDown, ChevronRight } from "lucide-react"
import { clarityRecordingsUrl } from "@/ee/components/admin/journey/format"
import { ApiError, errorWords } from "@/ee/components/admin/numbers/errors"
import { count, dayWords, durationWords, momentWords, NONE, peopleWords } from "@/ee/components/admin/numbers/format"
import { modelIn, sentenceIn } from "@/ee/components/admin/numbers/kind-names"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Loaded, NumbersPage, Pager, RunId, Table, Waiting } from "@/ee/components/admin/numbers/parts"
import { useFindingPeople, usePersonTimeline, useWeek, type FindingPeople, type FindingPerson, type WeekSummary } from "@/ee/components/admin/numbers/weekly-api"
import { WhereOffered } from "../../numbers/where-offered"
import { isAboutRuns, runsPath } from "../tasks"

const CLARITY_PROJECT_ID = import.meta.env.VITE_CLARITY_ID as string | undefined

/**
 * Everyone one task of the week is about: what they have in common, how far
 * each got, the last thing they did, and, when a row is opened, all they did
 * that week in order, every run with its id.
 */

function TimelineRow({ week, userId, columns }: { readonly week: string; readonly userId: string; readonly columns: number }) {
  const { say, lang } = useNumbersLanguage()
  const { data, isLoading, error } = usePersonTimeline(week, userId)
  return (
    <tr className="border-t bg-muted/30">
      <td colSpan={columns} className="space-y-2 px-4 py-3">
        <p className="text-sm font-medium">{say({ en: "What they did, in order", he: "מה נעשה, לפי הסדר" })}</p>
        <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
          {data && data.things.length === 0 ? (
            <p className="text-sm text-muted-foreground">{say({ en: "Nothing was recorded this week.", he: "לא נרשם כלום השבוע." })}</p>
          ) : (
            <ol className="space-y-1 text-sm">
              {(data?.things ?? []).map((t, i) => (
                <li key={`${t.at} ${i}`} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="w-32 flex-none text-xs tabular-nums text-muted-foreground">{momentWords(t.at, lang)}</span>
                  <span>{sentenceIn(t.words, t.ran, lang)}</span>
                  {t.model && <bdi className="text-xs text-muted-foreground">{modelIn(t.model, lang)}</bdi>}
                  {t.run && <RunId id={t.run} />}
                </li>
              ))}
            </ol>
          )}
          {data?.truncated && <p className="text-xs text-muted-foreground">{say({ en: "There was more: the rest is on their page.", he: "היה עוד: השאר בדף המשתמש." })}</p>}
        </Loaded>
      </td>
    </tr>
  )
}

function PersonRow({ week, person, steps, open, onToggle }: { readonly week: string; readonly person: FindingPerson; readonly steps: number; readonly open: boolean; readonly onToggle: () => void }) {
  const { say, lang, dir } = useNumbersLanguage()
  const Closed = dir === "rtl" ? <ChevronRight className="h-4 w-4 rotate-180" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />
  return (
    <Fragment>
      <tr className="border-t">
        <th scope="row" className="px-3 py-2 text-start font-medium">
          <button type="button" aria-expanded={open} onClick={onToggle} className="inline-flex items-center gap-2">
            {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : Closed}
            <span dir="ltr">{person.email ?? person.userId}</span>
          </button>
          <span className={`ms-6 block text-xs font-normal ${person.mayWrite ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>
            {person.mayWrite ? say({ en: "Agreed to marketing emails", he: "אישרו דיוור" }) : say({ en: "Did not agree to marketing emails", he: "לא אישרו דיוור" })}
          </span>
        </th>
        <td className="px-3 py-2">{say(person.sourceName)}</td>
        <td className="whitespace-nowrap px-3 py-2">{dayWords(person.createdAt, lang)}</td>
        <td className="whitespace-nowrap px-3 py-2">{say({ en: `${person.detail.steps} of ${steps}`, he: `${person.detail.steps} מתוך ${steps}` })}</td>
        <td className="whitespace-nowrap px-3 py-2">{person.detail.editorSeconds > 0 ? say(durationWords(person.detail.editorSeconds)) : NONE}</td>
        <td className="px-3 py-2">
          {person.last ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {sentenceIn(person.last.words, person.last.ran, lang)}
              {person.last.run && <RunId id={person.last.run} />}
            </span>
          ) : (
            NONE
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-2">
          <Link to={`/admin/users/${person.userId}`} className="me-3 text-blue-600 underline-offset-2 hover:underline dark:text-blue-400">
            {say({ en: "User page", he: "דף המשתמש" })}
          </Link>
          <a href={clarityRecordingsUrl(CLARITY_PROJECT_ID, person.userId)} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline-offset-2 hover:underline dark:text-blue-400">
            {say({ en: "Recordings", he: "הקלטות" })}
          </a>
        </td>
      </tr>
      {open && <TimelineRow week={week} userId={person.userId} columns={7} />}
    </Fragment>
  )
}

function Patterns({ summary, finding, chosen, onChoose }: { readonly summary: WeekSummary; readonly finding: string; readonly chosen: string | null; readonly onChoose: (pattern: string | null) => void }) {
  const { say } = useNumbersLanguage()
  const patterns = summary.data.findings.find((f) => f.key === finding)?.patterns ?? []
  if (patterns.length === 0) return null
  return (
    <section aria-labelledby="pattern-head" className="space-y-2">
      <h2 id="pattern-head" className="text-lg font-semibold">
        {say({ en: "What they have in common", he: "מה משותף להם" })}
      </h2>
      <div className="flex flex-wrap gap-3">
        {patterns.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={chosen === p.key}
            aria-label={`${count(p.people)}: ${say(summary.patternWords[p.key] ?? { en: p.key, he: p.key })}`}
            onClick={() => onChoose(chosen === p.key ? null : p.key)}
            className={`flex items-baseline gap-2 rounded-lg border-2 px-4 py-2 text-start transition-colors ${chosen === p.key ? "border-amber-500 bg-amber-500/10" : "hover:bg-muted"}`}
          >
            <span className="text-xl font-semibold tabular-nums">{count(p.people)}</span>
            <span className="text-sm">{say(summary.patternWords[p.key] ?? { en: p.key, he: p.key })}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{say({ en: "Click a group to filter the table below.", he: "לחיצה על קבוצה מסננת את הטבלה למטה." })}</p>
    </section>
  )
}

function People({ week, data, page, waiting, onPage }: { readonly week: string; readonly data: FindingPeople; readonly page: number; readonly waiting: boolean; readonly onPage: (page: number) => void }) {
  const { say } = useNumbersLanguage()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <>
      <Table
        label={say({ en: "People", he: "אנשים" })}
        head={[
          { key: "user", label: say({ en: "User", he: "חשבון" }) },
          { key: "source", label: say({ en: "Came from", he: "מקור" }) },
          { key: "joined", label: say({ en: "Signed up", he: "הרשמה" }) },
          { key: "steps", label: say({ en: "How far they got", he: "עד איפה הגיעו" }), hint: say({ en: "Of the early steps on their page", he: "מתוך הצעדים הראשונים שבדף המשתמש" }) },
          { key: "editor", label: say({ en: "Time in editor", he: "זמן בעורך" }) },
          { key: "last", label: say({ en: "Last thing they did", he: "הדבר האחרון שנעשה" }) },
          { key: "links", label: say({ en: "Links", he: "קישורים" }) },
        ]}
      >
        {data.people.map((p) => (
          <PersonRow key={p.userId} week={week} person={p} steps={data.steps} open={open === p.userId} onToggle={() => setOpen((was) => (was === p.userId ? null : p.userId))} />
        ))}
        {data.total === 0 && (
          <tr>
            <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
              {say({ en: "Nobody here.", he: "אין כאן אנשים." })}
            </td>
          </tr>
        )}
      </Table>
      <Pager page={page} pageSize={data.pageSize} total={data.total} waiting={waiting} onPage={onPage} />
    </>
  )
}

/** How many there are, and the source to see them of. */
function Filters({ data, waiting, source, onSource }: { readonly data: FindingPeople; readonly waiting: boolean; readonly source: string | null; readonly onSource: (source: string | null) => void }) {
  const { say } = useNumbersLanguage()
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm" role="group" aria-label={say({ en: "Filters", he: "סינון" })}>
      <span className="font-medium">{waiting ? "…" : say(peopleWords(data.total))}</span>
      <label className="inline-flex items-center gap-2">
        <span className="text-muted-foreground">{say({ en: "Source", he: "מקור" })}</span>
        <select value={source ?? ""} onChange={(e) => onSource(e.target.value || null)} className="h-8 rounded-md border bg-background px-2">
          <option value="">{say({ en: "All", he: "הכול" })}</option>
          {data.sources.map((s) => (
            <option key={s.source} value={s.source}>
              {say(s.name)} ({count(s.people)})
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

const TITLE: Words = { en: "Everyone in it", he: "כל מי שבתוך זה" }

/** What a screen like this is for. */
function WhatThisIs() {
  const { say } = useNumbersLanguage()
  return (
    <p className="text-xs text-muted-foreground">
      {say({
        en: "Every task in the summary opens a screen like this: everyone in it, and what each one did. A run's ID opens its page in the admin.",
        he: "מכל משימה בסיכום מגיעים למסך כזה: כל מי שבתוכה, ומה נעשה בכל חשבון. לחיצה על מספר ההרצה פותחת את הדף שלה במסך הניהול.",
      })}
    </p>
  )
}

function Everyone() {
  const { week = "" } = useParams()
  const [params] = useSearchParams()
  const finding = params.get("finding") ?? ""
  const { say, lang } = useNumbersLanguage()
  const [pattern, setPattern] = useState<string | null>(null)
  const [source, setSource] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const summary = useWeek(week)
  const { data, isLoading, error, isPlaceholderData } = useFindingPeople(week, { finding, pattern, source, page })
  const noWeek = summary.error instanceof ApiError && summary.error.status === 404
  const words = summary.data?.words?.[lang].findings.find((f) => f.key === finding)
  const found = summary.data?.data.findings.find((f) => f.key === finding)
  const restart = (change: () => void) => {
    change()
    setPage(0)
  }
  return (
    <NumbersPage
      title={words?.title ?? say(TITLE)}
      subtitle={words ? `${words.why}${summary.data ? ` ${say(summary.data.label)}.` : ""}` : undefined}
      crumbs={
        <Link to={`/admin/weekly/${week}`} className="hover:underline">
          {say({ en: "Weekly summary", he: "סיכום שבועי" })}
        </Link>
      }
      actions={
        found && isAboutRuns(found) ? (
          <Link to={runsPath(week, finding)} className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
            {say({ en: "The failed runs", he: "ההרצות שנכשלו" })}
          </Link>
        ) : undefined
      }
    >
      {summary.data && <Patterns summary={summary.data} finding={finding} chosen={pattern} onChoose={(p) => restart(() => setPattern(p))} />}
      {noWeek && <p className="text-sm">{say({ en: "There is no summary of that week.", he: "אין סיכום לשבוע הזה." })}</p>}
      {summary.error && !noWeek && <p role="alert" className="text-sm text-destructive">{say(errorWords(summary.error))}</p>}
      <Loaded isLoading={isLoading || summary.isLoading} error={error} ready={data !== undefined}>
        {data && !noWeek && (
          <Waiting on={isPlaceholderData}>
            <Filters data={data} waiting={isPlaceholderData} source={source} onSource={(s) => restart(() => setSource(s))} />
            <People week={week} data={data} page={page} waiting={isPlaceholderData} onPage={setPage} />
          </Waiting>
        )}
      </Loaded>
      <WhatThisIs />
    </NumbersPage>
  )
}

export default function AdminWeeklyPeoplePage() {
  const { say } = useNumbersLanguage()
  return (
    <WhereOffered title={say(TITLE)}>
      <Everyone />
    </WhereOffered>
  )
}
