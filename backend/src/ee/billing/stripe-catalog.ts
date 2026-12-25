/**
 * The Stripe prices a deployment sells. Price ids belong to one Stripe account
 * and one mode: the live catalogue below is what a live key sells, id for id,
 * unless the deployment charges through a Stripe account of its own and names
 * that account's live prices in STRIPE_CATALOG; a test-mode key (sk_test_ or
 * rk_test_: a staging deployment on Stripe's test mode) sells the test
 * catalogue the deployment names in STRIPE_TEST_CATALOG instead.
 *
 * Pure: the key and the setting come in as arguments, so stripe-config.ts
 * resolves it once at load and tests can ask it directly.
 *
 * Starter (decided 2026-12-18) joins a catalogue with its price: while a
 * catalogue names none, Basic and Standard are sold as before; once it does,
 * Starter, Pro and Business are sold, and Basic's and Standard's prices keep
 * renewing for the subscriptions already on them ({@link plansOnSale}).
 *
 * A deployment's own catalogue (test or live) is used only when it is whole:
 * the four long-standing plans with both intervals, distinct price ids, and
 * the packs on the live ladder credit for credit (each pack grants what its
 * live twin grants: the pack sizes and their dollar amounts are the
 * platform's, so a pack bought there grants what it is sold as). Anything else
 * keeps the live ids with one warning: price ids belong to one account and one
 * mode, so neither test mode nor another account can sell them, and a mistake
 * shows as an unavailable price, never as a wrong charge or a wrong grant.
 */
import { z } from "zod"

/** Every paid plan an account can be on, by its monthly credits. */
export const PLAN_KEYS = ["basic", "starter", "standard", "pro", "business"] as const
export type PlanKey = (typeof PLAN_KEYS)[number]

export interface StripeProduct {
  readonly productId: string
  readonly monthly: string
  /** null: the plan is not sold yearly. */
  readonly yearly: string | null
}

/** Starter only where the catalogue sells it; the other four always, in both intervals. */
export type StripeProducts = Readonly<Record<Exclude<PlanKey, "starter">, StripeProduct & { readonly yearly: string }>> & {
  readonly starter?: StripeProduct
}

export interface PlanPrice {
  plan: string
  interval: "monthly" | "yearly"
}

export interface StripeCatalog {
  readonly products: StripeProducts
  /**
   * A new customer's first month: by plan, the Stripe coupon (an amount off,
   * `duration: once`) the checkout puts on its monthly price (first-month.ts).
   */
  readonly firstMonth?: Readonly<Partial<Record<PlanKey, string>>>
  /** Prices no longer sold that existing subscriptions still renew on. */
  readonly retired: Readonly<Record<string, PlanPrice>>
  /** A fixed credit pack's price id → the credits it grants. */
  readonly topUps: Readonly<Record<string, number>>
  /** The one currency everything here is sold in, as Stripe writes it ("ils"). Absent: US dollars. */
  readonly currency?: string
  /** The packs' amounts where that currency is not the dollar. Absent: the platform's own dollar amounts. */
  readonly packs?: readonly PackOnSale[]
}

/** Prices no longer sold that existing live subscriptions still renew on. */
const LIVE_RETIRED: Readonly<Record<string, PlanPrice>> = Object.freeze({
  // Basic yearly at $108/year, replaced by $120/year on 2026-10-30.
  price_1T92PK6EOX16l3P8f7VcNi21: { plan: "basic", interval: "yearly" },
})

export const LIVE_STRIPE_CATALOG: StripeCatalog = Object.freeze({
  products: Object.freeze({
    starter: {
      productId: "prod_Vq7d9PPsk0sASq",
      monthly: "price_1UoROU6EOX16l3P8JZVf2Y8h",
      yearly: "price_1UoXtE6EOX16l3P8dAEC4eQG",
    },
    basic: {
      productId: "prod_U6gPUNpvVGjE2f",
      monthly: "price_1T8T2r6EOX16l3P8KLqPT0Gp",
      yearly: "price_1UW3116EOX16l3P8cfayw1lX",
    },
    standard: {
      productId: "prod_U6gOhMrAS056Lg",
      monthly: "price_1T8T1m6EOX16l3P8TuFGxcZr",
      yearly: "price_1T8T266EOX16l3P8g39cb6jm",
    },
    pro: {
      productId: "prod_U6gJ8iy2b9NP70",
      monthly: "price_1T8Swg6EOX16l3P8NNctdzT3",
      yearly: "price_1T8Syr6EOX16l3P8z92jaRh6",
    },
    business: {
      productId: "prod_U6gM9ZW1j1wcGN",
      monthly: "price_1T92U26EOX16l3P8fDbjHHi7",
      yearly: "price_1T8T0s6EOX16l3P8VRjmbJhr",
    },
  }),
  // The first month of a new customer: $47 for Pro ($12 off once) and for Business ($82 off once).
  firstMonth: Object.freeze({ pro: "9Y2ajGIY", business: "abj62WYq" }),
  retired: LIVE_RETIRED,
  topUps: Object.freeze({
    price_1UoTFu6EOX16l3P8n7kRjVWT: 8000, // $25
    price_1UoTGN6EOX16l3P8thewqGg6: 25000, // $75
    price_1UoTGr6EOX16l3P83crNKxco: 52000, // $150
    // No longer sold (packs-on-sale.ts): mapped for the payments already under way.
    // Re-rated onto the flattened curve (design §4.3, signed off 2026-07-30).
    // Dollar amounts and Stripe price IDs are unchanged — only the grants move.
    price_1T8T5M6EOX16l3P85i5sCtUs: 3300, // $10
    price_1T8T5k6EOX16l3P8a1goDXGm: 8500, // $25
    price_1T8T5w6EOX16l3P8mNU7sLkU: 17500, // $50
    price_1T8T6B6EOX16l3P8CmcSaJyR: 36000, // $100
  }),
})

export interface PackOnSale {
  /** The pack's amount, in whole units of the catalogue's currency: dollars, unless the catalogue names another. */
  readonly usd: number
  readonly credits: number
}

const PACKS_WITH_STARTER: readonly PackOnSale[] = [
  { usd: 25, credits: 8000 },
  { usd: 75, credits: 25000 },
  { usd: 150, credits: 52000 },
]

/** The packs sold until Starter: what a payment begun before the switch was quoted on. */
export const PACKS_BEFORE_STARTER: readonly PackOnSale[] = [
  { usd: 10, credits: 3300 },
  { usd: 25, credits: 8500 },
  { usd: 50, credits: 17500 },
  { usd: 100, credits: 36000 },
]

/**
 * The credit packs sold with these plans, from the smallest: they switch with
 * the plans, once the catalogue names Starter. Each needs a price of its own in
 * `topUps` that grants exactly its credits.
 */
export function packsWith(products: StripeProducts): readonly PackOnSale[] {
  return products.starter ? PACKS_WITH_STARTER : PACKS_BEFORE_STARTER
}

/** The packs a catalogue sells: its own amounts where it has a currency of its own, else the platform's. */
export function packsOf(catalog: StripeCatalog): readonly PackOnSale[] {
  return catalog.packs ?? packsWith(catalog.products)
}

/** The plans a new checkout or a plan change can pick, from the smallest. */
export function plansOnSale(products: StripeProducts): readonly PlanKey[] {
  return products.starter ? ["starter", "pro", "business"] : ["basic", "standard", "pro", "business"]
}

/** A plan's price ids with their interval: one for a plan sold monthly only. */
export function pricesOfPlan(products: StripeProducts, plan: PlanKey): Array<[string, PlanPrice]> {
  const product: StripeProduct | undefined = products[plan]
  if (!product) return []
  return [
    [product.monthly, { plan, interval: "monthly" }],
    ...(product.yearly ? [[product.yearly, { plan, interval: "yearly" }] as [string, PlanPrice]] : []),
  ]
}

const priceId = z.string().regex(/^price_[A-Za-z0-9]+$/)
const product = z.object({ productId: z.string().regex(/^prod_[A-Za-z0-9]+$/), monthly: priceId, yearly: priceId }).strict()
/** Starter in a test catalogue may name no yearly price: it is then sold monthly only. */
const yearlyOptional = product.extend({ yearly: priceId.nullable().default(null) })
const couponId = z.string().min(1).max(200)
const ownCatalogSchema = z
  .object({
    products: z.object({ basic: product, starter: yearlyOptional.optional(), standard: product, pro: product, business: product }).strict(),
    firstMonth: z.object({ pro: couponId.optional(), business: couponId.optional() }).strict().optional(),
    retired: z.record(priceId, z.object({ plan: z.enum(PLAN_KEYS), interval: z.enum(["monthly", "yearly"]) }).strict()).default({}),
    topUps: z.record(priceId, z.number().int().positive()),
    currency: z.string().trim().toLowerCase().regex(/^[a-z]{3}$/).optional(),
    packs: z.array(z.object({ amount: z.number().int().positive(), credits: z.number().int().positive() }).strict()).optional(),
  })
  .strict()
  .transform(({ packs, currency, ...rest }) => ({
    ...rest,
    ...(currency && currency !== "usd" ? { currency } : {}),
    ...(packs ? { packs: packs.map(({ amount, credits }) => ({ usd: amount, credits })) } : {}),
  }))

/** Whether amounts in this currency have two decimals: every charge here is counted in hundredths. */
function hasCents(currency: string): boolean {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits === 2
  } catch {
    return false
  }
}

/**
 * Why a catalogue's currency cannot be used, or null. Another currency needs
 * the packs' amounts in it: the same packs, credit for credit, each larger one
 * dearer and no dearer per credit, since the amounts are also the rate any
 * other sum is loaded at.
 */
function currencyProblem(catalog: StripeCatalog): string | null {
  if (!catalog.currency) return catalog.packs ? "packs are named without a currency other than the dollar" : null
  if (!hasCents(catalog.currency)) return `${catalog.currency} is not a currency with two decimals`
  if (!catalog.products.starter) return "another currency is sold only with the Starter plan"
  const ladder = packsWith(catalog.products)
  const packs = catalog.packs ?? []
  if (packs.length !== ladder.length || packs.some((pack, i) => pack.credits !== ladder[i]!.credits)) {
    return `packs must name the amounts of ${ladder.map((pack) => pack.credits).join(", ")} credits, in this order`
  }
  const rising = packs.every((pack, i) => i === 0 || (pack.usd > packs[i - 1]!.usd && pack.usd / pack.credits <= packs[i - 1]!.usd / packs[i - 1]!.credits))
  return rising ? null : "a larger pack must cost more, and no more per credit, than the one before it"
}

/** Why a deployment's own catalogue cannot be used, or null when it is whole. */
function catalogProblem(catalog: StripeCatalog): string | null {
  const ids = [
    ...PLAN_KEYS.flatMap((plan) => pricesOfPlan(catalog.products, plan).map(([id]) => id)),
    ...Object.keys(catalog.retired),
    ...Object.keys(catalog.topUps),
  ]
  if (new Set(ids).size !== ids.length) return "a price id is used twice"
  const grants = new Set(Object.values(catalog.topUps))
  const missing = packsWith(catalog.products).filter((pack) => !grants.has(pack.credits))
  if (missing.length > 0) return `no price grants the packs of ${missing.map((pack) => `${pack.credits} credits`).join(", ")}`
  return currencyProblem(catalog)
}

/** A deployment's own catalogue from its setting: the catalogue, or why it cannot be used. */
function parseOwnCatalog(raw: string): StripeCatalog | { readonly problem: string } {
  let catalog: StripeCatalog
  try {
    catalog = ownCatalogSchema.parse(JSON.parse(raw)) as StripeCatalog
  } catch {
    return { problem: "is not a whole catalogue" }
  }
  const problem = catalogProblem(catalog)
  return problem ? { problem: `cannot be used: ${problem}` } : catalog
}

export function resolveStripeCatalog(
  input: {
    readonly secretKey: string | undefined
    readonly testCatalog: string | undefined
    /** STRIPE_CATALOG: the live prices of the deployment's own Stripe account. */
    readonly liveCatalog?: string | undefined
  },
  warn: (message: string) => void = (message) => console.warn(message),
): StripeCatalog {
  // A test-mode key: a secret one (sk_test_) or a restricted one (rk_test_).
  const testMode = /^(?:sk|rk)_test_/.test((input.secretKey ?? "").trim())
  const raw = ((testMode ? input.testCatalog : input.liveCatalog) ?? "").trim()
  // A live key with no catalogue of its own sells the platform's live catalogue, as always.
  if (!testMode && !raw) return LIVE_STRIPE_CATALOG
  const setting = testMode ? "STRIPE_TEST_CATALOG" : "STRIPE_CATALOG"
  const fallBack = (why: string) => {
    warn(
      testMode
        ? `[stripe] a test-mode key, and ${why}: the live price ids stay, which test mode cannot sell (${setting}, docs/deployment.md)`
        : `[stripe] ${why}: the platform's live price ids stay, which another Stripe account cannot sell (${setting}, docs/deployment.md)`,
    )
    return LIVE_STRIPE_CATALOG
  }
  if (!raw) return fallBack(`no ${setting}`)
  const own = parseOwnCatalog(raw)
  return "problem" in own ? fallBack(`${setting} ${own.problem}`) : own
}
