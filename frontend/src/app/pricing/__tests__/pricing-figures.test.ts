import { describe, expect, it } from "vitest"
import type { BillingPlansResult } from "@nodaro/sdk/billing"
import {
  checkoutPriceIdOf,
  cycleOf,
  chooseFigures,
  everyPlanRunsEveryModel,
  figuresFromPlans,
  figuresFromPricingPage,
  firstPickedPack,
  freeFeatureLines,
  monthsFreeOnEveryPlan,
  planFeatureLines,
  storageText,
  type PlanFigures,
} from "../pricing-figures"
import { PRICING_PAGE } from "./pricing-page.fixture"

/**
 * The pricing page's figures are the platform's: the pricing page's answer,
 * or the plans list's. What a card says a plan includes is only what the
 * source says, and a price and the price id its button buys come from the
 * same answer.
 */

const GB = 1024 ** 3

const LIST: BillingPlansResult = {
  data: [
    { id: "free", name: "Free", prices: null, signupCredits: 300, parallelism: 2, storageBytes: GB },
    {
      id: "basic",
      name: "Basic",
      prices: {
        monthly: { amount: 12, currency: "USD", priceId: "list_basic_m", credits: { amount: 4500, per: "month" } },
        yearly: { amount: 120, currency: "USD", priceId: "list_basic_y", perMonth: 10, credits: { amount: 4500, per: "month" } },
      },
      signupCredits: null,
      parallelism: 4,
      storageBytes: 10 * GB,
    },
    {
      id: "pro",
      name: "Pro",
      prices: { monthly: null, yearly: { amount: 588, currency: "USD", priceId: "list_pro_y", perMonth: null, credits: { amount: 276000, per: "year" } } },
      signupCredits: null,
      parallelism: 10,
      storageBytes: 50 * GB,
    },
  ],
  topUps: [
    { id: "topup-10", credits: 3300, price: { amount: 10, currency: "USD" }, priceId: "t10" },
    { id: "topup-50", credits: 17500, price: { amount: 50, currency: "USD" }, priceId: "t50" },
  ],
  topUpRange: { min: 5, max: 1000, currency: "USD" },
}

const plan = (over: Partial<PlanFigures>): PlanFigures => ({
  id: "p",
  name: "P",
  credits: 1000,
  monthly: { price: 10, struck: null, priceId: "m", firstMonth: null },
  yearly: { price: 96, perMonth: 8, struck: 10, priceId: "y", savesPerYear: 24 },
  includes: { watermark: false, privateCreations: true, allModels: true, videoSecondsLimit: null, parallelRuns: 4, storageBytes: GB },
  ...over,
})

describe("the pricing page's answer, as the page shows it", () => {
  const figures = figuresFromPricingPage(PRICING_PAGE)

  it("keeps every plan's name, credits, prices, struck prices, price ids and yearly saving", () => {
    expect(figures.source).toBe("pricing-page")
    expect(figures.plans.map((p) => [p.id, p.name, p.credits])).toEqual([
      ["basic", "Basic", 4500],
      ["standard", "Standard", 11000],
      ["pro", "Pro", 23000],
      ["business", "Business", 52000],
    ])
    expect(figures.plans[2]).toMatchObject({
      monthly: { price: 59, struck: null, priceId: "price_pro_m" },
      yearly: { price: 588, perMonth: 49, struck: 59, priceId: "price_pro_y", savesPerYear: 120 },
    })
    expect(figures.recommendedPlanId).toBe("pro")
  })

  it("keeps the free plan, the packs, the custom amount and how long bought credits are valid", () => {
    expect(figures.free).toEqual({
      signupCredits: 300,
      includes: { watermark: true, privateCreations: false, allModels: false, videoSecondsLimit: 4, parallelRuns: 2, storageBytes: GB },
    })
    expect(figures.packs).toEqual([
      { price: 10, credits: 3300 },
      { price: 25, credits: 8500 },
      { price: 50, credits: 17500 },
      { price: 100, credits: 36000 },
    ])
    expect(figures.custom).toEqual(PRICING_PAGE.customAmount)
    expect(figures.packValidityDays).toBe(90)
  })

  it("shows a struck price only above the actual one", () => {
    const page = {
      ...PRICING_PAGE,
      plans: [{ ...PRICING_PAGE.plans[0]!, monthly: { price: 12, priceId: "m", struck: { price: 10, source: "admin" as const, label: { default: "", byLocale: {} } } } }],
    }
    expect(figuresFromPricingPage(page).plans[0]!.monthly).toEqual({ price: 12, struck: null, priceId: "m", firstMonth: null })
  })

  it("keeps the currency, and a plan's first-month price", () => {
    const page = {
      ...PRICING_PAGE,
      currency: "ILS",
      plans: [{ ...PRICING_PAGE.plans[0]!, monthly: { price: 218, priceId: "m", struck: null, firstMonth: { price: 174, offerId: "c" } } }],
    }
    const read = figuresFromPricingPage(page)
    expect(read.currency).toBe("ILS")
    expect(read.plans[0]!.monthly).toEqual({ price: 218, struck: null, priceId: "m", firstMonth: 174 })
  })

  it("has no custom amount where its line has no point", () => {
    expect(figuresFromPricingPage({ ...PRICING_PAGE, customAmount: { min: 5, max: 1000, points: [] } }).custom).toBeNull()
  })
})

describe("the plans list, as the page shows it", () => {
  const figures = figuresFromPlans(LIST)

  it("keeps the paid plans with their prices, price ids, credits a month, the monthly price struck on yearly billing, and the saving", () => {
    expect(figures.source).toBe("plans")
    expect(figures.plans.map((p) => p.id)).toEqual(["basic", "pro"])
    expect(figures.plans[0]).toMatchObject({
      credits: 4500,
      monthly: { price: 12, struck: null, priceId: "list_basic_m" },
      yearly: { price: 120, perMonth: 10, struck: 12, priceId: "list_basic_y", savesPerYear: 24 },
    })
  })

  it("works out what it does not state: a year's credits a month, the yearly price a month; no monthly price, nothing struck or saved", () => {
    expect(figures.plans[1]).toMatchObject({ credits: 23000, monthly: null, yearly: { price: 588, perMonth: 49, struck: null, savesPerYear: null } })
  })

  it("says of what a plan includes only its runs at once and its storage, and nothing of how long bought credits are valid", () => {
    expect(figures.plans[0]!.includes).toEqual({ watermark: null, privateCreations: null, allModels: null, videoSecondsLimit: null, parallelRuns: 4, storageBytes: 10 * GB })
    expect(figures.packValidityDays).toBeNull()
    expect(figures.recommendedPlanId).toBeNull()
  })

  it("keeps the free plan, the packs, and the custom amount on their line when every pack has its price", () => {
    expect(figures.free).toMatchObject({ signupCredits: 300 })
    expect(figures.packs).toEqual([
      { price: 10, credits: 3300 },
      { price: 50, credits: 17500 },
    ])
    expect(figures.custom).toEqual({ min: 5, max: 1000, points: figures.packs })
  })

  it("quotes no other amount when a pack has no price (its line would be another), and keeps the packs that have one", () => {
    const unpriced = figuresFromPlans({ ...LIST, topUps: [...LIST.topUps, { id: "topup-25", credits: 8500, price: null, priceId: null }] })
    expect(unpriced.packs).toEqual([
      { price: 10, credits: 3300 },
      { price: 50, credits: 17500 },
    ])
    expect(unpriced.custom).toBeNull()
    expect(figuresFromPlans({ ...LIST, topUps: [] }).custom).toBeNull()
  })
})

describe("which figures the page shows", () => {
  const fromPage = figuresFromPricingPage(PRICING_PAGE)
  const fromList = figuresFromPlans(LIST)

  it("the pricing page's once it is here, the plans list's until then or where it cannot be read", () => {
    expect(chooseFigures(fromPage, fromList)).toBe(fromPage)
    expect(chooseFigures(null, fromList)).toBe(fromList)
    expect(chooseFigures(fromPage, null)).toBe(fromPage)
    expect(chooseFigures(null, null)).toBeNull()
  })

  it("the plans list's where the pricing page lists no plan; the first that came where neither does", () => {
    const empty = figuresFromPricingPage({ ...PRICING_PAGE, plans: [] })
    expect(chooseFigures(empty, fromList)).toBe(fromList)
    const emptyList = figuresFromPlans({ ...LIST, data: [] })
    expect(chooseFigures(empty, emptyList)).toBe(empty)
    expect(chooseFigures(null, emptyList)).toBe(emptyList)
  })

  it("a plan's button buys the price id of the answer its price is from, in the billing period shown", () => {
    for (const figures of [fromPage, fromList]) {
      for (const shown of figures.plans) {
        expect(checkoutPriceIdOf(shown, "monthly")).toBe(shown.monthly?.priceId ?? null)
        expect(checkoutPriceIdOf(shown, "annual")).toBe(shown.yearly?.priceId ?? null)
      }
    }
    expect(checkoutPriceIdOf(fromPage.plans[2]!, "annual")).toBe("price_pro_y")
    expect(checkoutPriceIdOf(fromList.plans[0]!, "annual")).toBe("list_basic_y")
    expect(checkoutPriceIdOf(fromList.plans[1]!, "monthly")).toBeNull()
  })

  it("a plan sold billed monthly only keeps its monthly price under the yearly switch, and its button buys that price", () => {
    const monthlyOnly = { ...fromPage.plans[0]!, yearly: null }
    expect(cycleOf(monthlyOnly, "annual")).toBe("monthly")
    expect(checkoutPriceIdOf(monthlyOnly, "annual")).toBe(monthlyOnly.monthly!.priceId)
    expect(cycleOf({ ...monthlyOnly, monthly: null }, "annual")).toBe("annual")
    expect(cycleOf(fromPage.plans[0]!, "annual")).toBe("annual")
  })
})

describe("the months yearly billing saves", () => {
  it("is the fewest whole months any plan saves, so it holds for each", () => {
    expect(monthsFreeOnEveryPlan(figuresFromPricingPage(PRICING_PAGE).plans)).toBe(1)
    expect(monthsFreeOnEveryPlan([plan({ yearly: { price: 100, perMonth: 100 / 12, struck: 10, priceId: "y", savesPerYear: 20 } })])).toBe(2)
  })

  it("is none where a plan sold both ways saves less than a month, or none is sold both ways", () => {
    expect(monthsFreeOnEveryPlan([plan({}), plan({ yearly: { price: 120, perMonth: 10, struck: null, priceId: "y", savesPerYear: null } })])).toBeNull()
    expect(monthsFreeOnEveryPlan([plan({ monthly: null })])).toBeNull()
    expect(monthsFreeOnEveryPlan([])).toBeNull()
  })
})

describe("what a plan includes, in lines", () => {
  it("on a card: no watermark, private creations, runs at once, storage, and every model only when every plan says it", () => {
    expect(planFeatureLines(plan({}), true)).toEqual([
      { key: "pricing.feat.noWatermark" },
      { key: "pricing.feat.privateCreations" },
      { key: "pricing.feat.runsAtOnce", vars: { n: 4 } },
      { key: "pricing.feat.storage", vars: { size: "1 GB" } },
      { key: "pricing.feat.allModelsUnlocked" },
    ])
    expect(planFeatureLines(plan({}), false).map((l) => l.key)).not.toContain("pricing.feat.allModelsUnlocked")
  })

  it("says nothing the source does not say", () => {
    const unknown = plan({ includes: { watermark: null, privateCreations: null, allModels: null, videoSecondsLimit: null, parallelRuns: null, storageBytes: null } })
    expect(planFeatureLines(unknown, false)).toEqual([])
    expect(freeFeatureLines({ signupCredits: 300, includes: unknown.includes })).toEqual([])
    expect(everyPlanRunsEveryModel([unknown])).toBe(false)
    expect(everyPlanRunsEveryModel([])).toBe(false)
  })

  it("on the free strip: the watermark, the runs and storage, the video length limit, and whether every model is there, either way", () => {
    const free = figuresFromPricingPage(PRICING_PAGE).free!
    expect(freeFeatureLines(free)).toEqual([
      { key: "pricing.feat.watermarkedExports" },
      { key: "pricing.feat.runsAtOnce", vars: { n: 2 } },
      { key: "pricing.feat.storage", vars: { size: "1 GB" } },
      { key: "pricing.feat.videosUpTo", vars: { n: 4 } },
      { key: "pricing.feat.notAllModels" },
    ])
    const open = { ...free, includes: { ...free.includes, watermark: false, allModels: true, videoSecondsLimit: null } }
    expect(freeFeatureLines(open).map((l) => l.key)).toEqual(["pricing.feat.noWatermark", "pricing.feat.runsAtOnce", "pricing.feat.storage", "pricing.feat.allModelsUnlocked"])
    expect(freeFeatureLines({ ...free, includes: { ...free.includes, videoSecondsLimit: 1 } }).map((l) => l.key)).toContain("pricing.feat.videosUpToOne")
  })
})

describe("how figures are written", () => {
  it("writes storage in GB, and in TB from 1,024 GB", () => {
    expect(storageText(10 * GB)).toBe("10 GB")
    expect(storageText(1.5 * GB)).toBe("1.5 GB")
    expect(storageText(2048 * GB)).toBe("2 TB")
  })

  it("picks the second pack at first, else the only one", () => {
    expect(firstPickedPack([{ price: 10, credits: 1 }, { price: 25, credits: 2 }, { price: 50, credits: 3 }])).toEqual({ price: 25, credits: 2 })
    expect(firstPickedPack([{ price: 10, credits: 1 }])).toEqual({ price: 10, credits: 1 })
    expect(firstPickedPack([])).toBeNull()
  })
})
