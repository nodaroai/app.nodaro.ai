import { useRef, useState } from "react"
import { AmountsDialog } from "@/ee/components/admin/numbers/amounts-dialog"
import { isRunning, useChangeExperiment, useRunNow, type ExperimentAction } from "@/ee/components/admin/numbers/api"
import { count, dayWords, momentWords, monthWords, NONE, percent, usd } from "@/ee/components/admin/numbers/format"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { AskFirst, Panel, Table } from "@/ee/components/admin/numbers/parts"
import { providerWords } from "@/ee/components/admin/numbers/provider-names"
import type { Check, ExperimentAnswer, ExperimentResult, ExperimentSettings, NumbersResponse, Numbers, RunRow } from "@/ee/components/admin/numbers/types"
import { byCheckOrder, checkDetail, checkState, checkTitle, checksTold, countedAt, examplesOf, isAnswered, lastMade, missingChecks, newestChecks, resultOf, STATE_WORDS, verdictNow, verdictWords } from "./derive"

/** What keeps the numbers honest and running: the checks, the invoices, the experiment and the nightly runs. */

const STATE_TONES = {
  holds: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  fails: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  waits: "bg-muted text-muted-foreground",
} as const

/** A check that was not made with the numbers says when it was: its answer is of then. */
function LastMade({ on }: { readonly on: string }) {
  const { say, lang } = useNumbersLanguage()
  return (
    <span className="flex-none rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
      {say({ en: `last made on ${dayWords(on, "en")}`, he: `נבדק לאחרונה ב־${dayWords(on, lang)}` })}
    </span>
  )
}

/**
 * What the numbers were checked against. Without `withCost` (where the
 * deployment hides its provider details) there is no check of the cost and no
 * invoices to enter: the server does not serve them there.
 */
export function ChecksPanel({
  checks,
  asOf,
  withCost,
}: {
  readonly checks: readonly Check[]
  /** The day the numbers were counted. */
  readonly asOf: string | null
  readonly withCost: boolean
}) {
  const { say } = useNumbersLanguage()
  const providerDetailsHidden = !withCost
  const [invoices, setInvoices] = useState(false)
  const told = checksTold(checks, providerDetailsHidden)
  const shown = [...newestChecks(told, countedAt(asOf).toISOString().slice(0, 7))].sort(byCheckOrder)
  return (
    <Panel
      title={say({ en: "Checked against the outside", he: "נבדק מול המציאות" })}
      aside={
        providerDetailsHidden ? undefined : (
          <button type="button" onClick={() => setInvoices(true)} className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
            {say({ en: "Enter provider invoices", he: "הזנת חשבוניות ספקים" })}
          </button>
        )
      }
    >
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say({ en: "Nothing was checked yet: the checks run every night.", he: "עוד לא נבדק כלום. הבדיקות רצות כל לילה." })}</p>
      ) : (
        <ul className="divide-y">
          {shown.map((c) => (
            <li key={`${c.name} ${c.period}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
              <span className={`flex-none rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONES[checkState(c)]}`}>{say(STATE_WORDS[checkState(c)])}</span>
              <strong>{say(checkTitle(c.name))}</strong>
              <span className="text-muted-foreground">{say(checkDetail(c))}</span>
              {examplesOf(c).length > 0 && <bdi className="font-mono text-xs text-muted-foreground">{examplesOf(c).join(", ")}</bdi>}
              {lastMade(c, asOf) !== null && <LastMade on={lastMade(c, asOf) ?? ""} />}
            </li>
          ))}
          {missingChecks(told, providerDetailsHidden).map((name) => (
            <li key={name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
              <span className={`flex-none rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONES.waits}`}>{say(STATE_WORDS.waits)}</span>
              <strong>{say(checkTitle(name))}</strong>
              <span className="text-muted-foreground">{say({ en: "Not made yet", he: "עוד לא נבדק" })}</span>
            </li>
          ))}
        </ul>
      )}
      {shown.filter((c) => c.name === "model-cost" && c.ok !== null).map((c) => (
        <InvoiceLanes key={c.period} check={c} />
      ))}
      {invoices && !providerDetailsHidden && <AmountsDialog book="provider-invoices" onClose={() => setInvoices(false)} />}
    </Panel>
  )
}

interface Lane {
  readonly lane: string
  readonly ours: number
  readonly invoice: number
  readonly gap: number
  readonly ok: boolean
}

/** One month provider by provider, where an invoice was entered. */
function InvoiceLanes({ check }: { readonly check: Check }) {
  const { say, lang } = useNumbersLanguage()
  const lanes = Array.isArray(check.detail.lanes) ? (check.detail.lanes as readonly Lane[]) : []
  const without = Array.isArray(check.detail.without) ? (check.detail.without as readonly Pick<Lane, "lane" | "ours">[]) : []
  if (lanes.length === 0) return null
  const month = monthWords(check.period, lang)
  return (
    <div className="space-y-2">
      <Table
        label={say({ en: `Provider by provider, ${month}`, he: `ספק אחרי ספק, ${month}` })}
        head={[
          { key: "lane", label: say({ en: `Provider, ${month}`, he: `ספק, ${month}` }) },
          { key: "ours", label: say({ en: "Counted here", he: "נספר אצלנו" }), end: true },
          { key: "invoice", label: say({ en: "Invoice", he: "חשבונית" }), end: true },
          { key: "gap", label: say({ en: "Gap", he: "פער" }), end: true },
        ]}
      >
        {lanes.map((l) => (
          <tr key={l.lane} className="border-t">
            <th scope="row" className="px-3 py-1.5 text-start font-medium">
              <bdi>{say(providerWords(l.lane))}</bdi>
            </th>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{usd(l.ours)}</td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{usd(l.invoice)}</td>
            <td className={`px-3 py-1.5 text-end font-mono tabular-nums ${l.ok ? "" : "text-red-700 dark:text-red-400"}`}>{usd(l.gap)}</td>
          </tr>
        ))}
      </Table>
      {without.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {say({ en: "Counted here with no invoice entered: ", he: "נספר אצלנו בלי שהוזנה חשבונית: " })}
          {without.map((w, i) => (
            <span key={w.lane}>
              {i > 0 && ", "}
              <bdi>{say(providerWords(w.lane))}</bdi> {usd(w.ours)}
            </span>
          ))}
        </p>
      )}
    </div>
  )
}

/** What an admin can do with the experiment as it stands. Another begins only once this one has its answer: it draws again. */
export function actionOf(e: ExperimentSettings, result: ExperimentResult | null): { readonly action: ExperimentAction; readonly words: Words; readonly ask: Words } | null {
  if (e.startedOn === null) {
    return {
      action: "start",
      words: { en: "Start the experiment", he: "התחלת הניסוי" },
      ask: {
        en: "From tonight the mailing tool is told the next step of half of the customers a tip or an offer could help, so messages can go to them, and nothing of the other half. Start?",
        he: "מהלילה כלי הדיוור יקבל את הצעד הבא של מחצית מהלקוחות שטיפ או הצעה יכולים לעזור להם, כדי שאפשר יהיה לשלוח להם הודעה, ועל המחצית השנייה לא יקבל כלום. להתחיל?",
      },
    }
  }
  if (e.endedOn === null) {
    return {
      action: "stop",
      words: { en: "Stop the experiment", he: "סיום הניסוי" },
      ask: { en: "Nobody else enters. Who is in it stays counted. Stop?", he: "לא ייכנסו אנשים נוספים. מי שכבר בפנים ימשיכו להיספר. לסיים?" },
    }
  }
  if (!isAnswered(e, result)) return null
  return {
    action: "hold-a-tenth",
    words: { en: "Keep a tenth without messages", he: "להשאיר עשירית בלי הודעות" },
    ask: {
      en: "Everyone gets the messages but a tenth, drawn again, who show over time that the messages still help. The answer above stays on this page. Start?",
      he: "כולם יקבלו הודעות חוץ מעשירית, בהגרלה חדשה, שתראה לאורך זמן שההודעות עדיין עוזרות. התשובה שלמעלה תישאר בדף. להתחיל?",
    },
  }
}

/** What the experiment before this one said. */
function AnswerBefore({ answer }: { readonly answer: ExperimentAnswer }) {
  const { say, lang } = useNumbersLanguage()
  const { a, b } = answer.among
  return (
    <p className="rounded-lg border p-3 text-sm">
      <strong>{say({ en: `The experiment before, ${dayWords(answer.startedOn, "en")} to ${dayWords(answer.endedOn, "en")}:`, he: `הניסוי הקודם, ${dayWords(answer.startedOn, lang)} עד ${dayWords(answer.endedOn, lang)}:` })}</strong>{" "}
      {say(verdictWords(answer.verdict))}.{" "}
      {a.of > 0 && b.of > 0 && (
        <span className="text-muted-foreground">
          {say({
            en: `Ran something: ${percent(a.share)} of ${count(a.of)} with a message, ${percent(b.share)} of ${count(b.of)} without.`,
            he: `הריצו משהו: ${percent(a.share)} מתוך ${count(a.of)} עם הודעה, ${percent(b.share)} מתוך ${count(b.of)} בלי.`,
          })}
        </span>
      )}
    </p>
  )
}

export function ExperimentPanel({ settings, numbers }: { readonly settings: ExperimentSettings; readonly numbers: Numbers }) {
  const { say, lang } = useNumbersLanguage()
  const change = useChangeExperiment()
  const result = resultOf(settings, numbers.experiment)
  const among = result?.among
  const action = actionOf(settings, result)
  const verdict = useRef<HTMLParagraphElement>(null)
  return (
    <Panel
      title={say({ en: "Does the message help?", he: "האם ההודעה עוזרת?" })}
      hint={say({
        en: "Of the customers a tip or an offer could help, some get it and some do not. Whether they ran anything in the 14 days from the day they entered is compared, once, by the first people of each half. What is owed to a customer is never withheld.",
        he: "מבין הלקוחות שטיפ או הצעה יכולים לעזור להם, חלק מקבלים וחלק לא. משווים כמה הריצו משהו ב־14 הימים מיום הכניסה, פעם אחת, לפי האנשים הראשונים בכל מחצית. מה שמגיע ללקוחות אף פעם לא נמנע מהם.",
      })}
    >
      <p ref={verdict} tabIndex={-1} role="status" className="text-sm font-medium">
        {say(verdictWords(verdictNow(settings, result)))}
      </p>
      <ul className="space-y-1 text-sm text-muted-foreground">
        {settings.startedOn && <li>{say({ en: `Started on ${dayWords(settings.startedOn, "en")}`, he: `התחיל ב־${dayWords(settings.startedOn, lang)}` })}{settings.endedOn ? say({ en: `, ended on ${dayWords(settings.endedOn, "en")}`, he: `, הסתיים ב־${dayWords(settings.endedOn, lang)}` }) : ""}.</li>}
        <li>
          {settings.startedOn === null
            ? say({ en: `Once it starts, ${percent(settings.controlShare)} get no message. Until then the mailing tool is told nobody's next step.`, he: `כשיתחיל, ${percent(settings.controlShare)} לא יקבלו הודעה. עד אז כלי הדיוור לא יודע מה הצעד הבא של אף לקוח.` })
            : say({ en: `${percent(settings.controlShare)} get no message.`, he: `${percent(settings.controlShare)} לא מקבלים הודעה.` })}
        </li>
        {result && <li>{say({ en: `${count(result.members)} entered; ${count(result.counted)} of them have had their 14 days.`, he: `${count(result.members)} נכנסו; ל־${count(result.counted)} מהם עברו כבר 14 הימים.` })}</li>}
        {result?.neededPerArm && (
          <li>
            {say({
              en: `${count(result.neededPerArm)} people who may be written to are needed in each half before it can say; there are ${count(among?.a.of ?? 0)} and ${count(among?.b.of ?? 0)}.`,
              he: `צריך ${count(result.neededPerArm)} אנשים שמותר לכתוב להם בכל מחצית כדי שאפשר יהיה לומר; יש ${count(among?.a.of ?? 0)} ו־${count(among?.b.of ?? 0)}.`,
            })}
          </li>
        )}
        {among && among.a.of > 0 && among.b.of > 0 && (
          <li>{say({ en: `Ran something: ${percent(among.a.share)} with a message, ${percent(among.b.share)} without.`, he: `הריצו משהו: ${percent(among.a.share)} עם הודעה, ${percent(among.b.share)} בלי.` })}</li>
        )}
      </ul>
      {settings.before && <AnswerBefore answer={settings.before} />}
      {/* What was done is another button now, or none: the keyboard goes to what the panel says of it. */}
      {action && <AskFirst words={action.words} ask={action.ask} busy={change.isPending} onYes={() => change.mutate(action.action, { onSuccess: () => verdict.current?.focus() })} />}
      {change.error && <p role="alert" className="text-sm text-destructive">{say(errorWords(change.error))}</p>}
    </Panel>
  )
}

const RUN_WORDS: Readonly<Record<RunRow["status"], Words>> = {
  running: { en: "Running", he: "פועלת" },
  ok: { en: "Went well", he: "הצליחה" },
  partial: { en: "Partly", he: "הצליחה חלקית" },
  failed: { en: "Failed", he: "נכשלה" },
}
/** A run that says it is under way for longer than one takes was cut short, or takes that long: starting another says which. */
const NO_WORD: Words = { en: "No word for over an hour", he: "לא דיווחה מעל שעה" }
const RUN_TONES: Readonly<Record<RunRow["status"], string>> = { running: STATE_TONES.waits, ok: STATE_TONES.holds, partial: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200", failed: STATE_TONES.fails }

const STEP_WORDS: Readonly<Record<string, Words>> = {
  money: { en: "money from the payment provider", he: "כסף מחברת הסליקה" },
  days: { en: "the customers' days", he: "הימים של הלקוחות" },
  numbers: { en: "the numbers", he: "המספרים" },
  checks: { en: "the checks", he: "הבדיקות" },
  recordings: { en: "the recording tool's totals", he: "הסיכומים של כלי ההקלטה" },
  segments: { en: "the mailing tool's segments", he: "הקבוצות בכלי הדיוור" },
  accounts: { en: "the list of accounts in the warehouse", he: "רשימת החשבונות במחסן" },
  warehouse: { en: "the copy to the warehouse", he: "ההעתקה למחסן" },
  forget: { en: "forgetting deleted people", he: "מחיקת אנשים שנמחקו" },
  old: { en: "removing what is too old", he: "מחיקת מה שישן מדי" },
}

const stepWords = (step: string): Words => STEP_WORDS[step] ?? { en: step, he: step }

/** What each part of it needs to be on, said where it is off. */
function SetupLine({ setup }: { readonly setup: NumbersResponse["setup"] }) {
  const { say } = useNumbersLanguage()
  const parts: readonly { readonly words: Words; readonly on: boolean }[] = [
    { words: { en: "warehouse", he: "מחסן" }, on: setup.warehouse.on && setup.warehouse.problems.length === 0 },
    { words: { en: "recording tool", he: "כלי ההקלטה" }, on: setup.recordings.on },
    { words: { en: "mailing tool", he: "כלי הדיוור" }, on: setup.mailing.on },
  ]
  return (
    <p className="text-sm text-muted-foreground">
      {say({ en: "Connected: ", he: "מחובר: " })}
      {parts.map((p) => `${say(p.words)} ${p.on ? say({ en: "(yes)", he: "(כן)" }) : say({ en: "(not yet)", he: "(עוד לא)" })}`).join(" · ")}
      {/* The server's own sentences, which name settings: they read left to right on every screen. */}
      {setup.warehouse.problems.length > 0 && (
        <span dir="ltr" className="block text-destructive">
          {setup.warehouse.problems.join(" ")}
        </span>
      )}
    </p>
  )
}

export function RunsPanel({ runs, setup }: { readonly runs: readonly RunRow[]; readonly setup: NumbersResponse["setup"] }) {
  const { say, lang } = useNumbersLanguage()
  const run = useRunNow()
  const running = isRunning(runs)
  return (
    <Panel
      title={say({ en: "Nightly runs", he: "הרצות ליליות" })}
      hint={
        setup.runsHere
          ? say({ en: "The numbers are counted every night at 02:30 UTC. The times here are Israel's.", he: "המספרים נספרים כל לילה ב־02:30 לפי שעון אוניברסלי. השעות כאן הן שעון ישראל." })
          : say({ en: "The numbers are counted every night in production. Nothing is run from here: the two share one database.", he: "המספרים נספרים כל לילה בסביבה האמיתית. מכאן לא מריצים כלום: לשתיהן מסד נתונים אחד." })
      }
      aside={
        setup.runsHere && (
          <AskFirst words={{ en: "Run now", he: "להריץ עכשיו" }} ask={null} busy={running || run.isPending} busyWords={{ en: "Running…", he: "פועלת…" }} onYes={() => run.mutate()} />
        )
      }
    >
      <SetupLine setup={setup} />
      {run.error && <p role="alert" className="text-sm text-destructive">{say(errorWords(run.error))}</p>}
      {runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say({ en: "There was no run yet.", he: "עוד לא הייתה הרצה." })}</p>
      ) : (
        <ul className="divide-y text-sm">
          {runs.map((r) => {
            const failed = (r.steps ?? []).filter((s) => s.status === "failed")
            const silent = r.status === "running" && !isRunning([r])
            return (
              <li key={r.id} className="space-y-1 py-2">
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${silent ? RUN_TONES.partial : RUN_TONES[r.status]}`}>{say(silent ? NO_WORD : RUN_WORDS[r.status])}</span>
                  <span>{momentWords(r.started_at, lang)}</span>
                  <span className="text-muted-foreground">
                    {r.started_by === "admin" ? say({ en: "started by an admin", he: "הופעלה ידנית" }) : say({ en: "on schedule", he: "לפי לוח הזמנים" })}
                  </span>
                </p>
                {failed.map((s) => (
                  <p key={s.step} className="text-destructive">
                    {say(stepWords(s.step))}: <span dir="ltr">{s.problem ?? NONE}</span>
                  </p>
                ))}
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}
