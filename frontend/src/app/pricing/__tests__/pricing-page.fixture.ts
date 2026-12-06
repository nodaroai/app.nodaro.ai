import type { PricingPage, PricingPagePlanFeatures } from "@nodaro/shared/pricing-page"

/**
 * A pricing page's answer (`GET /v1/billing/pricing-page`) for the page's
 * tests, shaped like a real one: four plans with yearly billing struck at the
 * monthly price, the free plan, four packs and the custom amount on their line.
 */

const GB = 1024 ** 3
const features = (over: Partial<PricingPagePlanFeatures>): PricingPagePlanFeatures => ({
  watermark: false,
  privateCreations: true,
  allModels: true,
  videoSecondsLimit: null,
  parallelRuns: 4,
  storageBytes: 10 * GB,
  ...over,
})
const noLabel = { default: "", byLocale: {} }

function plan(id: string, name: string, credits: number, monthly: number, yearly: number, over: Partial<PricingPagePlanFeatures>) {
  return {
    id,
    name,
    credits,
    monthly: { price: monthly, priceId: `price_${id}_m`, struck: null },
    yearly: {
      price: yearly,
      perMonth: yearly / 12,
      priceId: `price_${id}_y`,
      struck: { price: monthly, source: "monthly-price" as const, label: noLabel },
      savesPerYear: monthly * 12 - yearly,
    },
    features: features(over),
  }
}

export const PRICING_PAGE: PricingPage = {
  contract: 1,
  currency: "USD",
  recommendedPlanId: "pro",
  plans: [
    plan("basic", "Basic", 4500, 12, 120, { privateCreations: false, parallelRuns: 4, storageBytes: 10 * GB }),
    plan("standard", "Standard", 11000, 29, 288, { parallelRuns: 6, storageBytes: 25 * GB }),
    plan("pro", "Pro", 23000, 59, 588, { parallelRuns: 10, storageBytes: 50 * GB }),
    plan("business", "Business", 52000, 129, 1308, { parallelRuns: 12, storageBytes: 200 * GB }),
  ],
  freePlan: {
    signupCredits: 300,
    features: features({ watermark: true, privateCreations: false, allModels: false, videoSecondsLimit: 4, parallelRuns: 2, storageBytes: GB }),
  },
  packs: [
    { id: "topup-10", price: 10, credits: 3300, priceId: "price_p10", struck: null },
    { id: "topup-25", price: 25, credits: 8500, priceId: "price_p25", struck: null },
    { id: "topup-50", price: 50, credits: 17500, priceId: "price_p50", struck: null },
    { id: "topup-100", price: 100, credits: 36000, priceId: "price_p100", struck: null },
  ],
  customAmount: {
    min: 5,
    max: 1000,
    points: [
      { price: 10, credits: 3300 },
      { price: 25, credits: 8500 },
      { price: 50, credits: 17500 },
      { price: 100, credits: 36000 },
    ],
  },
  cardModels: [],
  tableModels: [],
  startingValues: { makes: "video", imagesPerMonth: 50, videosPerMonth: 5, source: "admin" },
  facts: { packValidityDays: 90, packsNeedPlanForSiteTools: true, failedResultRefunded: true },
  generatedAt: "2026-12-06T00:00:00.000Z",
}

/** The pricing page's query, answered. */
export const ANSWERED = { data: PRICING_PAGE, isLoading: false, isFetching: false, isError: false, error: null }

/** The pricing page's query, on its way. */
export const ON_ITS_WAY = { data: undefined, isLoading: true, isFetching: true, isError: false, error: null }
