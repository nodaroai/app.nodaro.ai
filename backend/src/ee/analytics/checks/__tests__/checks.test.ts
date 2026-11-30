import { describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import type { BalanceRow } from "../../facts/money.js"
import { compareTotals, csvCells, minorOf, ourTotals, parseReport, reportDataEnd, stripeTotals } from "../stripe-report.js"
import { checkCostAgrees, checkModelCost, checkOldCredits, checkPayments, checkRecurring, checkRiskHolds } from "../compare.js"
import type { Results } from "../../compute.js"

const CSV = [
  "reporting_category,currency,count,gross,fee,net",
  "charge,usd,48,604.00,29.80,574.20",
  "refund,usd,4,-32.00,0.00,-32.00",
  '"fee",USD,2,-4.10,0.00,-4.10',
  "total,usd,54,567.90,29.80,538.10",
].join("\n")

const balance = (id: string, over: Partial<BalanceRow> = {}): BalanceRow => ({
  id, reporting_category: "charge", amount_minor: 1_000, fee_minor: 59, net_minor: 941, currency: "usd", source_id: null, created_at: "2026-11-10T00:00:00Z", ...over,
})

describe("Stripe's report", () => {
  it("is read without its own line of totals, in whole cents", () => {
    expect(parseReport(CSV)).toEqual([
      { category: "charge", currency: "usd", count: 48, grossMinor: 60_400, feeMinor: 2_980, netMinor: 57_420 },
      { category: "refund", currency: "usd", count: 4, grossMinor: -3_200, feeMinor: 0, netMinor: -3_200 },
      { category: "fee", currency: "usd", count: 2, grossMinor: -410, feeMinor: 0, netMinor: -410 },
    ])
  })

  it("is refused when it is not what it should be, rather than read as nothing", () => {
    expect(() => parseReport("a,b\n1,2")).toThrow(/columns/)
    expect(() => minorOf("twelve")).toThrow(/not an amount/)
  })

  it("has cells with commas and quotes in them", () => {
    expect(csvCells('a,"b, c","say ""hi""",')).toEqual(["a", "b, c", 'say "hi"', ""])
  })

  it.each([["0.07", 7], ["-0.07", -7], ["1234.5", 123_450], ["10", 1_000], ["-32.00", -3_200], ["1.005", 100]])("reads %s as %s cents", (text, cents) => {
    expect(minorOf(text)).toBe(cents)
  })

  it("is asked for, waited for and read with the account's key", async () => {
    const create = vi.fn(async () => ({ id: "frr_1", status: "pending" }))
    const retrieve = vi.fn().mockResolvedValueOnce({ id: "frr_1", status: "pending" }).mockResolvedValueOnce({ id: "frr_1", status: "succeeded", result: { url: "https://files.stripe.com/x" } })
    const stripe = { reporting: { reportRuns: { create, retrieve }, reportTypes: { retrieve: async () => ({ data_available_end: 99 }) } } } as unknown as Stripe
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(CSV))
    const rows = await stripeTotals(1, 2, { stripe, apiKey: "sk_live_x", fetch, sleep: async () => {} })
    expect(rows).toHaveLength(3)
    expect(create).toHaveBeenCalledWith({ report_type: "balance_change_from_activity.summary.1", parameters: { interval_start: 1, interval_end: 2 } })
    expect((fetch.mock.calls[0]![1].headers as Record<string, string>).authorization).toBe("Bearer sk_live_x")
    expect(await reportDataEnd(stripe)).toBe(99)
  })

  it("fails when Stripe could not make it", async () => {
    const stripe = { reporting: { reportRuns: { create: async () => ({ id: "frr_1", status: "failed", error: "no data" }) } } } as unknown as Stripe
    await expect(stripeTotals(1, 2, { stripe, apiKey: "k", sleep: async () => {} })).rejects.toThrow(/failed: no data/)
  })
})

describe("our totals against Stripe's", () => {
  it("take the movements of the stretch, the bank left out", () => {
    const rows = [balance("a"), balance("b"), balance("c", { created_at: "2026-12-01T00:00:00Z" }), balance("d", { reporting_category: "payout", amount_minor: -5_000 }), balance("e", { reporting_category: "fee", amount_minor: -30, fee_minor: 0, net_minor: -30 })]
    expect(ourTotals(rows, "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")).toEqual([
      { category: "charge", currency: "usd", count: 2, grossMinor: 2_000, feeMinor: 118, netMinor: 1_882 },
      { category: "fee", currency: "usd", count: 1, grossMinor: -30, feeMinor: 0, netMinor: -30 },
    ])
  })

  it("agree only to the cent", () => {
    const ours = ourTotals([balance("a")], "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")
    expect(compareTotals(ours, ours)).toMatchObject({ ok: true, differences: [] })
    const off = [{ ...ours[0]!, netMinor: ours[0]!.netMinor + 1 }]
    expect(compareTotals(ours, off)).toMatchObject({ ok: false, oursNetMinor: 941, theirsNetMinor: 942, differences: [{ category: "charge", currency: "usd", oursMinor: 941, theirsMinor: 942 }] })
  })

  it("differ when a category is only on one side, or there are as many dollars of fewer movements", () => {
    const ours = ourTotals([balance("a")], "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")
    expect(compareTotals(ours, []).ok).toBe(false)
    expect(compareTotals(ours, [...ours, { category: "refund", currency: "usd", count: 1, grossMinor: 0, feeMinor: 0, netMinor: 0 }]).ok).toBe(false)
    expect(compareTotals(ours, [{ ...ours[0]!, count: 2 }]).ok).toBe(false)
  })
})

describe("every payment Stripe took", () => {
  const charge = (id: string, paymentIntent: string | null = null) => ({ id, paymentIntent, amountMinor: 1_000, at: "2026-11-01T00:00:00Z" })

  it("is in the app by its payment, its invoice or itself", () => {
    const check = checkPayments({ charges: [charge("ch_1", "pi_1"), charge("ch_2", "pi_2"), charge("ch_3")], invoiceOf: new Map([["pi_2", "in_2"]]), appIds: new Set(["pi_1", "in_2", "ch_3"]), days: 120 })
    expect(check).toMatchObject({ ok: true, ours: 3, theirs: 3 })
  })

  it("is named when it is not, by Stripe's id", () => {
    const check = checkPayments({ charges: [charge("ch_1", "pi_1"), charge("ch_2", "pi_2")], invoiceOf: new Map(), appIds: new Set(["pi_1"]), days: 120 })
    // And says how far back it looked: the screen does.
    expect(check).toMatchObject({ ok: false, ours: 1, theirs: 2, detail: { days: 120, missing: 1, missingUsd: 10, examples: ["ch_2"] } })
  })

  it("cannot be told when there are none", () => {
    expect(checkPayments({ charges: [], invoiceOf: new Map(), appIds: new Set(), days: 120 }).ok).toBeNull()
  })
})

describe("recurring revenue", () => {
  const revenue = (listMonthlyMinor: number, liveMonthlyMinor: number, endMinor = listMonthlyMinor) => ({ currency: "usd", listMonthlyMinor, liveMonthlyMinor, months: [{ endMinor }] }) as unknown as Results["revenue"]

  it("from what was paid is what is running", () => {
    expect(checkRecurring(revenue(12_345, 12_300))).toMatchObject({ ok: true, ours: 123.45, theirs: 123 })
    expect(checkRecurring(revenue(12_000, 5_000))).toMatchObject({ ok: false, detail: { differenceUsd: 70 } })
    expect(checkRecurring({ currency: "usd", until: "2026-11-28T02:30:00Z", months: [], listMonthlyMinor: 0, liveMonthlyMinor: 0 }).ok).toBeNull()
    // The invoices were not read since the plans were: there is nothing to hold them to.
    expect(checkRecurring({ ...revenue(0, 2_900), listMonthlyMinor: null })).toMatchObject({ ok: null, ours: null, theirs: 29, detail: { why: "the invoices were not read since the plans were" } })
  })

  it("is compared by the price list: what a code took off is not a difference", () => {
    expect(checkRecurring(revenue(5_900, 5_900, 4_720))).toMatchObject({ ok: true, ours: 59, theirs: 59, detail: { afterCodesUsd: 47.2 } })
  })
})

describe("what the models cost", () => {
  it("is held to each provider's invoice, and says which have none", () => {
    const check = checkModelCost("2026-11", [{ lane: "a", usd: 100 }, { lane: "b", usd: 40 }, { lane: "c", usd: 5 }], [{ lane: "a", usd: 101 }, { lane: "b", usd: 60 }])
    expect(check).toMatchObject({ ok: false, ours: 140, theirs: 161 })
    expect(check.detail.lanes).toEqual([
      { lane: "a", ours: 100, invoice: 101, gap: -1, ok: true },
      { lane: "b", ours: 40, invoice: 60, gap: -20, ok: false },
    ])
    expect(check.detail.without).toEqual([{ lane: "c", ours: 5 }])
  })

  it("cannot be told before an invoice was entered", () => {
    expect(checkModelCost("2026-11", [{ lane: "a", usd: 100 }], [])).toMatchObject({ ok: null, theirs: null })
  })

  it("is counted the same by account and by model", () => {
    expect(checkCostAgrees(12.01, 12.02, 2).ok).toBe(true)
    expect(checkCostAgrees(10, 12.02, 0).ok).toBe(false)
  })
})

describe("credits from before the unit change", () => {
  it("times ten come to about what was held for the same runs", () => {
    expect(checkOldCredits({ changedAt: "2026-07-30T15:58:21Z", ledgerUsed: 184_975, held: 1_918_860 })).toMatchObject({ ok: true, ours: 1_849_750, theirs: 1_918_860 })
    expect(checkOldCredits({ changedAt: "2026-07-30T15:58:21Z", ledgerUsed: 1_849_750, held: 1_918_860 }).ok).toBe(false)
    expect(checkOldCredits({ changedAt: null, ledgerUsed: 0, held: 0 }).ok).toBeNull()
  })
})

describe("the risk of leaving", () => {
  it("is checked against who really left", () => {
    const share = (count: number, of: number) => ({ count, of, share: count / of, sure: null })
    const risk = { holds: true, bands: [], moments: [], byScore: [], highAgainstRest: { a: share(222, 229), b: share(26, 34), difference: 0.2, sure: null, p: 0.0000016 } } as Results["risk"]
    expect(checkRiskHolds(risk)).toMatchObject({ ok: true, ours: 0.9694, theirs: 0.7647, detail: { high: 229, rest: 34, chance: 0.000002 } })
  })
})
