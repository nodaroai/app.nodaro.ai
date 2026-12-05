/**
 * What the payment-guard tests share: the two tables of migration 897 in
 * memory, with the event's unique key and the one-open-lock index standing in
 * as the database enforces them, beside the tables the guard reads; and a
 * FAKE purchase policy whose rules are invented for the tests (see `fake`).
 * The deployment's real policy is not in this repository, and nothing here
 * says what it decides.
 */
import { randomUUID } from "node:crypto"
import { memorySupabase, type MemoryDb, type Row } from "../../../../test/memory-tables.js"
import type { PaymentAttempt } from "../attempt.js"
import {
  clearPurchasePolicyForTests,
  registerPurchasePolicy,
  type AttemptContext,
  type AttemptJudgement,
  type LinkContext,
  type LinkVia,
  type PolicyCheck,
  type PolicyDecision,
  type PolicyOtherLock,
  type PolicyVocabulary,
  type PurchasePolicy,
} from "../policy.js"

export const ENV = "production"
export const BUYER = "00000000-0000-4000-8000-00000000b001"
export const OTHER = "00000000-0000-4000-8000-00000000b002"
export const ADMIN = "00000000-0000-4000-8000-00000000a001"
export const NOW = new Date("2026-12-01T12:00:00.000Z")

export const db: MemoryDb = { tables: {} }

/** Every table the code under test asked for, in order. */
export const asked: string[] = []

export function resetDb(): void {
  db.tables = { purchase_locks: [], payment_checks: [], signup_signals: [], profiles: [], stripe_customers: [], subscriptions: [], transactions: [] }
  db.unique = {}
  db.missingTables = new Set()
  db.failReads = new Set()
  db.beforeWrite = {}
  db.defaults = {
    purchase_locks: () => ({ id: randomUUID(), released_at: null, released_by: null, freeze_spending: false }),
    payment_checks: () => ({
      id: randomUUID(),
      lock_id: null,
      succeeded: false,
      card_key: null,
      cardholder_key: null,
      stripe_event_id: null,
      stripe_customer_id: null,
      settled_at: null,
    }),
  }
  db.guards = {
    purchase_locks: ({ kind, row }) =>
      kind === "insert" && rows("purchase_locks").some((r) => r.user_id === row.user_id && r.runtime_env === row.runtime_env && r.released_at == null)
        ? { code: "23505", message: "duplicate key value violates unique constraint purchase_locks_one_open" }
        : null,
    // payment_checks_one_per_event: one row per Stripe event AND install.
    payment_checks: ({ kind, row }) =>
      kind === "insert" && row.stripe_event_id != null && rows("payment_checks").some((r) => r.stripe_event_id === row.stripe_event_id && r.runtime_env === row.runtime_env)
        ? { code: "23505", message: "duplicate key value violates unique constraint payment_checks_one_per_event" }
        : null,
  }
  asked.length = 0
}

export const rows = (table: string): Row[] => db.tables[table] ?? []

/** What Stripe holds, for the tests that go through it. */
export const stripeState = {
  charges: new Map<string, unknown>(),
  /** The billing reason of the payment's invoice; undefined = the payment belongs to no invoice. */
  invoiceReason: undefined as string | null | undefined,
  /** How many asks for the invoice find nothing before Stripe has joined it to the payment. */
  invoiceJoinedAfterAsks: 0,
  /** Asks for the invoice so far. */
  invoiceAsks: 0,
  /** A payment in no invoice was made on a Checkout page of its own (a one-time purchase). */
  ownCheckoutPage: true,
  failInvoiceLookup: false,
  openSessions: [] as string[],
  expired: [] as string[],
  /** The invoice of a plan change waiting on its payment, when there is one. */
  pendingUpgradeInvoice: null as string | null,
  voided: [] as string[],
  /** Who the Checkout a payment was made on names as its buyer (an organization pack), when it names one. */
  checkoutActor: null as string | null,
  /** How many of the next charge reads fail, as Stripe refuses a burst. */
  failChargeReads: 0,
  /** Who opened an open session, for the sessions of an organization's customer. */
  sessionOpeners: {} as Record<string, string>,
  /** Every read or write asked of Stripe, in order. */
  calls: [] as string[],
  /**
   * Each customer's metadata, as the server wrote it when it made the
   * customer: `{ userId }` for a person's, `{ orgId, createdByUserId }` for an
   * organization's. A customer not listed has none.
   */
  customerMetadata: {} as Record<string, Record<string, string>>,
  /** How many of the next customer reads fail. */
  failCustomerReads: 0,
  /** Whose purchase an open session is, for a person's own Checkout (its `metadata.userId`). */
  sessionBuyers: {} as Record<string, string>,
}

export function resetStripe(): void {
  stripeState.customerMetadata = {}
  stripeState.failCustomerReads = 0
  stripeState.sessionBuyers = {}
  stripeState.charges = new Map()
  stripeState.invoiceReason = undefined
  stripeState.invoiceJoinedAfterAsks = 0
  stripeState.invoiceAsks = 0
  stripeState.ownCheckoutPage = true
  stripeState.failInvoiceLookup = false
  stripeState.openSessions = []
  stripeState.expired = []
  stripeState.pendingUpgradeInvoice = null
  stripeState.voided = []
  stripeState.checkoutActor = null
  stripeState.failChargeReads = 0
  stripeState.sessionOpeners = {}
  stripeState.calls = []
}

/** The `stripe-client.js` module over `stripeState`. */
export const stripeModule = () => ({
  getStripe: () => ({
    customers: {
      retrieve: async (id: string) => {
        stripeState.calls.push("customers.retrieve")
        if (stripeState.failCustomerReads > 0) {
          stripeState.failCustomerReads -= 1
          throw new Error("rate limited")
        }
        return { id, object: "customer", metadata: stripeState.customerMetadata[id] ?? {} }
      },
    },
    invoicePayments: {
      list: async () => {
        stripeState.calls.push("invoicePayments.list")
        if (stripeState.failInvoiceLookup) throw new Error("stripe is down")
        stripeState.invoiceAsks += 1
        const reason = stripeState.invoiceReason
        const joined = stripeState.invoiceAsks > stripeState.invoiceJoinedAfterAsks
        return { data: reason === undefined || !joined ? [] : [{ invoice: { id: "in_1", billing_reason: reason } }] }
      },
    },
    charges: {
      retrieve: async (id: string) => {
        stripeState.calls.push("charges.retrieve")
        if (stripeState.failChargeReads > 0) {
          stripeState.failChargeReads -= 1
          throw new Error("rate limited")
        }
        const charge = stripeState.charges.get(id)
        if (!charge) throw new Error(`No such charge: ${id}`)
        return charge
      },
    },
    checkout: {
      sessions: {
        list: async (params: { payment_intent?: string } = {}) => {
          stripeState.calls.push("checkout.sessions.list")
          if (params.payment_intent) {
            if (stripeState.checkoutActor) return { data: [{ id: "cs_org", metadata: { actorUserId: stripeState.checkoutActor } }], has_more: false }
            // A plan's Checkout pays through its invoice and holds no payment of its own.
            const own = stripeState.ownCheckoutPage && stripeState.invoiceReason === undefined
            return { data: own ? [{ id: "cs_own", metadata: {} }] : [], has_more: false }
          }
          const open = stripeState.openSessions.filter((id) => !stripeState.expired.includes(id))
          const metadataOf = (id: string) => ({
            ...(stripeState.sessionOpeners[id] ? { actorUserId: stripeState.sessionOpeners[id] } : {}),
            ...(stripeState.sessionBuyers[id] ? { userId: stripeState.sessionBuyers[id] } : {}),
          })
          return { data: open.map((id) => ({ id, metadata: metadataOf(id) })), has_more: false }
        },
        expire: async (id: string) => {
          stripeState.calls.push("checkout.sessions.expire")
          stripeState.expired.push(id)
        },
      },
    },
    subscriptions: {
      retrieve: async (id: string) => ({ id, pending_update: stripeState.pendingUpgradeInvoice ? {} : null, latest_invoice: stripeState.pendingUpgradeInvoice }),
    },
    invoices: {
      voidInvoice: async (id: string) => {
        stripeState.voided.push(id)
      },
    },
  }),
})

/** The `lib/supabase.js` module over the tables above; each table asked for is noted in `asked`. */
export const supabaseModule = () => ({
  supabase: {
    from: (table: string) => {
      asked.push(table)
      return memorySupabase(db).from(table)
    },
  },
})

export const hoursAgo = (hours: number, from: Date = NOW): string => new Date(from.getTime() - hours * 3_600_000).toISOString()

let seq = 0

/** A failed attempt the bank declined, unless told otherwise. */
export function attempt(over: Partial<PaymentAttempt> = {}): PaymentAttempt {
  seq += 1
  return {
    eventId: `evt_${seq}`,
    livemode: true,
    occurredAt: NOW.toISOString(),
    customerId: "cus_buyer",
    paymentIntentId: "pi_1",
    chargeId: `ch_${seq}`,
    product: "plan",
    amountMinor: 1200,
    currency: "usd",
    succeeded: false,
    refusedBy: "bank",
    failureCode: "card_declined",
    declineCode: "generic_decline",
    cardKey: "card-a",
    cardholderKey: "name-a",
    cardBrand: "visa",
    cardLast4: "4242",
    ...over,
  }
}

/** A stored check row, as an earlier attempt left it. */
export function storedCheck(over: Row = {}): Row {
  seq += 1
  return {
    id: randomUUID(),
    user_id: BUYER,
    runtime_env: ENV,
    livemode: true,
    kind: "attempt",
    stripe_event_id: `evt_stored_${seq}`,
    purchase_ref: "pi_old",
    succeeded: false,
    card_key: "card-a",
    cardholder_key: "name-a",
    outcome: "retry",
    lock_id: null,
    occurred_at: hoursAgo(1),
    ...over,
  }
}

/** A lock of the fake policy, placed an hour ago for its `LOCK_HOURS`. */
export function storedLock(over: Row = {}): Row {
  return {
    id: randomUUID(),
    user_id: BUYER,
    runtime_env: ENV,
    reason: TEST_RULE,
    locked_at: hoursAgo(1),
    expires_at: hoursAgo(1 - LOCK_HOURS),
    freeze_spending: false,
    released_at: null,
    released_by: null,
    ...over,
  }
}

/** One sign-up row, every signal empty unless told otherwise. */
export function signal(userId: string, over: Row = {}): Row {
  return {
    user_id: userId,
    source: "claim",
    device_key: null,
    browser_key: null,
    ip_hash: null,
    cookie_key: null,
    domain_key: null,
    net_key_hash: null,
    created_at: hoursAgo(700),
    ...over,
  }
}

// ---------------------------------------------------------------------------
// The fake purchase policy. Its rules are invented and obviously so:
//
//   - an attempt whose decline code is `test_lock` locks its account
//     (rule TEST_RULE), for LOCK_HOURS; `test_freeze` does the same and also
//     refuses spending;
//   - an attempt whose decline code is `test_pair` locks (TEST_PAIR_RULE) when
//     the account has another `test_pair` attempt among those it is handed;
//   - an attempt whose failure code is `test_others` also locks every other
//     account with an attempt on the same card that no lock holds yet
//     (TEST_OTHER_RULE), from that account's earliest such attempt, and
//     refuses its spending; `test_others_soft` does the same but refuses
//     spending only if that account paid since the attempt judged;
//   - a linked account is one that shares any browser key with the asker.
//
// It notes every context it is handed (`fake.judged`, `fake.linked`), and a
// test may replace its answers (`fake.judgeAnswer`, `fake.linkAnswer`).
// ---------------------------------------------------------------------------

export const TEST_RULE = "test_rule"
export const TEST_PAIR_RULE = "test_pair_rule"
export const TEST_OTHER_RULE = "test_other_rule"
export const LOOK_BACK_HOURS = 10
export const LOCK_HOURS = 5
export const TEST_QUESTION = "test_question"
export const TEST_LINK = "test_link"

type LinkAnswer = { readonly lockId: string; readonly via: LinkVia } | null

export const fake = {
  judged: [] as AttemptContext[],
  linked: [] as LinkContext[],
  /** Replaces the fake's own judgement when set: any value, a malformed one included, or a throw. */
  judgeAnswer: null as ((ctx: AttemptContext, own: () => AttemptJudgement) => unknown) | null,
  /** Replaces the fake's own link rule when set: any value, a malformed one included, or a throw. */
  linkAnswer: null as ((ctx: LinkContext) => unknown) | null,
}

const decided = (outcome: PolicyDecision["outcome"], rule: string | null): PolicyDecision => ({
  steps: [{ question: TEST_QUESTION, answer: rule !== null }],
  outcome,
  rule,
})

function ruleFor(ctx: AttemptContext): string | null {
  const code = ctx.attempt.declineCode
  if (code === "test_lock" || code === "test_freeze") return TEST_RULE
  if (code === "test_pair" && ctx.account.some((c) => c.declineCode === "test_pair")) return TEST_PAIR_RULE
  return null
}

function othersFor(ctx: AttemptContext): PolicyOtherLock[] {
  const code = ctx.attempt.failureCode
  if (code !== "test_others" && code !== "test_others_soft") return []
  const soft = code === "test_others_soft"
  const byUser = new Map<string, PolicyCheck[]>()
  for (const check of ctx.card.filter((c) => c.lockId === null)) byUser.set(check.userId, [...(byUser.get(check.userId) ?? []), check])
  return [...byUser.entries()].map(([userId, checks]) => ({
    userId,
    rule: TEST_OTHER_RULE,
    hours: LOCK_HOURS,
    freezeSpending: !soft,
    freezeIfPaidSince: soft ? ctx.attempt.occurredAt : null,
    at: checks[0]!.occurredAt,
    checks: checks.map((c) => ({ id: c.id, decision: decided("locked", TEST_OTHER_RULE) })),
  }))
}

function ownJudgement(ctx: AttemptContext): AttemptJudgement {
  const rule = ruleFor(ctx)
  const others = othersFor(ctx)
  if (rule) {
    return {
      decision: decided("locked", rule),
      lock: { rule, hours: LOCK_HOURS, freezeSpending: ctx.attempt.declineCode === "test_freeze" },
      others,
    }
  }
  return { decision: decided(ctx.attempt.succeeded ? "paid" : "retry", null), lock: null, others }
}

export const FAKE_VOCABULARY: PolicyVocabulary = {
  questions: { [TEST_QUESTION]: { en: "Test question?", he: "Test question?" } },
  rules: {
    [TEST_RULE]: { en: "Test rule", he: "Test rule" },
    [TEST_PAIR_RULE]: { en: "Test pair rule", he: "Test pair rule" },
    [TEST_OTHER_RULE]: { en: "Test other rule", he: "Test other rule" },
  },
  details: {},
  alertReasons: {
    [TEST_RULE]: "the test rule matched",
    [TEST_PAIR_RULE]: "the test pair rule matched",
    [TEST_OTHER_RULE]: "the test other rule matched",
  },
  chart: { viewBox: "0 0 10 10", nodes: [], edges: [], turns: {}, heldPath: [] },
}

export const fakePolicy: PurchasePolicy = {
  id: "test-policy",
  lookBackHours: LOOK_BACK_HOURS,
  judgeAttempt(ctx: AttemptContext): AttemptJudgement {
    fake.judged.push(ctx)
    if (fake.judgeAnswer) return fake.judgeAnswer(ctx, () => ownJudgement(ctx)) as AttemptJudgement
    return ownJudgement(ctx)
  },
  linkedLock(ctx: LinkContext): LinkAnswer {
    fake.linked.push(ctx)
    if (fake.linkAnswer) return fake.linkAnswer(ctx) as LinkAnswer
    const mine = new Set(ctx.asker.signals.map((s) => s.browserKey).filter((k): k is string => k !== null))
    const hit = ctx.candidates.find((c) => c.signals.some((s) => s.browserKey !== null && mine.has(s.browserKey)))
    return hit ? { lockId: hit.lock.id, via: TEST_LINK } : null
  },
  vocabulary: () => FAKE_VOCABULARY,
}

/** Registers the fake policy, with nothing noted yet. Pair with `dropFakePolicy` after each test. */
export function useFakePolicy(): void {
  fake.judged = []
  fake.linked = []
  fake.judgeAnswer = null
  fake.linkAnswer = null
  registerPurchasePolicy(fakePolicy)
}

export function dropFakePolicy(): void {
  clearPurchasePolicyForTests()
}
