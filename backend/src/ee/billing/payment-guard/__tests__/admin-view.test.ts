import { describe, expect, it } from "vitest"
import { buildPurchases, filterPurchases, stripePaymentUrl, type AccountRecord, type CheckRecord, type LockRecord } from "../admin-view.js"

const NOW = new Date("2026-12-01T12:00:00.000Z")
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()

let seq = 0
function check(over: Partial<CheckRecord> = {}): CheckRecord {
  seq += 1
  return {
    id: `c${seq}`,
    user_id: "u1",
    kind: "attempt",
    livemode: true,
    purchase_ref: "pi_1",
    product: "plan",
    amount_minor: 1200,
    currency: "usd",
    succeeded: false,
    refused_by: "bank",
    card_brand: "visa",
    card_last4: "4242",
    outcome: "retry",
    rule: null,
    steps: [{ question: "account_locked", answer: false }],
    lock_id: null,
    occurred_at: at(10),
    ...over,
  }
}

const accounts = new Map<string, AccountRecord>([
  ["u1", { id: "u1", email: "dana@example.com", created_at: at(60) }],
  ["u2", { id: "u2", email: "noam@example.com", created_at: at(6000) }],
])

const lock = (over: Partial<LockRecord> = {}): LockRecord => ({
  id: "l1",
  user_id: "u1",
  reason: "test_rule",
  locked_at: at(5),
  expires_at: new Date(NOW.getTime() + 4 * 3_600_000).toISOString(),
  released_at: null,
  freeze_spending: false,
  ...over,
})

describe("a purchase", () => {
  it("is every attempt made on one payment, in the order they happened", () => {
    const [purchase] = buildPurchases(
      [check({ id: "second", occurred_at: at(5), succeeded: true, refused_by: null, outcome: "paid" }), check({ id: "first", occurred_at: at(9) })],
      accounts,
      new Map(),
      NOW,
    )
    expect(purchase).toMatchObject({ ref: "pi_1", email: "dana@example.com", product: "plan", amountMinor: 1200, outcome: "paid", occurredAt: at(5) })
    expect(purchase!.attempts.map((a) => a.id)).toEqual(["first", "second"])
    expect(purchase!.attempts[0]).toMatchObject({ refusedBy: "bank", cardBrand: "visa", cardLast4: "4242", steps: [{ question: "account_locked", answer: false }] })
  })

  it("that locked the account says so and carries the lock", () => {
    const [purchase] = buildPurchases([check({ outcome: "locked", rule: "test_rule", refused_by: "other", lock_id: "l1" })], accounts, new Map([["l1", lock()]]), NOW)
    expect(purchase).toMatchObject({ outcome: "locked", lock: { id: "l1", reason: "test_rule", active: true } })
  })

  it("left on a failure is declined", () => {
    expect(buildPurchases([check()], accounts, new Map(), NOW)[0]?.outcome).toBe("declined")
  })

  it("refused by a lock has no attempt, only the path of the refusal", () => {
    const refused = check({ kind: "request", purchase_ref: "request:1", outcome: "refused", amount_minor: null, steps: [{ question: "account_locked", answer: true }], lock_id: "l1" })
    const [purchase] = buildPurchases([refused], accounts, new Map([["l1", lock()]]), NOW)
    expect(purchase).toMatchObject({ outcome: "refused", attempts: [], requestSteps: [{ question: "account_locked", answer: true }], amountMinor: null })
  })

  it("lists the newest first", () => {
    const list = buildPurchases([check({ purchase_ref: "pi_old", occurred_at: at(500) }), check({ purchase_ref: "pi_new", occurred_at: at(1) })], accounts, new Map(), NOW)
    expect(list.map((p) => p.ref)).toEqual(["pi_new", "pi_old"])
  })
})

describe("where Stripe shows a purchase", () => {
  it("is the payment's own page, a test payment under Stripe's test address", () => {
    expect(buildPurchases([check({ purchase_ref: "pi_3Abc" })], new Map(), new Map(), NOW)[0]?.stripeUrl).toBe("https://dashboard.stripe.com/payments/pi_3Abc")
    expect(buildPurchases([check({ purchase_ref: "pi_3Abc", livemode: false })], new Map(), new Map(), NOW)[0]?.stripeUrl).toBe("https://dashboard.stripe.com/test/payments/pi_3Abc")
  })

  it("is nowhere for a request a lock refused: it never reached a payment", () => {
    const refused = check({ kind: "request", purchase_ref: "request:8f6f0a8e", outcome: "refused", steps: [{ question: "account_locked", answer: true }] })
    expect(buildPurchases([refused], new Map(), new Map(), NOW)[0]?.stripeUrl).toBeNull()
  })

  it("is built from a payment reference and nothing else", () => {
    for (const ref of ["request:1", "pi_1/../../x", "pi_1?x=1", "https://evil.example/pi_1", "", "pi_"]) {
      expect(stripePaymentUrl(ref, true)).toBeNull()
    }
    expect(stripePaymentUrl("pi_1", true)).toBe("https://dashboard.stripe.com/payments/pi_1")
  })
})

describe("a lock on the page", () => {
  it("is in force until it is released or its time is up", () => {
    const one = (l: LockRecord) => buildPurchases([check({ outcome: "locked", lock_id: "l1" })], accounts, new Map([["l1", l]]), NOW)[0]!.lock
    expect(one(lock())?.active).toBe(true)
    expect(one(lock({ released_at: at(1) }))?.active).toBe(false)
    expect(one(lock({ expires_at: at(1) }))?.active).toBe(false)
  })
})

describe("searching and narrowing", () => {
  const purchases = buildPurchases(
    [
      check({ purchase_ref: "pi_a", user_id: "u1", amount_minor: 1200, succeeded: true, outcome: "paid" }),
      check({ purchase_ref: "pi_b", user_id: "u2", amount_minor: 2900 }),
      check({ purchase_ref: "pi_c", user_id: "u2", amount_minor: 1000, outcome: "locked", rule: "test_other_rule" }),
      check({ purchase_ref: "request:x", user_id: "u1", kind: "request", outcome: "refused", amount_minor: null }),
    ],
    accounts,
    new Map(),
    NOW,
  )

  it("counts every outcome of what the search found", () => {
    expect(filterPurchases(purchases, {}).counts).toEqual({ all: 4, paid: 1, locked: 1, refused: 1, declined: 1 })
  })

  it("finds by part of the email, whatever its case", () => {
    const found = filterPurchases(purchases, { q: "NOAM" })
    expect(found.purchases.map((p) => p.ref).sort()).toEqual(["pi_b", "pi_c"])
    expect(found.counts).toMatchObject({ all: 2, locked: 1, declined: 1 })
  })

  it("finds by the amount, with or without the dollar sign", () => {
    expect(filterPurchases(purchases, { q: "12" }).purchases.map((p) => p.ref)).toEqual(["pi_a"])
    expect(filterPurchases(purchases, { q: "$29" }).purchases.map((p) => p.ref)).toEqual(["pi_b"])
    expect(filterPurchases(purchases, { q: "1" }).purchases.map((p) => p.ref).sort()).toEqual(["pi_a", "pi_c"])
  })

  it("narrows to one outcome and keeps the counts of the whole search", () => {
    const locked = filterPurchases(purchases, { outcome: "locked" })
    expect(locked.purchases.map((p) => p.ref)).toEqual(["pi_c"])
    expect(locked.counts.all).toBe(4)
  })

  it("finds nothing for a search that matches nothing", () => {
    expect(filterPurchases(purchases, { q: "nobody@nowhere" })).toEqual({ purchases: [], counts: { all: 0, paid: 0, locked: 0, refused: 0, declined: 0 } })
  })
})
