/**
 * What the pricing page is built from (pricing-page/build.ts): a read that
 * fails or throws is an honest "unavailable", never a 500 and never a page
 * built without the price list's switches; the switches are read at most every
 * few seconds; and the facts are the code's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  plans: { ok: true, plans: { data: [], topUps: [], topUpRange: { min: 5, max: 1000, currency: "USD" } } } as unknown,
  tableThrows: false,
  rows: [] as Array<Record<string, unknown>>,
  rowsError: null as unknown,
  rowReads: 0,
}))

vi.mock("@/ee/billing/plans.js", () => ({ readBillingPlans: async () => h.plans }))
vi.mock("@/ee/billing/credits.js", () => ({
  chargedCredits: () => 10,
  getChargedPriceTable: async () => {
    if (h.tableThrows) throw new Error("boom")
    return { base: () => 10, charge: (_id: string, base: number) => base }
  },
}))
vi.mock("@/lib/maker-logos.js", () => ({ makerLogoUrls: async () => new Map() }))
vi.mock("@/ee/billing/pricing-page/starting-values.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/billing/pricing-page/starting-values.js")>()),
  usageMedians: async () => null,
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const name of ["select", "order"]) chain[name] = () => chain
      chain.range = async (from: number) => {
        if (from === 0) h.rowReads += 1
        return { data: from === 0 ? h.rows : [], error: h.rowsError }
      }
      return chain
    },
  },
}))

const { __forgetPriceRowsForTests, PRICE_ROWS_CACHE_MS, pricingPageFacts, readPriceRows, readPricingPageInputs } = await import("../build.js")
const { TOPUP_VALIDITY_DAYS } = await import("../../topup-validity.js")

beforeEach(() => {
  h.plans = { ok: true, plans: { data: [], topUps: [], topUpRange: { min: 5, max: 1000, currency: "USD" } } }
  h.tableThrows = false
  h.rows = [{ model_identifier: "a", is_enabled: false, tier_restriction: "pro" }]
  h.rowsError = null
  h.rowReads = 0
  __forgetPriceRowsForTests()
})

describe("readPricingPageInputs", () => {
  it("reads the plans, the switches, the prices, the marks and the usage", async () => {
    const read = await readPricingPageInputs(0)
    expect(read.ok).toBe(true)
    if (read.ok) expect(read.inputs.priceRows.get("a")).toEqual({ isEnabled: false, tierRestriction: "pro" })
  })

  it("passes on why the plans cannot be listed", async () => {
    h.plans = { ok: false, code: "stripe_not_configured" }
    expect(await readPricingPageInputs(0)).toEqual({ ok: false, code: "stripe_not_configured" })
  })

  it("is unavailable, never a page without the switches, when the price list cannot be read", async () => {
    h.rowsError = { message: "down" }
    expect(await readPricingPageInputs(0)).toEqual({ ok: false, code: "price_list_unavailable" })
  })

  it("is unavailable, never a thrown error, when a read throws", async () => {
    h.tableThrows = true
    expect(await readPricingPageInputs(0)).toEqual({ ok: false, code: "price_list_unavailable" })
  })
})

describe("readPriceRows", () => {
  it("reads the switches at most every few seconds, and a failed read is not kept", async () => {
    await readPriceRows(0)
    await readPriceRows(PRICE_ROWS_CACHE_MS - 1)
    expect(h.rowReads).toBe(1)
    await readPriceRows(PRICE_ROWS_CACHE_MS + 1)
    expect(h.rowReads).toBe(2)
    __forgetPriceRowsForTests()
    h.rowsError = { message: "down" }
    expect(await readPriceRows(0)).toBeNull()
    h.rowsError = null
    expect(await readPriceRows(1)).not.toBeNull()
  })
})

describe("pricingPageFacts", () => {
  it("states the validity the database writes and the switch that keeps pack credits off the site's tools", () => {
    const before = process.env.PAYG_WEB_BLOCK_ENABLED
    try {
      process.env.PAYG_WEB_BLOCK_ENABLED = "true"
      expect(pricingPageFacts()).toEqual({ packValidityDays: TOPUP_VALIDITY_DAYS, packsNeedPlanForSiteTools: true, failedResultRefunded: true })
      process.env.PAYG_WEB_BLOCK_ENABLED = "false"
      expect(pricingPageFacts().packsNeedPlanForSiteTools).toBe(false)
    } finally {
      if (before === undefined) delete process.env.PAYG_WEB_BLOCK_ENABLED
      else process.env.PAYG_WEB_BLOCK_ENABLED = before
    }
  })
})

describe("effectiveContent", () => {
  it("is the saved content once something is saved, and the defaults with the default rows, marked, before", async () => {
    const { effectiveContent } = await import("../build.js")
    const { DEFAULT_PRICING_PAGE_CONTENT } = await import("../content.js")
    const { DEFAULT_CARD_ROWS } = await import("../default-rows.js")
    const saved = { content: { ...DEFAULT_PRICING_PAGE_CONTENT, recommendedPlanId: "basic" }, saved: { at: "2026-12-06T00:00:00Z", by: null } }
    expect(effectiveContent(saved, null)).toEqual({ content: saved.content, isDefault: false })
    const fresh = effectiveContent({ content: DEFAULT_PRICING_PAGE_CONTENT, saved: null }, null)
    expect(fresh.isDefault).toBe(true)
    expect(fresh.content.rows.map((r) => r.modelId)).toEqual(DEFAULT_CARD_ROWS.map((d) => d.modelId))
    expect(fresh.content.recommendedPlanId).toBe("pro")
  })
})
