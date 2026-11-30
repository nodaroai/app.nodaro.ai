import { Link, useParams } from "react-router-dom"
import { ApiError, errorWords } from "@/ee/components/admin/numbers/errors"
import { changeWords, count, momentWords, NONE } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { AskFirst, Loaded, NumbersPage, Panel, Table } from "@/ee/components/admin/numbers/parts"
import { lastWholeWeek, mayWriteWeek, useMakeWeek, useWeek, useWeeks, type WeekLine, type WeekMaking, type WeekSummary } from "@/ee/components/admin/numbers/weekly-api"
import { WhereOffered } from "../numbers/where-offered"
import { Details } from "./details"
import { Tasks } from "./tasks"

/**
 * The weekly summary of what users did: the main thing, what to do about it,
 * what changed since the week before, and the details. One screen, in English
 * and Hebrew; every task opens everyone it is about.
 */

const CHANGE_TONES = { up: "text-green-700 dark:text-green-400", down: "text-red-700 dark:text-red-400", same: "text-muted-foreground" } as const

function MainPoint({ summary }: { readonly summary: WeekSummary }) {
  const { say, lang } = useNumbersLanguage()
  const words = summary.words?.[lang]
  return (
    <section aria-labelledby="main-point" className="space-y-2 rounded-xl border-2 border-pink-600/70 bg-card p-6">
      <p className="text-sm font-medium text-muted-foreground">{say({ en: "The main thing this week", he: "הדבר הכי חשוב השבוע" })}</p>
      <h2 id="main-point" className="text-2xl font-bold leading-snug">
        {words?.mainTitle ?? NONE}
      </h2>
      {words && <p className="text-base">{words.mainText}</p>}
    </section>
  )
}

function Change({ label, now, before }: { readonly label: string; readonly now: number; readonly before: number }) {
  const { say } = useNumbersLanguage()
  const change = changeWords(now, before)
  return (
    <div className="min-w-0 space-y-1 rounded-lg border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-semibold tabular-nums">{count(now)}</dd>
      <dd className={`text-sm font-medium ${CHANGE_TONES[change.way]}`}>{say(change.words)}</dd>
      <dd className="text-sm text-muted-foreground">{say({ en: `last week: ${count(before)}`, he: `בשבוע שעבר: ${count(before)}` })}</dd>
    </div>
  )
}

function Changes({ summary }: { readonly summary: WeekSummary }) {
  const { say } = useNumbersLanguage()
  const { now, before } = summary.data.numbers
  const aha = summary.data.aha
  return (
    <section aria-labelledby="change-head" className="space-y-3">
      <h2 id="change-head" className="text-lg font-semibold">
        {say({ en: "What changed since last week", he: "מה השתנה מהשבוע שעבר" })}
      </h2>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Change label={say({ en: "Signed up", he: "נרשמו" })} now={now.signedUp} before={before.signedUp} />
        <Change label={say({ en: "Got a first result", he: "יצרו תוצאה ראשונה" })} now={now.firstResult} before={before.firstResult} />
        {now.aha !== null && before.aha !== null && (
          <Change label={aha ? say({ en: `Reached the aha step: ${aha.words.en.toLowerCase()}`, he: `הגיעו לרגע ה"וואו": ${aha.words.he}` }) : say({ en: "Reached the aha step", he: "הגיעו לרגע ה\"וואו\"" })} now={now.aha} before={before.aha} />
        )}
        <Change label={say({ en: "Paid for the first time", he: "שילמו בפעם הראשונה" })} now={now.paid} before={before.paid} />
      </dl>
    </section>
  )
}

function OtherWeeks({ current }: { readonly current: string }) {
  const { say } = useNumbersLanguage()
  const { data } = useWeeks()
  const others = (data?.weeks ?? []).filter((w) => w.week !== current)
  if (others.length === 0) return null
  return (
    <Panel title={say({ en: "Other weeks", he: "שבועות אחרים" })}>
      <Table
        label={say({ en: "Other weeks", he: "שבועות אחרים" })}
        head={[
          { key: "week", label: say({ en: "Week", he: "שבוע" }) },
          { key: "title", label: say({ en: "The main thing", he: "הדבר הכי חשוב" }) },
          { key: "signed", label: say({ en: "Signed up", he: "נרשמו" }), end: true },
        ]}
      >
        {others.map((w) => (
          <tr key={w.week} className="border-t">
            <td className="whitespace-nowrap px-3 py-2">
              <Link to={`/admin/weekly/${w.week}`} className="underline underline-offset-2">
                {say(w.label)}
              </Link>
            </td>
            <td className="px-3 py-2">{w.title ? say(w.title) : NONE}</td>
            <td className="px-3 py-2 text-end font-mono tabular-nums">{count(w.signedUp)}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  )
}

function Footer({ summary }: { readonly summary: WeekSummary }) {
  const { say, lang } = useNumbersLanguage()
  return (
    <p className="text-xs text-muted-foreground">
      {say({
        en: `Written automatically on Monday at 08:00. The numbers are counted by us; a model only words them, and every number in its text is put there by us.${summary.writtenBy ? "" : " This week is in our own words."} Written ${momentWords(summary.createdAt, "en")}.${summary.postedAt ? ` Posted to the team channel, without names, ${momentWords(summary.postedAt, "en")}.` : " Not posted to the team channel."}`,
        he: `נכתב אוטומטית ביום שני ב־8 בבוקר. המספרים נספרים אצלנו; המחשב רק מנסח אותם, וכל מספר בטקסט אנחנו שמים.${summary.writtenBy ? "" : " השבוע הזה כתוב במילים שלנו."} נכתב ב־${momentWords(summary.createdAt, lang)}.${summary.postedAt ? ` נשלח לערוץ של הצוות, בלי שמות, ב־${momentWords(summary.postedAt, lang)}.` : " לא נשלח לערוץ של הצוות."}`,
      })}
      {summary.data.refused.length > 0 && say({ en: ` ${summary.data.refused.length} of the model's texts were not used, and ours are shown.`, he: ` ${summary.data.refused.length} מהטקסטים של המחשב לא נכנסו, ולכן מוצגים שלנו.` })}
    </p>
  )
}

/** The week before or after; only words where there is no summary of it. */
function WeekLink({ week, there, label }: { readonly week: string; readonly there: boolean; readonly label: string }) {
  const look = "rounded-md border px-3 py-1.5 text-sm font-medium"
  if (!there) {
    return (
      <span aria-disabled="true" className={`${look} opacity-50`}>
        {label}
      </span>
    )
  }
  return (
    <Link to={`/admin/weekly/${week}`} className={`${look} hover:bg-muted`}>
      {label}
    </Link>
  )
}

const WRITE: Words = { en: "Write last week's now", he: "לכתוב עכשיו את השבוע שעבר" }
const BEING_WRITTEN: Words = { en: "Being written…", he: "נכתב…" }
const REPLACE: Words = {
  en: "There is one already. Its numbers, its words and who is in it are replaced by what is known now. Write it again?",
  he: "כבר יש סיכום לשבוע הזה. המספרים, המילים ומי שבתוכו יוחלפו במה שידוע עכשיו. לכתוב שוב?",
}

/** Writes last week's summary now; one that is there is replaced, so that is asked about. */
function MakeButton({ make, weeks }: { readonly make: WeekMaking; readonly weeks: readonly WeekLine[] }) {
  const now = new Date()
  if (!make.busy && !mayWriteWeek(weeks, now)) return null
  const isThere = weeks.some((w) => w.week === lastWholeWeek(now))
  return <AskFirst words={WRITE} ask={isThere ? REPLACE : null} busy={make.busy} busyWords={BEING_WRITTEN} onYes={() => make.start(isThere)} />
}

/** Nothing of that week: why, and where there is something. */
function NoWeek({ week, runsHere }: { readonly week: string; readonly runsHere: boolean }) {
  const { say } = useNumbersLanguage()
  const none: Words = runsHere
    ? { en: "No week has been written yet. The first one is written on Monday morning; last week's can be written now.", he: "עוד לא נכתב אף שבוע. הראשון ייכתב ביום שני בבוקר; אפשר לכתוב עכשיו את השבוע שעבר." }
    : { en: "No week has been written yet. The first one is written on Monday morning.", he: "עוד לא נכתב אף שבוע. הראשון ייכתב ביום שני בבוקר." }
  return (
    <>
      <p className="text-sm">
        {say(week === "newest" ? none : { en: "There is no summary of that week.", he: "אין סיכום לשבוע הזה." })}{" "}
        {week !== "newest" && (
          <Link to="/admin/weekly" className="underline underline-offset-2">
            {say({ en: "The newest one", he: "לסיכום האחרון" })}
          </Link>
        )}
      </p>
      <OtherWeeks current={week} />
    </>
  )
}

/** Said above a week: where it is written, what was asked for and did not come, and a list of weeks that could not be read. */
function Notices({ make, weeks }: { readonly make: WeekMaking; readonly weeks: ReturnType<typeof useWeeks> }) {
  const { say } = useNumbersLanguage()
  return (
    <>
      {weeks.data && !weeks.data.runsHere && (
        <p className="text-sm text-muted-foreground">
          {say({ en: "A week is written in production. Nothing is written from here: the two share one database.", he: "שבוע נכתב בסביבה האמיתית. מכאן לא כותבים כלום: לשתיהן מסד נתונים אחד." })}
        </p>
      )}
      {weeks.error && (
        <p role="alert" className="text-sm text-destructive">
          {say({ en: "The list of weeks could not be read: ", he: "רשימת השבועות לא נקראה: " })}
          {say(errorWords(weeks.error))}
        </p>
      )}
      {make.error && <p role="alert" className="text-sm text-destructive">{say(errorWords(make.error))}</p>}
      {make.late && (
        <p role="alert" className="text-sm text-destructive">
          {say({ en: "It has not been written. Look again later, or ask again.", he: "הוא לא נכתב. אפשר לבדוק שוב מאוחר יותר, או לבקש שוב." })}
        </p>
      )}
    </>
  )
}

const TITLE: Words = { en: "What happened this week", he: "מה קרה השבוע" }

function Week() {
  const { week = "newest" } = useParams()
  const { say } = useNumbersLanguage()
  const make = useMakeWeek()
  const { data, isLoading, error } = useWeek(week)
  const missing = error instanceof ApiError && error.status === 404
  const weeks = useWeeks()
  const list = weeks.data?.weeks ?? []
  const there = new Set(list.map((w) => w.week))
  const runsHere = weeks.data?.runsHere === true
  return (
    <NumbersPage
      title={say(TITLE)}
      subtitle={data ? say({ en: `Weekly summary · ${data.label.en}`, he: `סיכום שבועי · ${data.label.he}` }) : say({ en: "Weekly summary", he: "סיכום שבועי" })}
      actions={
        <>
          {data && (
            <nav aria-label={say({ en: "Weeks", he: "שבועות" })} className="flex gap-2">
              <WeekLink week={data.previousWeek} there={there.has(data.previousWeek)} label={say({ en: "Previous week", he: "השבוע הקודם" })} />
              <WeekLink week={data.nextWeek} there={there.has(data.nextWeek)} label={say({ en: "Next week", he: "השבוע הבא" })} />
            </nav>
          )}
          {runsHere && <MakeButton make={make} weeks={list} />}
        </>
      }
    >
      <Notices make={make} weeks={weeks} />
      <Loaded isLoading={isLoading} error={missing ? null : error} ready={data !== undefined}>
        {data ? (
          <>
            <MainPoint summary={data} />
            <Tasks summary={data} />
            <Changes summary={data} />
            <Details summary={data} />
            <OtherWeeks current={data.week} />
            <Footer summary={data} />
          </>
        ) : (
          <NoWeek week={week} runsHere={runsHere} />
        )}
      </Loaded>
    </NumbersPage>
  )
}

export default function AdminWeeklyPage() {
  const { say } = useNumbersLanguage()
  return (
    <WhereOffered title={say(TITLE)}>
      <Week />
    </WhereOffered>
  )
}

