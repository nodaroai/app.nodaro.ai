/**
 * `@nodaro/shared/pricing-page` — The pricing page's data (`GET /v1/billing/pricing-page`): plans, packs, the models on the cards and in the full table with what each plan and pack makes of them, and the facts the page states.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/shared`.
 */
export {
  PRICING_PAGE_CONTRACT,
  PRICING_PAGE_KINDS,
  PRICING_PAGE_LOCALES,
  PRICING_PAGE_PACK_ROWS_SHOWN,
  PRICING_PAGE_VOICE_CHARS_PER_MINUTE,
  PRICING_PAGE_PLAN_ROWS_SHOWN,
  pricingPageCharacterThousands,
  pricingPageCustomCredits,
  pricingPageResults,
  pricingPageTextIn,
} from "../pricing-page.js"
export type {
  PricingPage,
  PricingPageCardModel,
  PricingPageComparison,
  PricingPageCustomAmount,
  PricingPageFacts,
  PricingPageFirstMonth,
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
  PricingPageRivalPlan,
  PricingPageSetting,
  PricingPageStartsFrom,
  PricingPageStartingValues,
  PricingPageStruck,
  PricingPageText,
  PricingPageUnit,
  PricingPageVoiceMinuteEstimate,
  PricingPageYearly,
} from "../pricing-page.js"
