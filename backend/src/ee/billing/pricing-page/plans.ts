/**
 * The plans and packs of the pricing page, from the list the checkout sells
 * (`readBillingPlans`, plans.ts): prices, credits, what each plan includes, and
 * the struck prices an admin wrote.
 *
 * A struck price is shown only when it reads as a number above the actual
 * price; on yearly billing, a plan with no struck price of its own shows its
 * monthly price struck through (when that is higher). Nothing an admin typed is
 * ever refused: a field that does not qualify is simply not shown.
 */
import type {
  PricingPageCustomAmount,
  PricingPageFreePlan,
  PricingPagePack,
  PricingPagePlan,
  PricingPagePlanFeatures,
  PricingPageStruck,
} from "@nodaro/shared/pricing-page"
import type { FreeVideoLimits } from "@nodaro/shared/free-video-limits"
import { FREE_BLOCKED_VIDEO_MODELS, FREE_BLOCKED_VIDEO_SERIES } from "@nodaro/shared/free-video-limits"
import { planIncludesPrivateOutputs } from "../../../lib/private-outputs-plan.js"
import { applyOrgEntitlements } from "../org-entitlements.js"
import { FREE_TIER_RESTRICTIONS } from "../stripe-config.js"
import { SUBSCRIBER_PACK, LOAD_RATE_ANCHORS } from "../load-rate.js"
import type { BillingPlan, BillingPlans } from "../plans.js"
import type { PricingPageContent, PricingPageLocalized } from "./content.js"
import { planRunsEveryModel, textOf, type PriceRowFacts } from "./models.js"

const FREE_PLAN = "free"

/** A struck price as an admin typed it: a positive amount (`$` and `,` allowed), or null for anything else. */
export function typedPrice(text: string | undefined): number | null {
  const plain = (text ?? "").trim().replace(/[$,\s]/g, "")
  if (!/^\d+(?:\.\d{1,2})?$/.test(plain)) return null
  const value = Number(plain)
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * What shows struck beside `actual`: the admin's price when it is above it,
 * else `fallback` (yearly billing: the monthly price) when that is above it,
 * else nothing.
 */
export function struckOf(actual: number, typed: string | undefined, label: PricingPageLocalized | undefined, fallback: number | null = null): PricingPageStruck | null {
  const admin = typedPrice(typed)
  if (admin !== null && admin > actual) return { price: admin, source: "admin", label: textOf("", "", label) }
  if (fallback !== null && fallback > actual) return { price: fallback, source: "monthly-price", label: textOf("", "") }
  return null
}

/** Twelve monthly payments less the yearly price, when that is a saving at all; null otherwise (no monthly price, or nothing saved). */
export function savingOf(monthly: number | null, yearly: number): number | null {
  if (monthly === null) return null
  const saving = Number((monthly * 12 - yearly).toFixed(2))
  return saving > 0 ? saving : null
}

/** Whether the free plan's video limits lock any model away (the limits themselves lock the length). */
const FREE_VIDEO_LOCKS_MODELS = FREE_BLOCKED_VIDEO_MODELS.length > 0 || FREE_BLOCKED_VIDEO_SERIES.length > 0

/**
 * What a plan includes, from the rules that apply it: the watermark and the
 * free video limits apply under free-tier semantics only (a paid plan, or
 * credits bought, lift them), private outputs by plan, a model's tier
 * restriction and the free blocklist by `modelAvailabilityRefusal`.
 */
export function featuresOf(plan: Pick<BillingPlan, "id" | "parallelism" | "storageBytes">, priceRows: ReadonlyMap<string, PriceRowFacts>, freeVideoLimits: FreeVideoLimits | null): PricingPagePlanFeatures {
  const gates = applyOrgEntitlements({ userTier: plan.id, webFree: false })
  const videoLimited = gates.freeSemantics && plan.id === FREE_PLAN && freeVideoLimits?.enabled === true
  return {
    watermark: gates.watermarkable && FREE_TIER_RESTRICTIONS.watermark,
    privateCreations: planIncludesPrivateOutputs(plan.id),
    allModels: planRunsEveryModel(plan.id, gates.freeSemantics, priceRows) && !(videoLimited && FREE_VIDEO_LOCKS_MODELS),
    videoSecondsLimit: videoLimited ? freeVideoLimits.maxSeconds : null,
    parallelRuns: plan.parallelism,
    storageBytes: plan.storageBytes,
  }
}

export interface PlansPart {
  readonly currency: string
  readonly plans: readonly PricingPagePlan[]
  readonly freePlan: PricingPageFreePlan | null
  readonly packs: readonly PricingPagePack[]
  readonly customAmount: PricingPageCustomAmount
  readonly recommendedPlanId: string | null
}

/** The plans part of the page, from the list on sale and the admin's struck prices. */
export function plansPart(list: BillingPlans, content: PricingPageContent, priceRows: ReadonlyMap<string, PriceRowFacts>): PlansPart {
  const paid = list.data.filter((plan) => plan.id !== FREE_PLAN && plan.prices !== null)
  const plans = paid.flatMap((plan): PricingPagePlan[] => {
    const monthly = plan.prices?.monthly ?? null
    const yearly = plan.prices?.yearly ?? null
    const credits = monthly?.credits?.amount ?? yearly?.credits?.amount
    if (typeof credits !== "number") return []
    const typed = content.struck.plans[plan.id]
    const yearlyPerMonth = yearly && typeof yearly.perMonth === "number" ? yearly.perMonth : null
    return [{
      id: plan.id,
      name: plan.name,
      credits,
      monthly: monthly ? { price: monthly.amount, priceId: monthly.priceId, struck: struckOf(monthly.amount, typed?.monthly, typed?.label), ...(monthly.firstMonth ? { firstMonth: { price: monthly.firstMonth.amount, offerId: monthly.firstMonth.couponId } } : {}) } : null,
      yearly:
        yearly && yearlyPerMonth !== null
          ? {
              price: yearly.amount,
              perMonth: yearlyPerMonth,
              priceId: yearly.priceId,
              struck: struckOf(yearlyPerMonth, typed?.yearly, typed?.label, monthly?.amount ?? null),
              savesPerYear: savingOf(monthly?.amount ?? null, yearly.amount),
            }
          : null,
      features: featuresOf(plan, priceRows, null),
    }]
  })
  const free = list.data.find((plan) => plan.id === FREE_PLAN)
  const packs = list.topUps.flatMap((pack): PricingPagePack[] => {
    if (!pack.price) return []
    const typed = content.struck.packs[pack.id]
    return [{ id: pack.id, price: pack.price.amount, credits: pack.credits, priceId: pack.priceId ?? null, struck: struckOf(pack.price.amount, typed?.price, typed?.label) }]
  })
  return {
    currency: list.topUpRange.currency,
    plans,
    freePlan: free && free.signupCredits !== null ? { signupCredits: free.signupCredits, features: featuresOf(free, priceRows, free.freeVideoLimits) } : null,
    packs,
    customAmount: {
      min: list.topUpRange.min,
      max: list.topUpRange.max,
      points: (list.topUps[0]?.id === "subscriber" ? [SUBSCRIBER_PACK, ...LOAD_RATE_ANCHORS] : LOAD_RATE_ANCHORS).map((anchor) => ({ price: anchor.usd, credits: anchor.credits })),
    },
    recommendedPlanId: plans.some((plan) => plan.id === content.recommendedPlanId) ? content.recommendedPlanId : null,
  }
}
