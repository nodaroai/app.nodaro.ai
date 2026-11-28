import { Link } from "react-router-dom"
import { ArrowRight, Check, ExternalLink, Mail, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Section, SectionState } from "./section"
import { healthBand, milestoneRows, nextStepOf, shortDateTime, type TabId } from "./format"
import type { HealthView, Milestones, OverviewResponse } from "./types"

/** The big buttons under the header. */
export function ActionRow({
  jobsPath,
  recordingsUrl,
  stripeUrl,
  onMessage,
}: {
  readonly jobsPath: string | null
  readonly recordingsUrl: string
  /** The customer in Stripe; null hides the button (no customer, or not Cloud). */
  readonly stripeUrl: string | null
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
    </div>
  )
}

const BAND_COLORS = {
  good: "stroke-green-500",
  "needs attention": "stroke-amber-500",
  "at risk": "stroke-red-500",
} as const

function ScoreRing({ score }: { readonly score: number }) {
  const r = 42
  const c = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, score))
  return (
    <div className="relative h-28 w-28 flex-none" role="img" aria-label={`Health score ${clamped} of 100`}>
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
          className={BAND_COLORS[healthBand(clamped)]}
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
  return (
    <Section id="health" title="Health" tone="amber">
      <SectionState isLoading={overview.isLoading} error={overview.error}>
        {overview.data && <HealthBody health={overview.data.health} jobsPath={overview.data.jobs.adminJobsPath} onMessage={onMessage} onTab={onTab} />}
      </SectionState>
    </Section>
  )
}

const changeText = (n: number): string => (n === 0 ? "no change" : n > 0 ? `up ${n}` : `down ${-n}`)

function HealthBody({
  health,
  jobsPath,
  onMessage,
  onTab,
}: {
  readonly health: HealthView
  readonly jobsPath: string | null
  readonly onMessage: (templateId: string) => void
  readonly onTab: (tab: TabId) => void
}) {
  const step = nextStepOf(health.nextAction.kind)
  const since = health.weekAgo === null || health.change === null ? null : `was ${health.weekAgo.score} a week ago (${changeText(health.change)})`
  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <div className="flex items-center gap-4">
        <ScoreRing score={health.score} />
        <div className="space-y-1">
          <p className="text-xl font-semibold">Health: {healthBand(health.score)}</p>
          <p className="text-sm text-muted-foreground">
            {since ?? "joined less than a week ago"}
          </p>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-4">
        {health.reasons.length === 0 ? (
          <p className="text-sm text-muted-foreground">No rule moved the score from its starting point.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {health.reasons.map((r) => (
              <li key={r.rule + r.text} className="flex gap-3">
                <span
                  className={`w-10 flex-none text-end font-mono font-semibold tabular-nums ${r.points >= 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
                >
                  {r.points > 0 ? `+${r.points}` : r.points}
                </span>
                <span>{r.text}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-muted-foreground">Next best action</span>
          {step.type === "none" ? (
            <span className="text-sm">{health.nextAction.label}</span>
          ) : step.type === "jobs" && jobsPath ? (
            <Button asChild>
              <Link to={jobsPath}>{health.nextAction.label}</Link>
            </Button>
          ) : (
            <Button
              onClick={() => {
                if (step.type === "message") onMessage(step.templateId)
                else if (step.type === "tab") onTab(step.tab)
                else onTab("transactions")
              }}
            >
              {health.nextAction.label}
            </Button>
          )}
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
  const rows = overview.data ? milestoneRows(overview.data.milestones) : []
  const reached = rows.filter((r) => r.reached).length
  return (
    <Section
      id="aha"
      title="Did they get the 'aha'?"
      tone="pink"
      aside={
        overview.data && (
          <span className="rounded-full bg-pink-100 px-3 py-1 text-sm font-medium text-pink-800 dark:bg-pink-900/40 dark:text-pink-200">
            {reached} of {rows.length} reached
          </span>
        )
      }
    >
      <SectionState isLoading={overview.isLoading} error={overview.error}>
        {overview.data && <MilestoneGrid milestones={overview.data.milestones} />}
        <p className="text-xs text-muted-foreground">
          These are the early steps, side by side. Which one is the real "aha" moment will be found from the data.
        </p>
      </SectionState>
    </Section>
  )
}

function MilestoneGrid({ milestones }: { readonly milestones: Milestones }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {milestoneRows(milestones).map((m) => (
        <div
          key={m.key}
          data-testid={`milestone-${m.key}`}
          className={`rounded-lg border p-3 space-y-1 ${m.reached ? "bg-background" : "border-dashed bg-transparent"}`}
        >
          <p className="flex items-center gap-1.5 text-sm font-medium">
            {m.reached && <Check className="h-4 w-4 text-green-600 dark:text-green-400" aria-label="Reached" />}
            {m.label}
          </p>
          <p className="text-xs text-muted-foreground">{m.reached ? shortDateTime(m.at) : "not yet"}</p>
          {m.note && m.reached && <p className="text-xs text-muted-foreground">{m.note}</p>}
        </div>
      ))}
    </div>
  )
}
