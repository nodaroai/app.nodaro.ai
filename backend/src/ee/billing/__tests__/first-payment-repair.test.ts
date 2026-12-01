import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))

import { recordMissedFirstPayments, type FirstInvoice, type PaymentRow, type RecordedSubscription, type RepairDeps } from "../first-payment-repair.js"
import { STRIPE_PRODUCTS, TIER_CREDITS } from "../stripe-config.js"

const USER = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"

function invoice(id: string, overrides: Partial<FirstInvoice> = {}): FirstInvoice {
  return { id, subscriptionId: `sub_${id}`, paymentIntentId: `pi_${id}`, amountPaidMinor: 1200, paidAt: "2026-11-26T10:00:05.000Z", ...overrides }
}

interface World {
  readonly invoices: readonly FirstInvoice[]
  readonly recorded?: readonly string[]
  readonly charges?: Readonly<Record<string, readonly string[]>>
  readonly subscriptions?: Readonly<Record<string, RecordedSubscription>>
  readonly prices?: Readonly<Record<string, readonly string[]>>
}

function deps(world: World) {
  const written: PaymentRow[] = []
  const calls = { subscriptions: 0, linePrices: 0, write: 0 }
  const d: RepairDeps = {
    firstInvoices: async () => world.invoices,
    recorded: async (ids) => new Set(ids.filter((id) => (world.recorded ?? []).includes(id))),
    chargesOf: async (intents) => new Map(intents.flatMap((pi) => (world.charges?.[pi] ? [[pi, world.charges[pi]!] as const] : []))),
    subscriptions: async (ids) => {
      calls.subscriptions += 1
      return new Map(ids.flatMap((id) => (world.subscriptions?.[id] ? [[id, world.subscriptions[id]!] as const] : [])))
    },
    linePrices: async (ids) => {
      calls.linePrices += 1
      return new Map(ids.flatMap((id) => (world.prices?.[id] ? [[id, world.prices[id]!] as const] : [])))
    },
    write: async (rows) => {
      calls.write += 1
      written.push(...rows)
      return rows.length
    },
  }
  return { d, written, calls }
}

const granted = (userId = USER): RecordedSubscription => ({ userId, granted: true })

describe("recordMissedFirstPayments", () => {
  it("writes a missed first payment as invoice.paid would, with the plan its own line paid for, dated when it was paid", async () => {
    // The subscription has since moved to another plan: the row still says what the invoice paid for.
    const { d, written } = deps({
      invoices: [invoice("in_a")],
      subscriptions: { sub_in_a: granted() },
      prices: { in_a: [STRIPE_PRODUCTS.basic.monthly] },
    })

    const report = await recordMissedFirstPayments(d)

    expect(report).toEqual({ written: 1, left: { notGranted: 0, noPlan: 0 } })
    expect(written).toEqual([
      { user_id: USER, stripe_transaction_id: "in_a", type: "subscription", amount_usd: 12, credits_granted: TIER_CREDITS.basic, tier: "basic", status: "completed", created_at: "2026-11-26T10:00:05.000Z" },
    ])
  })

  it("leaves a first payment already recorded under its invoice, its payment or one of its charges", async () => {
    const { d, written, calls } = deps({
      invoices: [invoice("in_by_invoice"), invoice("in_by_intent"), invoice("in_by_charge")],
      recorded: ["in_by_invoice", "pi_in_by_intent", "ch_2"],
      charges: { pi_in_by_charge: ["ch_1", "ch_2"] },
    })

    expect(await recordMissedFirstPayments(d)).toEqual({ written: 0, left: { notGranted: 0, noPlan: 0 } })
    expect(written).toEqual([])
    expect(calls).toEqual({ subscriptions: 0, linePrices: 0, write: 0 })
  })

  it("writes nothing for a subscription not recorded, never granted, or of nobody", async () => {
    const { d, written } = deps({
      invoices: [invoice("in_unknown"), invoice("in_refused"), invoice("in_nobody")],
      subscriptions: { sub_in_refused: { userId: OTHER, granted: false }, sub_in_nobody: { userId: null, granted: true } },
      prices: { in_unknown: [STRIPE_PRODUCTS.pro.monthly], in_refused: [STRIPE_PRODUCTS.pro.monthly], in_nobody: [STRIPE_PRODUCTS.pro.monthly] },
    })

    expect(await recordMissedFirstPayments(d)).toEqual({ written: 0, left: { notGranted: 3, noPlan: 0 } })
    expect(written).toEqual([])
  })

  it("writes nothing for an invoice whose lines name no plan", async () => {
    const { d, written } = deps({
      invoices: [invoice("in_odd"), invoice("in_no_lines")],
      subscriptions: { sub_in_odd: granted(), sub_in_no_lines: granted() },
      prices: { in_odd: ["price_not_a_plan"] },
    })

    expect(await recordMissedFirstPayments(d)).toEqual({ written: 0, left: { notGranted: 0, noPlan: 2 } })
    expect(written).toEqual([])
  })

  it("takes the first line that names a plan", async () => {
    const { d, written } = deps({
      invoices: [invoice("in_two", { amountPaidMinor: 2900 })],
      subscriptions: { sub_in_two: granted() },
      prices: { in_two: ["price_not_a_plan", STRIPE_PRODUCTS.standard.monthly] },
    })

    await recordMissedFirstPayments(d)

    expect(written.map((r) => [r.tier, r.amount_usd, r.credits_granted])).toEqual([["standard", 29, TIER_CREDITS.standard]])
  })
})
