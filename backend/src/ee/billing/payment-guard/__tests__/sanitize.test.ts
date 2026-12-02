import { beforeEach, describe, expect, it, vi } from "vitest"
import { MAX_LOCK_HOURS, PolicyError, askPolicy, cleanDecision, cleanJudgement } from "../sanitize.js"
import type { CheckOnRecord } from "../store.js"

const BUYER = "buyer"
const OTHER = "other"
const T0 = Date.parse("2026-12-01T12:00:00.000Z")
const at = (hours: number) => new Date(T0 + hours * 3_600_000).toISOString()
/** The span gathered: from ten hours before the attempt to the attempt's moment. */
const SPAN = { from: T0 - 10 * 3_600_000, to: T0 }

const decision = (over: Record<string, unknown> = {}) => ({ steps: [{ question: "test_question", answer: true }], outcome: "locked", rule: "test_rule", ...over })
const order = (over: Record<string, unknown> = {}) => ({ rule: "test_rule", hours: 5, freezeSpending: false, ...over })

function record(over: Partial<CheckOnRecord> = {}): CheckOnRecord {
  return {
    id: "c1",
    userId: OTHER,
    occurredAt: at(-1),
    succeeded: false,
    refusedBy: "bank",
    failureCode: null,
    declineCode: null,
    cardKey: "card-x",
    cardholderKey: null,
    outcome: "retry",
    rule: null,
    lockId: null,
    customerId: null,
    product: "credits",
    amountMinor: 100,
    currency: "usd",
    cardBrand: null,
    cardLast4: null,
    ...over,
  }
}

const CARD = [record(), record({ id: "c2", occurredAt: at(-2) }), record({ id: "held", lockId: "lock-9" }), record({ id: "u3-check", userId: "u3", lockId: "lock-8" })]

const other = (over: Record<string, unknown> = {}) => ({
  ...order({ rule: "test_other_rule", freezeSpending: true }),
  userId: OTHER,
  at: at(-2),
  checks: [{ id: "c1", decision: decision({ rule: "test_other_rule" }) }],
  freezeIfPaidSince: null,
  ...over,
})

const judgement = (over: Record<string, unknown> = {}) => ({ decision: decision(), lock: order(), others: [], ...over })
const clean = (value: unknown) => cleanJudgement(value, BUYER, CARD, SPAN)

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.mocked(console.error).mockClear()
})

describe("asking the policy", () => {
  it("answers what the policy answered", () => {
    expect(askPolicy("judgeAttempt", () => 42)).toBe(42)
    expect(askPolicy("linkedLock", () => null)).toBeNull()
  })

  it("turns a throw into a PolicyError naming what was asked", () => {
    expect(() =>
      askPolicy("judgeAttempt", () => {
        throw new Error("broken")
      }),
    ).toThrow(PolicyError)
    expect(() =>
      askPolicy("judgeAttempt", () => {
        throw new Error("broken")
      }),
    ).toThrow(/judgeAttempt threw: broken/)
    expect(() =>
      askPolicy("linkedLock", () => {
        throw "not an error"
      }),
    ).toThrow(PolicyError)
  })

  it("refuses a promise, or anything that looks like one: the policy must answer at once", () => {
    const pending = Promise.resolve(1)
    expect(() => askPolicy("judgeAttempt", () => pending)).toThrow(/answered a promise/)
    expect(() => askPolicy("judgeAttempt", () => ({ then: () => undefined }))).toThrow(PolicyError)
  })
})

describe("a decision", () => {
  it("is kept as the database stores it, and nothing more", () => {
    const kept = cleanDecision({ ...decision({ steps: [{ question: "test_question", answer: false, detail: "test_detail", extra: 1 }] }), extra: "x" })
    expect(kept).toEqual({ steps: [{ question: "test_question", answer: false, detail: "test_detail" }], outcome: "locked", rule: "test_rule" })
    expect(cleanDecision(decision({ outcome: "paid", rule: null }))).toEqual({ steps: [{ question: "test_question", answer: true }], outcome: "paid", rule: null })
    expect(cleanDecision(decision({ outcome: "retry", rule: null }))?.outcome).toBe("retry")
  })

  it("is kept with as many steps as the host records, and refused with one more", () => {
    const steps = (n: number) => Array.from({ length: n }, () => ({ question: "test_question", answer: true }))
    expect(cleanDecision(decision({ steps: steps(20) }))?.steps).toHaveLength(20)
    expect(cleanDecision(decision({ steps: steps(21) }))).toBeNull()
  })

  it.each([
    ["nothing", null],
    ["a string", "locked"],
    ["an unknown outcome", decision({ outcome: "maybe" })],
    ["a lock with no rule", decision({ rule: null })],
    ["a missing rule", { steps: decision().steps, outcome: "retry" }],
    ["a rule in capitals", decision({ rule: "Test_rule" })],
    ["a rule starting with a digit", decision({ rule: "1rule" })],
    ["a rule with a space", decision({ rule: "test rule" })],
    ["a rule too long", decision({ rule: `r${"x".repeat(64)}` })],
    ["an inherited-looking rule", decision({ rule: "__proto__" })],
    ["a rule that is not text", decision({ rule: 7 })],
    ["no steps", decision({ steps: [] })],
    ["steps that are not a list", decision({ steps: { question: "test_question", answer: true } })],
    ["a step with no answer", decision({ steps: [{ question: "test_question" }] })],
    ["a step whose answer is not yes or no", decision({ steps: [{ question: "test_question", answer: "yes" }] })],
    ["a step with an unusable question", decision({ steps: [{ question: "Test?", answer: true }] })],
    ["a step with an unusable detail", decision({ steps: [{ question: "test_question", answer: true, detail: "<b>" }] })],
    ["a step that is not an object", decision({ steps: ["test_question"] })],
  ])("is refused: %s", (_what, value) => {
    expect(cleanDecision(value)).toBeNull()
  })

  it("takes a key that merely reads like an object's own property as any other key", () => {
    expect(cleanDecision(decision({ rule: "constructor" }))?.rule).toBe("constructor")
  })
})

describe("a judgement about the attempt itself", () => {
  it("is kept with its lock order", () => {
    expect(clean(judgement())).toEqual({ decision: decision(), lock: order(), others: [] })
  })

  it("carries no lock when it does not lock, whatever order came with it", () => {
    expect(clean(judgement({ decision: decision({ outcome: "retry", rule: null }) })).lock).toBeNull()
  })

  it("locks under the decision's rule when the order names another", () => {
    expect(clean(judgement({ lock: order({ rule: "test_other_rule" }) })).lock).toEqual(order())
  })

  it("is kept with the longest lock the host places", () => {
    expect(clean(judgement({ lock: order({ hours: MAX_LOCK_HOURS }) })).lock?.hours).toBe(MAX_LOCK_HOURS)
    expect(clean(judgement({ lock: order({ hours: 0.5 }) })).lock?.hours).toBe(0.5)
  })

  it.each([
    ["nothing", null],
    ["a number", 3],
    ["no decision", { lock: order(), others: [] }],
    ["an unusable decision", judgement({ decision: decision({ outcome: "maybe" }) })],
    ["a lock with no order", judgement({ lock: null })],
    ["a lock that never ends", judgement({ lock: order({ hours: Number.POSITIVE_INFINITY }) })],
    ["a lock of no time", judgement({ lock: order({ hours: 0 }) })],
    ["a lock of negative time", judgement({ lock: order({ hours: -1 }) })],
    ["a lock of no number", judgement({ lock: order({ hours: Number.NaN }) })],
    ["a lock given as text", judgement({ lock: order({ hours: "5" }) })],
    ["a lock longer than the host places", judgement({ lock: order({ hours: MAX_LOCK_HOURS + 1 }) })],
    ["a lock whose freeze is not yes or no", judgement({ lock: order({ freezeSpending: "yes" }) })],
    ["a lock whose rule is unusable", judgement({ lock: order({ rule: "__proto__" }) })],
  ])("is refused with a PolicyError: %s", (_what, value) => {
    expect(() => clean(value)).toThrow(PolicyError)
  })
})

describe("the other accounts a judgement names", () => {
  it("are kept as the host acts on them, and nothing more", () => {
    const kept = clean(judgement({ others: [{ ...other({ checks: [{ id: "c1", decision: decision({ rule: "test_other_rule" }), extra: 1 }] }), extra: "x" }] })).others
    expect(kept).toEqual([
      {
        rule: "test_other_rule",
        hours: 5,
        freezeSpending: true,
        userId: OTHER,
        at: at(-2),
        checks: [{ id: "c1", decision: decision({ rule: "test_other_rule" }) }],
        freezeIfPaidSince: null,
      },
    ])
  })

  it("are none when the judgement names none, or names them in no list", () => {
    expect(clean(judgement({ others: undefined })).others).toEqual([])
    expect(clean(judgement({ others: { 0: other() } })).others).toEqual([])
  })

  it("carry the moment to check for payments from, as the database compares it", () => {
    expect(clean(judgement({ others: [other({ freezeIfPaidSince: "2026-12-01T11:30:00Z" })] })).others[0]?.freezeIfPaidSince).toBe("2026-12-01T11:30:00.000Z")
    expect(clean(judgement({ others: [other({ freezeIfPaidSince: undefined })] })).others[0]?.freezeIfPaidSince).toBeNull()
  })

  it("are kept at the edges of the span", () => {
    expect(clean(judgement({ others: [other({ at: new Date(SPAN.from).toISOString() })] })).others).toHaveLength(1)
    expect(clean(judgement({ others: [other({ at: new Date(SPAN.to).toISOString() })] })).others).toHaveLength(1)
  })

  it("are dropped one by one: a bad one never costs the good one, nor the attempt's own lock", () => {
    const kept = clean(judgement({ others: [null, other({ userId: BUYER }), other(), other({ hours: Number.POSITIVE_INFINITY })] }))
    expect(kept.lock).toEqual(order())
    expect(kept.others.map((o) => o.userId)).toEqual([OTHER])
    expect(console.error).toHaveBeenCalledTimes(3)
  })

  it.each([
    ["not an object", "other"],
    ["a lock that never ends", other({ hours: Number.POSITIVE_INFINITY })],
    ["a lock longer than the host places", other({ hours: MAX_LOCK_HOURS + 1 })],
    ["a lock of no time", other({ hours: 0 })],
    ["an unusable rule", other({ rule: "Rule!" })],
    ["a freeze that is not yes or no", other({ freezeSpending: 1 })],
    ["the buyer", other({ userId: BUYER })],
    ["no account", other({ userId: undefined })],
    ["an account the card was not used by", other({ userId: "stranger" })],
    ["an inherited-looking account", other({ userId: "__proto__" })],
    ["an account whose attempts on the card are all under a lock", other({ userId: "u3", checks: [{ id: "u3-check", decision: decision() }] })],
    ["a moment before the span", other({ at: new Date(SPAN.from - 1).toISOString() })],
    ["a moment after the span", other({ at: new Date(SPAN.to + 1).toISOString() })],
    ["a moment that is no date", other({ at: "soon" })],
    ["a moment that is not text", other({ at: T0 })],
    ["no checks", other({ checks: [] })],
    ["checks in no list", other({ checks: "c1" })],
    ["a check of another account", other({ checks: [{ id: "u3-check", decision: decision() }] })],
    ["a check already under a lock", other({ checks: [{ id: "held", decision: decision() }] })],
    ["a check the card has no record of", other({ checks: [{ id: "c-unknown", decision: decision() }] })],
    ["a check named like an object's own property", other({ checks: [{ id: "constructor", decision: decision() }] })],
    ["a check with an unusable decision", other({ checks: [{ id: "c1", decision: decision({ outcome: "maybe" }) }] })],
    ["a check that is nothing", other({ checks: [null] })],
    ["one good check beside a bad one", other({ checks: [{ id: "c1", decision: decision() }, { id: "held", decision: decision() }] })],
    ["a moment to check payments from that is no date", other({ freezeIfPaidSince: "later" })],
    ["a moment to check payments from that is not text", other({ freezeIfPaidSince: T0 })],
  ])("are dropped: %s", (_what, value) => {
    expect(clean(judgement({ others: [value] })).others).toEqual([])
    expect(console.error).toHaveBeenCalled()
  })

  it("are judged on their own even when the attempt itself does not lock", () => {
    const kept = clean(judgement({ decision: decision({ outcome: "retry", rule: null }), lock: null, others: [other({ checks: [{ id: "c1", decision: decision() }, { id: "c2", decision: decision() }] })] }))
    expect(kept.lock).toBeNull()
    expect(kept.others[0]?.checks.map((c) => c.id)).toEqual(["c1", "c2"])
  })
})
