/**
 * What the host accepts from the purchase policy.
 *
 * The policy is code the host does not build or test, shipped on its own
 * schedule, so its answers are checked before anything is written: a key the
 * database would refuse, a lock that never ends, an account the attempt never
 * touched, or a row of another account are dropped, one by one, with a loud
 * log. A bad part never stops the rest: the buyer's own lock is placed even
 * when one of the `others` is malformed.
 */
import type { AttemptJudgement, PolicyDecision, PolicyLockOrder, PolicyOtherLock, PolicyStep } from "./policy.js"
import type { CheckOnRecord } from "./store.js"

/** A key the policy names things by: what the database accepts for a rule. */
export const POLICY_KEY = /^[a-z][a-z0-9_]{0,63}$/

/** The longest lock the host places, whatever a policy says: a month. */
export const MAX_LOCK_HOURS = 24 * 30
/** The widest span the host gathers around an attempt. */
export const MAX_LOOK_BACK_HOURS = 24 * 30
/** The most steps one decision is recorded with. */
const MAX_STEPS = 20

const OUTCOMES = new Set(["locked", "paid", "retry"])

/** The policy failed to answer (threw, or answered nothing usable): the attempt is recorded unjudged. */
export class PolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PolicyError"
  }
}

const isThenable = (value: unknown): boolean => typeof (value as { then?: unknown } | null)?.then === "function"

/** Calls the policy, turning a throw or a promise into a PolicyError. */
export function askPolicy<T>(what: string, ask: () => T): T {
  let answer: T
  try {
    answer = ask()
  } catch (err) {
    throw new PolicyError(`${what} threw: ${(err as Error)?.message ?? String(err)}`)
  }
  if (isThenable(answer)) throw new PolicyError(`${what} answered a promise; the policy must answer at once`)
  return answer
}

function cleanStep(value: unknown): PolicyStep | null {
  if (!value || typeof value !== "object") return null
  const step = value as Partial<PolicyStep>
  if (typeof step.question !== "string" || !POLICY_KEY.test(step.question) || typeof step.answer !== "boolean") return null
  if (step.detail !== undefined && (typeof step.detail !== "string" || !POLICY_KEY.test(step.detail))) return null
  return step.detail === undefined ? { question: step.question, answer: step.answer } : { question: step.question, answer: step.answer, detail: step.detail }
}

/** A decision as the database stores it, or null when the policy's is not one. */
export function cleanDecision(value: unknown): PolicyDecision | null {
  if (!value || typeof value !== "object") return null
  const decision = value as Partial<PolicyDecision>
  if (typeof decision.outcome !== "string" || !OUTCOMES.has(decision.outcome)) return null
  if (decision.rule !== null && (typeof decision.rule !== "string" || !POLICY_KEY.test(decision.rule))) return null
  if (decision.outcome === "locked" && decision.rule === null) return null
  if (!Array.isArray(decision.steps) || decision.steps.length === 0 || decision.steps.length > MAX_STEPS) return null
  const steps = decision.steps.map(cleanStep)
  if (steps.some((s) => s === null)) return null
  return { steps: steps as PolicyStep[], outcome: decision.outcome as PolicyDecision["outcome"], rule: decision.rule ?? null }
}

function cleanOrder(value: unknown): PolicyLockOrder | null {
  if (!value || typeof value !== "object") return null
  const order = value as Partial<PolicyLockOrder>
  if (typeof order.rule !== "string" || !POLICY_KEY.test(order.rule)) return null
  if (typeof order.hours !== "number" || !Number.isFinite(order.hours) || order.hours <= 0 || order.hours > MAX_LOCK_HOURS) return null
  if (typeof order.freezeSpending !== "boolean") return null
  return { rule: order.rule, hours: order.hours, freezeSpending: order.freezeSpending }
}

const drop = (what: string): null => {
  console.error(`[purchase-policy] dropped part of the policy's answer: ${what}`)
  return null
}

/**
 * One of the `others`, kept only when it names an account the attempt's card
 * was used by, each of its checks is one of that account's attempts on the
 * card that no lock holds yet, and its moment lies inside the span gathered.
 */
function cleanOther(value: unknown, buyerId: string, cardRecords: readonly CheckOnRecord[], span: { from: number; to: number }): PolicyOtherLock | null {
  if (!value || typeof value !== "object") return drop("an `others` entry that is not an object")
  const other = value as Partial<PolicyOtherLock>
  const order = cleanOrder(other)
  if (!order) return drop("an `others` entry with an unusable rule, hours or freeze")
  if (typeof other.userId !== "string" || other.userId === buyerId) return drop("an `others` entry naming the buyer or no account")
  const theirs = new Map(cardRecords.filter((r) => r.userId === other.userId && r.lockId === null).map((r) => [r.id, r]))
  if (theirs.size === 0) return drop("an `others` entry naming an account the card was not used by")
  const at = typeof other.at === "string" ? Date.parse(other.at) : Number.NaN
  if (!Number.isFinite(at) || at < span.from || at > span.to) return drop("an `others` entry whose moment is outside the span gathered")
  if (!Array.isArray(other.checks) || other.checks.length === 0) return drop("an `others` entry with no checks")
  const checks: Array<{ id: string; decision: PolicyDecision }> = []
  for (const check of other.checks) {
    const decision = cleanDecision(check?.decision)
    if (typeof check?.id !== "string" || !theirs.has(check.id) || !decision) return drop("an `others` check that is not that account's open attempt on the card, or has no usable decision")
    checks.push({ id: check.id, decision })
  }
  let freezeIfPaidSince: string | null = null
  if (other.freezeIfPaidSince !== undefined && other.freezeIfPaidSince !== null) {
    const since = typeof other.freezeIfPaidSince === "string" ? Date.parse(other.freezeIfPaidSince) : Number.NaN
    if (!Number.isFinite(since)) return drop("an `others` entry with an unusable freezeIfPaidSince")
    freezeIfPaidSince = new Date(since).toISOString()
  }
  return { ...order, userId: other.userId, at: new Date(at).toISOString(), checks, freezeIfPaidSince }
}

/**
 * The judgement the host acts on. Throws a PolicyError when the decision about
 * the attempt itself is unusable (the attempt is then recorded unjudged);
 * a bad lock order for it, or a bad `others` entry, is dropped on its own.
 */
export function cleanJudgement(
  value: unknown,
  buyerId: string,
  cardRecords: readonly CheckOnRecord[],
  span: { readonly from: number; readonly to: number },
): AttemptJudgement {
  if (!value || typeof value !== "object") throw new PolicyError("judgeAttempt answered no judgement")
  const judgement = value as Partial<AttemptJudgement>
  const decision = cleanDecision(judgement.decision)
  if (!decision) throw new PolicyError("judgeAttempt answered an unusable decision")
  let lock: PolicyLockOrder | null = null
  if (decision.outcome === "locked") {
    lock = cleanOrder(judgement.lock)
    if (!lock) throw new PolicyError("judgeAttempt decided to lock with no usable lock order")
    if (lock.rule !== decision.rule) lock = { ...lock, rule: decision.rule as string }
  }
  const others = Array.isArray(judgement.others) ? judgement.others.map((o) => cleanOther(o, buyerId, cardRecords, span)).filter((o): o is PolicyOtherLock => o !== null) : []
  return { decision, lock, others }
}
