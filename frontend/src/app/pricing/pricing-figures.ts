import type { BillingPlansResult } from "@nodaro/sdk/billing"
import type { PricingPage, PricingPageCustomAmount, PricingPagePlanFeatures } from "@nodaro/shared/pricing-page"
import type { BillingCycle, TierFeature } from "@/lib/pricing-data"
import { formatNumber } from "@/lib/i18n/format"

/**
 * The figures the app's pricing page shows: every plan, price, credit count and
 * pack read from the platform, none written in the app. They come from
 * `GET /v1/billing/pricing-page`, the pricing block's own source, or from
 * `GET /v1/billing/plans` (the list checkout sells), which says less: no
 * recommended plan, no struck price an admin wrote, no fact about the packs,
 * and of what a plan includes only its runs at once and its storage.
 *
 * Decided on 6 December 2026: a price and the price id its button buys always
 * come from the same answer, kept together on the plan here.
 */

/** What a plan includes, as far as the source says (`null`: the source does not say). */
export interface PlanIncludes {
  readonly watermark: boolean | null
  readonly privateCreations: boolean | null
  readonly allModels: boolean | null
  /** The longest video in seconds; `null`: no limit, or the source does not say. */
  readonly videoSecondsLimit: number | null
  readonly parallelRuns: number | null
  readonly storageBytes: number | null
}

/** A price on sale, the higher price shown struck beside it, and the price id that buys it. */
interface Price {
  readonly price: number
  readonly struck: number | null
  readonly priceId: string | null
}

export interface PlanFigures {
  readonly id: string
  readonly name: string
  /** Credits every month, on yearly billing too; `null` where the source does not state them. */
  readonly credits: number | null
  /** `null`: not sold billed monthly right now. `firstMonth`: what a new customer's first month costs, where it is less. */
  readonly monthly: (Price & { readonly firstMonth: number | null }) | null
  /** `null`: not sold billed yearly right now. `price` is the year's; `struck` is beside `perMonth`. */
  readonly yearly: (Price & {
    readonly perMonth: number
    /** Twelve monthly payments less the yearly price; `null` when billing yearly saves nothing. */
    readonly savesPerYear: number | null
  }) | null
  readonly includes: PlanIncludes
}

export interface FreeFigures {
  readonly signupCredits: number
  readonly includes: PlanIncludes
}

export interface PackFigures {
  readonly price: number
  readonly credits: number
}

export interface PricingFigures {
  /** Which answer the figures are from. */
  readonly source: "pricing-page" | "plans"
  /** The one currency every price here is in ("USD"). */
  readonly currency: string
  /** The paid plans, from the smallest. */
  readonly plans: readonly PlanFigures[]
  readonly free: FreeFigures | null
  /** The packs on sale, from the smallest. */
  readonly packs: readonly PackFigures[]
  /** Any whole amount in its range buys credits at the packs' rate; `null` when it cannot be quoted. */
  readonly custom: PricingPageCustomAmount | null
  readonly recommendedPlanId: string | null
  /** How many days credits bought outside a plan are valid; `null` where the source does not say. */
  readonly packValidityDays: number | null
}

/** A struck price only ever shows above the actual one. */
const above = (struck: number | null | undefined, actual: number): number | null => (struck != null && struck > actual ? struck : null)

const includesOf = (features: PricingPagePlanFeatures): PlanIncludes => ({
  watermark: features.watermark,
  privateCreations: features.privateCreations,
  allModels: features.allModels,
  videoSecondsLimit: features.videoSecondsLimit,
  parallelRuns: features.parallelRuns,
  storageBytes: features.storageBytes,
})

/** The pricing page's answer, as the page shows it. */
export function figuresFromPricingPage(page: PricingPage): PricingFigures {
  return {
    source: "pricing-page",
    currency: page.currency,
    plans: page.plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      credits: plan.credits,
      monthly: plan.monthly ? { price: plan.monthly.price, struck: above(plan.monthly.struck?.price, plan.monthly.price), priceId: plan.monthly.priceId, firstMonth: plan.monthly.firstMonth?.price ?? null } : null,
      yearly: plan.yearly
        ? {
            price: plan.yearly.price,
            perMonth: plan.yearly.perMonth,
            struck: above(plan.yearly.struck?.price, plan.yearly.perMonth),
            priceId: plan.yearly.priceId,
            savesPerYear: plan.yearly.savesPerYear,
          }
        : null,
      includes: includesOf(plan.features),
    })),
    free: page.freePlan ? { signupCredits: page.freePlan.signupCredits, includes: includesOf(page.freePlan.features) } : null,
    packs: page.packs.map((pack) => ({ price: pack.price, credits: pack.credits })),
    custom: page.customAmount.points.length > 0 ? page.customAmount : null,
    recommendedPlanId: page.recommendedPlanId,
    packValidityDays: page.facts.packValidityDays,
  }
}

/** To the cent. */
const cents = (amount: number): number => Math.round(amount * 100) / 100

/** Twelve monthly payments less the yearly price, when that saves anything at all. */
function savingOf(monthly: number | null, yearly: number): number | null {
  if (monthly === null) return null
  const saving = cents(monthly * 12 - yearly)
  return saving > 0 ? saving : null
}

/** The plans list (what checkout sells), as the page shows it. */
export function figuresFromPlans(list: BillingPlansResult): PricingFigures {
  const includes = (plan: BillingPlansResult["data"][number]): PlanIncludes => ({
    watermark: null,
    privateCreations: null,
    allModels: null,
    videoSecondsLimit: null,
    parallelRuns: plan.parallelism,
    storageBytes: plan.storageBytes,
  })
  const plans = list.data.flatMap((plan): PlanFigures[] => {
    if (!plan.prices) return []
    const { monthly, yearly } = plan.prices
    const granted = monthly?.credits ?? yearly?.credits ?? null
    const perMonth = yearly ? (yearly.perMonth ?? cents(yearly.amount / 12)) : null
    return [
      {
        id: plan.id,
        name: plan.name,
        credits: granted === null ? null : granted.per === "month" ? granted.amount : Math.floor(granted.amount / 12),
        monthly: monthly ? { price: monthly.amount, struck: null, priceId: monthly.priceId, firstMonth: monthly.firstMonth?.amount ?? null } : null,
        yearly:
          yearly && perMonth !== null
            ? {
                price: yearly.amount,
                perMonth,
                struck: above(monthly?.amount, perMonth),
                priceId: yearly.priceId,
                savesPerYear: savingOf(monthly?.amount ?? null, yearly.amount),
              }
            : null,
        includes: includes(plan),
      },
    ]
  })
  const free = list.data.find((plan) => plan.prices === null && plan.signupCredits !== null)
  const packs = list.topUps.flatMap((pack) => (pack.price ? [{ price: pack.price.amount, credits: pack.credits }] : []))
  // Decided on 6 December 2026: any other amount is quoted only on the line of every pack, so only when every pack has its price.
  const everyPackPriced = list.topUps.length > 0 && packs.length === list.topUps.length
  return {
    source: "plans",
    currency: list.topUpRange.currency,
    plans,
    free: free && free.signupCredits !== null ? { signupCredits: free.signupCredits, includes: includes(free) } : null,
    packs,
    custom: everyPackPriced ? { min: list.topUpRange.min, max: list.topUpRange.max, points: packs } : null,
    recommendedPlanId: null,
    packValidityDays: null,
  }
}

/**
 * The figures the page shows (decided on 6 December 2026): the pricing page's
 * answer once it is here and lists a plan; until then, where it cannot be read
 * or where it lists none, the plans list's, at once. Where neither lists a
 * plan, the first that came (its packs still show), else none.
 */
export function chooseFigures(fromPage: PricingFigures | null, fromList: PricingFigures | null): PricingFigures | null {
  const answers = [fromPage, fromList].filter((figures): figures is PricingFigures => figures !== null)
  return answers.find((figures) => figures.plans.length > 0) ?? answers[0] ?? null
}

/** The billing period a plan's card shows: a plan with no yearly price shows its monthly one, named as billed monthly. */
export const cycleOf = (plan: PlanFigures, cycle: BillingCycle): BillingCycle => (cycle === "annual" && !plan.yearly && plan.monthly ? "monthly" : cycle)

/** The price id a plan's button buys in a billing period: the one of the price its card shows, from the same answer. */
export function checkoutPriceIdOf(plan: PlanFigures, cycle: BillingCycle): string | null {
  return (cycleOf(plan, cycle) === "monthly" ? plan.monthly?.priceId : plan.yearly?.priceId) ?? null
}

/**
 * The whole months of payments that yearly billing saves on every plan sold
 * both ways: the smallest, rounded down, so the claim holds for each plan.
 * `null` when some plan saves less than a month (or none is sold both ways).
 */
export function monthsFreeOnEveryPlan(plans: readonly PlanFigures[]): number | null {
  const months = plans.flatMap((plan) =>
    plan.monthly && plan.yearly ? [Math.floor((plan.yearly.savesPerYear ?? 0) / plan.monthly.price + 1e-9)] : [],
  )
  if (months.length === 0) return null
  const fewest = Math.min(...months)
  return fewest >= 1 ? fewest : null
}

/** Whether every paid plan says it runs every model: only then does a card say so (none reads as holding models back). */
export const everyPlanRunsEveryModel = (plans: readonly PlanFigures[]): boolean =>
  plans.length > 0 && plans.every((plan) => plan.includes.allModels === true)

const GB = 1024 ** 3

/** Storage as the plans have always been written ("10 GB", "1 TB"), its number in the interface language. */
export function storageText(bytes: number): string {
  const tb = bytes >= 1024 * GB
  const value = bytes / (tb ? 1024 * GB : GB)
  return `${formatNumber(value, { maximumFractionDigits: 1 })} ${tb ? "TB" : "GB"}`
}

/** The lines both a card and the free strip read from what a plan includes. */
function sharedLines(includes: PlanIncludes): TierFeature[] {
  return [
    ...(includes.privateCreations === true ? [{ key: "pricing.feat.privateCreations" } as const] : []),
    ...(includes.parallelRuns !== null ? [{ key: "pricing.feat.runsAtOnce", vars: { n: includes.parallelRuns } } as const] : []),
    ...(includes.storageBytes !== null ? [{ key: "pricing.feat.storage", vars: { size: storageText(includes.storageBytes) } } as const] : []),
  ]
}

/** A paid plan card's lines, each only where the source says it. */
export function planFeatureLines(plan: PlanFigures, everyModel: boolean): readonly TierFeature[] {
  return [
    ...(plan.includes.watermark === false ? [{ key: "pricing.feat.noWatermark" } as const] : []),
    ...sharedLines(plan.includes),
    ...(everyModel ? [{ key: "pricing.feat.allModelsUnlocked" } as const] : []),
  ]
}

/**
 * The free strip's lines, each only where the source says it: the watermark,
 * the video length limit and the models either way (decided on 6 December
 * 2026: a free plan that does not run every model says so).
 */
export function freeFeatureLines(free: FreeFigures): readonly TierFeature[] {
  const { watermark, allModels, videoSecondsLimit } = free.includes
  return [
    ...(watermark === true ? [{ key: "pricing.feat.watermarkedExports" } as const] : watermark === false ? [{ key: "pricing.feat.noWatermark" } as const] : []),
    ...sharedLines(free.includes),
    ...(videoSecondsLimit === null
      ? []
      : videoSecondsLimit === 1
        ? [{ key: "pricing.feat.videosUpToOne" } as const]
        : [{ key: "pricing.feat.videosUpTo", vars: { n: videoSecondsLimit } } as const]),
    ...(allModels === true ? [{ key: "pricing.feat.allModelsUnlocked" } as const] : allModels === false ? [{ key: "pricing.feat.notAllModels" } as const] : []),
  ]
}

/** The pack picked when the section opens: the second, as the page has always opened on, else the only one. */
export const firstPickedPack = (packs: readonly PackFigures[]): PackFigures | null => packs[Math.min(1, packs.length - 1)] ?? null
