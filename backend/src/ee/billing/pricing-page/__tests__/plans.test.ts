/**
 * The plans part of the pricing page (pricing-page/plans.ts): prices from the
 * list the checkout sells, struck prices only ever above the actual price (on
 * yearly billing, the monthly price when the admin wrote none), and what each
 * plan includes from the rules that apply it.
 */
import { describe, expect, it } from "vitest"
import type { BillingPlan, BillingPlans } from "../../plans.js"
import { LOAD_RATE_ANCHORS } from "../../load-rate.js"
import { DEFAULT_PRICING_PAGE_CONTENT, type PricingPageContent } from "../content.js"
import type { PriceRowFacts } from "../models.js"
import { featuresOf, plansPart, savingOf, struckOf, typedPrice } from "../plans.js"

const GB = 1024 ** 3

function paid(id: string, monthly: number, yearly: number, credits: number, parallelism: number, storageGb: number): BillingPlan {
  const per = { amount: credits, per: "month" as const }
  return {
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    prices: {
      monthly: { amount: monthly, currency: "USD", priceId: `price_${id}_m`, credits: per },
      yearly: { amount: yearly, currency: "USD", priceId: `price_${id}_y`, perMonth: yearly / 12, credits: per },
    },
    signupCredits: null,
    freeVideoLimits: null,
    parallelism,
    storageBytes: storageGb * GB,
  }
}

const LIST: BillingPlans = {
  data: [
    { id: "free", name: "Free", prices: null, signupCredits: 300, freeVideoLimits: { enabled: true, maxSeconds: 4 }, parallelism: 2, storageBytes: GB },
    paid("basic", 12, 120, 4500, 4, 10),
    paid("standard", 29, 288, 11000, 6, 25),
    paid("pro", 59, 588, 23000, 10, 50),
  ],
  topUps: [
    { id: "topup-10", credits: 3300, price: { amount: 10, currency: "USD" }, priceId: "price_t10" },
    { id: "topup-25", credits: 8500, price: null, priceId: null },
  ],
  topUpRange: { min: 5, max: 1000, currency: "USD" },
}

const NO_ROWS: ReadonlyMap<string, PriceRowFacts> = new Map()
const content = (over: Partial<PricingPageContent> = {}): PricingPageContent => ({ ...DEFAULT_PRICING_PAGE_CONTENT, ...over })
const NO_LABEL = { default: "", byLocale: {} }
const label = (byLocale: Record<string, string>) => ({ default: "", byLocale })

describe("typedPrice", () => {
  it("reads a positive amount as typed, with $ and thousands commas", () => {
    expect(typedPrice("69")).toBe(69)
    expect(typedPrice(" $69 ")).toBe(69)
    expect(typedPrice("1,000")).toBe(1000)
    expect(typedPrice("12.5")).toBe(12.5)
  })
  it("reads anything else as no price", () => {
    for (const text of ["", "  ", "abc", "0", "-5", "12.555", undefined]) expect(typedPrice(text)).toBeNull()
  })
})

describe("struckOf", () => {
  it("shows the admin's price only when it is above the actual price", () => {
    expect(struckOf(59, "69", { en: "Launch price" })).toEqual({ price: 69, source: "admin", label: label({ en: "Launch price" }) })
    expect(struckOf(59, "59", { en: "x" })).toBeNull()
    expect(struckOf(59, "40", { en: "x" })).toBeNull()
  })
  it("falls back to the monthly price on yearly billing, with no label, when the admin's field does not qualify", () => {
    expect(struckOf(49, "", { en: "Launch price" }, 59)).toEqual({ price: 59, source: "monthly-price", label: NO_LABEL })
    expect(struckOf(49, "45", { en: "x" }, 59)).toMatchObject({ price: 59, source: "monthly-price" })
    expect(struckOf(49, "", undefined, 49)).toBeNull()
  })
})

describe("plansPart", () => {
  it("lists the paid plans with their prices, credits and price ids, and on yearly billing the monthly price struck", () => {
    const part = plansPart(LIST, content(), NO_ROWS)
    expect(part.plans.map((p) => p.id)).toEqual(["basic", "standard", "pro"])
    expect(part.plans[0]).toMatchObject({
      id: "basic",
      name: "Basic",
      credits: 4500,
      monthly: { price: 12, priceId: "price_basic_m", struck: null },
      yearly: { price: 120, perMonth: 10, priceId: "price_basic_y", struck: { price: 12, source: "monthly-price" }, savesPerYear: 24 },
    })
    expect(part.currency).toBe("USD")
  })

  it("shows the admin's struck prices and label where they are above the actual price", () => {
    const struck = {
      plans: {
        pro: { monthly: "69", yearly: "", label: { he: "מחיר השקה", en: "Launch price" } },
        standard: { monthly: "20", yearly: "abc", label: { en: "Sale" } },
        basic: { monthly: "", yearly: "11", label: { en: "Sale" } },
      },
      packs: { "topup-10": { price: "15", label: { en: "Was" } } },
    }
    const part = plansPart(LIST, content({ struck }), NO_ROWS)
    const [basic, standard, pro] = part.plans
    expect(pro!.monthly!.struck).toEqual({ price: 69, source: "admin", label: label({ he: "מחיר השקה", en: "Launch price" }) })
    expect(pro!.yearly!.struck).toMatchObject({ price: 59, source: "monthly-price" })
    expect(standard!.monthly!.struck).toBeNull()
    expect(standard!.yearly!.struck).toMatchObject({ price: 29, source: "monthly-price" })
    expect(basic!.yearly!.struck).toMatchObject({ price: 11, source: "admin", label: label({ en: "Sale" }) })
    expect(part.packs[0]!.struck).toMatchObject({ price: 15, source: "admin", label: label({ en: "Was" }) })
  })

  it("lists only the packs that can be sold, with the custom amount at the packs' rate", () => {
    const part = plansPart(LIST, content(), NO_ROWS)
    expect(part.packs).toEqual([{ id: "topup-10", price: 10, credits: 3300, priceId: "price_t10", struck: null }])
    expect(part.customAmount).toEqual({ min: 5, max: 1000, points: LOAD_RATE_ANCHORS.map((a) => ({ price: a.usd, credits: a.credits })) })
  })

  it("recommends the admin's plan only while it is on sale", () => {
    expect(plansPart(LIST, content(), NO_ROWS).recommendedPlanId).toBe("pro")
    expect(plansPart(LIST, content({ recommendedPlanId: "business" }), NO_ROWS).recommendedPlanId).toBeNull()
  })

  it("states what each plan includes from the rules that apply it", () => {
    const part = plansPart(LIST, content(), NO_ROWS)
    expect(part.freePlan).toEqual({
      signupCredits: 300,
      features: { watermark: true, privateCreations: false, allModels: false, videoSecondsLimit: 4, parallelRuns: 2, storageBytes: GB },
    })
    expect(part.plans.map((p) => p.features)).toEqual([
      { watermark: false, privateCreations: false, allModels: true, videoSecondsLimit: null, parallelRuns: 4, storageBytes: 10 * GB },
      { watermark: false, privateCreations: true, allModels: true, videoSecondsLimit: null, parallelRuns: 6, storageBytes: 25 * GB },
      { watermark: false, privateCreations: true, allModels: true, videoSecondsLimit: null, parallelRuns: 10, storageBytes: 50 * GB },
    ])
  })
})

describe("featuresOf", () => {
  it("states no video limit on the free plan while the free limits are off", () => {
    const free = LIST.data[0]!
    expect(featuresOf(free, NO_ROWS, { enabled: false, maxSeconds: 4 }).videoSecondsLimit).toBeNull()
  })
  it("holds back a model from a plan below its tier restriction, and the free blocklist from the free plan only", () => {
    const rows = new Map<string, PriceRowFacts>([["gemini-omni-video:4k:8", { isEnabled: true, tierRestriction: null }], ["x", { isEnabled: true, tierRestriction: "pro" }]])
    expect(featuresOf(LIST.data[1]!, rows, null).allModels).toBe(false)
    expect(featuresOf(LIST.data[3]!, rows, null).allModels).toBe(true)
    const onlyBlocked = new Map<string, PriceRowFacts>([["gemini-omni-video:4k:8", { isEnabled: true, tierRestriction: null }]])
    expect(featuresOf(LIST.data[0]!, onlyBlocked, { enabled: false, maxSeconds: 4 }).allModels).toBe(false)
    expect(featuresOf(LIST.data[1]!, onlyBlocked, null).allModels).toBe(true)
  })
})

describe("savingOf", () => {
  it("is twelve monthly payments less the yearly price, only when that saves something", () => {
    expect(savingOf(59, 588)).toBe(120)
    expect(savingOf(12.5, 120)).toBe(30)
    expect(savingOf(10, 120)).toBeNull()
    expect(savingOf(10, 150)).toBeNull()
    expect(savingOf(null, 120)).toBeNull()
  })
})
