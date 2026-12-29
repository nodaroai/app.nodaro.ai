/**
 * Billing Routes
 *
 * GET  /v1/billing/plans                  - The plans and credit packs on sale, with prices (public)
 * GET  /v1/billing/subscription          - Get current subscription
 * GET  /v1/billing/transactions           - Get transaction history
 * POST /v1/billing/create-checkout-session - Create Stripe Checkout session
 * POST /v1/billing/manage-subscription    - Get Stripe Customer Portal URL
 * POST /v1/billing/change-plan            - Change subscription tier (an upgrade is charged now, applied when paid)
 * GET  /v1/billing/payment-method         - The card and billing details on file
 * GET  /v1/billing/invoices               - Invoices (subscriptions) and receipts (credit purchases), newest first
 *
 * The three routes that send the person to Stripe (checkout, load, portal)
 * take an optional `returnPath` — a path on the CALLING origin (`/billing`,
 * `/settings/credits`) Stripe sends them back to, so a first-party app on
 * another origin (tools.nodaro.ai) lands on its own screen. Checkout and
 * load add `checkout=success` or `checkout=cancelled` to it.
 */

import type { FastifyInstance, FastifyRequest } from "fastify"
import type Stripe from "stripe"
import { resolveEffectiveTier, resolveStoredTier } from "@nodaro/shared/credits"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { getStripe } from "../billing/stripe-client.js"
import { createCheckoutSession, createPortalSession } from "../billing/stripe-english.js"
import { observe, offerFor, plansFor, pricesFor } from "../billing/pricing-experiment.js"
import { FIRST_MONTH_COUPONS, getTierFromPriceId, TIER_CREDITS, TIER_STORAGE_LIMITS } from "../billing/stripe-config.js"
import { SUBSCRIBER_PACK, subscriberLoad, creditsForLoadUsd, loadAmountRule, LOAD_CURRENCY, LOAD_RATE_METADATA, MIN_LOAD_USD, MAX_LOAD_USD } from "../billing/load-rate.js"
import { MIN_PURCHASE_USD, packOnSale } from "../billing/packs-on-sale.js"
import { loadsSellable, NOT_SOLD_HERE, planPriceSellable } from "../billing/sale-check.js"
import { readBillingPlans } from "../billing/plans.js"
import { FirstMonthUnavailableError, firstMonthFor, paidForPlanBefore } from "../billing/first-month.js"
import { liveSubscriptionFirst } from "../billing/live-subscription-first.js"
import { BILLING_UI_MODES, embeddedSessionAnswer, embeddedSessionParams, stripePublishableKey } from "../billing/embedded-checkout.js"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { rateLimitAddressKey } from "../../lib/client-address.js"
import { tierColumns } from "../billing/tier-columns.js"
import { readLiveOrClaimedSubscriptions, readStoredTier } from "../billing/downgrade-floor.js"
import { runtimeSurfaceProfile } from "../../lib/surface-profile.js"
import { deploymentPayerId, payerCoverage } from "../../lib/deployment-payer.js"
import { byNewest, invoiceDocument, paymentMethodView, receiptDocument, type PurchaseRow } from "../billing/billing-documents.js"
import { readSalesTax } from "../billing/sales-tax.js"
import { ensureUserStripeCustomer, stripeCustomerIdOf } from "../billing/stripe-customer.js"
import { grantPaidPlanChange, invoicePriceLines, notePlanCreditPeak } from "../billing/plan-change-credits.js"
import { billingCheckoutStatusRoutes } from "./billing-checkout-status.js"
import { gaClientIdField, gaSessionIdField } from "../billing/analytics/visit-ids.js"
import { checkoutVisitMetadata } from "../billing/analytics/checkout-visit.js"
import { trackJourneyStep } from "../journey/track.js"
import { beginReplacement, finishReplacement, REPLACEMENT_HANDLED, type ReplacingPurchase } from "../billing/replace-checkout-session.js"
import { refuseLockedPurchase } from "../billing/payment-guard/gate.js"

/** Extract origin from request headers for redirect URLs. */
function getOrigin(req: { headers: Record<string, string | string[] | undefined> }): string {
  const origin = req.headers.origin
  const referer = req.headers.referer
  if (typeof origin === "string" && origin) return origin
  if (typeof referer === "string" && referer) {
    try { return new URL(referer).origin } catch { /* fall through */ }
  }
  return ""
}

/**
 * Where Stripe sends the person back: a path on the calling origin, never
 * another host, so a first-party app on its own origin lands on its own
 * screen. One leading `/` (not `//host`), no backslash (a browser reads
 * `/\host` as `//host`), no whitespace, no fragment (`#` would swallow the
 * `checkout=` flag); a query is allowed.
 */
const RETURN_PATH = /^\/(?![/\\])[^\\\s#?]*(\?[^\\\s#]*)?$/
const RETURN_PATH_MESSAGE = "returnPath must be a path on this origin: one leading /, no host, no #"
const returnPathSchema = z.string().max(200).regex(RETURN_PATH, RETURN_PATH_MESSAGE).optional()

/**
 * How the Checkout is shown: Stripe's page (`"hosted"`, the default) or
 * Stripe's embedded form inside the app's own page (`"embedded"`). An
 * embedded session has no return address, so `returnPath` and `embedded` are
 * not used with it, but still validated: an invalid `returnPath` is still a
 * 400.
 */
const uiModeSchema = z.enum(BILLING_UI_MODES).optional()
const UI_MODE_MESSAGE = 'uiMode must be "hosted" or "embedded"'

/** Asked for the embedded form where the deployment has no publishable key to mount it with. */
const EMBEDDED_CHECKOUT_UNAVAILABLE = {
  error: {
    code: "embedded_checkout_unavailable",
    message: "The in-page payment form is not available on this deployment. Use the Stripe Checkout page.",
  },
}

/**
 * A Checkout session of the caller's that this request replaces (checkout,
 * load): read before anything is created, and never left payable beside the
 * new one (`billing/replace-checkout-session.ts`). A string of the wrong
 * shape reads as a session that does not exist (404), as the status read
 * reads it.
 */
const replacesSessionIdSchema = z.string().min(1).max(255).optional()
const REPLACES_SESSION_MESSAGE = "replacesSessionId must be a Checkout session id"

/** The body's first problem, worded: `uiMode`, then `returnPath`, then `replacesSessionId`, else the route's own message. */
function bodyProblem(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }>, otherwise: string): string {
  if (issues.some((issue) => issue.path[0] === "uiMode")) return UI_MODE_MESSAGE
  if (issues.some((issue) => issue.path[0] === "returnPath")) return RETURN_PATH_MESSAGE
  if (issues.some((issue) => issue.path[0] === "replacesSessionId")) return REPLACES_SESSION_MESSAGE
  return otherwise
}

/** `returnPath` with `checkout=<outcome>` added to its query, on the calling origin. */
function returnUrl(origin: string, returnPath: string, outcome: "success" | "cancelled"): string {
  const [path, query = ""] = returnPath.split("?", 2)
  const params = new URLSearchParams(query)
  params.set("checkout", outcome)
  return `${origin}${path}?${params.toString()}`
}

const checkoutSessionSchema = z.object({
  priceId: z.string(),
  mode: z.enum(["subscription", "payment"]).optional(),
  // Set by first-party embedded surfaces (e.g. studio.nodaro.ai's pricing /
  // billing iframe, which opens checkout in a new tab): return to the public
  // no-auth /checkout-complete page instead of /billing — the latter would
  // bounce that tab to login, since its session lives in the parent app.
  embedded: z.boolean().optional(),
  returnPath: returnPathSchema,
  uiMode: uiModeSchema,
  replacesSessionId: replacesSessionIdSchema,
  // The visit's Google Analytics ids, kept on the payment so its completion
  // is reported against this visit (billing/analytics/). A malformed value is
  // dropped, never refused.
  gaClientId: gaClientIdField,
  gaSessionId: gaSessionIdField,
})

const changePlanSchema = z.object({
  newPriceId: z.string(),
})

// Billing is a first-party UI action — block OAuth apps + personal tokens
// (no scope authorizes changing the owner's Stripe subscription / charges).
export const BILLING_JWT_ONLY_MSG = "Billing management is only available from a logged-in session."

/**
 * B4 — `billing.selfServe` had NO backend reader.
 *
 * The flag removes the pricing page, the buy-packs UI and the billing nav from
 * the browser, and it was assumed to be the control. It is not: the two
 * Checkout routes never consulted it, so any signed-in user of a
 * `selfServe:false` deployment could open Stripe Checkout by calling the route
 * directly and buy Nodaro credits into a personal balance that — on a
 * deployment-payer instance — nothing will ever spend. That is a real charge
 * for credits the customer's user cannot use.
 *
 * The payer keeps its own access: it buys through its own guarded route
 * (`/v1/deployment-billing/checkout`, whose success_url lands on a page this
 * deployment actually serves), and leaving the stock routes open to that one
 * account means a future page or a support flow is not broken by this same
 * class of surprise a second time.
 *
 * MAINLINE (R2): `selfServe` defaults TRUE in the code default, so this
 * short-circuits before it reads the payer at all and both routes take exactly
 * today's path.
 */
export function selfServePurchaseAllowed(userId: string | undefined): boolean {
  return runtimeSurfaceProfile().billing.selfServe || (userId !== undefined && userId === deploymentPayerId())
}

/**
 * Plan changes per account per day. Each upgrade is a real charge, so a few a
 * day covers a person trying plans out; refused attempts count too. Keyed
 * after the auth hook (`preHandler`) on the account, never on the raw
 * Authorization header, so a fresh session token does not open a new bucket.
 */
export const CHANGE_PLAN_DAILY_LIMIT = 5

export const CHANGE_PLAN_RATE_LIMIT = {
  rateLimit: {
    max: CHANGE_PLAN_DAILY_LIMIT,
    timeWindow: "24 hours",
    hook: "preHandler" as const,
    keyGenerator: (req: FastifyRequest) => (req.userId ? `change-plan:user:${req.userId}` : `change-plan:ip:${rateLimitAddressKey(req)}`),
  },
}

/**
 * The upgrade waits on a payment: `invoiceUrl` is Stripe's page for paying
 * that invoice (the change applies once it is paid, before it expires).
 */
function paymentRequired(message: string, invoiceUrl: string | null) {
  return { error: { code: "plan_change_payment_required", message, invoiceUrl } }
}

/** Stripe's hosted page for an invoice, or null when it cannot be read. */
async function hostedInvoiceUrl(invoice: string | { id: string } | null | undefined): Promise<string | null> {
  const id = typeof invoice === "string" ? invoice : invoice?.id
  if (!id) return null
  try {
    return (await getStripe().invoices.retrieve(id)).hosted_invoice_url ?? null
  } catch (err) {
    console.error("[billing] change-plan: could not read the unpaid invoice:", (err as Error).message)
    return null
  }
}

const PLAN_CHANGE_NOT_ACTIVE =
  "Your subscription has a payment problem. Update your payment method under Manage subscription, then change plans."

const SELF_SERVE_DISABLED = {
  error: {
    code: "self_serve_disabled",
    message:
      "This deployment does not sell credits to its users. Credits are purchased by the deployment's billing account.",
  },
} as const

/** Whether the account's auto-recharge is already on with exactly this amount; null when that could not be read. */
async function keepsSavedRecharge(userId: string, amountUsd: number): Promise<boolean | null> {
  const { data, error } = await supabase.from("profiles").select("auto_recharge_enabled, auto_recharge_amount_usd").eq("id", userId).single()
  if (error || !data) {
    console.error("[billing] auto-recharge config read failed:", error?.message ?? "no profile")
    return null
  }
  return data.auto_recharge_enabled === true && data.auto_recharge_amount_usd === amountUsd
}

/** Whether the subscription is still in a first month bought with a discount: its newest invoice is the one that began it. */
async function paidDiscountedFirstInvoice(latest: Stripe.Subscription["latest_invoice"]): Promise<boolean> {
  if (!latest) return false
  const invoice = typeof latest === "string" ? await getStripe().invoices.retrieve(latest) : latest
  return invoice.billing_reason === "subscription_create" && (invoice.total_discount_amounts ?? []).some((each) => each.amount > 0)
}

export async function billingRoutes(app: FastifyInstance) {
  // The plans and credit packs on sale, with what each costs. Public pricing
  // data (middleware/auth.ts lists the path): no credential is needed, and one
  // is read when sent, for checkout's rule below. Where each figure comes
  // from: ee/billing/plans.ts.
  app.get("/v1/billing/plans", async (req, reply) => {
    // Who asks can change the answer (checkout's rule below), on every host that reaches this route.
    reply.header("Vary", "Authorization")
    // B4 — the list answers whoever checkout lets through, by checkout's own
    // rule: everyone where the deployment sells to its users; elsewhere only
    // its billing account (a signed-in caller; the route reads a token when one
    // is sent), and anyone else gets checkout's refusal.
    if (!selfServePurchaseAllowed(req.userId)) {
      return reply.status(403).header("Cache-Control", "no-store").send(SELF_SERVE_DISABLED)
    }
    const result = await readBillingPlans()
    if (!result.ok) {
      reply.status(503).header("Cache-Control", "no-store")
      return result.code === "stripe_not_configured"
        ? reply.send({
            error: { code: "stripe_not_configured", message: "Card payment is not configured on this deployment." },
          })
        : reply.send({
            error: { code: "plan_prices_unavailable", message: "Plan prices are unavailable right now. Try again shortly." },
          })
    }
    // The same for every caller only where everyone may buy; otherwise the answer depends on who asked.
    const choice = await offerFor(req, reply)
    const cache = choice.revision >= 0 || runtimeSurfaceProfile().billing.selfServe ? "no-store" : "private, max-age=300"
    // The key the in-page payment form mounts with, read per answer (not cached with the prices); null = hosted page only.
    return reply.header("Cache-Control", cache).send({ ...plansFor(result.plans, choice), stripePublishableKey: stripePublishableKey() })
  })

  // Get current subscription for a user
  app.get("/v1/billing/subscription", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: "Authentication required" })
    }

    // effectiveTier needs a profiles lookup — this route historically read
    // only `subscriptions` and returned {data: null} for non-subscribers,
    // which left payg users indistinguishable from free here. Under a
    // deployment payer it is the payer account's grade instead
    // (`payerCoverage`, decided 2026-11-08), and the user's own row is not read
    // for it.
    const covered = payerCoverage()
    const { data: profile } = covered
      ? { data: null }
      : await supabase
          .from("profiles")
          .select("tier, subscription_tier, lifetime_topup_credits")
          .eq("id", userId)
          .single()
    const effectiveTier = covered
      ? covered.tier
      : profile
        ? resolveEffectiveTier({
            tier: (profile.tier as string | null) ?? null,
            subscription_tier: (profile.subscription_tier as string | null) ?? null,
            lifetime_topup_credits: (profile.lifetime_topup_credits as number) ?? 0,
          })
        : "free"

    // Whether the first month's price is this account's to take (first-month.ts):
    // a page shows it only then. Left out when it cannot be read, or where a
    // deployment pays: a page then shows the plan's own price.
    const firstMonth = covered || Object.keys(FIRST_MONTH_COUPONS).length === 0
      ? {}
      : await paidForPlanBefore(userId).then(
          (paid) => ({ firstMonthEligible: !paid }),
          () => ({}),
        )

    const columns = "id, stripe_subscription_id, tier, status, stripe_price_id, current_period_start, current_period_end, cancel_at_period_end, cancel_at, canceled_at"
    const { data, error } = await supabase
      .from("subscriptions")
      .select(columns)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .single()

    if (error || !data) {
      return reply.status(200).send({ data: null, effectiveTier, ...firstMonth })
    }

    // The live plan first: a newer row that ended does not hide it.
    return reply.send({ data: await liveSubscriptionFirst(userId, columns, data), effectiveTier, ...firstMonth })
  })

  // Get transaction history for a user. JWT-only like every other billing
  // surface — purchase history + Stripe receipt URLs are settings-grade data
  // an OAuth-app or API token has no business reading.
  app.get("/v1/billing/transactions", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: "Authentication required" })
    }
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    // Org pack claims carry the OWNER's user_id by design (migration 351);
    // those credits never entered the personal balance, so the personal
    // receipts view must not list them. 42703 = the org_id column has not
    // reached this database yet (351 applies on the next promotion) — then
    // no org rows can exist and the unfiltered query is the same answer.
    let { data, error } = await supabase
      .from("transactions")
      .select(
        "id, stripe_transaction_id, type, amount_usd, credits_granted, tier, created_at, receipt_url"
      )
      .eq("user_id", userId)
      .is("org_id", null)
      .order("created_at", { ascending: false })
      .limit(50)
    if (error?.code === "42703") {
      ;({ data, error } = await supabase
        .from("transactions")
        .select(
          "id, stripe_transaction_id, type, amount_usd, credits_granted, tier, created_at, receipt_url"
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50))
    }

    if (error) {
      console.error("[billing] Failed to fetch transactions:", error.message)
      return reply.status(500).send({ error: "Failed to fetch transactions" })
    }

    return reply.send({ data: data ?? [] })
  })

  // Create a Stripe Checkout session for subscriptions or top-ups
  app.post("/v1/billing/create-checkout-session", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: "Authentication required" })
    }
    // Billing is a first-party UI action — block OAuth apps + personal tokens
    // (no scope authorizes changing the owner's Stripe subscription / charges).
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return
    // B4 — see selfServePurchaseAllowed. Refused BEFORE Stripe is touched.
    if (!selfServePurchaseAllowed(userId)) return reply.status(403).send(SELF_SERVE_DISABLED)

    const parsed = checkoutSessionSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: bodyProblem(parsed.error.issues, "priceId is required") })
    }

    const { priceId, mode, embedded, returnPath, uiMode, replacesSessionId, gaClientId, gaSessionId } = parsed.data
    const choice = await offerFor(req, reply)
    const available = pricesFor(choice)
    const checkoutMode = mode ?? (available[priceId] ? "subscription" : "payment")
    const visit = checkoutVisitMetadata(req, { gaClientId, gaSessionId }, "checkout")

    // Validate price ID
    if (checkoutMode === "subscription" && !Object.hasOwn(available, priceId)) {
      return reply.status(400).send({ error: "Invalid subscription price ID" })
    }
    if (checkoutMode === "payment" && !packOnSale(priceId)) {
      return reply.status(400).send({ error: "Invalid top-up price ID" })
    }
    // The embedded form needs the publishable key the app mounts it with.
    // Refused before the database or Stripe is touched.
    if (uiMode === "embedded" && stripePublishableKey() === null) {
      return reply.status(503).send(EMBEDDED_CHECKOUT_UNAVAILABLE)
    }
    if (checkoutMode === "subscription" && (await planPriceSellable(priceId)) === "differs") return reply.status(503).send(NOT_SOLD_HERE)
    // A locked account, or one linked to it, buys nothing for now (payment-guard/gate.ts).
    if (await refuseLockedPurchase(userId, checkoutMode === "subscription" ? "plan" : "credits", reply)) return reply

    // The session this one replaces: refused when it is paid or being paid,
    // else expired just before the create. Read before the one-subscription
    // check, so a first plan session already paid says so rather than 409.
    // It must be of this same purchase (a plan's session, or this pack's),
    // else it reads as not found.
    const purchase: ReplacingPurchase = checkoutMode === "subscription" ? { kind: "plan" } : { kind: "pack", priceId }
    const replacing = replacesSessionId === undefined ? null : await beginReplacement(userId, replacesSessionId, purchase, reply, "Failed to create checkout session")
    if (replacing === REPLACEMENT_HANDLED) return reply
    const expireFirst = replacing?.expire ?? null

    // One subscription per account: a plan change goes through change-plan
    // (charged now, applied when paid), never a second checkout. The rows that
    // hold the account's plan are the ones the plan-grant claim refuses a
    // second subscription for: a live status (active, trialing, past_due,
    // unpaid — it is still the account's subscription), or a grant claimed on
    // a subscription that has not ended, before its live status is written.
    if (checkoutMode === "subscription") {
      const { data: currentSubs, error: currentSubsError } = await readLiveOrClaimedSubscriptions<{ id: string; status: string }>(
        "id, status",
        (q) => q.eq("user_id", userId),
      )
      if (currentSubsError) {
        console.error("[billing] checkout: subscription lookup failed:", currentSubsError.message)
        return reply.status(500).send({ error: "Failed to create checkout session" })
      }
      if ((currentSubs ?? []).length > 0) {
        return reply.status(409).send({
          error: "You already have a subscription. Change your plan from the billing page instead of starting a new one.",
        })
      }
    }

    try {
      // The person's own customer, made on first need and never a second
      // one: the webhooks and the purchase checks find the buyer by it.
      const stripeCustomerId = await ensureUserStripeCustomer(userId)

      // Where a hosted Checkout returns to. An embedded form has no return
      // address (it never redirects), so it computes none.
      const hostedReturn = () => {
        const baseUrl = getOrigin(req)
        // Embedded checkouts (opened in a new tab from a parent app's iframe)
        // return to the public no-auth /checkout-complete page — the normal
        // /billing (or /pricing) return URL would bounce that tab to login,
        // since its session lives in the parent app, not here.
        const successUrl = returnPath
          ? returnUrl(baseUrl, returnPath, "success")
          : embedded
            ? `${baseUrl}/checkout-complete?status=success`
            : checkoutMode === "payment"
              ? `${baseUrl}/billing?topup=true`
              : `${baseUrl}/billing?success=true`
        const cancelUrl = returnPath
          ? returnUrl(baseUrl, returnPath, "cancelled")
          : embedded
            ? `${baseUrl}/checkout-complete?status=cancelled`
            : `${baseUrl}/pricing`
        return { success_url: successUrl, cancel_url: cancelUrl }
      }

      // A new customer's first month (first-month.ts), read before the session
      // this one replaces is expired: a failed read leaves that one usable.
      // Stripe takes a coupon or a promotion code on one session, never both.
      const plan = checkoutMode === "subscription" ? available[priceId] : undefined
      const firstMonth = plan ? await firstMonthFor(userId, plan.plan, plan.interval) : null

      // Read (and kept) before the replaced page is expired: a tax that cannot be read leaves that one usable.
      await readSalesTax()
      const notReplaced = expireFirst === null ? null : await finishReplacement(userId, expireFirst)
      if (notReplaced) return reply.status(notReplaced.status).send(notReplaced.body)

      const session = await createCheckoutSession({
        customer: stripeCustomerId,
        mode: checkoutMode,
        line_items: [{ price: priceId, quantity: 1 }],
        // Seed the top-up priceId so the webhook can resolve credits from event
        // metadata if the secondary listLineItems API call fails (it swallows
        // errors → [] → 0 credits granted on a paid top-up, with no retry).
        // The visit ids go on the subscription too: its invoices (the first
        // payment, renewals, plan changes) are what report its payments.
        metadata: checkoutMode === "payment" ? { userId, topupPriceId: priceId, ...visit } : { userId, ...visit },
        subscription_data: checkoutMode === "subscription" ? { metadata: { userId, ...visit } } : undefined,
        // Promotion codes apply to plans only. A credit pack is sold at its
        // price: its credits are fixed by the price, so a discount would buy
        // the same credits for less (and a 100%-off one for nothing).
        ...(checkoutMode === "subscription" ? (firstMonth ? { discounts: [{ coupon: firstMonth.couponId }], custom_text: { submit: { message: firstMonth.terms } } } : { allow_promotion_codes: true }) : {}),
        ...(uiMode === "embedded" ? embeddedSessionParams() : hostedReturn()),
      })

      if (plan) void observe(choice, "checkout", userId)
      trackJourneyStep(userId, "checkout_started", { kind: checkoutMode === "subscription" ? "plan" : "pack", priceId, livemode: session.livemode }, { log: req.log })
      if (uiMode === "embedded") return reply.send({ data: embeddedSessionAnswer(session) })
      return reply.send({ data: { url: session.url } })
    } catch (err) {
      if (err instanceof FirstMonthUnavailableError) {
        return reply.status(503).send({ error: "The price of your first month could not be read just now. Nothing was charged. Please try again in a moment." })
      }
      console.error("[billing] Failed to create checkout session:", (err as Error).message)
      return reply.status(500).send({ error: "Failed to create checkout session" })
    }
  })

  // Pay-as-you-go: load an ARBITRARY whole-dollar amount of credits.
  // The rate function (ee/billing/load-rate.ts) is the single pricing
  // source — this route only quotes it for the Checkout line item; the
  // webhook re-derives the grant from the settled amount through the same
  // function, so a mismatch fails loudly instead of granting.
  app.post("/v1/billing/create-load-session", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: "Authentication required" })
    }
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return
    // B4 — see selfServePurchaseAllowed. Refused BEFORE Stripe is touched.
    if (!selfServePurchaseAllowed(userId)) return reply.status(403).send(SELF_SERVE_DISABLED)

    const choice = await offerFor(req, reply)
    const minimum = choice.pack ? SUBSCRIBER_PACK.usd : MIN_PURCHASE_USD
    const parsed = z
      .object({
        amountUsd: z.number().int().min(minimum).max(MAX_LOAD_USD),
        embedded: z.boolean().optional(),
        returnPath: returnPathSchema,
        uiMode: uiModeSchema,
        replacesSessionId: replacesSessionIdSchema,
        gaClientId: gaClientIdField,
        gaSessionId: gaSessionIdField,
      })
      .safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: bodyProblem(parsed.error.issues, loadAmountRule(minimum)),
      })
    }
    const { amountUsd, embedded, returnPath, uiMode, replacesSessionId, gaClientId, gaSessionId } = parsed.data
    // Refused before the database or Stripe is touched, as on checkout.
    if (uiMode === "embedded" && stripePublishableKey() === null) {
      return reply.status(503).send(EMBEDDED_CHECKOUT_UNAVAILABLE)
    }
    if ((await loadsSellable()) === "differs") return reply.status(503).send(NOT_SOLD_HERE)
    // A locked account, or one linked to it, buys nothing for now (payment-guard/gate.ts).
    if (await refuseLockedPurchase(userId, "credits", reply)) return reply
    // The session this one replaces, as on checkout: a load of this amount.
    const replacing = replacesSessionId === undefined ? null : await beginReplacement(userId, replacesSessionId, { kind: "load", amountUsd }, reply, "Failed to create load session")
    if (replacing === REPLACEMENT_HANDLED) return reply
    const expireFirst = replacing?.expire ?? null
    const credits = choice.pack ? subscriberLoad(amountUsd) : creditsForLoadUsd(amountUsd)

    try {
      const stripeCustomerId = await ensureUserStripeCustomer(userId)

      // Receipt destination for this charge (Billing-UX): Stripe emails the
      // receipt per-PI, independent of the account-level email settings.
      const { data: emailRow } = await supabase
        .from("profiles")
        .select("email")
        .eq("id", userId)
        .single()
      const loadEmail = emailRow?.email ?? null

      // Where a hosted Checkout returns to; an embedded form has none.
      const hostedReturn = () => {
        const baseUrl = getOrigin(req)
        const successUrl = returnPath
          ? returnUrl(baseUrl, returnPath, "success")
          : embedded
            ? `${baseUrl}/checkout-complete?status=success`
            : `${baseUrl}/billing?topup=true`
        const cancelUrl = returnPath
          ? returnUrl(baseUrl, returnPath, "cancelled")
          : embedded
            ? `${baseUrl}/checkout-complete?status=cancelled`
            : `${baseUrl}/billing`
        return { success_url: successUrl, cancel_url: cancelUrl }
      }

      // Read (and kept) before the replaced page is expired: a tax that cannot be read leaves that one usable.
      await readSalesTax()
      const notReplaced = expireFirst === null ? null : await finishReplacement(userId, expireFirst)
      if (notReplaced) return reply.status(notReplaced.status).send(notReplaced.body)

      const session = await createCheckoutSession({
        customer: stripeCustomerId,
        mode: "payment",
        line_items: [
          {
            price_data: {
              currency: LOAD_CURRENCY,
              unit_amount: amountUsd * 100,
              product_data: {
                name: `${credits.toLocaleString()} Nodaro credits`,
                description: "Pay-as-you-go credit load — credits valid for 90 days",
              },
            },
            quantity: 1,
          },
        ],
        metadata: { userId, kind: "load", loadUsd: String(amountUsd), ...(choice.pack ? { loadRate: "subscriber-v1" } : LOAD_RATE_METADATA), ...checkoutVisitMetadata(req, { gaClientId, gaSessionId }, "credit-load") },
        // Save the card for off-session auto-recharge (design §5.1), and
        // have Stripe email the charge receipt (Billing-UX, 2026-08-12);
        // grant sizing never reads PI metadata from here.
        payment_intent_data: {
          setup_future_usage: "off_session",
          ...(loadEmail ? { receipt_email: loadEmail } : {}),
        },
        ...(uiMode === "embedded" ? embeddedSessionParams() : hostedReturn()),
      })

      trackJourneyStep(userId, "checkout_started", { kind: "load", amountUsd, livemode: session.livemode }, { log: req.log })
      if (uiMode === "embedded") return reply.send({ data: { ...embeddedSessionAnswer(session), credits } })
      return reply.send({ data: { url: session.url, credits } })
    } catch (err) {
      console.error("[billing] Failed to create load session:", (err as Error).message)
      return reply.status(500).send({ error: "Failed to create load session" })
    }
  })

  // Auto-recharge configuration — "when balance < X credits, load $Y".
  // JWT-only like every billing surface. The columns are RLS-guarded against
  // client writes; this service-role route is the ONLY writer.
  app.get("/v1/billing/auto-recharge", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: "Authentication required" })
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    const { data: p } = await supabase
      .from("profiles")
      .select(
        "auto_recharge_enabled, auto_recharge_threshold_credits, auto_recharge_amount_usd, auto_recharge_failure_count, auto_recharge_last_attempt_at"
      )
      .eq("id", userId)
      .single()
    if (!p) return reply.status(404).send({ error: "Profile not found" })

    // Saved-card presence drives the needs_setup UI state.
    let hasSavedCard = false
    try {
      const { data: cust } = await supabase
        .from("stripe_customers")
        .select("stripe_customer_id")
        .eq("user_id", userId)
        .maybeSingle()
      const custId = cust?.stripe_customer_id
      if (custId) {
        const pms = await getStripe().paymentMethods.list({ customer: custId, type: "card", limit: 1 })
        hasSavedCard = pms.data.length > 0
      }
    } catch {
      // Card lookup is best-effort — the config itself still loads.
    }

    return reply.send({
      data: {
        enabled: p.auto_recharge_enabled ?? false,
        thresholdCredits: p.auto_recharge_threshold_credits ?? null,
        amountUsd: p.auto_recharge_amount_usd ?? null,
        failureCount: p.auto_recharge_failure_count ?? 0,
        lastAttemptAt: p.auto_recharge_last_attempt_at ?? null,
        hasSavedCard,
      },
    })
  })

  app.put("/v1/billing/auto-recharge", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: "Authentication required" })
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    const parsed = z
      .object({
        enabled: z.boolean(),
        thresholdCredits: z.number().int().min(100).max(100000).optional(),
        amountUsd: z.number().int().min(MIN_LOAD_USD).max(MAX_LOAD_USD).optional(),
      })
      .safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message ?? "Invalid auto-recharge config",
      })
    }
    const { enabled, thresholdCredits, amountUsd } = parsed.data
    if (enabled && (!thresholdCredits || !amountUsd)) {
      return reply.status(400).send({ error: "Enabling requires thresholdCredits and amountUsd" })
    }
    // An amount under today's minimum is kept only by a recharge that is already
    // on with it (saved before the minimum rose): its threshold can change and it
    // can always be turned off, but no new one is taken.
    const smallAmount = enabled && amountUsd !== undefined && amountUsd < MIN_PURCHASE_USD
    const kept = smallAmount ? await keepsSavedRecharge(userId, amountUsd) : true
    if (kept === null) return reply.status(500).send({ error: "Failed to update auto-recharge settings" })
    if (!kept) {
      return reply.status(400).send({ error: loadAmountRule(MIN_PURCHASE_USD) })
    }

    const { error } = await supabase
      .from("profiles")
      .update({
        auto_recharge_enabled: enabled,
        ...(thresholdCredits !== undefined ? { auto_recharge_threshold_credits: thresholdCredits } : {}),
        ...(amountUsd !== undefined ? { auto_recharge_amount_usd: amountUsd } : {}),
        // A deliberate config change is the user vouching for their card
        // again — clear the failure streak so re-enabling actually works.
        auto_recharge_failure_count: 0,
      })
      .eq("id", userId)
    if (error) {
      console.error("[billing] auto-recharge config update failed:", error.message)
      return reply.status(500).send({ error: "Failed to update auto-recharge settings" })
    }
    return reply.send({ data: { enabled, thresholdCredits: thresholdCredits ?? null, amountUsd: amountUsd ?? null } })
  })

  // Create a Stripe Customer Portal session for subscription management
  app.post("/v1/billing/manage-subscription", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: "Authentication required" })
    }
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    // The portal lets a card be added without buying anything: a locked
    // account, or one linked to it, does not reach it for now (payment-guard/gate.ts).
    if (await refuseLockedPurchase(userId, null, reply)) return reply

    // Look up Stripe customer ID
    const { data: customer } = await supabase
      .from("stripe_customers")
      .select("stripe_customer_id")
      .eq("user_id", userId)
      .single()

    if (!customer) {
      return reply.status(404).send({ error: "No Stripe customer found for this user" })
    }

    const parsedReturn = z.object({ returnPath: returnPathSchema }).safeParse(req.body ?? {})
    if (!parsedReturn.success) {
      return reply.status(400).send({ error: RETURN_PATH_MESSAGE })
    }
    const { returnPath } = parsedReturn.data

    try {
      const portalSession = await createPortalSession({
        customer: customer.stripe_customer_id,
        return_url: `${getOrigin(req)}${returnPath ?? "/billing"}`,
      })

      return reply.send({ data: { url: portalSession.url } })
    } catch (err) {
      console.error("[billing] Failed to create portal session:", (err as Error).message)
      return reply.status(500).send({ error: "Failed to create portal session" })
    }
  })

  // Change subscription plan (upgrade/downgrade via Stripe API).
  //
  // An UPGRADE is invoiced now (`always_invoice`) and applies only once that
  // invoice is paid (`pending_if_incomplete`: until then Stripe keeps the
  // subscription on its current price as a pending update, discarded if it
  // is not paid in time). Its credits are ADDED by the paid invoice — the gap
  // between the plan held this period and the new one, once per invoice
  // (plan-change-credits.ts) — never SET here. A DOWNGRADE keeps today's
  // terms: the unused time is credited on the next invoice and the current
  // credits stay until the period ends.
  app.post("/v1/billing/change-plan", { config: CHANGE_PLAN_RATE_LIMIT }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(400).send({ error: "Authentication and newPriceId are required" })
    }
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    const parsed = changePlanSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: "Authentication and newPriceId are required" })
    }

    const { newPriceId } = parsed.data

    // Only allow known subscription price IDs (reject topup IDs)
    const choice = await offerFor(req, reply)
    if (!Object.hasOwn(pricesFor(choice), newPriceId)) {
      return reply.status(400).send({ error: "Invalid price ID" })
    }
    if ((await planPriceSellable(newPriceId)) === "differs") return reply.status(503).send(NOT_SOLD_HERE)

    // The account's newest subscription. past_due and unpaid are read too, so
    // that it is refused below rather than an older active row being changed
    // instead.
    let { data: sub } = await supabase
      .from("subscriptions")
      .select("stripe_subscription_id, stripe_price_id, status")
      .eq("user_id", userId)
      .in("status", ["active", "past_due", "unpaid"])
      .order("created_at", { ascending: false })
      .limit(1)
      .single()

    // A subscription whose plan grant is claimed (migration 663) but whose
    // live status the webhook has not written yet is still `incomplete`: it is
    // the account's subscription, and Stripe's own status decides below
    // whether it can change. A database without the claim time reads none.
    let claimedNotYetLive = false
    if (!sub) {
      const { data: claimed, error: claimedError } = await supabase
        .from("subscriptions")
        .select("stripe_subscription_id, stripe_price_id, status")
        .eq("user_id", userId)
        .eq("status", "incomplete")
        .not("plan_claimed_at", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
      const row = !claimedError && Array.isArray(claimed) ? (claimed[0] ?? null) : null
      if (row) {
        sub = row
        claimedNotYetLive = true
      }
    }

    if (!sub) {
      return reply.status(404).send({ error: "No active subscription found" })
    }

    if (sub.status !== "active" && !claimedNotYetLive) {
      return reply.status(409).send({ error: PLAN_CHANGE_NOT_ACTIVE })
    }

    if (sub.stripe_price_id === newPriceId) {
      return reply.status(400).send({ error: "Already on this plan" })
    }

    try {
      // Get the subscription to find the item ID
      const stripeSub = await getStripe().subscriptions.retrieve(sub.stripe_subscription_id)
      if (stripeSub.status !== "active") {
        return reply.status(409).send({ error: PLAN_CHANGE_NOT_ACTIVE })
      }
      if (stripeSub.pending_update) {
        // The answer below hands out the page where the waiting invoice is
        // paid: a locked account is refused here like any other purchase.
        if (await refuseLockedPurchase(userId, "upgrade", reply)) return reply
        return reply.status(409).send(
          paymentRequired(
            "A plan change is waiting for its payment. Pay its invoice, or wait for it to expire, before changing plans again.",
            await hostedInvoiceUrl(stripeSub.latest_invoice),
          ),
        )
      }
      const itemId = stripeSub.items.data[0]?.id
      if (!itemId) {
        return reply.status(500).send({ error: "Could not find subscription item" })
      }

      const newTier = getTierFromPriceId(newPriceId)
      const newCredits = TIER_CREDITS[newTier] ?? 0
      const newStorageLimit = TIER_STORAGE_LIMITS[newTier] ?? TIER_STORAGE_LIMITS.free
      const oldTier = getTierFromPriceId(sub.stripe_price_id)
      const oldCredits = TIER_CREDITS[oldTier] ?? 0
      const isUpgrade = newCredits > oldCredits

      // Leaving a plan: record it as held this period, before the change, so
      // moving back up inside the period grants only above it.
      if (!isUpgrade) await notePlanCreditPeak(userId, oldCredits)

      // A change that is not a step down is a purchase: a locked account, or
      // one linked to it, makes none for now (payment-guard/gate.ts). That
      // includes a move between two prices of one plan (monthly to yearly),
      // which Stripe invoices at once. A step down charges nothing and goes on.
      const isStepDown = newCredits < oldCredits
      if (!isStepDown && (await refuseLockedPurchase(userId, "upgrade", reply))) return reply

      // Upgrade: invoice the difference now, and let Stripe apply the new
      // price only once that invoice is paid. Downgrade: today's request,
      // unchanged (nothing is charged; the unused time is credited on the
      // next invoice). In a discounted first month nothing is credited: the
      // month's full credits stay, at the first month's price.
      const updated = await getStripe().subscriptions.update(
        sub.stripe_subscription_id,
        isUpgrade
          ? {
              items: [{ id: itemId, price: newPriceId }],
              proration_behavior: "always_invoice",
              payment_behavior: "pending_if_incomplete",
            }
          : {
              items: [{ id: itemId, price: newPriceId }],
              proration_behavior: (await paidDiscountedFirstInvoice(stripeSub.latest_invoice)) ? "none" : "create_prorations",
            }
      )

      const latestInvoiceId =
        typeof updated.latest_invoice === "string" ? updated.latest_invoice : updated.latest_invoice?.id ?? null

      if (updated.pending_update) {
        // Not paid: Stripe left the subscription on its current plan. Nothing
        // changes here either; the webhook applies it if the invoice is paid.
        // 409, not 402: a 402 reads as "out of credits" to every client (the
        // SDK maps it to InsufficientCreditsError), and the account's credits
        // are not the problem — the change now waits on its invoice.
        console.warn(`[billing] change-plan: payment incomplete for user=${userId}, plan unchanged`)
        return reply.status(409).send(
          paymentRequired(
            "The payment for the new plan has not gone through, so your plan has not changed yet. Complete the payment to switch.",
            await hostedInvoiceUrl(latestInvoiceId),
          ),
        )
      }

      // Immediate local DB update so users see changes right away
      // (webhook will reconcile later as a backup)
      const { error: subUpdateError } = await supabase
        .from("subscriptions")
        .update({
          stripe_price_id: newPriceId,
          tier: newTier,
        })
        .eq("stripe_subscription_id", sub.stripe_subscription_id)

      if (subUpdateError) {
        console.error("[billing] change-plan: subscriptions update failed:", subUpdateError.message)
      }

      // Tier flips immediately for both directions. Storage rises only on an
      // UPGRADE — on a downgrade the current (higher) storage stays until the
      // next renewal, matching handleSubscriptionUpdated, so nobody is pushed
      // over a smaller quota mid-cycle. Credits are never written here.
      // The plan it leaves is the PROFILE's, read now: an admin-set tier or a
      // stale subscription row must not decide the private-outputs reset. A
      // price mapping to no plan reads as "free" and is never a drop.
      const leavingTier = newTier === "free" ? null : await readStoredTier(userId)
      const profileUpdate: Record<string, unknown> = { ...tierColumns(newTier, leavingTier) }
      if (isUpgrade) {
        profileUpdate.storage_limit_bytes = newStorageLimit
      }
      const { error: profileUpdateError } = await supabase
        .from("profiles")
        .update(profileUpdate)
        .eq("id", userId)

      if (profileUpdateError) {
        console.error("[billing] change-plan: profiles update failed:", profileUpdateError.message)
      }

      // The upgrade's invoice is paid (Stripe applied the change): grant the
      // gap now rather than waiting for the webhook. Same keyed grant as
      // invoice.paid, so whichever runs second is a no-op.
      if (isUpgrade && latestInvoiceId) {
        try {
          const invoice = await getStripe().invoices.retrieve(latestInvoiceId)
          if (invoice.status === "paid" && invoice.billing_reason === "subscription_update") {
            await grantPaidPlanChange({
              userId,
              invoiceId: invoice.id,
              lines: await invoicePriceLines(invoice),
              amountPaidCents: invoice.amount_paid,
            })
          }
        } catch (err) {
          // The webhook's invoice.paid grants it; nothing is lost here.
          console.error("[billing] change-plan: immediate grant skipped:", (err as Error).message)
        }
      }

      if (isUpgrade) void observe(choice, "upgrade", userId)
      console.log(`[billing] change-plan: user=${userId}, tier=${newTier}, isUpgrade=${isUpgrade}`)

      return reply.send({
        data: { subscriptionId: updated.id, tier: newTier },
      })
    } catch (err) {
      console.error("[billing] Failed to change plan:", (err as Error).message)
      return reply.status(500).send({ error: "Failed to change plan" })
    }
  })

  // The card and the billing details on file with Stripe: the customer's
  // default payment method, else the first saved card. Settings-grade data,
  // so a signed-in session only, like every billing surface. A user Stripe
  // does not know yet (no purchase) has nothing on file: `{ card: null,
  // billingDetails: null }`, never an error.
  app.get("/v1/billing/payment-method", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: "Authentication required" })
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    try {
      const customerId = await stripeCustomerIdOf(userId)
      if (!customerId) return reply.send({ data: paymentMethodView(null, null) })

      const stripe = getStripe()
      const customer = await stripe.customers.retrieve(customerId, { expand: ["invoice_settings.default_payment_method"] })
      if (customer.deleted) return reply.send({ data: paymentMethodView(null, null) })
      const preferred = customer.invoice_settings?.default_payment_method
      // The default when it is a card; else the first saved card (the default may be Link or a bank account).
      let method = preferred && typeof preferred !== "string" && preferred.card ? preferred : null
      if (!method) {
        const cards = await stripe.paymentMethods.list({ customer: customerId, type: "card", limit: 1 })
        method = cards.data[0] ?? null
      }
      return reply.send({ data: paymentMethodView(customer, method) })
    } catch (err) {
      console.error("[billing] Failed to read the payment method:", (err as Error).message)
      return reply.status(500).send({ error: "Failed to read the payment method" })
    }
  })

  // Every payment as a document, newest first: a Stripe invoice for each
  // subscription payment (with its PDF), a receipt for each credit purchase
  // (a pack or a pay-as-you-go load; the `transactions` row's hosted receipt)
  // and the refund of one (migration 308: `type = 'refund'`, credits negative).
  // Personal rows only: an organization's pack claims ride the owner's
  // user_id (migration 351) and are not this person's purchases. The latest
  // 100 of each source; `amount_usd` is what the person paid, in US dollars.
  app.get("/v1/billing/invoices", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: "Authentication required" })
    if (rejectProgrammaticAuth(req, reply, BILLING_JWT_ONLY_MSG)) return

    const purchaseColumns = "id, type, amount_usd, credits_granted, status, created_at, receipt_url"
    let { data: purchases, error } = await supabase
      .from("transactions")
      .select(purchaseColumns)
      .eq("user_id", userId)
      .in("type", ["topup", "refund"])
      .is("org_id", null)
      .order("created_at", { ascending: false })
      .limit(100)
    if (error?.code === "42703") {
      // The org_id column has not reached this database yet: no org rows can exist.
      ;({ data: purchases, error } = await supabase
        .from("transactions")
        .select(purchaseColumns)
        .eq("user_id", userId)
        .in("type", ["topup", "refund"])
        .order("created_at", { ascending: false })
        .limit(100))
    }
    if (error) {
      console.error("[billing] Failed to fetch purchases:", error.message)
      return reply.status(500).send({ error: "Failed to fetch invoices" })
    }

    try {
      const customerId = await stripeCustomerIdOf(userId)
      const invoices = customerId ? (await getStripe().invoices.list({ customer: customerId, limit: 100 })).data : []
      const docs = [
        ...invoices.map(invoiceDocument).filter((doc) => doc !== null),
        ...((purchases ?? []) as PurchaseRow[]).map((row) => receiptDocument(row, LOAD_CURRENCY)),
      ]
      return reply.send({ data: byNewest(docs) })
    } catch (err) {
      console.error("[billing] Failed to list invoices:", (err as Error).message)
      return reply.status(500).send({ error: "Failed to fetch invoices" })
    }
  })

  await billingCheckoutStatusRoutes(app)
}
