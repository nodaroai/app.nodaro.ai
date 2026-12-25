/**
 * The plans and credit packs Nodaro Cloud sells — what `GET /v1/billing/plans`
 * answers. Public, and the same for every caller.
 *
 * Every figure is read from the thing that charges or grants it; this module
 * keeps no copy of its own:
 *
 *  - a plan's prices: the Stripe Price its checkout charges (`STRIPE_PRODUCTS`
 *    in stripe-config.ts), read from Stripe. A Stripe price's amount never
 *    changes, so a re-price is a new id in stripe-config.ts, and the next read
 *    picks it up;
 *  - the credits a price grants, a plan's parallelism and storage:
 *    `TIER_CREDITS`, `TIER_PARALLELISM` and `TIER_STORAGE_LIMITS`, the constants
 *    provisioning and the orchestrator apply — except that while concurrency
 *    lanes are enforced a plan's parallelism is its provider lane size from the
 *    admin-edited plan table (`cloudPlanSizes`), because that is then what runs.
 *    It is laid over the cached list on every read (withLiveParallelism), so a
 *    flip of the switch or a size edit never waits for a Stripe re-read;
 *  - the credit packs and the custom-amount range: the load rate
 *    (load-rate.ts), the function the top-up checkout prices with — each pack's
 *    price confirmed against the Stripe price the fixed-pack checkout sells it
 *    by (`TOP_UPS`);
 *  - the free plan's video limits: the runtime settings the credit check
 *    refuses a never-paid account's video run by (free-video-config.ts), laid
 *    over per answer like the live parallelism.
 *
 * Not read, on purpose: `tier_config.price_usd` (stale, read by nothing —
 * migration 287) and the frontend's display tables (a copy of these).
 *
 * A price Stripe cannot sell — one that fails to read, or is archived — is
 * `null` with a warning, and the rest of the list stands.
 *
 * The Stripe read is cached per process: fresh for PLAN_PRICES_FRESH_MS (only
 * PLAN_PRICES_RETRY_MS after an incomplete read), one read in flight at a time,
 * each Stripe call bounded by a timeout. Past the fresh window the last prices
 * are answered at once and re-read behind the request; a failed read is not
 * retried for PLAN_PRICES_RETRY_MS, and prices older than
 * PLAN_PRICES_MAX_STALE_MS are never served. So a public route cannot fan out
 * to Stripe, no caller waits on a warm cache, and an outage does not take the
 * list down once it has been read — for an hour.
 */

import type Stripe from "stripe"
import { config } from "../../lib/config.js"
import { readSalesTax } from "./sales-tax.js"
import { getStripe } from "./stripe-client.js"
import { FIRST_MONTH_COUPONS, PLANS_ON_SALE, STRIPE_PRODUCTS, TIER_CREDITS, TIER_PARALLELISM, TIER_STORAGE_LIMITS, TOP_UPS } from "./stripe-config.js"
import { PLAN_KEYS, pricesOfPlan, type PlanKey, type StripeProduct } from "./stripe-catalog.js"
import { LOAD_CURRENCY, MAX_LOAD_USD, type LoadRateAnchor } from "./load-rate.js"
import { MIN_PURCHASE_USD, PACKS_ON_SALE } from "./packs-on-sale.js"
import { lastMirroredEnforced } from "../../lib/concurrency-lanes/sizes.js"
import { cloudPlanSizes } from "../concurrency-lanes/plan-sizes.js"
import { signupGrantsEnabled } from "./free-grant-scope.js"
import { freePlanVideoLimits } from "../lib/free-plan-video-limits.js"
import type { FreeVideoLimits } from "./free-video-limits.js"

/** A sum of money in its currency's major unit (12 = 12.00), with the ISO-4217 code. */
export interface PlanMoney {
  amount: number
  currency: string
}

/** The credits a price grants, and how often. */
export interface PriceCredits {
  amount: number
  per: "month" | "year"
}

export interface PlanMonthlyPrice extends PlanMoney {
  /** The Stripe price id: what `POST /v1/billing/create-checkout-session` and `change-plan` take. */
  priceId: string
  /** null when Stripe does not bill this price monthly (a misconfiguration, warned). */
  credits: PriceCredits | null
  /**
   * The first month's price for an account that never paid for a plan: this
   * price less its Stripe coupon, once, with the month's full credits. Left out
   * where the plan has no coupon, or one that cannot be used (`firstMonthOf`).
   */
  firstMonth?: FirstMonthPrice
}

export interface FirstMonthPrice {
  amount: number
  /** The Stripe coupon the checkout puts on the monthly price. */
  couponId: string
}

export interface PlanYearlyPrice extends PlanMoney {
  /** The Stripe price id: what `POST /v1/billing/create-checkout-session` and `change-plan` take. */
  priceId: string
  /** The yearly amount spread over the months Stripe bills it for; null when Stripe's interval is not months or years. */
  perMonth: number | null
  /** The plan's credits every month (YEARLY_PRICE_CREDITS_PER). */
  credits: PriceCredits | null
}

export interface PlanPrices {
  /** null: Stripe cannot sell this price right now (unreadable or archived) — unavailable, never 0. */
  monthly: PlanMonthlyPrice | null
  yearly: PlanYearlyPrice | null
}

export interface BillingPlan {
  id: string
  name: string
  /** null for the free plan: there is nothing to pay. */
  prices: PlanPrices | null
  /** The free plan's one-time grant at sign-up; null on a paid plan, whose credits come with each price. */
  signupCredits: number | null
  /**
   * The free plan's video limits (`@nodaro/shared/free-video-limits`): what an
   * account that never paid may generate as video, so a page can lock the same
   * options before sign-in. Read per answer from the runtime settings
   * (withFreeVideoLimits), never cached with the prices. null on a paid plan:
   * any payment lifts them.
   */
  freeVideoLimits: FreeVideoLimits | null
  /**
   * How many generations run at once. While concurrency lanes are not enforced:
   * how many nodes of one workflow run at once (`TIER_PARALLELISM`). While they
   * are: the plan's provider lane size, shared by all of an account's runs.
   */
  parallelism: number
  storageBytes: number
}

export interface TopUpPack {
  id: string
  credits: number
  /** null when the two checkouts that sell this pack disagree on its price, or Stripe cannot sell it. */
  price: PlanMoney | null
  /** The fixed-pack checkout's Stripe price id; null with the price. */
  priceId?: string | null
}

export interface BillingPlans {
  data: BillingPlan[]
  /**
   * Plans no longer sold that subscriptions still renew on, so a screen can
   * show a subscriber their own plan. Never offered: no checkout or plan change
   * takes their prices. Left out while every plan is on sale.
   */
  offSale?: BillingPlan[]
  topUps: TopUpPack[]
  /** Any whole amount in this range can be loaded as credits, at the same rate as the packs. */
  topUpRange: { min: number; max: number; currency: string }
  /** The sales tax added to every price here at checkout. Left out where none is added. */
  tax?: { label: string; percent: number }
}

export type BillingPlansResult =
  | { readonly ok: true; readonly plans: BillingPlans }
  | { readonly ok: false; readonly code: "stripe_not_configured" }
  | { readonly ok: false; readonly code: "plan_prices_unavailable"; readonly error: unknown }

/**
 * How often a YEARLY subscription grants its credits: every month, as a
 * monthly one does — the plan's `TIER_CREDITS` at each monthly reset, unused
 * subscription credits expiring at the reset (set, not added) and top-up
 * credits untouched. Provisioning grants yearly subscriptions on that monthly
 * schedule; this states it on the yearly price.
 */
export const YEARLY_PRICE_CREDITS_PER: PriceCredits["per"] = "month"

export const PLAN_PRICES_FRESH_MS = 5 * 60_000
export const PLAN_PRICES_RETRY_MS = 30_000
/** The oldest prices served while Stripe cannot be read; past this the list answers 503. */
export const PLAN_PRICES_MAX_STALE_MS = 60 * 60_000
/** Per Stripe call; a public request must not wait out Stripe's own 80 s default. */
const STRIPE_REQUEST: Stripe.RequestOptions = { timeout: 5_000, maxNetworkRetries: 1 }

/** The free plan: no Stripe product, the signup grant as its credits. */
const FREE_PLAN = "free"

interface PriceFacts {
  /** Minor units (Stripe's `unit_amount`); null when the price has no fixed amount. */
  readonly unitAmount: number | null
  /** ISO-4217, upper case. */
  readonly currency: string
  /** The billing interval in months; null when Stripe bills by week/day or not at all. */
  readonly months: number | null
}

/** id → what Stripe sells it for, or null when Stripe cannot sell it (unreadable, archived). */
type PriceTable = ReadonlyMap<string, PriceFacts | null>

interface Snapshot {
  /** First-month coupons Stripe did not answer for in this read. */
  readonly unreadCoupons: ReadonlySet<string>
  readonly plans: BillingPlans
  readonly readAt: number
  /** Some price failed to read (not archived — failed): read again sooner. */
  readonly incomplete: boolean
}

let snapshot: Snapshot | null = null
let inflight: Promise<Snapshot> | null = null
let lastFailure: { readonly at: number; readonly error: unknown } | null = null

export function __resetBillingPlansCacheForTests(): void {
  snapshot = null
  inflight = null
  lastFailure = null
}

/** The read in flight, if any — tests await a refresh started behind a request. */
export function __billingPlansRefreshForTests(): Promise<Snapshot> | null {
  return inflight
}

/** The plans and packs, or why they cannot be listed right now. */
export async function readBillingPlans(): Promise<BillingPlansResult> {
  // Never getStripe() without a key: it throws, and a deployment that takes no
  // card is not broken, it has nothing to quote (deployment-billing.ts, R4).
  if (!config.STRIPE_SECRET_KEY) return { ok: false, code: "stripe_not_configured" }
  let plans: BillingPlans
  try {
    plans = (await currentSnapshot()).plans
  } catch (error) {
    return { ok: false, code: "plan_prices_unavailable", error }
  }
  return { ok: true, plans: await withFreeVideoLimits(await withLiveParallelism(plans)) }
}

/**
 * The list with the free plan's video limits laid over, as the settings read
 * now (their own short cache, so an admin's change never waits for a Stripe
 * re-read). Never written into the cached snapshot. Copies.
 */
async function withFreeVideoLimits(plans: BillingPlans): Promise<BillingPlans> {
  const [limits, enabled] = await Promise.all([freePlanVideoLimits(), signupGrantsEnabled()])
  return {
    ...plans,
    data: plans.data.map((plan) => (plan.id === FREE_PLAN ? { ...plan, signupCredits: enabled ? plan.signupCredits : null, freeVideoLimits: limits } : plan)),
  }
}

/**
 * The list with each plan's parallelism as its provider lane size, while lanes
 * are enforced; otherwise the list itself, untouched (and the lane table is not
 * read). "Enforced" is this process's copy of the switch, kept by the
 * enforcement mirror (up to 30 s behind): this public route never calls Redis.
 * A failed read of the lane table answers the list as cached — the per-run
 * values — never an error. Copies: `plans` is the shared snapshot.
 */
async function withLiveParallelism(plans: BillingPlans): Promise<BillingPlans> {
  if (!lastMirroredEnforced()) return plans
  let sizes: Awaited<ReturnType<typeof cloudPlanSizes>>
  try {
    sizes = await cloudPlanSizes()
  } catch (error) {
    console.warn(
      "[billing] plan parallelism: lane sizes unreadable, reporting the per-run values:",
      error instanceof Error ? error.message : error,
    )
    return plans
  }
  const sized = (plan: BillingPlan): BillingPlan => {
    const live = Object.hasOwn(sizes, plan.id) ? sizes[plan.id]?.provider : undefined
    return typeof live === "number" ? { ...plan, parallelism: live } : plan
  }
  return {
    ...plans,
    data: plans.data.map(sized),
    ...(plans.offSale ? { offSale: plans.offSale.map(sized) } : {}),
  }
}

/** What a price grants: the tier's credits, `per` month or year; null when that is not stated. */
export function priceCredits(planId: string, per: PriceCredits["per"] | null): PriceCredits | null {
  return per === null ? null : { amount: TIER_CREDITS[planId]!, per }
}

async function currentSnapshot(): Promise<Snapshot> {
  const now = Date.now()
  const current = snapshot
  if (current && now - current.readAt < (current.incomplete ? PLAN_PRICES_RETRY_MS : PLAN_PRICES_FRESH_MS)) {
    return current
  }
  const failedRecently = lastFailure !== null && now - lastFailure.at < PLAN_PRICES_RETRY_MS
  if (current && now - current.readAt <= PLAN_PRICES_MAX_STALE_MS) {
    // Stale but still servable: answer now and read again behind the request.
    // The read records its own outcome; nothing waits on it here.
    if (!failedRecently) void refresh().catch(() => {})
    return current
  }
  // Nothing servable: wait for a read — unless one just failed.
  if (failedRecently) throw lastFailure!.error
  return refresh()
}

/** One read in flight, whoever asks; its outcome is recorded once, by the read. */
function refresh(): Promise<Snapshot> {
  inflight ??= readSnapshot()
    .then((read) => {
      snapshot = read
      lastFailure = null
      return read
    })
    .catch((error: unknown) => {
      lastFailure = { at: Date.now(), error }
      console.error(
        "[billing] plan prices: Stripe read failed:",
        error instanceof Error ? error.message : error,
      )
      throw error
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

async function readSnapshot(): Promise<Snapshot> {
  const planIds = PLAN_KEYS.flatMap((plan) => pricesOfPlan(STRIPE_PRODUCTS, plan).map(([id]) => id))
  const [{ prices, incomplete }, coupons, tax] = await Promise.all([readStripePrices([...planIds, ...Object.keys(TOP_UPS)]), readFirstMonthCoupons(), readSalesTax()])
  warnOnMisbilledIntervals(prices)
  const plans = { ...assemble(prices, coupons.read), ...(tax ? { tax: { label: tax.label, percent: tax.percent } } : {}) }
  return { plans, readAt: Date.now(), incomplete: incomplete || coupons.incomplete, unreadCoupons: coupons.unread }
}

type CouponTable = ReadonlyMap<string, Stripe.Coupon>

/** The first month's coupons. One that cannot be read is left out: that plan then offers no first month, at checkout too. */
async function readFirstMonthCoupons(): Promise<{ readonly read: CouponTable; readonly unread: ReadonlySet<string>; readonly incomplete: boolean }> {
  const ids = [...new Set(Object.values(FIRST_MONTH_COUPONS))]
  if (ids.length === 0) return { read: new Map(), unread: new Set(), incomplete: false }
  const stripe = getStripe()
  const settled = await Promise.allSettled(ids.map((id) => stripe.coupons.retrieve(id, {}, STRIPE_REQUEST)))
  const read = new Map<string, Stripe.Coupon>()
  const unread = new Set<string>()
  settled.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") read.set(ids[i]!, outcome.value)
    else {
      // A coupon Stripe does not have is no offer; any other failure is one that may pass.
      if ((outcome.reason as { code?: unknown } | null)?.code !== "resource_missing") unread.add(ids[i]!)
      console.warn(`[billing] first month: Stripe coupon ${ids[i]} could not be read; its plan offers none`)
    }
  })
  return { read, unread, incomplete: read.size < ids.length }
}

/** Whether a plan's first-month coupon is named but could not be read just now: its offer is unknown, not absent. */
export function firstMonthUnread(planId: string): boolean {
  const id = FIRST_MONTH_COUPONS[planId as PlanKey]
  return id !== undefined && (snapshot === null || snapshot.unreadCoupons.has(id))
}

/**
 * The first month's price: the monthly price less the coupon, read from the
 * coupon itself so what a page shows is what Stripe charges. Only a coupon that
 * takes an amount off once, in the price's currency, and leaves something to
 * pay (credits follow a paid invoice); any other offers nothing, with a warning.
 */
function firstMonthOf(planId: string, facts: PriceFacts, coupons: CouponTable): FirstMonthPrice | null {
  const id = FIRST_MONTH_COUPONS[planId as PlanKey]
  const coupon = id ? coupons.get(id) : undefined
  if (!id || !coupon || facts.unitAmount === null || facts.months !== 1) return null
  const off = coupon.amount_off ?? 0
  const usable = coupon.valid && coupon.duration === "once" && off > 0 && off < facts.unitAmount && coupon.currency?.toUpperCase() === facts.currency
  if (!usable) {
    console.warn(`[billing] first month: Stripe coupon ${id} (${planId}) does not take an amount off one month of its price; none offered`)
    return null
  }
  return { amount: toMajor(facts.unitAmount - off, facts.currency), couponId: id }
}

/** Each price on its own: one that cannot be read or sold is null, and the read still stands. */
async function readStripePrices(ids: readonly string[]): Promise<{ prices: PriceTable; incomplete: boolean }> {
  const stripe = getStripe()
  const settled = await Promise.allSettled(ids.map((id) => stripe.prices.retrieve(id, {}, STRIPE_REQUEST)))
  // Nothing read at all is a failed read (Stripe down, a wrong key), not a list of nulls.
  const firstFailure = settled.find((s): s is PromiseRejectedResult => s.status === "rejected")
  if (firstFailure && settled.every((s) => s.status === "rejected")) throw firstFailure.reason

  const prices = new Map<string, PriceFacts | null>()
  settled.forEach((outcome, i) => {
    const id = ids[i]!
    if (outcome.status === "rejected") {
      const why = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
      console.warn(`[billing] plan prices: Stripe price ${id} could not be read (${why}); listed as unavailable`)
      prices.set(id, null)
    } else if (!outcome.value.active) {
      console.warn(`[billing] plan prices: Stripe price ${id} is archived, so checkout refuses it; listed as unavailable`)
      prices.set(id, null)
    } else {
      prices.set(id, factsOf(outcome.value))
    }
  })
  return { prices, incomplete: firstFailure !== undefined }
}

function factsOf(price: Stripe.Price): PriceFacts {
  const recurring = price.recurring
  const months =
    recurring?.interval === "month"
      ? recurring.interval_count
      : recurring?.interval === "year"
        ? recurring.interval_count * 12
        : null
  return { unitAmount: price.unit_amount, currency: price.currency.toUpperCase(), months }
}

/** A price stripe-config files under one interval that Stripe bills under another is a mistake someone must see. */
function warnOnMisbilledIntervals(prices: PriceTable): void {
  for (const plan of PLAN_KEYS) {
    for (const [id, { interval }] of pricesOfPlan(STRIPE_PRODUCTS, plan)) {
      const facts = prices.get(id)
      if (facts && facts.months !== (interval === "monthly" ? 1 : 12)) {
        console.warn(`[billing] plan price ${id} (${plan} ${interval}) bills every ${facts.months ?? "?"} month(s) in Stripe`)
      }
    }
  }
}

function assemble(prices: PriceTable, coupons: CouponTable): BillingPlans {
  const paidPlan = (id: PlanKey, onSale: boolean): BillingPlan[] => {
    const product: StripeProduct | undefined = STRIPE_PRODUCTS[id]
    if (!product) return []
    return [{
      ...tierFacts(id),
      prices: {
        monthly: monthlyOf(id, product.monthly, prices.get(product.monthly), onSale ? coupons : new Map()),
        yearly: product.yearly ? yearlyOf(id, product.yearly, prices.get(product.yearly)) : null,
      },
      signupCredits: null,
      freeVideoLimits: null,
    }]
  }
  const paid = PLANS_ON_SALE.flatMap((id) => paidPlan(id, true))
  const offSale = PLAN_KEYS.filter((id) => !PLANS_ON_SALE.includes(id)).flatMap((id) => paidPlan(id, false))
  const currency = LOAD_CURRENCY.toUpperCase()
  return {
    // The free plan's video limits are laid over per answer (withFreeVideoLimits).
    data: [{ ...tierFacts(FREE_PLAN), prices: null, signupCredits: TIER_CREDITS[FREE_PLAN]!, freeVideoLimits: null }, ...paid],
    ...(offSale.length > 0 ? { offSale } : {}),
    topUps: PACKS_ON_SALE.map((anchor) => {
      const pack = packPrice(anchor, prices)
      return { id: `topup-${anchor.usd}`, credits: anchor.credits, price: pack.price, priceId: pack.priceId }
    }),
    topUpRange: { min: MIN_PURCHASE_USD, max: MAX_LOAD_USD, currency },
  }
}

function tierFacts(id: string): Pick<BillingPlan, "id" | "name" | "parallelism" | "storageBytes"> {
  return {
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    parallelism: TIER_PARALLELISM[id]!,
    storageBytes: TIER_STORAGE_LIMITS[id]!,
  }
}

function monthlyOf(planId: string, priceId: string, facts: PriceFacts | null | undefined, coupons: CouponTable): PlanMonthlyPrice | null {
  const money = planMoneyOf(planId, priceId, facts)
  if (!money || !facts) return null
  // Credits renew with each Stripe billing period: per month only when Stripe bills monthly.
  const firstMonth = firstMonthOf(planId, facts, coupons)
  return { ...money, priceId, credits: priceCredits(planId, facts.months === 1 ? "month" : null), ...(firstMonth ? { firstMonth } : {}) }
}

function yearlyOf(planId: string, priceId: string, facts: PriceFacts | null | undefined): PlanYearlyPrice | null {
  const money = planMoneyOf(planId, priceId, facts)
  if (!money || !facts) return null
  const perMonth = facts.months ? roundTo(money.amount / facts.months, minorDigits(facts.currency)) : null
  return { ...money, priceId, perMonth, credits: priceCredits(planId, YEARLY_PRICE_CREDITS_PER) }
}

/**
 * A pack is sold two ways: the load checkout charges the anchor's amount, and
 * the fixed-pack checkout charges the Stripe price of the `TOP_UPS` id with the
 * same grant. Its price is published only when both say the same, and its
 * Stripe price id (for the fixed-pack checkout) only with the price.
 */
function packPrice(anchor: LoadRateAnchor, prices: PriceTable): { price: PlanMoney | null; priceId: string | null } {
  const currency = LOAD_CURRENCY.toUpperCase()
  const priceId = Object.entries(TOP_UPS).find(([, credits]) => credits === anchor.credits)?.[0]
  const sold = priceId ? moneyOf(prices.get(priceId)) : null
  if (priceId && sold && sold.amount === anchor.usd && sold.currency === currency) return { price: { amount: anchor.usd, currency }, priceId }
  // Every withheld price says why, once per read.
  const why = !priceId
    ? "no fixed-pack price grants it"
    : sold
      ? `the load rate charges ${anchor.usd} ${currency}, the fixed-pack price ${priceId} charges ${sold.amount} ${sold.currency}`
      : `the fixed-pack price ${priceId} cannot be sold right now`
  console.warn(`[billing] credit pack ${anchor.credits}: ${why}; listed without a price`)
  return { price: null, priceId: null }
}

/**
 * A plan's price, only in the currency this deployment sells in: every payment
 * is recorded as an amount of that one currency, so a price in another would be
 * written down as money it is not.
 */
function planMoneyOf(planId: string, priceId: string, facts: PriceFacts | null | undefined): PlanMoney | null {
  const money = moneyOf(facts)
  if (!money || money.currency === LOAD_CURRENCY.toUpperCase()) return money
  console.warn(`[billing] plan price ${priceId} (${planId}) is in ${money.currency}, and this deployment sells in ${LOAD_CURRENCY.toUpperCase()}; listed as unavailable`)
  return null
}

function moneyOf(facts: PriceFacts | null | undefined): PlanMoney | null {
  if (!facts || facts.unitAmount === null) return null
  return { amount: toMajor(facts.unitAmount, facts.currency), currency: facts.currency }
}

/** Stripe amounts are in the currency's minor unit; ISO-4217 says how many digits that is (USD 2, JPY 0). */
function toMajor(minor: number, currency: string): number {
  const digits = minorDigits(currency)
  return roundTo(minor / 10 ** digits, digits)
}

function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

function roundTo(value: number, digits: number): number {
  return Number(value.toFixed(digits))
}
