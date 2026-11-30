import { dayNumber, dayOf, type CustomerDay } from "../../facts/types.js"

/** A day with nothing on it but what is given. What was run was asked for, unless it is said. */
export function day(on: string, over: Partial<CustomerDay> = {}): CustomerDay {
  return {
    userId: "u1", day: on, asked: over.runs ?? 0, runs: 0, succeeded: 0, failed: 0, images: 0, videos: 0, audio: 0, failedInARow: 0, waitedRuns: 0, waitMs: 0,
    creditsUsed: 0, ownCreditsUsed: 0, costUsd: 0, shares: 0, workflows: 0, fromTemplate: 0, invites: 0, visits: 0, visitSeconds: 0, ...over,
  }
}

/** A day so many days before another. */
export const before = (asOf: string, days: number): string => dayOf(dayNumber(asOf) - days)

/** Results that came out well, so many days before. */
export const good = (asOf: string, days: number, count = 1): CustomerDay => day(before(asOf, days), { runs: count, succeeded: count, images: count })

/** Results nobody asked for: a schedule, a webhook or a bot did, so many days before. */
export const automatic = (asOf: string, days: number, count = 1): CustomerDay => ({ ...good(asOf, days, count), asked: 0 })

/** Results that failed, so many days before. */
export const bad = (asOf: string, days: number, count = 1): CustomerDay => day(before(asOf, days), { runs: count, failed: count, failedInARow: count })
