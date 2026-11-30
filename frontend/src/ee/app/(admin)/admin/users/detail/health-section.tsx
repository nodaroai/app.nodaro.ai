import { useState } from "react"
import { Link } from "react-router-dom"
import { ArrowRight, Check, Download, ExternalLink, Loader2, Mail, Video } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { downloadPersonExport, numbersOn } from "@/ee/components/admin/numbers/api"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import { momentWords } from "@/ee/components/admin/numbers/format"
import { LanguageToggle, useNumbersLanguage, type Lang, type Words } from "@/ee/components/admin/numbers/language"
import { Section, SectionState } from "./section"
import { bandOf, milestoneRows, nextStepOf, shortDateTime, type HealthBand, type TabId } from "./format"
import { AhaMark, AhaNote, ComparisonGroup, FailedRunLinks, MessageGroupChip, milestoneOfAha, RiskChip, runningExperiment, ScoreLine } from "./numbers-health"
import type { AhaView, ExperimentView, HealthView, Milestones, OverviewResponse } from "./types"

/** The big buttons under the header. */
export function ActionRow({
  jobsPath,
  recordingsUrl,
  stripeUrl,
  exportUserId,
  onMessage,
}: {
  readonly jobsPath: string | null
  readonly recordingsUrl: string
  /** The customer in Stripe; null hides the button (no customer, or not Cloud). */
  readonly stripeUrl: string | null
  /** Whose data the export button saves; null hides it (not Cloud). */
  readonly exportUserId?: string | null
  readonly onMessage: () => void
}) {
  return (
    <div role="group" aria-label="Actions" className="flex flex-wrap gap-3">
      <Button size="lg" className="bg-blue-600 text-white hover:bg-blue-700" onClick={onMessage}>
        <Mail className="h-4 w-4 me-2" />
        Message this user
      </Button>
      {jobsPath && (
        <Button size="lg" variant="outline" asChild>
          <Link to={jobsPath}>
            See all their jobs
            <ArrowRight className="h-4 w-4 ms-2" />
          </Link>
        </Button>
      )}
      <Button size="lg" variant="outline" asChild>
        <a href={recordingsUrl} target="_blank" rel="noopener noreferrer">
          <Video className="h-4 w-4 me-2" />
          Watch their recordings
          <ExternalLink className="h-3.5 w-3.5 ms-2" />
        </a>
      </Button>
      {stripeUrl && (
        <Button size="lg" variant="outline" asChild>
          <a href={stripeUrl} target="_blank" rel="noopener noreferrer">
            Open in Stripe
            <ExternalLink className="h-3.5 w-3.5 ms-2" />
          </a>
        </Button>
      )}
      {exportUserId && <ExportButton userId={exportUserId} />}
    </div>
  )
}

/** Everything the customer numbers know of this person, as a file, for when they ask for it. */
function ExportButton({ userId }: { readonly userId: string }) {
  const { say } = useNumbersLanguage()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      await downloadPersonExport(userId)
    } catch (err) {
      toast.error(say(err instanceof Error ? errorWords(err) : { en: "The data could not be exported", he: "לא ניתן לייצא את הנתונים" }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button size="lg" variant="outline" disabled={busy} onClick={() => void run()}>
      {busy ? <Loader2 className="h-4 w-4 me-2 animate-spin" /> : <Download className="h-4 w-4 me-2" />}
      {say({ en: "Export their data", he: "ייצוא הנתונים שלהם" })}
    </Button>
  )
}

const BAND_COLORS = {
  good: "stroke-green-500",
  "needs attention": "stroke-amber-500",
  "at risk": "stroke-red-500",
} as const

function ScoreRing({ score, band, lang }: { readonly score: number; readonly band: HealthBand; readonly lang: Lang }) {
  const r = 42
  const c = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, score))
  return (
    <div className="relative h-28 w-28 flex-none" role="img" aria-label={lang === "he" ? `ציון בריאות ${clamped} מתוך 100` : `Health score ${clamped} of 100`}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="10" className="stroke-muted" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${(clamped / 100) * c} ${c}`}
          className={BAND_COLORS[band]}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-3xl font-bold tabular-nums">{clamped}</span>
    </div>
  )
}

export function HealthSection({
  overview,
  onMessage,
  onTab,
}: {
  readonly overview: { readonly data: OverviewResponse | undefined; readonly isLoading: boolean; readonly error: Error | null }
  readonly onMessage: (templateId: string) => void
  readonly onTab: (tab: TabId) => void
}) {
  const { say, dir, lang } = useNumbersLanguage()
  // The customer numbers' are read in both languages; the dashboard's own rules are in English. Until it answers: whether there are numbers here.
  const numbers = overview.data === undefined ? numbersOn() : overview.data.health.stage !== undefined
  const shown: Lang = numbers ? lang : "en"
  return (
    <Section
      id="health"
      title={numbers ? say({ en: "Health", he: "בריאות" }) : "Health"}
      tone="amber"
      dir={numbers ? dir : undefined}
      lang={numbers ? lang : undefined}
      aside={numbers ? <LanguageToggle /> : undefined}
    >
      <SectionState isLoading={overview.isLoading} error={overview.error} ready={overview.data !== undefined} lang={shown}>
        {overview.data && (
          <HealthBody
            health={overview.data.health}
            experiment={runningExperiment(overview.data.experiments)}
            mayWrite={overview.data.consent.status === "granted"}
            jobsPath={overview.data.jobs.adminJobsPath}
            onMessage={onMessage}
            onTab={onTab}
          />
        )}
      </SectionState>
    </Section>
  )
}

/** What is owed to a customer, or nothing: never held back from half of them (backend models/next-action.ts). */
const OWED: ReadonlySet<string> = new Set(["fix-payment", "save-cancel", "review-failures", "none"])

/** Reasons that point at runs that failed. */
const ABOUT_FAILURES: ReadonlySet<string> = new Set(["failures", "results", "never"])

/** The band's words; English where the customer numbers are not here, as the rest of the page. */
const BAND_WORDS: Readonly<Record<HealthBand, { readonly en: string; readonly he: string }>> = {
  good: { en: "Health: good", he: "בריאות: טובה" },
  "needs attention": { en: "Health: needs attention", he: "בריאות: דורשת תשומת לב" },
  "at risk": { en: "Health: at risk", he: "בריאות: בסיכון" },
}

function changeWords(change: number): { readonly en: string; readonly he: string } {
  if (change === 0) return { en: "no change", he: "בלי שינוי" }
  return change > 0 ? { en: `up ${change}`, he: `עלייה של ${change}` } : { en: `down ${-change}`, he: `ירידה של ${-change}` }
}

type Say = (words: { readonly en: string; readonly he: string }) => string

function Reasons({ health, lang, say }: { readonly health: HealthView; readonly lang: Lang; readonly say: Say }) {
  const firstAboutFailures = health.reasons.find((r) => r.points < 0 && ABOUT_FAILURES.has(r.rule))?.rule
  if (health.reasons.length === 0) {
    return <p className="text-sm text-muted-foreground">{say({ en: "No rule moved the score from its starting point.", he: "שום כלל לא הזיז את הציון מנקודת ההתחלה." })}</p>
  }
  return (
    <ul className="space-y-1.5 text-sm">
      {health.reasons.map((r) => (
        <li key={r.rule + r.text} className="flex gap-3">
          <span
            dir="ltr"
            className={`w-10 flex-none text-end font-mono font-semibold tabular-nums ${r.points >= 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
          >
            {r.points > 0 ? `+${r.points}` : r.points}
          </span>
          <span className="space-y-1">
            <span className="block">{lang === "he" ? (r.textHe ?? r.text) : r.text}</span>
            {r.rule === firstAboutFailures && <FailedRunLinks runs={health.failedRuns ?? []} />}
          </span>
        </li>
      ))}
    </ul>
  )
}

interface NextActionProps {
  readonly health: HealthView
  /** The experiment the account is in now. */
  readonly experiment: ExperimentView | null
  /** Said yes to marketing emails: a tip or an offer may be written to them. */
  readonly mayWrite: boolean
  readonly jobsPath: string | null
  readonly onMessage: (templateId: string) => void
  readonly onTab: (tab: TabId) => void
}

/** What to do for the account now; what may not be written to it, and why. */
function NextAction({ health, experiment, mayWrite, jobsPath, onMessage, onTab, lang, say }: NextActionProps & { readonly lang: Lang; readonly say: Say }) {
  const { kind, labelHe, label: labelEn } = health.nextAction
  const label = lang === "he" ? (labelHe ?? labelEn) : labelEn
  const step = nextStepOf(kind)
  // Half of an experiment gets no tip and no offer; what is owed to a customer is never part of one.
  if (experiment?.arm === "control" && !OWED.has(kind)) return <ComparisonGroup experiment={experiment} />
  // A tip or an offer is marketing: it is written only to somebody who said yes to it.
  if (health.stage !== undefined && step.type === "message" && !OWED.has(kind) && !mayWrite) {
    return (
      <span className="space-y-0.5 text-sm">
        <span className="block">{label}</span>
        <span className="block text-muted-foreground">
          {say({ en: "They did not agree to marketing emails, so this is not written to them.", he: "אין הסכמה לדיוור בחשבון הזה, ולכן לא כותבים על כך." })}
        </span>
      </span>
    )
  }
  if (step.type === "none") return <span className="text-sm">{label}</span>
  if (step.type === "jobs" && jobsPath) {
    return (
      <Button asChild>
        <Link to={jobsPath}>{label}</Link>
      </Button>
    )
  }
  return (
    <Button
      onClick={() => {
        if (step.type === "message") onMessage(step.templateId)
        else if (step.type === "tab") onTab(step.tab)
        else onTab("transactions")
      }}
    >
      {label}
    </Button>
  )
}

function HealthBody(props: NextActionProps) {
  const { health, experiment } = props
  const language = useNumbersLanguage()
  // The dashboard's own rules are in English alone; the customer numbers' are in both.
  const numbers = health.stage !== undefined
  const lang = numbers ? language.lang : "en"
  const say: Say = (words) => words[lang]
  const band = bandOf(health)
  const since =
    health.weekAgo === null || health.change === null
      ? { en: "no score of a week ago to compare with", he: "אין ציון מלפני שבוע להשוות אליו" }
      : { en: `was ${health.weekAgo.score} a week ago (${changeWords(health.change).en})`, he: `היה ${health.weekAgo.score} לפני שבוע (${changeWords(health.change).he})` }
  return (
    <div dir={numbers ? language.dir : undefined} lang={lang} className="flex flex-col gap-6 md:flex-row md:items-start">
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <ScoreRing score={health.score} band={band} lang={lang} />
          <div className="space-y-1">
            <p className="text-xl font-semibold">{say(BAND_WORDS[band])}</p>
            <p className="text-sm text-muted-foreground">{say(since)}</p>
            <RiskChip health={health} />
          </div>
        </div>
        <ScoreLine days={health.days} />
      </div>
      <div className="min-w-0 flex-1 space-y-4">
        <Reasons health={health} lang={lang} say={say} />
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-muted-foreground">{say({ en: "Next best action", he: "הצעד הבא הכי טוב" })}</span>
          <NextAction {...props} lang={lang} say={say} />
          {experiment?.arm === "message" && <MessageGroupChip />}
        </div>
      </div>
    </div>
  )
}

export function MilestonesSection({
  overview,
}: {
  readonly overview: { readonly data: OverviewResponse | undefined; readonly isLoading: boolean; readonly error: Error | null }
}) {
  const language = useNumbersLanguage()
  const numbers = overview.data === undefined ? numbersOn() : overview.data.aha !== undefined
  const lang = numbers ? language.lang : "en"
  const say = (words: Words) => words[lang]
  const rows = overview.data ? milestoneRows(overview.data.milestones) : []
  const reached = rows.filter((r) => r.reached).length
  return (
    <Section
      id="aha"
      title={say({ en: "Did they get the 'aha'?", he: "האם היה רגע ה\"וואו\"?" })}
      tone="pink"
      dir={numbers ? language.dir : undefined}
      lang={numbers ? lang : undefined}
      aside={
        overview.data && (
          <span className="rounded-full bg-pink-100 px-3 py-1 text-sm font-medium text-pink-800 dark:bg-pink-900/40 dark:text-pink-200">
            {say({ en: `${reached} of ${rows.length} reached`, he: `${reached} מתוך ${rows.length}` })}
          </span>
        )
      }
    >
      <SectionState isLoading={overview.isLoading} error={overview.error} ready={overview.data !== undefined} lang={lang}>
        {overview.data && <MilestoneGrid milestones={overview.data.milestones} aha={overview.data.aha} lang={lang} />}
        {overview.data?.aha?.step ? (
          <AhaNote aha={overview.data.aha} />
        ) : (
          <p className="text-xs text-muted-foreground">
            {say({ en: "These are the early steps, side by side. Which one is the real \"aha\" moment will be found from the data.", he: "אלה הצעדים הראשונים, זה לצד זה. מי מהם הוא רגע ה\"וואו\" האמיתי יתברר מהנתונים." })}
          </p>
        )}
      </SectionState>
    </Section>
  )
}

function MilestoneGrid({ milestones, aha, lang }: { readonly milestones: Milestones; readonly aha?: AhaView; readonly lang: Lang }) {
  const marked = milestoneOfAha(aha)
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {milestoneRows(milestones).map((m) => (
        <div
          key={m.key}
          data-testid={`milestone-${m.key}`}
          className={`rounded-lg border p-3 space-y-1 ${m.reached ? "bg-background" : "border-dashed bg-transparent"}`}
        >
          <p className="flex items-center gap-1.5 text-sm font-medium">
            {m.reached && <Check className="h-4 w-4 text-green-600 dark:text-green-400" aria-label={lang === "he" ? "הושג" : "Reached"} />}
            {m.label[lang]}
          </p>
          {/* Where the customer numbers are, a moment is told in one time for everybody; elsewhere, in the browser's. */}
          <p className="text-xs text-muted-foreground">{!m.reached ? (lang === "he" ? "עוד לא" : "not yet") : aha ? momentWords(m.at, lang) : shortDateTime(m.at)}</p>
          {m.note && m.reached && <p className="text-xs text-muted-foreground">{m.note[lang]}</p>}
          {aha && m.key === marked && <AhaMark aha={aha} />}
        </div>
      ))}
    </div>
  )
}
