import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PaymentRow } from "../../journey/dashboard-reads.js"
import { liveSetOf } from "../../journey/payment-liveness.js"

const h = vi.hoisted(() => ({ answer: { data: null as unknown, error: null as { message: string } | null }, calls: [] as unknown[] }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async (name: string, args: unknown) => {
      h.calls.push([name, args])
      return h.answer
    },
  },
}))

import { matchWithProvider, readPersonMoney, type ProviderMoney } from "../person-money.js"

const USER = "33333333-3333-4333-8333-333333333333"
const RANGE = { from: "2026-11-01T00:00:00.000Z", to: "2026-11-29T00:00:00.000Z" }
const usd = (paid: number, returned: number, fees: number, net: number) => ({ currency: "usd", paid_minor: paid, returned_minor: returned, fees_minor: fees, net_minor: net })

beforeEach(() => {
  h.calls = []
  h.answer = { data: null, error: null }
})

describe("readPersonMoney", () => {
  it("is what the provider has of the account, in dollars, for the period and in all", async () => {
    h.answer.data = { until: "2026-11-28T02:31:00Z", period: [usd(1000, 1900, 1559, -2459)], all: [usd(3900, 1900, 1673, 327)] }
    expect(await readPersonMoney(USER, RANGE)).toEqual({
      until: "2026-11-28T02:31:00Z",
      period: { paid: 10, returned: 19, fees: 15.59, net: -24.59 },
      all: { paid: 39, returned: 19, fees: 16.73, net: 3.27 },
    })
    expect(h.calls).toEqual([["analytics_person_money", { p_user: USER, p_from: RANGE.from, p_to: RANGE.to }]])
  })

  it("is zeros of an account that never paid, and nothing before the first night", async () => {
    h.answer.data = { until: "2026-11-28T02:31:00Z", period: [], all: [] }
    expect((await readPersonMoney(USER, RANGE))!.period).toEqual({ paid: 0, returned: 0, fees: 0, net: 0 })
    h.answer.data = { until: null, period: [], all: [] }
    expect(await readPersonMoney(USER, RANGE)).toBeNull()
  })

  it("says nothing rather than add up two currencies", async () => {
    h.answer.data = { until: "2026-11-28T02:31:00Z", period: [usd(1000, 0, 59, 941)], all: [usd(1000, 0, 59, 941), { ...usd(500, 0, 20, 480), currency: "eur" }] }
    expect(await readPersonMoney(USER, RANGE)).toBeNull()
  })

  it("throws when it could not be read", async () => {
    h.answer = { data: null, error: { message: "timeout" } }
    await expect(readPersonMoney(USER, RANGE)).rejects.toThrow("timeout")
  })
})

describe("matchWithProvider", () => {
  const live = liveSetOf([], null)
  const row = (id: string, over: Partial<PaymentRow> = {}): PaymentRow =>
    ({ id, stripe_transaction_id: `pi_${id}`, type: "topup", amount_usd: "20.00", credits_granted: 100, tier: null, status: "completed", created_at: "2026-11-10T10:00:00Z", receipt_url: null, ...over }) as PaymentRow
  const money = (paid: number, returned: number): ProviderMoney => {
    const all = { paid, returned, fees: 1, net: paid - returned - 1 }
    return { until: "2026-11-28T02:31:00Z", period: all, all }
  }
  const of = (...rows: PaymentRow[]) => ({ rows, truncated: false })

  it("matches when what was recorded is what the provider has, after what was returned", () => {
    expect(matchWithProvider(money(20, 5), of(row("a"), row("b", { type: "refund", amount_usd: "-5.00" })), live)).toEqual({ until: "2026-11-28T02:31:00Z", recorded: 15, provider: 15, matches: true })
  })

  it("does not, by a cent", () => {
    expect(matchWithProvider(money(20.01, 0), of(row("a")), live)).toMatchObject({ recorded: 20, provider: 20.01, matches: false })
  })

  it("does not count a payment the provider was not asked about yet", () => {
    expect(matchWithProvider(money(20, 0), of(row("a"), row("today", { created_at: "2026-11-28T09:00:00Z" })), live)).toMatchObject({ recorded: 20, matches: true })
  })

  it("counts one the provider had as it was read and the app wrote moments later, where the provider has it", () => {
    const late = row("late", { created_at: "2026-11-28T02:33:00Z" })
    expect(matchWithProvider(money(40, 0), of(row("a"), late), live)).toEqual({ until: "2026-11-28T02:31:00Z", recorded: 40, provider: 40, matches: true })
    expect(matchWithProvider(money(20, 0), of(row("a"), late), live)).toMatchObject({ recorded: 20, matches: true })
    // Their first payment.
    expect(matchWithProvider(money(20, 0), of(late), live)).toMatchObject({ recorded: 20, matches: true })
    // Where neither is what the provider has, what was recorded until then is told.
    expect(matchWithProvider(money(30, 0), of(row("a"), late), live)).toMatchObject({ recorded: 20, provider: 30, matches: false })
  })

  it("says nothing of who never paid, or when the payments were not read whole", () => {
    expect(matchWithProvider(money(0, 0), of(), live)).toBeNull()
    expect(matchWithProvider(money(20, 0), { rows: [row("a")], truncated: true }, live)).toBeNull()
  })

  it("says so when the provider has a payment the app does not", () => {
    expect(matchWithProvider(money(20, 0), of(), live)).toMatchObject({ recorded: 0, provider: 20, matches: false })
  })
})
