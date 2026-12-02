import { describe, expect, it } from "vitest"
import {
  ACCOUNT_LOCKED,
  NEVER_LOCKED,
  PAGE_WAS_OPEN,
  PURCHASE_LOCKED_BODY,
  PURCHASE_LOCKED_CODE,
  evaluateHeldAttempt,
  evaluateRequest,
  withoutLock,
} from "../rules.js"
import type { PolicyDecision } from "../policy.js"

/** A decision as some policy might hand one back: two questions, the last one locking. */
const locking: PolicyDecision = {
  steps: [
    { question: "test_first", answer: false },
    { question: "test_second", answer: true, detail: "test_detail" },
  ],
  outcome: "locked",
  rule: "test_rule",
}

describe("a request to buy", () => {
  it("is refused while the account, or a linked one, is locked, and names no rule", () => {
    expect(evaluateRequest(true)).toEqual({ steps: [{ question: ACCOUNT_LOCKED, answer: true }], outcome: "refused", rule: null })
  })

  it("goes on to the payment page otherwise, and says nothing yet", () => {
    expect(evaluateRequest(false)).toBeNull()
  })
})

describe("an attempt of an account already locked", () => {
  it("is not judged again: it was made on a page open before the lock, and went through or did not", () => {
    expect(evaluateHeldAttempt(false)).toEqual({ steps: [{ question: ACCOUNT_LOCKED, answer: true, detail: PAGE_WAS_OPEN }], outcome: "refused", rule: null })
    expect(evaluateHeldAttempt(true)).toEqual({ steps: [{ question: ACCOUNT_LOCKED, answer: true, detail: PAGE_WAS_OPEN }], outcome: "paid", rule: null })
  })
})

describe("a decision to lock, for an account that is never locked", () => {
  it("keeps the path, marks its last answer, and reads as the payment's plain result", () => {
    const failed = withoutLock(locking, false)
    expect(failed).toEqual({
      steps: [
        { question: "test_first", answer: false },
        { question: "test_second", answer: true, detail: NEVER_LOCKED },
      ],
      outcome: "retry",
      rule: null,
    })
    expect(withoutLock(locking, true)).toMatchObject({ outcome: "paid", rule: null })
  })

  it("leaves the decision it was given as it was", () => {
    const before = JSON.stringify(locking)
    withoutLock(locking, false)
    expect(JSON.stringify(locking)).toBe(before)
  })

  it("changes nothing of a decision that does not lock", () => {
    const paid: PolicyDecision = { steps: [{ question: "test_first", answer: false }], outcome: "paid", rule: null }
    expect(withoutLock(paid, true)).toBe(paid)
    const retry: PolicyDecision = { steps: [], outcome: "retry", rule: null }
    expect(withoutLock(retry, false)).toBe(retry)
  })
})

describe("the answer a locked account gets", () => {
  it("is one coded sentence", () => {
    expect(PURCHASE_LOCKED_CODE).toBe("purchase_locked")
    expect(PURCHASE_LOCKED_BODY).toEqual({ error: { code: PURCHASE_LOCKED_CODE, message: expect.stringMatching(/^Purchases are paused/) } })
  })

  it("says nothing of why: no card, processor, bank, device or network", () => {
    expect(JSON.stringify(PURCHASE_LOCKED_BODY)).not.toMatch(/card|stripe|bank|declin|fraud|risk|device|network|browser|signal|rule/i)
  })
})
