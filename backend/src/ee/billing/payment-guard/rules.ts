/**
 * What the host itself decides about a purchase, beside the deployment's
 * policy (`policy.ts`), which decides everything about payment attempts.
 *
 * The host's own answers are about a lock already in force, never about why
 * an account is locked: a request to buy from a locked account is refused, an
 * attempt made on a payment page that was open before the lock is kept under
 * it, and an account that may not be blocked is never locked.
 */
import type { PolicyDecision, PolicyOutcome, PolicyStep } from "./policy.js"

export type { RefusedBy } from "./policy.js"

/** A rule of the deployment's policy, by its key. */
export type LockRule = string

export type GuardStep = PolicyStep
export type GuardOutcome = PolicyOutcome | "refused"

export interface GuardDecision {
  readonly steps: readonly GuardStep[]
  readonly outcome: GuardOutcome
  readonly rule: LockRule | null
}

/** The question every path starts at: is the account, or one linked to it, locked? */
export const ACCOUNT_LOCKED = "account_locked"

/** The host's own details of a step (the policy's are its vocabulary's). */
export const NEVER_LOCKED = "never_locked"
export const PAGE_WAS_OPEN = "page_was_open"
/** The policy could not judge the attempt: it is kept with the plain result of the payment. */
export const NOT_JUDGED = "not_judged"

/**
 * What a locked account, or one linked to it, is answered when it asks to
 * buy (HTTP 403). The same words whatever locked it, and nothing about why.
 */
export const PURCHASE_LOCKED_CODE = "purchase_locked"
export const PURCHASE_LOCKED_BODY = {
  error: {
    code: PURCHASE_LOCKED_CODE,
    message: "Purchases are paused on this account for now. Please try again later, or contact support.",
  },
} as const

/** A request to buy: refused while a lock holds, otherwise nothing to say yet. */
export function evaluateRequest(locked: boolean): GuardDecision | null {
  if (!locked) return null
  return { steps: [{ question: ACCOUNT_LOCKED, answer: true }], outcome: "refused", rule: null }
}

/**
 * An attempt of an account that was ALREADY locked: it was made on a payment
 * page opened before the lock, so the policy is not asked again. It went
 * through, or it did not.
 */
export function evaluateHeldAttempt(succeeded: boolean): GuardDecision {
  return { steps: [{ question: ACCOUNT_LOCKED, answer: true, detail: PAGE_WAS_OPEN }], outcome: succeeded ? "paid" : "refused", rule: null }
}

/**
 * A decision to lock, for an account that is never locked (an admin, an
 * operator, the deployment's billing account): the same path with its last
 * answer marked, and the plain result of the payment.
 */
export function withoutLock(decision: PolicyDecision | GuardDecision, succeeded: boolean): GuardDecision {
  if (decision.outcome !== "locked") return decision
  const steps = decision.steps.map((step, i) => (i === decision.steps.length - 1 ? { ...step, detail: NEVER_LOCKED } : step))
  return { steps, outcome: succeeded ? "paid" : "retry", rule: null }
}
