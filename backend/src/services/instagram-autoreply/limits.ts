import { hasCredits } from "../../lib/config.js"

/**
 * What an account may use of auto-replies. On Cloud the plan decides
 * (ee/lib/ig-autoreply-limits.ts, loaded only when credits are on); an
 * edition without credits has no allowance at all.
 */
export interface AutoreplyAllowance {
  readonly monthlyDms: number | null
  readonly accounts: number | null
  readonly rules: number | null
}

export const NO_LIMITS: AutoreplyAllowance = { monthlyDms: null, accounts: null, rules: null }

/** Private replies and direct messages one account may send per hour: kept well inside Meta's limits. */
export const PRIVATE_REPLIES_PER_HOUR = 750

export async function autoreplyAllowance(userId: string): Promise<AutoreplyAllowance> {
  if (!hasCredits()) return NO_LIMITS
  const { autoreplyAllowanceFor } = await import("../../ee/lib/ig-autoreply-limits.js")
  return autoreplyAllowanceFor(userId)
}

/** Start of the current UTC calendar month: the allowance's period. */
export function monthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}
