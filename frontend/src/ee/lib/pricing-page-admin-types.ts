import type {
  PricingPage,
  PricingPageKind,
  PricingPageLocale,
  PricingPageMaker,
  PricingPageMakes,
  PricingPageSetting,
  PricingPageUnit,
} from "@nodaro/shared/pricing-page"

/**
 * Admin → Pricing page, as the server answers it. A mirror of
 * backend/src/ee/billing/pricing-page/content.ts (the content and its saves)
 * and admin-view.ts (the models and each row's figures): keep them in step.
 * The page itself is `PricingPage` (`@nodaro/shared/pricing-page`), the very
 * answer of `GET /v1/billing/pricing-page`.
 */

/** A wording per page language; a language left out takes the wording written for all. */
export type Localized = Partial<Record<PricingPageLocale, string>>

export interface ContentRow {
  readonly key: string
  readonly modelId: string
  readonly priceId: string
  readonly shown: boolean
  /** `""`: the model's own name. */
  readonly name: string
  readonly note: string
  readonly names: Localized
  readonly notes: Localized
}

/** Struck prices as typed (`""` = none): the server shows one only when it reads as a number above the price. */
export interface PlanStruck {
  readonly monthly: string
  readonly yearly: string
  readonly label: Localized
}

export interface PackStruck {
  readonly price: string
  readonly label: Localized
}

/** Another maker's plan, as typed: the page leaves out a row that does not read. */
export interface RivalRow {
  readonly key: string
  readonly maker: string
  readonly plan: string
  readonly price: string
  readonly results: string
  readonly band: boolean
  /** The address (https) of the maker's mark; absent in content saved before it was a field. */
  readonly logoUrl?: string
}

export interface LackingRow {
  readonly key: string
  readonly planId: string
  readonly maker: string
  readonly plan: string
}

export interface ComparisonContent {
  readonly ours: string
  readonly priceId: string
  readonly planId: string
  readonly checkedAt: string
  readonly methodUrl: string
  readonly rivals: readonly RivalRow[]
  readonly lacking: readonly LackingRow[]
}

export interface PricingPageContent {
  readonly rows: readonly ContentRow[]
  readonly tableHidden: readonly string[]
  readonly recommendedPlanId: string
  readonly struck: {
    readonly plans: Readonly<Record<string, PlanStruck>>
    readonly packs: Readonly<Record<string, PackStruck>>
  }
  readonly start: { readonly makes: PricingPageMakes; readonly images: number; readonly videos: number }
  readonly comparison?: ComparisonContent
}

export interface PricingPageSaved {
  readonly at: string
  readonly by: string | null
}

export interface RequestOption {
  readonly priceId: string
  readonly setting: PricingPageSetting
  readonly unit: PricingPageUnit
  /** Every part of the id was read; the full table lists only such requests. */
  readonly clean: boolean
  /** What a run is charged; null when it cannot be priced right now. */
  readonly credits: number | null
  readonly enabled: boolean
}

export interface ModelOption {
  readonly id: string
  readonly name: string
  readonly maker: PricingPageMaker | null
  readonly kind: PricingPageKind
  readonly requests: readonly RequestOption[]
}

/** Why the page leaves a row off even when it is shown. */
export type RowProblem = "no-model" | "no-request" | "not-priced" | "switched-off" | "unreadable"

/**
 * The longest each field may be, as the server bounds it
 * (`PRICING_PAGE_CONTENT_LIMITS`, backend/src/ee/billing/pricing-page/content.ts;
 * held equal by backend/src/ee/billing/pricing-page/__tests__/content-limits-parity.test.ts).
 * The fields stop here, so a save is never refused for its size.
 */
export const PRICING_PAGE_CONTENT_LIMITS = {
  rows: 500,
  hidden: 2000,
  name: 300,
  note: 500,
  label: 200,
  typedPrice: 40,
  rivals: 60,
  rivalText: 120,
  url: 500,
} as const

export interface RowReport {
  readonly key: string
  readonly problem: RowProblem | null
  readonly credits: number | null
  readonly perPlan: Readonly<Record<string, number>>
  readonly perPack: Readonly<Record<string, number>>
}

export interface PricingPageView {
  readonly page: PricingPage
  readonly rows: readonly RowReport[]
  /** In the first read only (a preview does not send them again). */
  readonly models?: readonly ModelOption[]
}

/** Why the page cannot be made right now (the content stays editable). */
export type PageUnavailable = "stripe_not_configured" | "plan_prices_unavailable" | "price_list_unavailable"

export interface AdminPricingPage {
  readonly content: PricingPageContent
  readonly saved: PricingPageSaved | null
  /** The content is the default one: nothing is saved yet (backend/src/ee/billing/pricing-page/default-rows.ts). */
  readonly isDefault?: boolean
  /** The environment this content is shown in: each environment keeps its own (content.ts). */
  readonly environment?: string
  readonly view: PricingPageView | null
  readonly unavailable: PageUnavailable | null
}

/** What a save answers: the content saved, and the save it replaced when another admin saved meanwhile (kept in the history). */
export interface PricingPageSaveAnswer {
  readonly content: PricingPageContent
  readonly saved: PricingPageSaved
  readonly replaced: PricingPageSaved | null
}

export interface PricingPagePreview {
  readonly view: PricingPageView | null
  readonly unavailable: PageUnavailable | null
}

export interface PricingPageChange {
  readonly id: string
  readonly changedAt: string
  readonly changedBy: string | null
  readonly before: PricingPageContent | null
  readonly after: PricingPageContent
}
