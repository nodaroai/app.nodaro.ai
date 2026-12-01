/**
 * A plan's first payment gets its row in `transactions` from its paid invoice
 * (`billing_reason = subscription_create`). Stripe sends that invoice and
 * `customer.subscription.created` in no set order, and the invoice used to be
 * skipped when it came first: the subscription was not recorded yet, so the
 * payment was never written. While the invoice is recent, it now asks Stripe
 * for the event again, and the next delivery finds the subscription.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { TIER_CREDITS } from "../stripe-config.js"

const { mockFrom, mockRpc, selectResponses, resetMockState } = vi.hoisted(() => {
  const selectResponses = new Map<string, Array<{ data: unknown; error: unknown }>>()

  function shiftResponse(table: string): { data: unknown; error: unknown } {
    const queue = selectResponses.get(table)
    if (!queue || queue.length === 0) return { data: null, error: { code: "PGRST116" } }
    if (queue.length === 1) return queue[0]
    return queue.shift()!
  }

  function createChain(table: string) {
    const chain: Record<string, unknown> = {}
    const self = () => chain
    for (const m of ["select", "eq", "neq", "in", "not", "is", "limit", "insert", "update", "upsert"]) chain[m] = vi.fn(self)
    chain.single = vi.fn(() => Promise.resolve(shiftResponse(table)))
    chain.maybeSingle = vi.fn(() => Promise.resolve(shiftResponse(table)))
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null })
    return chain
  }

  const mockFrom = vi.fn().mockImplementation((table: string) => createChain(table))
  const mockRpc = vi.fn().mockResolvedValue({ data: null, error: null })

  function resetMockState() {
    selectResponses.clear()
    mockFrom.mockClear()
    mockRpc.mockReset()
    mockRpc.mockResolvedValue({ data: null, error: null })
  }

  return { mockFrom, mockRpc, selectResponses, resetMockState }
})

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: mockFrom, auth: { getUser: vi.fn() }, rpc: mockRpc },
}))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/ee/billing/stripe-client.js", () => ({ getStripe: () => ({ invoices: { listLineItems: vi.fn() } }) }))
vi.mock("@/ee/billing/credits.js", () => ({ CreditsService: { logTransaction: vi.fn().mockResolvedValue(true) } }))
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/billing/signup-grant.js", () => ({
  activateSignupGrantOnPurchase: vi.fn().mockResolvedValue({ activated: false, state: "granted" }),
}))
vi.mock("@/ee/lib/account-blocking.js", () => ({
  releaseQuietStopOnPurchase: vi.fn().mockResolvedValue({ released: false }),
}))

import { handleInvoicePaid } from "../provision-credits.js"
import { StripeEventRetryError } from "../stripe-event-retry.js"

const USER = "00000000-0000-4000-8000-000000000001"
const HOUR = 3_600_000

function mockSelect(table: string, data: unknown, error: unknown = null) {
  const queue = selectResponses.get(table) ?? []
  queue.push({ data, error })
  selectResponses.set(table, queue)
}

function paymentRows(): Array<Record<string, unknown>> {
  return mockFrom.mock.calls.flatMap((call: unknown[], i: number) => {
    if (call[0] !== "transactions") return []
    const chain = mockFrom.mock.results[i]?.value as Record<string, { mock: { calls: Array<[Record<string, unknown>]> } }>
    return [...(chain?.upsert?.mock.calls ?? []), ...(chain?.insert?.mock.calls ?? [])].map((c) => c[0])
  })
}

function firstInvoice(overrides: Record<string, unknown> = {}) {
  return {
    invoiceId: "in_first_1",
    subscriptionId: "sub_new",
    stripeCustomerId: "cus_001",
    amountPaid: 2900,
    metadata: null,
    billingReason: "subscription_create",
    paidAt: Date.now() - 60_000,
    ...overrides,
  }
}

beforeEach(() => {
  resetMockState()
})

describe("invoice.paid (subscription_create): a plan's first payment", () => {
  it("is recorded under its invoice once the subscription is there", async () => {
    mockSelect("subscriptions", { tier: "standard", user_id: USER, status: "active", plan_granted: true })

    await handleInvoicePaid(firstInvoice())

    expect(paymentRows()).toEqual([
      expect.objectContaining({ user_id: USER, stripe_transaction_id: "in_first_1", type: "subscription", amount_usd: 29, credits_granted: TIER_CREDITS.standard, tier: "standard" }),
    ])
  })

  it("arriving before its subscription is recorded, it asks Stripe for the event again and writes nothing", async () => {
    await expect(handleInvoicePaid(firstInvoice())).rejects.toBeInstanceOf(StripeEventRetryError)
    expect(paymentRows()).toEqual([])
  })

  it("a subscription read that fails asks Stripe for the event again", async () => {
    mockSelect("subscriptions", null, { code: "57014", message: "statement timeout" })

    await expect(handleInvoicePaid(firstInvoice())).rejects.toBeInstanceOf(StripeEventRetryError)
  })

  it("a day after it was paid, it still waits: an outage of a day ends with both events", async () => {
    await expect(handleInvoicePaid(firstInvoice({ paidAt: Date.now() - 25 * HOUR }))).rejects.toBeInstanceOf(StripeEventRetryError)
  })

  it("two days after it was paid, a subscription that never got recorded is no longer waited for", async () => {
    await expect(handleInvoicePaid(firstInvoice({ paidAt: Date.now() - 49 * HOUR }))).resolves.toBeUndefined()
    expect(paymentRows()).toEqual([])
  })

  it("an invoice that is neither a first payment nor a renewal is skipped as before when its subscription is unknown", async () => {
    await expect(handleInvoicePaid(firstInvoice({ billingReason: "manual" }))).resolves.toBeUndefined()
    expect(paymentRows()).toEqual([])
  })
})
