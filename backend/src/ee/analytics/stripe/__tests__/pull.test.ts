import { describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import { pullSince, pullStripe, STRIPE_KINDS, type KindPull, type PullState, type StripeKind, type StripeSource } from "../pull.js"
import type { StripeRow } from "../rows.js"
import { isLiveKey, stripeSource } from "../source.js"

const NOW = Date.parse("2026-11-28T02:30:00Z")
const LAST_NIGHT = "2026-11-27T02:30:00Z"
const AT = 1_785_000_000

const charge = (id: string) => ({ id, object: "charge", amount: 1000, amount_refunded: 0, currency: "usd", status: "succeeded", paid: true, disputed: false, created: AT, customer: "cus_1" })
const invoice = (id: string, lines: unknown) => ({ id, object: "invoice", customer: "cus_1", amount_due: 1, amount_paid: 1, amount_remaining: 0, total: 1, currency: "usd", attempt_count: 1, attempted: true, status: "paid", created: AT, lines })
const lineItem = (id: string) => ({ id, amount: 1, currency: "usd", quantity: 1, parent: null, period: { start: AT, end: AT } })

async function* each<T>(list: readonly T[]): AsyncIterable<T> {
  for (const item of list) yield item
}

function setup(objects: Partial<Record<StripeKind, unknown[]>>, over: { states?: Map<StripeKind, PullState>; fail?: StripeKind; more?: unknown[] } = {}) {
  const asked: [StripeKind, number | null][] = []
  const written: { table: string; rows: readonly StripeRow[] }[] = []
  const saved: KindPull[] = []
  const source: StripeSource = {
    list: (kind, since) => {
      asked.push([kind, since])
      if (over.fail === kind) throw new Error("rate limited")
      return each(objects[kind] ?? [])
    },
    invoiceLines: () => each((over.more ?? []) as Stripe.InvoiceLineItem[]),
  }
  return {
    asked, written, saved,
    deps: {
      source,
      state: { read: async () => over.states ?? new Map<StripeKind, PullState>(), save: async (r: KindPull) => { saved.push(r) } },
      upsert: async (table: string, rows: readonly StripeRow[]) => { written.push({ table, rows }) },
      now: () => NOW,
    },
  }
}

describe("where a kind is read from", () => {
  it("is the beginning, until it was once read in full", () => {
    expect(pullSince("charges", undefined, NOW)).toBeNull()
    expect(pullSince("charges", { full: false, lastAt: null }, NOW)).toBeNull()
    expect(pullSince("charges", { full: true, lastAt: null }, NOW)).toBeNull()
  })

  it("is the last days of it after that, as long before the last read as it can still change", () => {
    expect(pullSince("charges", { full: true, lastAt: LAST_NIGHT }, NOW)).toBe(Math.floor(NOW / 1000) - 131 * 86_400)
  })

  it("leaves out no night that was missed, however many", () => {
    expect(pullSince("charges", { full: true, lastAt: "2026-06-01T02:30:00Z" }, NOW)).toBe(Date.parse("2026-06-01T02:30:00Z") / 1000 - 130 * 86_400)
    // A clock that was ahead then.
    expect(pullSince("charges", { full: true, lastAt: "2026-12-24T02:30:00Z" }, NOW)).toBe(Math.floor(NOW / 1000) - 130 * 86_400)
  })

  it("is everything for subscriptions, since any of them can change, and thirty days for events, since Stripe keeps no more", () => {
    expect(pullSince("subscriptions", { full: true, lastAt: LAST_NIGHT }, NOW)).toBeNull()
    expect(pullSince("events", undefined, NOW)).toBe(Math.floor(NOW / 1000) - 30 * 86_400)
    expect(pullSince("events", { full: true, lastAt: LAST_NIGHT }, NOW)).toBe(Math.floor(NOW / 1000) - 31 * 86_400)
  })
})

describe("pullStripe", () => {
  it("says of every row when it was written, whenever it is of: what reads on goes by that", async () => {
    const { deps, written } = setup({ charges: [charge("ch_1")], invoices: [invoice("in_1", { data: [lineItem("il_1")], has_more: false })] })
    await pullStripe(deps)
    expect(written.flatMap((w) => w.rows.map((r) => [r.id, r.pulled_at]))).toEqual([["ch_1", "2026-11-28T02:30:00.000Z"], ["in_1", "2026-11-28T02:30:00.000Z"], ["il_1", "2026-11-28T02:30:00.000Z"]])
  })

  it("reads every kind and keeps its rows in its table", async () => {
    const { deps, written, saved } = setup({ charges: [charge("ch_1"), charge("ch_2")], invoices: [invoice("in_1", { data: [lineItem("il_1")], has_more: false })] })
    const results = await pullStripe(deps)
    expect(results.map((r) => r.kind)).toEqual([...STRIPE_KINDS])
    // What a plan is invoiced for is read after the plan.
    expect(STRIPE_KINDS.indexOf("subscriptions")).toBeLessThan(STRIPE_KINDS.indexOf("invoices"))
    expect(written.map((w) => [w.table, w.rows.map((r) => r.id)])).toEqual([
      ["stripe_charges", ["ch_1", "ch_2"]],
      ["stripe_invoices", ["in_1"]],
      ["stripe_invoice_lines", ["il_1"]],
    ])
    expect(saved.find((s) => s.kind === "charges")).toMatchObject({ status: "ok", rows: 2, full: true })
  })

  it("asks for the rest of an invoice's lines when its list is cut short", async () => {
    const { deps, written } = setup({ invoices: [invoice("in_1", { data: [lineItem("il_1")], has_more: true })] }, { more: [lineItem("il_1"), lineItem("il_2")] })
    await pullStripe(deps)
    expect(written.find((w) => w.table === "stripe_invoice_lines")!.rows.map((r) => r.id)).toEqual(["il_1", "il_2"])
  })

  it("keeps an object listed twice once", async () => {
    const { deps, written } = setup({ charges: [charge("ch_1"), charge("ch_1")] })
    await pullStripe(deps)
    expect(written[0]!.rows).toHaveLength(1)
  })

  it("writes many rows in parts", async () => {
    const { deps, written } = setup({ charges: Array.from({ length: 1_200 }, (_, i) => charge(`ch_${i}`)) })
    await pullStripe(deps)
    expect(written.filter((w) => w.table === "stripe_charges").map((w) => w.rows.length)).toEqual([500, 500, 200])
  })

  it("goes on when one kind fails, and reads that kind in full again the next night", async () => {
    const { deps, saved, written } = setup({ refunds: [] , charges: [charge("ch_1")] }, { fail: "charges", states: new Map([["charges", { full: false, lastAt: null }]]) })
    const results = await pullStripe(deps)
    expect(results.find((r) => r.kind === "charges")).toMatchObject({ status: "failed", problem: "rate limited" })
    expect(results.filter((r) => r.status === "ok")).toHaveLength(STRIPE_KINDS.length - 1)
    expect(saved).toHaveLength(STRIPE_KINDS.length)
    expect(written).toHaveLength(0)
  })

  it("has read every kind whole once each was read: of the events, the thirty days there are", async () => {
    const { deps } = setup({ charges: [charge("ch_1")] })
    const results = await pullStripe(deps)
    expect(results.filter((r) => !r.full).map((r) => r.kind)).toEqual([])
  })

  it("asks for the last days only of a kind that was read in full", async () => {
    const { deps, asked, saved } = setup({}, { states: new Map([["balance", { full: true, lastAt: LAST_NIGHT }]]) })
    await pullStripe(deps)
    expect(asked.find(([kind]) => kind === "balance")![1]).toBe(Math.floor(NOW / 1000) - 36 * 86_400)
    expect(saved.find((s) => s.kind === "balance")).toMatchObject({ full: false, startedAt: NOW })
    expect(asked.find(([kind]) => kind === "refunds")![1]).toBeNull()
  })
})

describe("what is asked of Stripe", () => {
  it("is lists only: nothing is created or changed there", () => {
    const list = vi.fn((_: unknown) => each([]))
    const resource = { list, listLineItems: list }
    const stripe = { balanceTransactions: resource, charges: resource, refunds: resource, disputes: resource, invoices: resource, subscriptions: resource, events: resource } as unknown as Stripe
    const source = stripeSource(stripe)
    for (const kind of STRIPE_KINDS) source.list(kind, 123)
    source.invoiceLines("in_1")
    expect(list).toHaveBeenCalledTimes(STRIPE_KINDS.length + 1)
    expect(list.mock.calls[0]![0]).toEqual({ limit: 100, created: { gte: 123 } })
    expect(list.mock.calls[STRIPE_KINDS.indexOf("subscriptions")]![0]).toEqual({ limit: 100, status: "all" })
  })

  it("asks from the beginning when there is no moment", () => {
    const list = vi.fn((_: unknown) => each([]))
    stripeSource({ charges: { list } } as unknown as Stripe).list("charges", null)
    expect(list.mock.calls[0]![0]).toEqual({ limit: 100 })
  })

  it("reads the live account only, never a test one", () => {
    expect(isLiveKey("sk_live_abc")).toBe(true)
    expect(isLiveKey("rk_live_abc")).toBe(true)
    expect(isLiveKey("sk_test_abc")).toBe(false)
    expect(isLiveKey("")).toBe(false)
  })
})
