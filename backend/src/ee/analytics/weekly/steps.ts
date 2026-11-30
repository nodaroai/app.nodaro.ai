import { dayNumber, type CustomerDay } from "../facts/types.js"

/**
 * How far an account got, of the early steps its page shows (journey/
 * milestones.ts: made something, a first video, shared, came back another day,
 * used the free credits, saved a workflow, ten results in a week, invited
 * somebody). Worked out from its days, so a whole list can be told at once. Pure.
 */

export const STEPS = 8

export interface StepsInput {
  readonly signedUpOn: string
  readonly days: readonly CustomerDay[]
  /** The credits it was given when it signed up; null when that is not known. */
  readonly freeCredits: number | null
}

const total = (days: readonly CustomerDay[], of: (d: CustomerDay) => number): number => days.reduce((sum, d) => sum + of(d), 0)

const RESULTS_IN_A_WEEK = 10
const WEEK = 7

function tenInAWeek(days: readonly CustomerDay[]): boolean {
  return days.some((from) => {
    const start = dayNumber(from.day)
    return total(days.filter((d) => dayNumber(d.day) >= start && dayNumber(d.day) < start + WEEK), (d) => d.succeeded) >= RESULTS_IN_A_WEEK
  })
}

/** How many of the eight steps it reached. */
export function stepsReached({ signedUpOn, days, freeCredits }: StepsInput): number {
  const reached = [
    total(days, (d) => d.succeeded) > 0,
    total(days, (d) => d.videos) > 0,
    total(days, (d) => d.shares) > 0,
    days.some((d) => d.visits > 0 && d.day > signedUpOn),
    freeCredits !== null && freeCredits > 0 && total(days, (d) => d.creditsUsed) >= freeCredits,
    total(days, (d) => d.workflows) > 0,
    tenInAWeek(days),
    total(days, (d) => d.invites) > 0,
  ]
  return reached.filter(Boolean).length
}
