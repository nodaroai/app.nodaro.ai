import { useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ApiError, errorWords } from "@/ee/components/admin/numbers/errors"
import { count, momentWords, NONE, percent } from "@/ee/components/admin/numbers/format"
import { kindIn, modelIn, sentenceIn, type Called } from "@/ee/components/admin/numbers/kind-names"
import { useNumbersLanguage, type Lang, type Words } from "@/ee/components/admin/numbers/language"
import { Loaded, NumbersPage, Pager, Panel, RunId, Table, Waiting, type Column } from "@/ee/components/admin/numbers/parts"
import { useFindingRuns, useWeek, type FailedRun, type FailureGroup, type Failures } from "@/ee/components/admin/numbers/weekly-api"
import { WhereOffered } from "../../numbers/where-offered"
import { peoplePath } from "../tasks"

/**
 * The failed runs behind a task of the week: what they look like, by model and
 * by kind of run, and one by one with each run's id, which opens its page (the
 * prompt, the files and the full error are there, for admins only).
 */

const modelCalled = ({ name }: Called, lang: Lang): string => modelIn(name, lang)

interface GroupNames {
  /** What a group is called, and what it is mostly with. */
  readonly called: (group: Called, lang: Lang) => string
  readonly otherCalled: (other: Called, lang: Lang) => string
}

/** One model, or one kind of run: pressed, the runs below are its alone. */
function GroupRow({ group: g, chosen, onChoose, called, otherCalled }: GroupNames & { readonly group: FailureGroup; readonly chosen: boolean; readonly onChoose: () => void }) {
  const { say, lang } = useNumbersLanguage()
  return (
    <tr className={`border-t ${chosen ? "bg-amber-500/10" : ""}`}>
      <th scope="row" className="px-3 py-1.5 text-start font-medium">
        <button type="button" aria-pressed={chosen} onClick={onChoose} className="whitespace-nowrap underline underline-offset-2">
          <bdi>{called(g, lang)}</bdi>
        </button>
      </th>
      <td className="px-3 py-1.5 text-end font-mono tabular-nums">{count(g.runs)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-end font-mono tabular-nums">
        {count(g.failed)} {g.runs > 0 && `(${percent(g.failed / g.runs)})`}
      </td>
      <td className="px-3 py-1.5">{g.commonFailure ? say(g.commonFailure) : NONE}</td>
      <td className="px-3 py-1.5 text-xs text-muted-foreground">
        {g.mostlyWith.map((m, i) => (
          <span key={m.name}>
            {i > 0 && ", "}
            <bdi>{otherCalled(m, lang)}</bdi>
          </span>
        ))}
      </td>
    </tr>
  )
}

function Groups({
  title,
  groups,
  name,
  other,
  called,
  otherCalled,
  chosen,
  onChoose,
}: GroupNames & {
  readonly title: string
  readonly groups: readonly FailureGroup[]
  readonly name: string
  readonly other: string
  readonly chosen: string | null
  readonly onChoose: (name: string | null) => void
}) {
  const { say } = useNumbersLanguage()
  const everybody = say({ en: "Everybody's, that week; the list below is of this task's people only", he: "של כולם, באותו שבוע; הרשימה למטה היא רק של מי שבמשימה" })
  return (
    <Panel title={title}>
      <Table
        label={title}
        head={[
          { key: "name", label: name },
          { key: "runs", label: say({ en: "Runs", he: "הרצות" }), end: true, hint: everybody },
          { key: "failed", label: say({ en: "Failed", he: "נכשלו" }), end: true, hint: everybody },
          { key: "error", label: say({ en: "Most common failure", he: "הכישלון הנפוץ" }) },
          { key: "with", label: other },
        ]}
      >
        {groups.map((g) => (
          <GroupRow key={g.name} group={g} chosen={chosen === g.name} onChoose={() => onChoose(chosen === g.name ? null : g.name)} called={called} otherCalled={otherCalled} />
        ))}
      </Table>
    </Panel>
  )
}

function runsHead(say: (words: Words) => string): readonly Column[] {
  return [
    { key: "run", label: say({ en: "Run ID", he: "מספר הרצה" }) },
    { key: "when", label: say({ en: "When", he: "מתי" }) },
    { key: "user", label: say({ en: "User", he: "חשבון" }) },
    { key: "model", label: say({ en: "Model", he: "מודל" }) },
    { key: "node", label: say({ en: "Node", he: "רכיב" }) },
    { key: "what", label: say({ en: "What happened", he: "מה קרה" }) },
  ]
}

function RunRow({ run: r }: { readonly run: FailedRun }) {
  const { say, lang } = useNumbersLanguage()
  return (
    <tr className="border-t">
      <td className="px-3 py-1.5">
        <RunId id={r.id} />
      </td>
      <td className="whitespace-nowrap px-3 py-1.5">{momentWords(r.at, lang)}</td>
      <td className="px-3 py-1.5">
        <Link to={`/admin/users/${r.userId}`} className="underline-offset-2 hover:underline">
          <span dir="ltr">{r.email ?? r.userId}</span>
        </Link>
      </td>
      <td className="px-3 py-1.5">
        <bdi>{modelIn(r.model, lang)}</bdi>
      </td>
      <td className="px-3 py-1.5">
        <bdi>{kindIn({ name: r.kind, label: r.kindName }, lang)}</bdi>
      </td>
      <td className="px-3 py-1.5">{say(r.what)}</td>
    </tr>
  )
}

function Runs({ data, page, waiting, filtered, onPage }: { readonly data: Failures; readonly page: number; readonly waiting: boolean; /** A model or a node is chosen. */ readonly filtered: boolean; readonly onPage: (page: number) => void }) {
  const { say } = useNumbersLanguage()
  const none: Words = filtered
    ? { en: "No failed runs of this model and node together.", he: "אין הרצות שנכשלו עם המודל והרכיב האלה יחד." }
    : { en: "No failed runs to show: runs their owner deleted are not kept.", he: "אין הרצות להציג: הרצות שנמחקו לא נשמרות." }
  return (
    <Panel
      title={say({ en: "Failed runs", he: "ההרצות שנכשלו" })}
      hint={say({
        en: "A run's ID opens its page in the admin: the prompt, the files and the full error. They are not copied to the warehouse. Copy the ID to ask about it.",
        he: "לחיצה על מספר ההרצה פותחת את הדף שלה במסך הניהול: הפרומפט, הקבצים והשגיאה המלאה. הם לא עוברים למחסן. את המספר אפשר להעתיק ולשאול עליו.",
      })}
    >
      <Table
        label={say({ en: "Failed runs", he: "ההרצות שנכשלו" })}
        head={runsHead(say)}
      >
        {data.runs.map((r) => (
          <RunRow key={r.id} run={r} />
        ))}
        {data.total === 0 && (
          <tr>
            <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
              {say(none)}
            </td>
          </tr>
        )}
      </Table>
      <Pager page={page} pageSize={data.pageSize} total={data.total} waiting={waiting} onPage={onPage} />
      {data.truncated && <p className="text-xs text-muted-foreground">{say({ en: "There are more than these: the newest were read.", he: "יש עוד: נקראו החדשות ביותר." })}</p>}
    </Panel>
  )
}

/** What the runs look like, and the two tables a run is chosen by. Nothing failed: nothing to say of it. */
function WhatHappened({ data, model, kind, onModel, onKind }: { readonly data: Failures; readonly model: string | null; readonly kind: string | null; readonly onModel: (model: string | null) => void; readonly onKind: (kind: string | null) => void }) {
  const { say, lang } = useNumbersLanguage()
  if (data.byModel.length === 0) return null
  return (
    <>
      <section aria-labelledby="verdict-head" className="space-y-1 rounded-xl border-2 border-amber-500/60 bg-card p-5">
        <h2 id="verdict-head" className="text-sm font-medium text-muted-foreground">
          {say({ en: "What seems to have happened", he: "מה נראה שקרה" })}
        </h2>
        <p className="text-xl font-semibold">{say(data.verdict.title)}</p>
        <p>{sentenceIn(data.verdict.text, data.verdict.ran, lang)}</p>
        <p className="text-sm text-muted-foreground">
          {say({ en: "A failed run's credits go back on their own. This is a guess from the data, not a check with the provider.", he: "הקרדיטים של הרצה שנכשלה חוזרים לבד. זו השערה מתוך הנתונים, לא בדיקה מול הספק." })}
        </p>
      </section>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Groups title={say({ en: "By model", he: "לפי מודל" })} name={say({ en: "Model", he: "מודל" })} other={say({ en: "Mostly in", he: "בעיקר ברכיבים" })} groups={data.byModel} called={modelCalled} otherCalled={kindIn} chosen={model} onChoose={onModel} />
        <Groups title={say({ en: "By node", he: "לפי סוג רכיב" })} name={say({ en: "Node", he: "רכיב" })} other={say({ en: "Mostly with", he: "בעיקר במודלים" })} groups={data.byKind} called={kindIn} otherCalled={modelCalled} chosen={kind} onChoose={onKind} />
      </div>
    </>
  )
}

const TITLE: Words = { en: "Failed runs", he: "הרצות שנכשלו" }

function FailedRuns() {
  const { week = "" } = useParams()
  const [params] = useSearchParams()
  const finding = params.get("finding") ?? ""
  const { say, lang } = useNumbersLanguage()
  const [model, setModel] = useState<string | null>(null)
  const [kind, setKind] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const summary = useWeek(week)
  const { data, isLoading, error, isPlaceholderData } = useFindingRuns(week, { finding, model, kind, page })
  const noWeek = summary.error instanceof ApiError && summary.error.status === 404
  const words = summary.data?.words?.[lang].findings.find((f) => f.key === finding)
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
        <Link to={peoplePath(week, finding)} className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
          {say({ en: "The people", he: "האנשים" })}
        </Link>
      }
    >
      {noWeek && <p className="text-sm">{say({ en: "There is no summary of that week.", he: "אין סיכום לשבוע הזה." })}</p>}
      {summary.error && !noWeek && <p role="alert" className="text-sm text-destructive">{say(errorWords(summary.error))}</p>}
      <Loaded isLoading={isLoading || summary.isLoading} error={error} ready={data !== undefined}>
        {data && !noWeek && (
          <Waiting on={isPlaceholderData}>
            <WhatHappened data={data} model={model} kind={kind} onModel={(m) => restart(() => setModel(m))} onKind={(k) => restart(() => setKind(k))} />
            <Runs data={data} page={page} waiting={isPlaceholderData} filtered={model !== null || kind !== null} onPage={setPage} />
          </Waiting>
        )}
      </Loaded>
    </NumbersPage>
  )
}

export default function AdminWeeklyRunsPage() {
  const { say } = useNumbersLanguage()
  return (
    <WhereOffered title={say(TITLE)}>
      <FailedRuns />
    </WhereOffered>
  )
}
