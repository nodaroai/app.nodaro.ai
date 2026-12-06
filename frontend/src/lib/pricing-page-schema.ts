import { z } from "zod"
import { PRICING_PAGE_CONTRACT, type PricingPage } from "@nodaro/shared/pricing-page"

/**
 * The shape the app accepts from `GET /v1/billing/pricing-page`
 * (`PricingPage`, `@nodaro/shared/pricing-page`), checked before any of it is
 * shown. Decided on 6 December 2026: an answer on another contract, or with a
 * field the page reads in another shape, is not shown at all; the pricing page
 * shows the plans list's figures instead (`app/pricing/pricing-figures.ts`).
 *
 * Every field the page reads is checked in full. The model rows (the cards'
 * and the full table's), which the app's page does not read, are checked to be
 * rows with a price id and their credits.
 */

const text = z.object({ default: z.string(), byLocale: z.record(z.string(), z.string()) })
const amount = z.number().finite().nonnegative()
const count = z.number().finite().nonnegative()
const struck = z.object({ price: amount, source: z.enum(["admin", "monthly-price"]), label: text }).nullable()

const features = z.object({
  watermark: z.boolean(),
  privateCreations: z.boolean(),
  allModels: z.boolean(),
  videoSecondsLimit: count.nullable(),
  parallelRuns: count,
  storageBytes: count,
})

const plan = z.object({
  id: z.string().min(1),
  name: z.string(),
  credits: count,
  monthly: z.object({ price: amount, priceId: z.string().min(1), struck }).nullable(),
  yearly: z.object({ price: amount, perMonth: amount, priceId: z.string().min(1), struck, savesPerYear: amount.nullable() }).nullable(),
  features,
})

const modelRow = z.looseObject({ priceId: z.string(), credits: count })

const pricingPageSchema = z.object({
  contract: z.literal(PRICING_PAGE_CONTRACT),
  currency: z.string().min(1),
  recommendedPlanId: z.string().nullable(),
  plans: z.array(plan),
  freePlan: z.object({ signupCredits: count, features }).nullable(),
  packs: z.array(z.object({ id: z.string().min(1), price: amount, credits: count, priceId: z.string().nullable(), struck })),
  customAmount: z.object({ min: amount, max: amount, points: z.array(z.object({ price: amount, credits: count })) }),
  cardModels: z.array(modelRow),
  tableModels: z.array(modelRow),
  startingValues: z.object({
    makes: z.enum(["image", "video", "both"]),
    imagesPerMonth: count,
    videosPerMonth: count,
    source: z.enum(["usage", "admin"]),
  }),
  facts: z.object({ packValidityDays: count, packsNeedPlanForSiteTools: z.boolean(), failedResultRefunded: z.boolean() }),
  generatedAt: z.string(),
})

/** The answer, when it is on this contract and in its shape; `null` otherwise. */
export function readPricingPage(body: unknown): PricingPage | null {
  // The answer itself is kept (the model rows' other fields included): the check only decides whether to use it.
  return pricingPageSchema.safeParse(body).success ? (body as PricingPage) : null
}
