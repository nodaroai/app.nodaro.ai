import type { SendOutcome } from "./graph.js"
import { autoreplyAllowance, PRIVATE_REPLIES_PER_HOUR } from "./limits.js"
import { dmsSentThisMonth, privateRepliesLastHour, type AutoreplyConnection } from "./store.js"

/**
 * What both engines (Instagram, and the linked Facebook Page) hold every reply
 * to before it goes out. Instagram and Messenger set the same windows: a
 * private reply within 7 days of the comment, a message within 24 hours of
 * the person's own last message.
 */

export type EventOutcome = "processed" | "ignored"

export const DAY_MS = 24 * 3_600_000
export const PRIVATE_REPLY_WINDOW_MS = 7 * DAY_MS

/**
 * Allowance and hourly cap: the reason a reply may not go out now, or null.
 * Counted per connected Instagram account, its linked Page's replies included.
 */
export async function capReason(connection: Pick<AutoreplyConnection, "id" | "user_id">, now: Date): Promise<string | null> {
  const allowance = await autoreplyAllowance(connection.user_id)
  if (allowance.monthlyDms !== null && (await dmsSentThisMonth(connection.user_id, now)) >= allowance.monthlyDms) {
    return "monthly_allowance"
  }
  if ((await privateRepliesLastHour(connection.id, now)) >= PRIVATE_REPLIES_PER_HOUR) return "hourly_cap"
  return null
}

export const statusOf = (outcome: SendOutcome) => (outcome.ok ? "sent" : "failed") as "sent" | "failed"
