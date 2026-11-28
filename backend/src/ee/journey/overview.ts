import type { ConsentRow, JobCounts } from "./overview-reads.js"
import type { Health } from "./health.js"
import type { Milestones } from "./milestones.js"

/**
 * The top of the admin's per-user dashboard in one answer: the marketing-email
 * consent, the jobs summary with the admin Jobs page link, the milestones, and
 * the health score now and a week ago. Pure: shaping only.
 */

export interface ConsentView {
  /** `pending`, `granted`, `declined`, `withdrawn` or `stopped`; `never-asked` without a row. */
  readonly status: string
  readonly grantedAt: string | null
  readonly declinedAt: string | null
  readonly withdrawnAt: string | null
  readonly stoppedAt: string | null
  readonly timesShown: number
  readonly lastShownAt: string | null
  readonly consentVersion: number | null
  readonly sourceApp: string | null
  /** The answer has not reached the mailing list yet. */
  readonly syncPending: boolean
}

export function consentView(row: ConsentRow | null): ConsentView {
  return {
    status: row?.status ?? "never-asked",
    grantedAt: row?.granted_at ?? null,
    declinedAt: row?.declined_at ?? null,
    withdrawnAt: row?.withdrawn_at ?? null,
    stoppedAt: row?.stopped_at ?? null,
    timesShown: row?.times_shown ?? 0,
    lastShownAt: row?.last_shown_at ?? null,
    consentVersion: row?.consent_version ?? null,
    sourceApp: row?.source_app ?? null,
    syncPending: row?.loops_dirty === true,
  }
}

/** The admin Jobs page filtered to this person: its user filter is the address (jobs-filters.ts). */
export function adminJobsPath(email: string | null): string | null {
  return email ? `/admin/jobs?user=${encodeURIComponent(email.trim().toLowerCase())}` : null
}

export interface OverviewInput {
  readonly email: string | null
  readonly consent: ConsentRow | null
  readonly allTime: JobCounts
  readonly last30Days: JobCounts
  readonly milestones: Milestones
  readonly health: Health
  /** `null` for an account that did not exist a week ago. */
  readonly healthWeekAgo: Health | null
}

export function buildOverview(input: OverviewInput) {
  return {
    consent: consentView(input.consent),
    jobs: {
      allTime: input.allTime,
      last30Days: input.last30Days,
      adminJobsPath: adminJobsPath(input.email),
    },
    milestones: input.milestones,
    health: {
      ...input.health,
      weekAgo: input.healthWeekAgo ? { score: input.healthWeekAgo.score } : null,
      change: input.healthWeekAgo ? input.health.score - input.healthWeekAgo.score : null,
    },
  }
}

export type OverviewView = ReturnType<typeof buildOverview>
