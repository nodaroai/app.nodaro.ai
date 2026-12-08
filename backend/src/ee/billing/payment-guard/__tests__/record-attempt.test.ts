import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"

const mocks = vi.hoisted(() => ({
  customers: {} as Record<string, string>,
  neverLocked: new Set<string>(),
  notifyPurchaseLock: vi.fn(async (..._args: unknown[]) => true),
  invalidateAccessBlocks: vi.fn(),
}))

vi.mock("../../../../lib/supabase.js", async () => (await import("./harness.js")).supabaseModule())
vi.mock("../../../../lib/config.js", () => ({ config: { STRIPE_SECRET_KEY: "sk_test_x", SUPABASE_SERVICE_ROLE_KEY: "k" } }))
vi.mock("../../stripe-client.js", async () => (await import("./harness.js")).stripeModule())
vi.mock("../../provision-credits.js", () => ({ getUserIdFromStripeCustomer: async (id: string) => mocks.customers[id] ?? null }))
vi.mock("../../../lib/account-blocking.js", () => ({
  blockRefusal: async (_admin: string, userId: string) => (mocks.neverLocked.has(userId) ? "target_is_admin" : null),
}))
vi.mock("../../../../lib/access-blocks.js", () => ({ invalidateAccessBlocks: mocks.invalidateAccessBlocks }))
vi.mock("../../../notifications/purchase-lock-notify.js", () => ({ notifyPurchaseLock: mocks.notifyPurchaseLock }))

import {
  ADMIN,
  BUYER,
  ENV,
  FAKE_VOCABULARY,
  LOCK_HOURS,
  NOW,
  OTHER,
  TEST_OTHER_RULE,
  TEST_PAIR_RULE,
  TEST_QUESTION,
  TEST_RULE,
  db,
  dropFakePolicy,
  fake,
  fakePolicy,
  hoursAgo,
  resetDb,
  resetStripe,
  rows,
  storedCheck,
  storedLock,
  stripeState,
  useFakePolicy,
} from "./harness.js"
import { cardKeyOf, cardholderKeyOf } from "../attempt.js"
import { registerPurchasePolicy } from "../policy.js"
import { recordPaymentAttempt } from "../record-attempt.js"
import { ACCOUNT_LOCKED, NEVER_LOCKED, NOT_JUDGED, evaluateHeldAttempt } from "../rules.js"

const NOW_S = Math.floor(NOW.getTime() / 1000)
let seq = 0

interface EventOptions {
  /** What the charge says refused it (and the policy reads): the fake policy locks on `test_lock`, `test_freeze`, `test_pair`. */
  readonly declineCode?: string
  /** The fake policy also locks other accounts on the card when this is `test_others`. */
  readonly failureCode?: string
  /** How long before now the attempt was made. */
  readonly hoursAgo?: number
  /** Overrides of the PaymentIntent. */
  readonly pi?: Record<string, unknown>
}

const createdAt = (options: EventOptions) => NOW_S - Math.round((options.hoursAgo ?? 0) * 3600)

/** A failed attempt on the card `fingerprint` (none when empty), the bank's refusal. */
function failed(fingerprint: string, options: EventOptions = {}): Stripe.Event {
  seq += 1
  const chargeId = `ch_${seq}`
  const declineCode = options.declineCode ?? "generic_decline"
  stripeState.charges.set(chargeId, { id: chargeId, outcome: { type: "issuer_declined", reason: declineCode } })
  return {
    id: `evt_${seq}`,
    type: "payment_intent.payment_failed",
    livemode: true,
    created: createdAt(options),
    data: {
      object: {
        id: "pi_1",
        customer: "cus_buyer",
        amount: 1200,
        currency: "usd",
        metadata: {},
        latest_charge: chargeId,
        last_payment_error: {
          code: options.failureCode ?? "card_declined",
          decline_code: declineCode,
          charge: chargeId,
          payment_method: { card: { fingerprint, brand: "amex", last4: "0005" }, billing_details: { name: "Dana Cohen" } },
        },
        ...options.pi,
      },
    },
  } as unknown as Stripe.Event
}

/** An attempt that went through on the card `fingerprint`. */
function paid(fingerprint: string, options: EventOptions = {}): Stripe.Event {
  seq += 1
  const chargeId = `ch_${seq}`
  stripeState.charges.set(chargeId, {
    id: chargeId,
    outcome: { type: "authorized", reason: options.declineCode ?? null },
    payment_method_details: { card: { fingerprint, brand: "visa", last4: "4242" } },
    billing_details: { name: "Dana Cohen" },
  })
  return {
    id: `evt_${seq}`,
    type: "payment_intent.succeeded",
    livemode: true,
    created: createdAt(options),
    data: { object: { id: "pi_2", customer: "cus_buyer", amount: 1200, currency: "usd", metadata: {}, latest_charge: chargeId, ...options.pi } },
  } as unknown as Stripe.Event
}

/** The attempt taken to the policy, and everything that follows a lock finished. */
async function record(event: Stripe.Event) {
  const result = await recordPaymentAttempt(event)
  await result.effects
  return result
}

const checks = () => rows("payment_checks")
const locks = () => rows("purchase_locks")
const rowOf = (event: Stripe.Event) => checks().find((c) => c.stripe_event_id === event.id)
const ids = (list: ReadonlyArray<{ id: string }>) => list.map((c) => c.id)
const lockedBy = (rule: string) => ({ steps: [{ question: TEST_QUESTION, answer: true }], outcome: "locked", rule })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  resetDb()
  resetStripe()
  useFakePolicy()
  vi.stubEnv("RUNTIME_ENV", ENV)
  mocks.customers = { cus_buyer: BUYER }
  mocks.neverLocked = new Set()
  mocks.notifyPurchaseLock.mockClear()
  mocks.invalidateAccessBlocks.mockClear()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.mocked(console.error).mockClear()
})

afterEach(() => {
  dropFakePolicy()
  vi.useRealTimers()
})

describe("with no policy registered", () => {
  it("records nothing, locks nothing and asks Stripe nothing", async () => {
    dropFakePolicy()
    const result = await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(result.retry).toBe(false)
    expect(checks()).toHaveLength(0)
    expect(locks()).toHaveLength(0)
    expect(stripeState.calls).toEqual([])
    expect(fake.judged).toEqual([])
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
  })
})

describe("what the policy is handed", () => {
  it("this attempt's facts, the account's other attempts and the card's in other accounts, before AND after it, and the last release", async () => {
    // The attempt is made two hours ago; the fake policy looks 10 hours either side of it.
    db.tables.payment_checks = [
      storedCheck({ id: "acct-early", card_key: "card-old", occurred_at: hoursAgo(11) }),
      storedCheck({ id: "acct-same-card", card_key: cardKeyOf("fp_a"), occurred_at: hoursAgo(3) }),
      storedCheck({ id: "acct-after", card_key: "card-new", occurred_at: hoursAgo(1) }),
      storedCheck({ id: "acct-too-early", occurred_at: hoursAgo(13) }),
      storedCheck({ id: "acct-staging", runtime_env: "staging", occurred_at: hoursAgo(1) }),
      storedCheck({ id: "acct-request", kind: "request", stripe_event_id: null, occurred_at: hoursAgo(1) }),
      storedCheck({ id: "card-theirs", user_id: OTHER, card_key: cardKeyOf("fp_a"), occurred_at: hoursAgo(4) }),
      storedCheck({ id: "card-theirs-after", user_id: "u3", card_key: cardKeyOf("fp_a"), occurred_at: hoursAgo(0.5) }),
      storedCheck({ id: "card-too-early", user_id: OTHER, card_key: cardKeyOf("fp_a"), occurred_at: hoursAgo(13) }),
      storedCheck({ id: "another-card", user_id: OTHER, card_key: "card-elsewhere", occurred_at: hoursAgo(1) }),
    ]
    db.tables.purchase_locks = [
      storedLock({ id: "released-older", locked_at: hoursAgo(60), released_at: hoursAgo(50), released_by: ADMIN }),
      storedLock({ id: "released-newer", locked_at: hoursAgo(40), released_at: hoursAgo(30), released_by: ADMIN }),
    ]
    const event = failed("fp_a", { hoursAgo: 2 })
    await record(event)

    const [ctx] = fake.judged
    expect(ctx).toBeDefined()
    expect(ctx!.userId).toBe(BUYER)
    expect(ctx!.held).toBe(false)
    expect(ctx!.truncated).toBe(false)
    expect(ctx!.attempt).toEqual({
      occurredAt: hoursAgo(2),
      succeeded: false,
      refusedBy: "bank",
      failureCode: "card_declined",
      declineCode: "generic_decline",
      cardKey: cardKeyOf("fp_a"),
      cardholderKey: cardholderKeyOf("Dana Cohen"),
    })
    expect(ids(ctx!.account)).toEqual(["acct-early", "acct-same-card", "acct-after"])
    expect(ids(ctx!.card)).toEqual(["card-theirs", "card-theirs-after"])
    expect(ctx!.lastRelease).toBe(hoursAgo(30))
    expect(ctx!.now).toBe(NOW.toISOString())
  })

  it("again once the attempt's row is in, with that row left out", async () => {
    db.tables.payment_checks = [storedCheck({ id: "acct-earlier", occurred_at: hoursAgo(1) })]
    const event = failed("fp_a")
    await record(event)
    expect(fake.judged).toHaveLength(2)
    const own = rowOf(event)!.id as string
    expect(ids(fake.judged[0]!.account)).toEqual(["acct-earlier"])
    expect(ids(fake.judged[1]!.account)).toEqual(["acct-earlier"])
    expect(ids(fake.judged[1]!.account)).not.toContain(own)
  })

  it("no card's attempts when the attempt carried no card", async () => {
    db.tables.payment_checks = [storedCheck({ user_id: OTHER, card_key: null, occurred_at: hoursAgo(1) })]
    await record(failed(""))
    expect(fake.judged[0]!.attempt.cardKey).toBeNull()
    expect(fake.judged[0]!.card).toEqual([])
  })

  it("no release when an admin never released a lock of the account", async () => {
    db.tables.purchase_locks = [storedLock({ released_at: hoursAgo(2), released_by: null }), storedLock({ user_id: OTHER, released_at: hoursAgo(1), released_by: ADMIN })]
    await record(failed("fp_a"))
    expect(fake.judged[0]!.lastRelease).toBeNull()
  })
})

describe("an attempt the policy does not lock on", () => {
  it("is kept with the path the policy gave, settled, and locks nothing", async () => {
    const event = failed("fp_a")
    expect((await record(event)).retry).toBe(false)
    expect(checks()).toHaveLength(1)
    expect(rowOf(event)).toMatchObject({
      user_id: BUYER,
      outcome: "retry",
      rule: null,
      steps: [{ question: TEST_QUESTION, answer: false }],
      refused_by: "bank",
      card_key: cardKeyOf("fp_a"),
      card_last4: "0005",
      lock_id: null,
      settled_at: NOW.toISOString(),
    })
    expect(locks()).toHaveLength(0)
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
    expect(mocks.invalidateAccessBlocks).not.toHaveBeenCalled()
  })

  it("that went through is kept as paid", async () => {
    await record(paid("fp_a"))
    expect(checks()[0]).toMatchObject({ outcome: "paid", succeeded: true, refused_by: null })
    expect(locks()).toHaveLength(0)
  })
})

describe("a lock the policy calls for", () => {
  it("is placed for its hours from the attempt, and the attempt is settled under it", async () => {
    stripeState.openSessions = ["cs_1", "cs_2"]
    const event = failed("fp_a", { declineCode: "test_lock", hoursAgo: 2 })
    expect((await record(event)).retry).toBe(false)

    expect(locks()).toHaveLength(1)
    expect(locks()[0]).toMatchObject({
      user_id: BUYER,
      runtime_env: ENV,
      reason: TEST_RULE,
      locked_at: hoursAgo(2),
      expires_at: hoursAgo(2 - LOCK_HOURS),
      freeze_spending: false,
      released_at: null,
    })
    expect(rowOf(event)).toMatchObject({ ...lockedBy(TEST_RULE), lock_id: locks()[0]!.id, settled_at: NOW.toISOString() })
    expect(stripeState.expired).toEqual(["cs_1", "cs_2"])
    expect(mocks.invalidateAccessBlocks).toHaveBeenCalledTimes(1)
  })

  it("refuses spending too when the order says so", async () => {
    await record(failed("fp_a", { declineCode: "test_freeze" }))
    expect(locks()[0]).toMatchObject({ freeze_spending: true })
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ freezeSpending: true })
  })

  it("the policy is not asked again once it locked", async () => {
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(fake.judged).toHaveLength(1)
  })

  it("the founders are told once, in the policy's words for the rule", async () => {
    stripeState.openSessions = ["cs_1", "cs_2"]
    const event = failed("fp_a", { declineCode: "test_lock" })
    await record(event)
    await record(event)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toEqual({
      userId: BUYER,
      reason: FAKE_VOCABULARY.alertReasons[TEST_RULE],
      product: "credits",
      amountMinor: 1200,
      currency: "usd",
      succeeded: false,
      refusedBy: "bank",
      cardBrand: "amex",
      cardLast4: "0005",
      freezeSpending: false,
      effects: { sessionsClosed: 2, upgradeCancelled: false },
      sameNameAccounts: 0,
    })
  })

  it("the founders are told with no reason when the policy has no words for the rule", async () => {
    registerPurchasePolicy({ ...fakePolicy, vocabulary: () => ({ ...FAKE_VOCABULARY, alertReasons: {} }) })
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ reason: null })
  })

  it("is in force before what follows it has finished", async () => {
    stripeState.openSessions = ["cs_1"]
    const result = await recordPaymentAttempt(failed("fp_a", { declineCode: "test_lock" }))
    expect(locks()).toHaveLength(1)
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
    await result.effects
    expect(stripeState.expired).toEqual(["cs_1"])
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
  })

  it("cancels a plan change that was waiting on its payment", async () => {
    db.tables.subscriptions = [{ user_id: BUYER, stripe_subscription_id: "sub_1", status: "active", created_at: hoursAgo(1) }]
    stripeState.pendingUpgradeInvoice = "in_upgrade"
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(stripeState.voided).toEqual(["in_upgrade"])
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ effects: { upgradeCancelled: true } })
  })

  it("tells the founders of the other locked accounts under the same cardholder name", async () => {
    db.tables.payment_checks = [storedCheck({ user_id: OTHER, outcome: "locked", cardholder_key: cardholderKeyOf("Dana Cohen"), card_key: "elsewhere", occurred_at: hoursAgo(100) })]
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ sameNameAccounts: 1 })
  })

  it("whose time is over when it is learned of is not placed, and the attempt is kept", async () => {
    // Made five and a half hours ago: its five hours are over, and the event is still young enough to read in full.
    const event = failed("fp_a", { declineCode: "test_lock", hoursAgo: 5.5 })
    expect((await record(event)).retry).toBe(false)
    expect(locks()).toHaveLength(0)
    expect(rowOf(event)).toMatchObject({ outcome: "locked", rule: TEST_RULE, lock_id: null, settled_at: NOW.toISOString() })
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
  })
})

describe("a judgement made again once the row is in", () => {
  it("can lock: two attempts arriving together cannot both slip by", async () => {
    // Another delivery writes its own attempt between this one's judgement and its row.
    db.beforeWrite = {
      payment_checks: () => {
        db.tables.payment_checks = [...rows("payment_checks"), storedCheck({ id: "arriving", decline_code: "test_pair", occurred_at: NOW.toISOString() })]
      },
    }
    const event = failed("fp_b", { declineCode: "test_pair" })
    await record(event)
    expect(fake.judged).toHaveLength(2)
    expect(fake.judged[0]!.account).toEqual([])
    expect(ids(fake.judged[1]!.account)).toEqual(["arriving"])
    expect(locks()).toHaveLength(1)
    expect(locks()[0]).toMatchObject({ reason: TEST_PAIR_RULE })
    expect(rowOf(event)).toMatchObject({ ...lockedBy(TEST_PAIR_RULE), lock_id: locks()[0]!.id })
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ reason: FAKE_VOCABULARY.alertReasons[TEST_PAIR_RULE] })
  })
})

describe("other accounts the policy says to lock", () => {
  beforeEach(() => {
    mocks.customers = { cus_buyer: BUYER, cus_other: OTHER }
    // OTHER paid with the card half an hour ago.
    db.tables.payment_checks = [
      storedCheck({
        id: "others-payment",
        user_id: OTHER,
        card_key: cardKeyOf("fp_x"),
        succeeded: true,
        outcome: "paid",
        product: "credits",
        amount_minor: 1000,
        currency: "usd",
        card_brand: "visa",
        card_last4: "4242",
        stripe_customer_id: "cus_other",
        occurred_at: hoursAgo(0.5),
        settled_at: hoursAgo(0.4),
      }),
    ]
  })

  it("one whose customer no row maps has the pages it opened closed, and Stripe is not asked whose the customer is first", async () => {
    mocks.customers = { cus_buyer: BUYER }
    stripeState.openSessions = ["cs_others", "cs_someone_elses"]
    stripeState.sessionBuyers = { cs_others: OTHER, cs_someone_elses: BUYER }
    await record(failed("fp_x", { failureCode: "test_others", hoursAgo: 1 }))
    expect(locks().map((l) => l.user_id)).toEqual([OTHER])
    expect(stripeState.expired).toEqual(["cs_others"])
    expect(stripeState.calls).not.toContain("customers.retrieve")
  })

  it("are locked from their own attempt, their attempts are settled with the policy's decisions, and the founders are told", async () => {
    const event = failed("fp_x", { failureCode: "test_others", hoursAgo: 1 })
    await record(event)

    expect(locks().map((l) => l.user_id)).toEqual([OTHER])
    expect(locks()[0]).toMatchObject({ reason: TEST_OTHER_RULE, locked_at: hoursAgo(0.5), expires_at: hoursAgo(0.5 - LOCK_HOURS), freeze_spending: true })
    expect(checks().find((c) => c.id === "others-payment")).toMatchObject({ ...lockedBy(TEST_OTHER_RULE), lock_id: locks()[0]!.id, settled_at: NOW.toISOString() })
    expect(rowOf(event)).toMatchObject({ user_id: BUYER, outcome: "retry", lock_id: null })
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({
      userId: OTHER,
      reason: FAKE_VOCABULARY.alertReasons[TEST_OTHER_RULE],
      product: "credits",
      amountMinor: 1000,
      succeeded: true,
      cardBrand: "visa",
      cardLast4: "4242",
      freezeSpending: true,
    })
  })

  it("that may never be locked are left alone", async () => {
    mocks.neverLocked = new Set([OTHER])
    await record(failed("fp_x", { failureCode: "test_others", hoursAgo: 1 }))
    expect(locks()).toHaveLength(0)
    expect(checks().find((c) => c.id === "others-payment")).toMatchObject({ outcome: "paid", lock_id: null, settled_at: hoursAgo(0.4) })
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
  })

  it("whose lock time is already over are not locked", async () => {
    db.tables.payment_checks = rows("payment_checks").map((c) => ({ ...c, occurred_at: hoursAgo(LOCK_HOURS + 1) }))
    await record(failed("fp_x", { failureCode: "test_others" }))
    expect(locks()).toHaveLength(0)
    expect(checks().find((c) => c.id === "others-payment")).toMatchObject({ outcome: "paid", lock_id: null })
  })

  it("are not locked for an attempt already under a lock, whatever the policy names", async () => {
    db.tables.payment_checks = rows("payment_checks").map((c) => ({ ...c, lock_id: "lock-earlier", outcome: "locked", rule: TEST_RULE }))
    fake.judgeAnswer = (_ctx, own) => ({
      ...own(),
      others: [
        {
          userId: OTHER,
          rule: TEST_OTHER_RULE,
          hours: LOCK_HOURS,
          freezeSpending: true,
          freezeIfPaidSince: null,
          at: hoursAgo(0.5),
          checks: [{ id: "others-payment", decision: lockedBy(TEST_OTHER_RULE) }],
        },
      ],
    })
    await record(failed("fp_x", { hoursAgo: 1 }))
    expect(locks()).toHaveLength(0)
    expect(checks().find((c) => c.id === "others-payment")).toMatchObject({ lock_id: "lock-earlier", rule: TEST_RULE })
  })

  // What follows another account's lock is handed back, not awaited (an awaited async return would run it early).
  it("refresh the access blocks even when only another account was locked", async () => {
    await record(failed("fp_x", { failureCode: "test_others", hoursAgo: 1 }))
    expect(locks().map((l) => l.user_id)).toEqual([OTHER])
    expect(mocks.invalidateAccessBlocks).toHaveBeenCalled()
  })

  it("are told of after the webhook has its answer, as the buyer's own lock is", async () => {
    const result = await recordPaymentAttempt(failed("fp_x", { failureCode: "test_others", hoursAgo: 1 }))
    expect(locks().map((l) => l.user_id)).toEqual([OTHER])
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
    await result.effects
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
  })
})

describe("another account's spending, as the policy asks", () => {
  beforeEach(() => {
    mocks.customers = { cus_buyer: BUYER, cus_other: OTHER }
    // OTHER tried the card half an hour ago, and it did not go through.
    db.tables.payment_checks = [storedCheck({ id: "others-try", user_id: OTHER, card_key: cardKeyOf("fp_x"), stripe_customer_id: "cus_other", occurred_at: hoursAgo(0.5) })]
  })

  it("is frozen when that account paid for anything since the moment the policy named", async () => {
    db.tables.payment_checks = [...rows("payment_checks"), storedCheck({ user_id: OTHER, card_key: "card-other", succeeded: true, outcome: "paid", occurred_at: hoursAgo(0.2) })]
    await record(failed("fp_x", { failureCode: "test_others_soft", hoursAgo: 1 }))
    expect(locks().find((l) => l.user_id === OTHER)).toMatchObject({ freeze_spending: true })
  })

  it("is not frozen when it paid only before that moment, or in another install", async () => {
    db.tables.payment_checks = [
      ...rows("payment_checks"),
      storedCheck({ user_id: OTHER, card_key: "card-other", succeeded: true, outcome: "paid", occurred_at: hoursAgo(2) }),
      storedCheck({ user_id: OTHER, card_key: "card-other", succeeded: true, outcome: "paid", runtime_env: "staging", occurred_at: hoursAgo(0.2) }),
    ]
    await record(failed("fp_x", { failureCode: "test_others_soft", hoursAgo: 1 }))
    expect(locks().find((l) => l.user_id === OTHER)).toMatchObject({ freeze_spending: false })
  })
})

describe("a judgement the host cannot use", () => {
  const unjudgedRow = (outcome: "retry" | "paid") => ({
    steps: [{ question: ACCOUNT_LOCKED, answer: false, detail: NOT_JUDGED }],
    outcome,
    rule: null,
    lock_id: null,
    settled_at: NOW.toISOString(),
  })

  it.each([
    [
      "a throw",
      () => {
        throw new Error("policy broke")
      },
    ],
    ["a promise", async () => ({ decision: { steps: [{ question: "test_question", answer: true }], outcome: "locked", rule: "test_rule" }, lock: null, others: [] })],
    ["nothing", () => undefined],
    ["an unusable decision", () => ({ decision: { steps: [], outcome: "retry", rule: null }, lock: null, others: [] })],
    ["a lock with no usable order", () => ({ decision: { steps: [{ question: "test_question", answer: true }], outcome: "locked", rule: "test_rule" }, lock: { rule: "test_rule", hours: Number.POSITIVE_INFINITY, freezeSpending: false }, others: [] })],
  ])("keeps the attempt unjudged, settled, never asked for again: %s", async (_what, answer) => {
    fake.judgeAnswer = answer
    const event = failed("fp_a", { declineCode: "test_lock" })
    const result = await record(event)
    expect(result.retry).toBe(false)
    expect(rowOf(event)).toMatchObject(unjudgedRow("retry"))
    expect(locks()).toHaveLength(0)
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
  })

  it("keeps a payment that went through as paid", async () => {
    fake.judgeAnswer = () => {
      throw new Error("policy broke")
    }
    const event = paid("fp_a")
    await record(event)
    expect(rowOf(event)).toMatchObject(unjudgedRow("paid"))
  })

  it("on its second judgement keeps the row already written, unjudged", async () => {
    fake.judgeAnswer = (_ctx, own) => {
      if (fake.judged.length > 1) throw new Error("policy broke")
      return own()
    }
    const event = failed("fp_a")
    expect((await record(event)).retry).toBe(false)
    expect(checks()).toHaveLength(1)
    expect(rowOf(event)).toMatchObject(unjudgedRow("retry"))
  })

  it("on a redelivery finishes the row an earlier delivery left unsettled, and is not asked for again", async () => {
    // The first delivery is judged, but its last write fails.
    const working = db.guards!
    db.guards = { ...working, payment_checks: (op) => (op.kind === "update" ? { code: "08006", message: "connection failure" } : working.payment_checks!(op)) }
    const event = failed("fp_a")
    expect((await record(event)).retry).toBe(true)
    expect(rowOf(event)).toMatchObject({ outcome: "retry", settled_at: null })

    db.guards = working
    fake.judgeAnswer = () => {
      throw new Error("policy broke")
    }
    expect((await record(event)).retry).toBe(false)
    expect(checks()).toHaveLength(1)
    expect(rowOf(event)).toMatchObject(unjudgedRow("retry"))

    const asked = fake.judged.length
    expect((await record(event)).retry).toBe(false)
    expect(fake.judged).toHaveLength(asked)
  })
})

describe("the buyer's own lock", () => {
  beforeEach(() => {
    mocks.customers = { cus_buyer: BUYER, cus_other: OTHER }
    db.tables.payment_checks = [storedCheck({ id: "others-try", user_id: OTHER, card_key: cardKeyOf("fp_x"), stripe_customer_id: "cus_other", occurred_at: hoursAgo(0.5) })]
  })

  it("is placed when an entry about other accounts is malformed, and the good entries still count", async () => {
    fake.judgeAnswer = (_ctx, own) => {
      const judged = own()
      return { ...judged, others: [{ userId: OTHER, rule: "test_other_rule" }, { ...judged.others[0]!, hours: Number.POSITIVE_INFINITY }, ...judged.others] }
    }
    const event = failed("fp_x", { declineCode: "test_lock", failureCode: "test_others", hoursAgo: 1 })
    expect((await record(event)).retry).toBe(false)
    expect(locks().find((l) => l.user_id === BUYER)).toMatchObject({ reason: TEST_RULE })
    expect(rowOf(event)).toMatchObject({ ...lockedBy(TEST_RULE), settled_at: NOW.toISOString() })
    expect(locks().filter((l) => l.user_id === OTHER)).toHaveLength(1)
    expect(console.error).toHaveBeenCalled()
  })

  it("is placed, and the attempt settled, when locking another account fails", async () => {
    const working = db.guards!
    db.guards = {
      ...working,
      purchase_locks: (op) => (op.kind === "insert" && op.row.user_id === OTHER ? { code: "08006", message: "connection failure" } : working.purchase_locks!(op)),
    }
    const event = failed("fp_x", { declineCode: "test_lock", failureCode: "test_others", hoursAgo: 1 })
    expect((await record(event)).retry).toBe(false)
    expect(locks().map((l) => l.user_id)).toEqual([BUYER])
    expect(rowOf(event)).toMatchObject({ ...lockedBy(TEST_RULE), lock_id: locks()[0]!.id, settled_at: NOW.toISOString() })
    expect(checks().find((c) => c.id === "others-try")).toMatchObject({ lock_id: null })
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ userId: BUYER })
  })

  it("is announced with no reason when its rule is a key the policy's words do not hold as their own", async () => {
    fake.judgeAnswer = (_ctx, own) => {
      const judged = own()
      return { ...judged, decision: { ...judged.decision, rule: "constructor" }, lock: { ...judged.lock!, rule: "constructor" } }
    }
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(locks()[0]).toMatchObject({ reason: "constructor" })
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ reason: null })
  })
})

describe("a lock the second judgement calls for", () => {
  it("is finished by a redelivery when its attempt could not be settled, announced once, and never read as made under it", async () => {
    // The second judgement locks: another attempt arrives between the first judgement and the row.
    db.beforeWrite = {
      payment_checks: () => {
        db.tables.payment_checks = [...rows("payment_checks"), storedCheck({ id: "arriving", decline_code: "test_pair", occurred_at: NOW.toISOString() })]
      },
    }
    // The decision is written before the lock; the last write, which settles the attempt, fails.
    const working = db.guards!
    db.guards = {
      ...working,
      payment_checks: (op) => (op.kind === "update" && op.row.settled_at != null ? { code: "08006", message: "connection failure" } : working.payment_checks!(op)),
    }
    const event = failed("fp_b", { declineCode: "test_pair" })
    expect((await record(event)).retry).toBe(true)
    expect(locks()).toHaveLength(1)
    expect(rowOf(event)).toMatchObject({ ...lockedBy(TEST_PAIR_RULE), lock_id: null, settled_at: null })
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()

    db.guards = working
    expect((await record(event)).retry).toBe(false)
    expect(locks()).toHaveLength(1)
    expect(rowOf(event)).toMatchObject({ ...lockedBy(TEST_PAIR_RULE), lock_id: locks()[0]!.id, settled_at: NOW.toISOString() })
    expect(rowOf(event)?.steps).not.toEqual(evaluateHeldAttempt(false).steps)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ userId: BUYER, reason: FAKE_VOCABULARY.alertReasons[TEST_PAIR_RULE] })

    await record(event)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
  })
})

describe("an account that is never locked", () => {
  it("keeps its attempt with the path it took, marked, and stays free", async () => {
    mocks.neverLocked = new Set([BUYER])
    const event = failed("fp_a", { declineCode: "test_lock" })
    await record(event)
    expect(locks()).toHaveLength(0)
    expect(rowOf(event)).toMatchObject({
      outcome: "retry",
      rule: null,
      steps: [{ question: TEST_QUESTION, answer: true, detail: NEVER_LOCKED }],
      lock_id: null,
      settled_at: NOW.toISOString(),
    })
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
  })

  it("is kept as paid when its payment went through", async () => {
    mocks.neverLocked = new Set([BUYER])
    await record(paid("fp_a", { declineCode: "test_lock" }))
    expect(locks()).toHaveLength(0)
    expect(checks()[0]).toMatchObject({ outcome: "paid", rule: null })
  })
})

describe("an attempt on an account already locked", () => {
  it("made on a page that was open before the lock is kept under it, and closes what is still open", async () => {
    await record(failed("fp_a", { declineCode: "test_lock" }))
    stripeState.openSessions = ["cs_late"]
    const late = failed("fp_b")
    await record(late)
    expect(locks()).toHaveLength(1)
    expect(rowOf(late)).toMatchObject({ ...evaluateHeldAttempt(false), lock_id: locks()[0]!.id, settled_at: NOW.toISOString() })
    expect(stripeState.expired).toEqual(["cs_late"])
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    // The account is not judged again: the policy is asked once more, only for what the attempt means for others.
    expect(fake.judged).toHaveLength(2)
    expect(locks()).toHaveLength(1)
  })

  it("still locks another account that used the card, as the policy says", async () => {
    db.tables.purchase_locks = [storedLock({ id: "held" })]
    mocks.customers = { cus_buyer: BUYER, cus_other: OTHER }
    db.tables.payment_checks = [
      storedCheck({ id: "others-try", user_id: OTHER, card_key: cardKeyOf("fp_x"), outcome: "retry", stripe_customer_id: "cus_other", occurred_at: hoursAgo(0.5), settled_at: hoursAgo(0.4) }),
    ]
    const event = failed("fp_x", { failureCode: "test_others", hoursAgo: 1 })
    await record(event)
    expect(rowOf(event)).toMatchObject({ ...evaluateHeldAttempt(false), lock_id: "held" })
    const others = locks().filter((l) => l.user_id === OTHER)
    expect(others).toHaveLength(1)
    expect(checks().find((c) => c.id === "others-try")).toMatchObject({ lock_id: others[0]!.id })
  })

  it("that went through on such a page is kept as paid, and freezes spending under the lock", async () => {
    db.tables.purchase_locks = [storedLock({ id: "held" })]
    const event = paid("fp_b")
    await record(event)
    expect(rowOf(event)).toMatchObject({ ...evaluateHeldAttempt(true), succeeded: true, lock_id: "held" })
    expect(locks()).toHaveLength(1)
    expect(locks()[0]).toMatchObject({ freeze_spending: true })
    expect(mocks.invalidateAccessBlocks).toHaveBeenCalled()
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()
    // Asked only about other accounts, as an account already held.
    expect(fake.judged.map((ctx) => ctx.held)).toEqual([true])
  })

  it("asks the policy as a held account, and acts on nothing but what it says of other accounts", async () => {
    db.tables.purchase_locks = [storedLock({ id: "held" })]
    mocks.customers = { cus_buyer: BUYER, cus_other: OTHER }
    db.tables.payment_checks = [storedCheck({ id: "others-try", user_id: OTHER, card_key: cardKeyOf("fp_x"), occurred_at: hoursAgo(0.5) })]
    // The fake would lock the buyer for this attempt, and name OTHER too.
    const event = failed("fp_x", { declineCode: "test_freeze", failureCode: "test_others", hoursAgo: 1 })
    await record(event)
    expect(fake.judged).toHaveLength(1)
    expect(fake.judged[0]).toMatchObject({ held: true, userId: BUYER })
    expect(ids(fake.judged[0]!.card)).toEqual(["others-try"])
    expect(rowOf(event)).toMatchObject({ ...evaluateHeldAttempt(false), lock_id: "held" })
    expect(locks().filter((l) => l.user_id === BUYER)).toEqual([expect.objectContaining({ id: "held", reason: TEST_RULE, freeze_spending: false })])
    expect(locks().filter((l) => l.user_id === OTHER)).toHaveLength(1)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    expect(mocks.notifyPurchaseLock.mock.calls[0]![0]).toMatchObject({ userId: OTHER })
  })

  it("does not ask the policy about an attempt that carried no card", async () => {
    db.tables.purchase_locks = [storedLock({ id: "held" })]
    const event = failed("")
    await record(event)
    expect(fake.judged).toEqual([])
    expect(rowOf(event)).toMatchObject({ ...evaluateHeldAttempt(false), lock_id: "held", settled_at: NOW.toISOString() })
  })

  it("keeps the attempt under its lock, never asked for again, when the policy cannot answer", async () => {
    db.tables.purchase_locks = [storedLock({ id: "held" })]
    fake.judgeAnswer = () => {
      throw new Error("policy broke")
    }
    const event = failed("fp_a")
    expect((await record(event)).retry).toBe(false)
    expect(rowOf(event)).toMatchObject({ ...evaluateHeldAttempt(false), lock_id: "held", settled_at: NOW.toISOString() })
  })

  it("is judged as any other when the lock is another install's", async () => {
    db.tables.purchase_locks = [storedLock({ id: "staging", runtime_env: "staging" })]
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(fake.judged).toHaveLength(1)
    expect(locks().filter((l) => l.runtime_env === ENV)).toHaveLength(1)
  })
})

describe("what is written once", () => {
  it("a settled redelivery writes nothing, tells nobody again, and asks Stripe and the policy nothing", async () => {
    const event = failed("fp_a", { declineCode: "test_lock" })
    await record(event)
    const askedStripe = stripeState.calls.length
    const judged = fake.judged.length
    await record(event)
    expect(checks()).toHaveLength(1)
    expect(locks()).toHaveLength(1)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
    expect(stripeState.calls).toHaveLength(askedStripe)
    expect(fake.judged).toHaveLength(judged)
  })
})

describe("a lock that could not be placed", () => {
  it("asks for the event again, and the next delivery finishes it", async () => {
    const working = db.guards!.purchase_locks!
    db.guards = { ...db.guards, purchase_locks: () => ({ code: "08006", message: "connection failure" }) }
    const event = failed("fp_a", { declineCode: "test_lock" })

    const first = await record(event)
    expect(first.retry).toBe(true)
    expect(checks()[0]).toMatchObject({ outcome: "locked", rule: TEST_RULE, lock_id: null, settled_at: null })
    expect(locks()).toHaveLength(0)
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()

    db.guards = { ...db.guards, purchase_locks: working }
    const second = await record(event)
    expect(second.retry).toBe(false)
    expect(checks()).toHaveLength(1)
    expect(locks()).toHaveLength(1)
    expect(checks()[0]).toMatchObject({ lock_id: locks()[0]!.id, settled_at: NOW.toISOString() })
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
  })
})

describe("a lock whose attempt was not settled", () => {
  it("is announced by the delivery that finishes it, once", async () => {
    const event = failed("fp_a", { declineCode: "test_lock" })
    // The lock is written, then the last write of the attempt fails.
    const working = db.guards!
    const insertGuard = working.payment_checks!
    db.guards = {
      ...working,
      payment_checks: (op) => (op.kind === "update" ? { code: "08006", message: "connection failure" } : insertGuard(op)),
    }
    expect((await record(event)).retry).toBe(true)
    expect(locks()).toHaveLength(1)
    expect(checks()[0]).toMatchObject({ outcome: "locked", lock_id: null, settled_at: null })
    expect(mocks.notifyPurchaseLock).not.toHaveBeenCalled()

    db.guards = working
    expect((await record(event)).retry).toBe(false)
    expect(locks()).toHaveLength(1)
    expect(checks()[0]?.lock_id).toBe(locks()[0]!.id)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)

    await record(event)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
  })
})

describe("what is not an attempt", () => {
  it("a renewal Stripe collected on its own", async () => {
    stripeState.invoiceReason = "subscription_cycle"
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(checks()).toHaveLength(0)
    expect(locks()).toHaveLength(0)
    expect(fake.judged).toEqual([])
  })

  it("an auto-recharge the card on file made", async () => {
    await record(failed("fp_a", { declineCode: "test_lock", pi: { metadata: { kind: "auto_recharge" } } }))
    expect(checks()).toHaveLength(0)
    expect(fake.judged).toEqual([])
  })

  it("a customer no account is known for, which is said in the log", async () => {
    mocks.customers = {}
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(checks()).toHaveLength(0)
    expect(fake.judged).toEqual([])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("on customer cus_buyer names no account; it was not checked"))
  })

  it("any other Stripe event", async () => {
    await record({ id: "evt_x", type: "invoice.paid", data: { object: {} } } as unknown as Stripe.Event)
    expect(checks()).toHaveLength(0)
    expect(stripeState.calls).toHaveLength(0)
  })
})

describe("a payment for an organization", () => {
  it("counts for the member who started its Checkout, and closes only the pages that member opened", async () => {
    mocks.customers = {}
    stripeState.checkoutActor = BUYER
    stripeState.openSessions = ["cs_mine", "cs_colleague"]
    stripeState.sessionOpeners = { cs_mine: BUYER, cs_colleague: OTHER }
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(checks()[0]).toMatchObject({ user_id: BUYER, outcome: "locked", stripe_customer_id: "cus_buyer" })
    expect(locks()[0]).toMatchObject({ user_id: BUYER })
    expect(stripeState.expired).toEqual(["cs_mine"])
  })
})

// Two Checkouts opened at once used to leave an account's second customer with
// no row, and the attempts made on it went unchecked: the server names the
// account on every customer it makes, and that name is read when no row is.
describe("a payment on a customer no row maps", () => {
  beforeEach(() => {
    mocks.customers = {}
    stripeState.customerMetadata = { cus_buyer: { userId: BUYER } }
    db.tables.profiles = [{ id: BUYER, created_at: hoursAgo(1) }]
  })

  it("counts for the account the server named on the customer, and closes every page on it", async () => {
    stripeState.openSessions = ["cs_1", "cs_2"]
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(checks()[0]).toMatchObject({ user_id: BUYER, outcome: "locked", stripe_customer_id: "cus_buyer" })
    expect(locks()[0]).toMatchObject({ user_id: BUYER })
    expect(stripeState.expired).toEqual(["cs_1", "cs_2"])
  })

  it("one that went through is on the account's record", async () => {
    await record(paid("fp_a"))
    expect(checks()[0]).toMatchObject({ user_id: BUYER, outcome: "paid", succeeded: true, stripe_customer_id: "cus_buyer" })
    expect(fake.judged.map((ctx) => ctx.userId)).toContain(BUYER)
  })

  it("names nobody when the account named is gone", async () => {
    db.tables.profiles = []
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(checks()).toHaveLength(0)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("names no account"))
  })

  it("is asked for again when Stripe cannot say whose the customer is, even asked twice", async () => {
    stripeState.failCustomerReads = 2
    const event = failed("fp_a", { declineCode: "test_lock" })
    expect((await record(event)).retry).toBe(true)
    expect(checks()).toHaveLength(0)
    expect((await record(event)).retry).toBe(false)
    expect(checks()[0]).toMatchObject({ user_id: BUYER, outcome: "locked" })
  })

  it("an organization's customer, which names its organization and the member who made it, is not taken for that member's", async () => {
    stripeState.customerMetadata = { cus_buyer: { orgId: "org-1", createdByUserId: BUYER } }
    await record(failed("fp_a", { declineCode: "test_lock" }))
    expect(checks()).toHaveLength(0)
  })
})

describe("an attempt Stripe or the database could not answer for", () => {
  it("whose invoice Stripe cannot tell, even asked twice: nothing is written and the event is asked for again", async () => {
    stripeState.failInvoiceLookup = true
    const event = failed("fp_a", { declineCode: "test_lock" })
    const result = await record(event)
    expect(result.retry).toBe(true)
    expect(checks()).toHaveLength(0)
    expect(stripeState.calls.filter((c) => c === "invoicePayments.list")).toHaveLength(2)

    stripeState.failInvoiceLookup = false
    expect((await record(event)).retry).toBe(false)
    expect(checks()[0]).toMatchObject({ outcome: "locked", rule: TEST_RULE })
    expect(locks()).toHaveLength(1)
  })

  it("whose charge cannot be read is not written without it while the event is young", async () => {
    const event = failed("fp_a", { declineCode: "test_lock" })
    stripeState.failChargeReads = 2
    expect((await record(event)).retry).toBe(true)
    expect(checks()).toHaveLength(0)

    expect((await record(event)).retry).toBe(false)
    expect(checks()[0]).toMatchObject({ outcome: "locked", rule: TEST_RULE, refused_by: "bank" })
  })

  it("is read a second time before giving up: one refused read costs nothing", async () => {
    stripeState.failChargeReads = 1
    expect((await record(failed("fp_a", { declineCode: "test_lock" }))).retry).toBe(false)
    expect(checks()[0]).toMatchObject({ outcome: "locked", refused_by: "bank" })
  })

  it("whose facts the database cannot give is asked for again, and finished by the next delivery", async () => {
    const event = failed("fp_a", { declineCode: "test_lock" })
    db.failReads = new Set(["payment_checks"])
    expect((await record(event)).retry).toBe(true)
    db.failReads = new Set()
    expect((await record(event)).retry).toBe(false)
    expect(checks()).toHaveLength(1)
    expect(locks()).toHaveLength(1)
    expect(mocks.notifyPurchaseLock).toHaveBeenCalledTimes(1)
  })

  it("too old to ask for again is read with what the event carries, and never asked for again", async () => {
    stripeState.failChargeReads = 2
    const first = await record(failed("fp_a", { hoursAgo: 7 }))
    expect(first.retry).toBe(false)
    expect(checks()[0]).toMatchObject({ outcome: "retry", refused_by: "other", decline_code: "generic_decline", card_key: cardKeyOf("fp_a") })

    stripeState.failInvoiceLookup = true
    expect((await record(failed("fp_b", { hoursAgo: 7 }))).retry).toBe(false)
    expect(checks()).toHaveLength(1)

    stripeState.failInvoiceLookup = false
    db.failReads = new Set(["payment_checks"])
    expect((await record(failed("fp_c", { hoursAgo: 7 }))).retry).toBe(false)
  })
})

describe("the plan and the upgrade", () => {
  it("are told apart by the invoice the payment belongs to", async () => {
    stripeState.invoiceReason = "subscription_create"
    await record(failed("fp_a"))
    stripeState.invoiceReason = "subscription_update"
    await record(failed("fp_a"))
    stripeState.invoiceReason = undefined
    await record(failed("fp_a"))
    expect(checks().map((c) => c.product)).toEqual(["plan", "upgrade", "credits"])
  })
})

describe("a plan payment whose invoice Stripe has not joined to it yet", () => {
  // Stripe sends the payment's event before the invoice it paid says so (production, 2026-12-02: a $12 plan asked at 1.4 s was read as credits).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] })
    vi.setSystemTime(NOW)
    stripeState.invoiceReason = "subscription_create"
  })

  /** Recorded with the waits between asks run through. */
  async function recordWaiting(event: Stripe.Event) {
    const pending = record(event)
    await vi.advanceTimersByTimeAsync(60_000)
    return pending
  }

  it("is read as the plan once the invoice is there, never as a credit purchase", async () => {
    stripeState.invoiceJoinedAfterAsks = 2
    const result = await recordWaiting(paid("fp_a"))
    expect(result.retry).toBe(false)
    expect(checks()).toHaveLength(1)
    expect(checks()[0]).toMatchObject({ product: "plan" })
    expect(stripeState.calls.filter((c) => c === "invoicePayments.list")).toHaveLength(3)
  })

  it("is not written while it is in no invoice and on no Checkout page, and the event is asked for again", async () => {
    stripeState.invoiceJoinedAfterAsks = 1_000
    const event = paid("fp_a")
    expect((await recordWaiting(event)).retry).toBe(true)
    expect(checks()).toHaveLength(0)
    expect(fake.judged).toEqual([])

    stripeState.invoiceJoinedAfterAsks = 0
    expect((await recordWaiting(event)).retry).toBe(false)
    expect(checks()[0]).toMatchObject({ product: "plan" })
  })

  it("does not wait for a credit purchase: its own Checkout page says what it is at once", async () => {
    stripeState.invoiceReason = undefined
    await record(paid("fp_a"))
    expect(checks()[0]).toMatchObject({ product: "credits" })
    expect(stripeState.calls.filter((c) => c === "invoicePayments.list")).toHaveLength(1)
  })
})
