import { MEDIA_KINDS, mediaKindFor, type MediaKind } from "../../lib/job-media-kind.js"

/**
 * One account's visits, as the admin's per-user dashboard lists them: when each
 * started and ended, how long it lasted, where it came from, and what the
 * person made during it. Pure: the rows come in, the view goes out.
 *
 * A visit ends at its `last_seen_at`, which the shared header's heartbeat moves
 * forward to the person's last interaction; a visit with no heartbeat yet ends
 * when it started. A job belongs to a visit when it was created between the
 * visit's start and five minutes after its end (a run started at the last
 * click lands a moment later). Visits on two devices can overlap: a job then
 * belongs to the one that started last, so no job is counted twice.
 */

export const VISIT_TAIL_MS = 5 * 60_000

export interface VisitSessionRow {
  readonly id: string
  readonly started_at: string
  readonly last_seen_at: string | null
  readonly channel: string | null
  readonly source: string | null
  readonly site: string | null
  readonly landing_path: string | null
  readonly pageview_count: number | null
}

export interface VisitJobRow {
  readonly id: string
  readonly job_type: string | null
  readonly created_at: string
  /** A step of another job: its cost and credits count, it is not a result of its own. */
  readonly parent_job_id?: string | null
}

export type MadeByKind = Readonly<Record<MediaKind, number>>

export interface VisitView {
  readonly id: string
  readonly startedAt: string
  readonly endedAt: string
  readonly durationSeconds: number
  readonly channel: string | null
  readonly source: string | null
  readonly site: string | null
  readonly landingPath: string | null
  readonly pageCount: number
  /** Jobs started during the visit (steps of another job excluded), by medium. */
  readonly made: MadeByKind
  /** What those jobs (and their steps) cost the person, in credits. */
  readonly creditsSpent: number
}

export interface VisitsSummary {
  readonly visits: number
  readonly totalSeconds: number
  readonly averageSeconds: number
  /** Every job of the period, during a visit or not (an API or MCP run has no visit). */
  readonly made: MadeByKind
  /** The jobs of the period started outside any listed visit. */
  readonly madeOutsideVisits: number
  readonly creditsSpent: number
}

export interface VisitsView {
  readonly unavailable: boolean
  /** ISO-8601 start of the period; `null` for all time. */
  readonly from: string | null
  readonly visits: readonly VisitView[]
  readonly summary: VisitsSummary
  /** More visits or jobs existed than were read. */
  readonly truncated: boolean
}

const ms = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(t) ? t : Number.NaN
}

export function emptyMade(): Record<MediaKind, number> {
  return Object.fromEntries(MEDIA_KINDS.map((k) => [k, 0])) as Record<MediaKind, number>
}

/** The visit's end: its last heartbeat, never before its start. */
export function visitEndMs(row: Pick<VisitSessionRow, "started_at" | "last_seen_at">): number {
  const start = ms(row.started_at)
  const seen = ms(row.last_seen_at)
  return Number.isFinite(seen) && seen > start ? seen : start
}

/** Whether a moment falls in the visit's window: [start, end + tail]. */
export function inVisitWindow(row: Pick<VisitSessionRow, "started_at" | "last_seen_at">, atMs: number): boolean {
  const start = ms(row.started_at)
  return Number.isFinite(start) && atMs >= start && atMs <= visitEndMs(row) + VISIT_TAIL_MS
}

/**
 * Each job's visit id (or `null` when it ran outside every visit): of the
 * visits whose window holds it, the one that started last.
 */
export function assignJobsToVisits(
  visits: readonly Pick<VisitSessionRow, "id" | "started_at" | "last_seen_at">[],
  jobs: readonly Pick<VisitJobRow, "id" | "created_at">[],
): ReadonlyMap<string, string | null> {
  const newestFirst = [...visits].sort((a, b) => ms(b.started_at) - ms(a.started_at))
  return new Map(
    jobs.map((job) => {
      const at = ms(job.created_at)
      const visit = Number.isFinite(at) ? newestFirst.find((v) => inVisitWindow(v, at)) : undefined
      return [job.id, visit?.id ?? null] as const
    }),
  )
}

export interface VisitsInput {
  readonly from: string | null
  readonly sessions: readonly VisitSessionRow[]
  readonly jobs: readonly VisitJobRow[]
  /** Credits each job cost the person (lib/usage-amount.ts, summed over its logs). */
  readonly chargeByJob: ReadonlyMap<string, number>
  readonly truncated: boolean
}

const isResult = (job: VisitJobRow): boolean => !job.parent_job_id

export function buildVisitsView(input: VisitsInput): VisitsView {
  const sessions = [...input.sessions].sort((a, b) => ms(b.started_at) - ms(a.started_at))
  const visitOf = assignJobsToVisits(sessions, input.jobs)
  const madeOf = new Map(sessions.map((s) => [s.id, emptyMade()]))
  const creditsOf = new Map(sessions.map((s) => [s.id, 0]))
  const total = emptyMade()
  let outside = 0
  let creditsSpent = 0
  for (const job of input.jobs) {
    const charge = input.chargeByJob.get(job.id) ?? 0
    creditsSpent += charge
    const visitId = visitOf.get(job.id) ?? null
    if (visitId) creditsOf.set(visitId, (creditsOf.get(visitId) ?? 0) + charge)
    if (!isResult(job)) continue
    const kind = mediaKindFor(job.job_type)
    total[kind] += 1
    if (visitId) {
      const made = madeOf.get(visitId)
      if (made) made[kind] += 1
    } else outside += 1
  }
  const visits = sessions.map((s): VisitView => {
    const end = visitEndMs(s)
    return {
      id: s.id,
      startedAt: s.started_at,
      endedAt: new Date(end).toISOString(),
      durationSeconds: Math.max(0, Math.round((end - ms(s.started_at)) / 1000)),
      channel: s.channel ?? null,
      source: s.source ?? null,
      site: s.site ?? null,
      landingPath: s.landing_path ?? null,
      pageCount: s.pageview_count ?? 0,
      made: madeOf.get(s.id) ?? emptyMade(),
      creditsSpent: creditsOf.get(s.id) ?? 0,
    }
  })
  const totalSeconds = visits.reduce((sum, v) => sum + v.durationSeconds, 0)
  return {
    unavailable: false,
    from: input.from,
    visits,
    summary: {
      visits: visits.length,
      totalSeconds,
      averageSeconds: visits.length > 0 ? Math.round(totalSeconds / visits.length) : 0,
      made: total,
      madeOutsideVisits: outside,
      creditsSpent,
    },
    truncated: input.truncated,
  }
}

export const VISIT_PERIODS = ["2", "3", "7", "30", "all"] as const
export type VisitPeriod = (typeof VISIT_PERIODS)[number]

/** The period's start; `null` for all time. */
export function periodStart(days: VisitPeriod, now: number): string | null {
  return days === "all" ? null : new Date(now - Number(days) * 86_400_000).toISOString()
}
