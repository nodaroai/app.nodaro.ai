/**
 * `@nodaro/sdk/billing` — the `billing` resource and its types.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/sdk`.
 */
export { BillingResource } from "../resources/billing.js"

export type {
  BillingMoney,
  BillingPriceCredits,
  BillingMonthlyPrice,
  BillingYearlyPrice,
  BillingPlanPrices,
  BillingPlan,
  BillingTopUp,
  BillingPlansResult,
  BillingSubscription,
  BillingSubscriptionResult,
  BillingSurface,
  BillingUsageCategory,
  BillingAccountSummary,
  BillingPurchase,
  BillingDocument,
  BillingCard,
  BillingDetails,
  BillingPaymentMethod,
  BillingAutoRecharge,
  BillingAutoRechargeInput,
  BillingAutoRechargeSaved,
  BillingUiMode,
  BillingCheckoutInput,
  BillingCheckoutSession,
  BillingCheckoutStatus,
  BillingLoadInput,
  BillingLoadSession,
  BillingPortalInput,
  BillingPortalSession,
  BillingChangePlanInput,
  BillingChangePlanResult,
} from "../resources/billing.js"

// The answer of `billing.pricingPage()`, the same types the server answers with,
// so a consumer can name it without depending on @nodaro/shared directly.
export type {
  PricingPage,
  PricingPageCardModel,
  PricingPageCustomAmount,
  PricingPageFacts,
  PricingPageFreePlan,
  PricingPageKind,
  PricingPageLocale,
  PricingPageMaker,
  PricingPageMakes,
  PricingPageModel,
  PricingPageMonthly,
  PricingPagePack,
  PricingPagePlan,
  PricingPagePlanFeatures,
  PricingPageResultKind,
  PricingPageSetting,
  PricingPageStartsFrom,
  PricingPageStartingValues,
  PricingPageStruck,
  PricingPageText,
  PricingPageUnit,
  PricingPageVoiceMinuteEstimate,
  PricingPageYearly,
} from "@nodaro/shared/pricing-page"
