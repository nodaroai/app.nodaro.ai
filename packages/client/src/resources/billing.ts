import type { FreeVideoLimits } from "@nodaro/shared/free-video-limits"
import type { PricingPage } from "@nodaro/shared/pricing-page"
import type { NodaroClientCore } from "../core.js"

/**
 * Plans and prices, the subscription, and the billing surface — the shapes of
 * the `/v1/billing/*` routes an app may call. Mirrors the backend routes
 * (`backend/src/ee/routes/billing.ts`, `backend/src/routes/billing-surface.ts`),
 * the source of truth: keep these in sync if they change.
 *
 * Buying, the plan, the payment settings, the receipts and the invoices answer
 * a SIGNED-IN SESSION only (`supabaseAuth`, the credential a first-party web
 * app holds): those routes refuse an API key and an app's OAuth token with
 * `403 forbidden` (`ForbiddenError`). Their methods are marked so below.
 */

/** A sum of money in its currency's major unit (`12` = 12.00), with its ISO-4217 code (`"USD"`). */
export interface BillingMoney {
  amount: number
  currency: string
}

/** The credits a price grants, and how often. */
export interface BillingPriceCredits {
  amount: number
  per: "month" | "year"
}

/** A monthly price, and what it grants. */
export interface BillingMonthlyPrice extends BillingMoney {
  /** The Stripe price id: pass it to {@link BillingResource.checkout} or {@link BillingResource.changePlan}; match the subscription's `stripe_price_id` to it to learn the interval. */
  priceId: string
  /** `null` when the price does not state it. */
  credits: BillingPriceCredits | null
  /**
   * What an account that never paid for a plan pays for the first month, with
   * the month's full credits; the next month is `amount`. Show it only to an
   * account whose `subscription()` says `firstMonthEligible` (or before
   * sign-in): the checkout applies it by itself, and only for such an account.
   * Absent when the plan has none.
   */
  firstMonth?: { amount: number; couponId: string }
}

/** A yearly price, what it comes to per month, and what it grants. */
export interface BillingYearlyPrice extends BillingMoney {
  /** The Stripe price id: pass it to {@link BillingResource.checkout} or {@link BillingResource.changePlan}; match the subscription's `stripe_price_id` to it to learn the interval. */
  priceId: string
  /** The yearly amount spread over the months it pays for; `null` when that cannot be said. */
  perMonth: number | null
  /** What the price grants — the plan's credits every month, as a monthly price; `null` when the price does not state it. */
  credits: BillingPriceCredits | null
}

export interface BillingPlanPrices {
  /** `null` = Stripe cannot sell this price right now: show it as unavailable, never as free. */
  monthly: BillingMonthlyPrice | null
  yearly: BillingYearlyPrice | null
}

/** One plan on sale. */
export interface BillingPlan {
  /** `"free"`, `"basic"`, `"standard"`, … — the stable id. */
  id: string
  name: string
  /** `null` for the free plan: there is nothing to pay. */
  prices: BillingPlanPrices | null
  /** The free plan's one-time grant at sign-up; `null` on a paid plan, whose credits come with each price. */
  signupCredits: number | null
  /**
   * The free plan's video limits: what an account that never paid may
   * generate as video (`enabled: false` = no limits). `null` on a paid plan:
   * any payment lifts them. Readable before sign-in, so a signed-out page can
   * lock the same options; once signed in, read `credits.balance()`'s
   * `freeVideoLimits`, which says whether they apply to that account. Lock
   * with the functions of `@nodaro/shared/free-video-limits`. Absent on a
   * server released before this field.
   */
  freeVideoLimits?: FreeVideoLimits | null
  /**
   * How many nodes of one workflow run at once. Once Nodaro Cloud enforces its
   * concurrency limits, the plan's limit on generations running at once,
   * shared by all of an account's runs.
   */
  parallelism: number
  /** Storage for your media, in bytes. */
  storageBytes: number
}

/** A credit pack: this many credits for this price. */
export interface BillingTopUp {
  /** The pack's own id (`"topup-25"`), not a Stripe id. */
  id: string
  credits: number
  /** `null` when the pack's price cannot be stated right now: show it as unavailable. */
  price: BillingMoney | null
  /** The Stripe price id for {@link BillingResource.checkout} (mode `"payment"`); `null` with the price. A pack can always be bought as a load of `price.amount` through {@link BillingResource.loadCredits}. */
  priceId: string | null
}

/** The answer of `GET /v1/billing/plans`. */
export interface BillingPlansResult {
  /** The free plan first, then each paid plan from the smallest. */
  data: BillingPlan[]
  /** Plans no longer sold that subscriptions still renew on: to show a subscriber their own plan, never to offer. Absent while there are none. */
  offSale?: BillingPlan[]
  /** The credit packs, from the smallest. */
  topUps: BillingTopUp[]
  /** Any whole amount in this range can be loaded as credits, at the same rate as the packs. */
  topUpRange: { min: number; max: number; currency: string }
  /** The sales tax added to every price here at checkout (`percent`: 18 is 18%). Absent where none is added. */
  tax?: { label: string; percent: number }
  /** The Stripe publishable key to mount the embedded Checkout form with (`uiMode: "embedded"`); `null` when the deployment has none: use the Checkout page. Absent on a server released before it. */
  stripePublishableKey?: string | null
}

/** The account's latest subscription record. */
export interface BillingSubscription {
  id: string
  stripe_subscription_id: string | null
  /** The plan id: `"basic"`, `"standard"`, … */
  tier: string
  /** `"active"`, `"trialing"`, `"past_due"`, `"unpaid"`, `"paused"`, `"canceled"`, `"incomplete"`, `"incomplete_expired"` or `"expired"`. */
  status: string
  stripe_price_id: string | null
  /** ISO-8601. */
  current_period_start: string | null
  /** ISO-8601: when the current period ends (and renews, unless cancelled). */
  current_period_end: string | null
  /** True when the subscription ends at `current_period_end` instead of renewing. */
  cancel_at_period_end: boolean
  /** ISO-8601: when a scheduled cancellation takes effect. */
  cancel_at: string | null
  /** ISO-8601: when it was cancelled. */
  canceled_at: string | null
}

/** The answer of `GET /v1/billing/subscription`. */
export interface BillingSubscriptionResult {
  /** `null` when the account never subscribed. */
  data: BillingSubscription | null
  /**
   * The tier the account's entitlements follow: usually a plan id from
   * `plans()` (`"free"` included); `"payg"` — no subscription, but credits
   * bought (every model, no watermark); or a tier that is not on sale, such
   * as `"enterprise"`.
   */
  effectiveTier: string
  /** Whether the account may take a plan's `firstMonth` price: it never paid for a plan. Absent when that could not be read, or on an older server. */
  firstMonthEligible?: boolean
}

/** How this deployment bills, the same for every caller (`GET /v1/billing/surface`). */
export interface BillingSurface {
  /** The billing-surface contract version (an integer). */
  contract: number
  /** The registered billing provider; `"none"` = this deployment meters nothing. */
  providerId: string
  /** The unit costs display in by default (`"credits"`, `"usd"`, or a deployment's own label). */
  displayUnit: string
  canReport: boolean
  canQuote: boolean
  canAccount: boolean
  /** Whether a cost view belongs on this deployment. */
  mountCostTab: boolean
  /** One billing account pays for every user here. */
  deploymentPayer: boolean
  /**
   * Present, and `true`, only on a deployment that hides which provider served
   * a generation and what a generation cost it; absent everywhere else.
   */
  providerDetailsHidden?: true
}

/** One row of {@link BillingAccountSummary.byCategory}. */
export interface BillingUsageCategory {
  category: string
  count: number
  /** Spend in the display unit; `null` = unavailable, never 0. */
  amount: number | null
  spent: BillingMoney | null
}

/**
 * The caller's account as the deployment's billing provider sees it
 * (`GET /v1/billing/account`). Money and amounts are `null` when the provider
 * could not say: show that distinctly, never as 0. A field the provider leaves
 * out is a concept it does not have.
 */
export interface BillingAccountSummary {
  /** A plain string; `"unknown"` is a real answer. */
  plan: string
  balance: number | null
  dailyAllowance: number | null
  unit: string
  /** `"external_wallet"` when the balance comes from a wallet outside Nodaro. */
  balanceSource?: "external_wallet"
  /** ISO-8601 start of the current usage period. */
  periodStart?: string | null
  /** Generations this period. */
  generations?: number | null
  /** Money spent this period. */
  spent?: BillingMoney | null
  /** Pay-as-you-go state. */
  payg?: {
    enabled: boolean
    reserve: number | null
    rate: { creditsPerUnit: number; currency: string } | null
    monthlyCap: BillingMoney | null
  } | null
  /** The daily cap and when it resets; prefer it over `dailyAllowance` when present. `limit: 0` means blocked. */
  daily?: { limit: number; used: number; remaining: number; resetsAt: string } | null
  /** Money value of the pay-as-you-go reserve. */
  reserveValue?: BillingMoney | null
  byCategory?: BillingUsageCategory[] | null
  /** The total the balance is drawn from, where the provider grants each user an allocation. */
  allocated?: number | null
}

export class BillingResource {
  constructor(private client: NodaroClientCore) {}

  /**
   * `GET /v1/billing/plans` → the plans and credit packs on sale, with their
   * prices. Public: works with no credential, the same for every caller.
   * Nodaro Cloud only — a self-hosted instance answers 404. Throws on `403
   * self_serve_disabled` (this deployment does not sell to its users) and on
   * `503` (`stripe_not_configured`, or prices briefly unavailable).
   */
  plans(): Promise<BillingPlansResult> {
    return this.client.request<BillingPlansResult>("GET", "/v1/billing/plans")
  }

  /**
   * `GET /v1/billing/pricing-page` → everything a pricing page draws, for its
   * plans tab and its credits tab: the paid plans (prices, price ids, credits,
   * struck prices, what each includes), the free plan to compare with, the
   * credit packs and the custom amount, the models on the cards and in the
   * full table (each with the credits a run is charged and how many each plan
   * and pack makes of it), the starting values of "What do you make?" and the
   * facts the page states ({@link PricingPage}, `@nodaro/shared/pricing-page`).
   * Public: works with no credential, the same for every caller; cached for a
   * minute. Nodaro Cloud only — a self-hosted instance answers 404. Throws on
   * `403 self_serve_disabled` (this deployment does not sell to its users) and
   * on `503` (`stripe_not_configured`, or prices or the price list briefly
   * unavailable).
   */
  pricingPage(): Promise<PricingPage> {
    return this.client.request<PricingPage>("GET", "/v1/billing/pricing-page")
  }

  /**
   * `GET /v1/billing/subscription` → the account's latest subscription
   * (`null` when it never subscribed) and the tier its entitlements follow.
   * Match `effectiveTier` to a {@link BillingPlan} `id` to mark the current
   * plan (no match: pay-as-you-go, or a tier not on sale). Needs a signed-in
   * session, a personal API token without a workflow limit, or an app's OAuth
   * token. Nodaro Cloud only — a self-hosted instance answers 404.
   */
  subscription(): Promise<BillingSubscriptionResult> {
    return this.client.request<BillingSubscriptionResult>("GET", "/v1/billing/subscription")
  }

  /**
   * `GET /v1/billing/surface` → how this deployment bills: whether it meters
   * at all (`providerId !== "none"`) and in which unit costs display. Public,
   * every edition.
   */
  async surface(): Promise<BillingSurface> {
    const res = await this.client.request<{ data: BillingSurface }>("GET", "/v1/billing/surface")
    return res.data
  }

  /**
   * `GET /v1/billing/account` → the caller's plan and balance as the
   * deployment's billing provider reports them, in its display unit. `null`
   * when the provider could not answer — not a zero balance. Every edition.
   */
  async account(): Promise<BillingAccountSummary | null> {
    const res = await this.client.request<{ data: BillingAccountSummary | null }>("GET", "/v1/billing/account")
    return res.data
  }

  // ── Signed-in session only (ForbiddenError on an API key or an app token) ──

  /**
   * `GET /v1/billing/transactions` → the account's credit purchases, newest
   * first: subscription payments and credit packs, each with its Stripe
   * receipt link when one was captured. **Signed-in session only.**
   */
  async purchases(): Promise<BillingPurchase[]> {
    const res = await this.client.request<{ data: BillingPurchase[] }>("GET", "/v1/billing/transactions")
    return res.data
  }

  /**
   * `GET /v1/billing/invoices` → every payment as a document, newest first:
   * a Stripe invoice (with its PDF) for each subscription payment, a hosted
   * receipt for each credit pack or load. **Signed-in session only.**
   */
  async invoices(): Promise<BillingDocument[]> {
    const res = await this.client.request<{ data: BillingDocument[] }>("GET", "/v1/billing/invoices")
    return res.data
  }

  /**
   * `GET /v1/billing/payment-method` → the card and the billing details on
   * file with Stripe; both `null` for an account that has not bought yet
   * (never an error). **Signed-in session only.**
   */
  async paymentMethod(): Promise<BillingPaymentMethod> {
    const res = await this.client.request<{ data: BillingPaymentMethod }>("GET", "/v1/billing/payment-method")
    return res.data
  }

  /**
   * `GET /v1/billing/auto-recharge` → the automatic top-up setting: when the
   * balance falls under `thresholdCredits`, `amountUsd` is loaded from the
   * saved card. **Signed-in session only.**
   */
  async autoRecharge(): Promise<BillingAutoRecharge> {
    const res = await this.client.request<{ data: BillingAutoRecharge }>("GET", "/v1/billing/auto-recharge")
    return res.data
  }

  /**
   * `PUT /v1/billing/auto-recharge` → changes the automatic top-up. Enabling
   * needs both `thresholdCredits` (100–100,000) and `amountUsd` (a whole
   * amount in the load range); the server answers `400` otherwise. A change
   * clears the failure count. **Signed-in session only.**
   */
  async setAutoRecharge(input: BillingAutoRechargeInput): Promise<BillingAutoRechargeSaved> {
    const res = await this.client.request<{ data: BillingAutoRechargeSaved }>("PUT", "/v1/billing/auto-recharge", { body: input })
    return res.data
  }

  /**
   * `POST /v1/billing/create-checkout-session` → a Stripe Checkout page for a
   * plan or a credit pack (`priceId` from {@link BillingPlansResult}): send
   * the person to `url`. Pass `returnPath` (a path on your own origin, such
   * as `"/billing"`) to have Stripe bring them back to your app with
   * `checkout=success` or `checkout=cancelled` in the query; without it the
   * Nodaro app's own pages are used. Promotion codes apply to plans only. A
   * plan's checkout answers `409` while the account already has a
   * subscription: use {@link BillingResource.changePlan}. `ForbiddenError`
   * with the code `self_serve_disabled` on a deployment that does not sell to
   * its users.
   *
   * With `uiMode: "embedded"` the answer is `{ url: null, clientSecret,
   * sessionId }` for Stripe's embedded Checkout: mount it with
   * `clientSecret` and the plans' {@link BillingPlansResult.stripePublishableKey};
   * it never redirects, and `returnPath` / `embedded` are not used (still
   * validated: an invalid `returnPath` is still a `400`). When it
   * completes, poll {@link BillingResource.checkoutStatus} with `sessionId`
   * until `granted`. A `NodaroError` with status `503` and the code
   * `embedded_checkout_unavailable` means the deployment has no embedded
   * form: use the page (no `uiMode`).
   *
   * Pass `replacesSessionId` (the embedded form's earlier `sessionId`) when
   * this session replaces one of yours, so the two are never payable at once.
   * With it, a `NodaroError` with `status` 409 and `code`
   * `checkout_already_complete` means that purchase is paid, so do not ask
   * again; `checkout_in_progress` means its payment is being confirmed, so
   * read {@link BillingResource.checkoutStatus} and ask again once its status
   * reads `open` with `paymentUnderWay: false`, or `expired` (it can still be
   * refused then: ask again on the person's action, or space the retries); a
   * `NotFoundError` (`checkout_session_not_found`) means it is not yours, or
   * is not a session of this same purchase (the same plan checkout, pack or
   * load amount). **Signed-in session only.**
   */
  async checkout(input: BillingCheckoutInput): Promise<BillingCheckoutSession> {
    const res = await this.client.request<{ data: BillingCheckoutSession }>("POST", "/v1/billing/create-checkout-session", { body: input })
    return res.data
  }

  /**
   * `POST /v1/billing/create-load-session` → a Stripe Checkout page that loads
   * a whole amount (`amountUsd`, within {@link BillingPlansResult.topUpRange})
   * as credits at the packs' rate; `credits` is what it will grant. The card
   * is saved for auto top-up. `returnPath` as in {@link checkout}.
   *
   * With `uiMode: "embedded"` the answer is `{ url: null, clientSecret,
   * sessionId, credits }` for Stripe's embedded Checkout, as in
   * {@link checkout} (mount it with the plans' `stripePublishableKey`;
   * `returnPath` / `embedded` are not used, but still validated; a `503`
   * `embedded_checkout_unavailable` means use the page). `replacesSessionId`
   * and its refusals as in {@link checkout}.
   * **Signed-in session only.**
   */
  async loadCredits(input: BillingLoadInput): Promise<BillingLoadSession> {
    const res = await this.client.request<{ data: BillingLoadSession }>("POST", "/v1/billing/create-load-session", { body: input })
    return res.data
  }

  /**
   * `GET /v1/billing/checkout-session/:sessionId` → where one of your own
   * Checkout sessions stands: `status`, `paymentStatus`, `mode`, and
   * `granted` once its credits or plan are on the account. After Stripe's
   * embedded form completes, poll it until `granted` is true, then read the
   * balance again. `paymentUnderWay: true` means replacing the session
   * (`replacesSessionId`) would be refused `checkout_in_progress`; `false`
   * means no submitted payment is seen on it. A session that is not yours (or does not exist) is a
   * `NotFoundError` with the code `checkout_session_not_found`; limited to
   * 60 reads a minute per account. **Signed-in session only.**
   */
  async checkoutStatus(sessionId: string): Promise<BillingCheckoutStatus> {
    const res = await this.client.request<{ data: BillingCheckoutStatus }>("GET", `/v1/billing/checkout-session/${encodeURIComponent(sessionId)}`)
    return res.data
  }

  /**
   * `POST /v1/billing/manage-subscription` → a Stripe Customer Portal page
   * (the card, the billing address, the invoices, cancelling): send the person
   * to `url`; `returnPath` is where the portal's Back goes (default the app's
   * `/billing`). `NotFoundError` before a first purchase — Stripe does not
   * know the account yet. **Signed-in session only.**
   */
  async portal(input: BillingPortalInput = {}): Promise<BillingPortalSession> {
    const res = await this.client.request<{ data: BillingPortalSession }>("POST", "/v1/billing/manage-subscription", { body: input })
    return res.data
  }

  /**
   * `POST /v1/billing/change-plan` → moves the active subscription to another
   * plan's price (`newPriceId`, a subscription price from the plans list).
   * An upgrade charges the price difference for the rest of the billing
   * period at once and applies only when that payment succeeds; it adds the
   * difference between the two plans' monthly credits, once per billing
   * period. A downgrade applies at once and keeps the current credits until
   * the period ends. An upgrade invoice settled for 0 adds no credits, and a
   * monthly <-> yearly switch adds none either. `NotFoundError` with no
   * active subscription; `400` on a pack's price or the current one; `409`
   * when the subscription is not active. A `NodaroError` with status `409`
   * and code `plan_change_payment_required` when the upgrade waits on its
   * payment: the plan is unchanged and `details.invoiceUrl` is Stripe's page
   * for paying it. `RateLimitedError` after 5 plan-change requests from one
   * account in 24 hours. **Signed-in session only.**
   */
  async changePlan(input: BillingChangePlanInput): Promise<BillingChangePlanResult> {
    const res = await this.client.request<{ data: BillingChangePlanResult }>("POST", "/v1/billing/change-plan", { body: input })
    return res.data
  }
}

// ── Types of the signed-in-session methods ──

/** One credit purchase (`billing.purchases()`), as the `transactions` row names it. */
export interface BillingPurchase {
  id: string
  /** The Stripe payment or subscription id. */
  stripe_transaction_id: string | null
  /** `"subscription"` (a plan payment), `"topup"` (a credit pack or a load) or `"refund"` (money given back: `credits_granted` negative). */
  type: string
  /** What was paid, in the currency the deployment sells in (`plans().topUpRange.currency`; US dollars on nodaro.ai). On a refund, the sum given back. */
  amount_usd: number
  /** Negative on a refund. */
  credits_granted: number
  /** The plan paid for, on a subscription payment. */
  tier: string | null
  /** ISO-8601. */
  created_at: string
  /** Stripe's hosted receipt; `null` when none was captured. */
  receipt_url: string | null
}

/** A payment document: a Stripe invoice (a subscription payment) or a receipt (a credit purchase). */
export interface BillingDocument {
  id: string
  kind: "invoice" | "receipt"
  /** The invoice number Stripe printed; `null` on a receipt. */
  number: string | null
  /** ISO-8601. */
  at: string
  amount: BillingMoney
  /** The credits the payment granted; `null` on an invoice (the plan's credits come with the period). Negative on a refund. */
  credits: number | null
  /** `"paid"`, `"open"`, `"void"`, `"uncollectible"`, or `"refunded"` (a receipt for money given back: `amount` and `credits` negative). */
  status: string
  description: string | null
  /** The PDF, on an invoice; `null` on a receipt. */
  pdfUrl: string | null
  /** The hosted page: Stripe's invoice page, or the receipt. */
  url: string | null
}

/** The card on file, as Stripe shows it. */
export interface BillingCard {
  /** `"visa"`, `"mastercard"`, … */
  brand: string
  last4: string
  expMonth: number
  expYear: number
}

/** The name, email and country on file. */
export interface BillingDetails {
  name: string | null
  email: string | null
  /** ISO-3166 alpha-2. */
  country: string | null
}

/** The answer of `billing.paymentMethod()`: both `null` before a first purchase. */
export interface BillingPaymentMethod {
  card: BillingCard | null
  billingDetails: BillingDetails | null
}

/** The automatic top-up setting (`billing.autoRecharge()`). */
export interface BillingAutoRecharge {
  enabled: boolean
  /** Load when the balance falls under this many credits; `null` when never set. */
  thresholdCredits: number | null
  /** The whole amount loaded each time, in `topUpRange.currency`; `null` when never set. */
  amountUsd: number | null
  /** Failed attempts in a row; the server stops trying after a few, until the setting is saved again. */
  failureCount: number
  /** ISO-8601; `null` before the first attempt. */
  lastAttemptAt: string | null
  /** Whether a card is saved to charge; without one, enabling cannot work. */
  hasSavedCard: boolean
}

/** What `billing.setAutoRecharge()` sends; `thresholdCredits` and `amountUsd` are both required to enable. */
export interface BillingAutoRechargeInput {
  enabled: boolean
  thresholdCredits?: number
  amountUsd?: number
}

/** What `billing.setAutoRecharge()` answers: the fields as sent (`null` for one left out, even when a stored value remains); read {@link BillingResource.autoRecharge} for the whole setting. */
export interface BillingAutoRechargeSaved {
  enabled: boolean
  thresholdCredits: number | null
  amountUsd: number | null
}

/** Where a Checkout session is paid: `"hosted"` (the default) is the Stripe Checkout page; `"embedded"` is Stripe's embedded form inside your own page. */
export type BillingUiMode = "hosted" | "embedded"

/** What `billing.checkout()` sends. */
export interface BillingCheckoutInput {
  /** A plan's monthly or yearly price id, or a credit pack's (`BillingTopUp.id`). */
  priceId: string
  /** Inferred from the price when omitted. */
  mode?: "subscription" | "payment"
  /** A path on the calling origin Stripe brings the person back to (`"/billing"`, a query allowed): one leading `/`, no host, no `#`. Wins over `embedded`. */
  returnPath?: string
  /** Set by an embedded first-party surface: return to the app's public checkout-complete page. */
  embedded?: boolean
  /** `"embedded"` answers a session for Stripe's embedded form instead of a page (`returnPath` and `embedded` are then not used, but still validated: an invalid `returnPath` is still a `400`). Absent = `"hosted"`. */
  uiMode?: BillingUiMode
  /**
   * The id of an earlier Checkout session of yours that this one replaces (the embedded form's `sessionId`).
   * With it, a `NodaroError` with `status` 409 and `code` `checkout_already_complete` means that purchase is paid,
   * so do not ask again; `checkout_in_progress` means its payment is being confirmed, so read `checkoutStatus` and
   * ask again once its status reads `open` with `paymentUnderWay: false`, or `expired` (it can still be refused
   * then: ask again on the person's action, or space the retries); a `NotFoundError`
   * (`checkout_session_not_found`) means it is not yours, or is not a session of this same purchase (the same
   * plan checkout, pack or load amount).
   */
  replacesSessionId?: string
}

/** A Stripe Checkout page to send the person to, or (with `uiMode: "embedded"`) a session for Stripe's embedded form. */
export interface BillingCheckoutSession {
  /** The Checkout page; `null` for an embedded session. */
  url: string | null
  /** An embedded session's client secret, to mount Stripe's embedded Checkout with. */
  clientSecret?: string
  /** An embedded session's id, for {@link BillingResource.checkoutStatus}. */
  sessionId?: string
}

/** What `billing.loadCredits()` sends. */
export interface BillingLoadInput {
  /** A whole amount within `topUpRange`, in its currency. */
  amountUsd: number
  /** As in {@link BillingCheckoutInput.returnPath}; wins over `embedded`. */
  returnPath?: string
  embedded?: boolean
  /** As in {@link BillingCheckoutInput.uiMode}: with `"embedded"`, `returnPath` and `embedded` are not used, but still validated. */
  uiMode?: BillingUiMode
  /** As in {@link BillingCheckoutInput.replacesSessionId}. */
  replacesSessionId?: string
}

/** A Stripe Checkout page (or, with `uiMode: "embedded"`, an embedded session) for a load, and the credits it grants. */
export interface BillingLoadSession {
  /** The Checkout page; `null` for an embedded session. */
  url: string | null
  /** An embedded session's client secret, to mount Stripe's embedded Checkout with. */
  clientSecret?: string
  /** An embedded session's id, for {@link BillingResource.checkoutStatus}. */
  sessionId?: string
  credits: number
}

/** What `billing.checkoutStatus()` answers: where one of your own Checkout sessions stands. */
export interface BillingCheckoutStatus {
  /** `"complete"` once the form was paid (or needed no payment). */
  status: "open" | "complete" | "expired"
  paymentStatus: "paid" | "unpaid" | "no_payment_required"
  mode: "payment" | "subscription"
  /** True once the purchase's credits or plan have been granted to the account. */
  granted: boolean
  /**
   * `true`: the session is open and its payment has been submitted, so a `checkout()` or `loadCredits()` naming
   * it as `replacesSessionId` would be refused `checkout_in_progress`. `false`: no submitted payment is seen on
   * the session (also once it is complete or expired). A replacement can still be refused then, so ask again
   * only on the person's action, or space the retries; and a request for another purchase than the session's
   * answers `checkout_session_not_found` whatever this reads. Absent on a platform that does not send it yet.
   */
  paymentUnderWay?: boolean
}

/** What `billing.portal()` sends. */
export interface BillingPortalInput {
  /** Where the portal's Back goes: a path on the calling origin; default the app's `/billing`. */
  returnPath?: string
}

/** A Stripe Customer Portal page to send the person to. */
export interface BillingPortalSession {
  url: string
}

/** What `billing.changePlan()` sends. */
export interface BillingChangePlanInput {
  /** A subscription price id from the plans list. */
  newPriceId: string
}

/** What `billing.changePlan()` answers. */
export interface BillingChangePlanResult {
  subscriptionId: string
  /** The plan now in force: `"basic"`, `"standard"`, … */
  tier: string
}
