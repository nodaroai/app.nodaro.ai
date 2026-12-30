/**
 * The pricing page's data: what `GET /v1/billing/pricing-page` answers (Nodaro
 * Cloud), the one source the pricing block reads for both of its tabs, the
 * plans and the credit packs.
 *
 * Every figure is read on the server from the thing that charges or grants it:
 * a plan's prices from the payment provider's own price ids, the credits from
 * the plan tiers, a model's credits from the price a run is charged (as the Run
 * button shows), the counts from those two. What an admin sets on Admin →
 * Pricing page is only which models the cards list and how they are worded,
 * the struck prices and their labels, the recommended plan, and a fixed start
 * for "What do you make?".
 *
 * Types and four pure helpers only: the block renders, it never recomputes a
 * price.
 *
 * Decisions for the block (decided on 6 December 2026; each says where it can
 * be changed):
 *  - While nothing is saved on Admin → Pricing page, the cards list a default
 *    set of models: in code, in backend/src/ee/billing/pricing-page/default-rows.ts;
 *    changeable on Admin → Pricing page (a save replaces it).
 *  - The trust line on refunds reads "A generation the model could not produce
 *    gives its credits back" ({@link PricingPageFacts.failedResultRefunded}):
 *    in code, in this file.
 *  - Counts are worded in the unit a price is really for, never another
 *    ({@link PricingPageUnit}): voice per request is "voice clips"; voice by
 *    length is minutes of voice, an estimate ({@link PricingPageVoiceMinuteEstimate}:
 *    a minute is {@link PRICING_PAGE_VOICE_CHARS_PER_MINUTE} characters, priced
 *    as a request of that length is charged), worded "about"; music is "music generations", never songs. In
 *    code, in this file and in backend/src/ee/billing/pricing-page/voice-minute.ts.
 *  - The full table lists only what a customer can run today: no switched-off
 *    price, no retired model or old spelling of an id, no choice not offered
 *    now, and no row a customer would read the same as another. In code, in
 *    backend/src/ee/billing/pricing-page/models.ts.
 */

/** Bumped only on a breaking change of {@link PricingPage}; a new optional field does not bump it. */
export const PRICING_PAGE_CONTRACT = 1 as const

/** The languages the page is worded in: every language Nodaro offers. */
export const PRICING_PAGE_LOCALES = ["en", "de", "es", "he", "ja", "ko", "pt-BR"] as const
export type PricingPageLocale = (typeof PRICING_PAGE_LOCALES)[number]

/**
 * A wording: `default` for every page language, and `byLocale` only for a
 * language worded otherwise (a translation is sent only where it differs from
 * `default`: decided on 6 December 2026, in code, in this file; it keeps the
 * answer small). Read a language's wording with {@link pricingPageTextIn}.
 * `""` means nothing to show (a note or a label nobody wrote); a model's name
 * is never empty (its own name where nobody wrote another).
 */
export interface PricingPageText {
  readonly default: string
  readonly byLocale: Readonly<Partial<Record<PricingPageLocale, string>>>
}

/** What a model makes, as the page groups it. `other`: editing and every other tool (upscale, lip sync, analysis, …). */
export const PRICING_PAGE_KINDS = ["video", "image", "voice", "music", "other"] as const
export type PricingPageKind = (typeof PRICING_PAGE_KINDS)[number]

/**
 * The request a model's price is for, as data the block words in each
 * language. A field the request does not fix is `null` (or `false`).
 */
export interface PricingPageSetting {
  /** Seconds of video or sound the request makes. */
  readonly seconds: number | null
  /** As the model names its sizes: `"480p"`, `"720p"`, `"1080p"`, `"1K"`, `"2K"`, `"4K"`, `"2MP"`. */
  readonly resolution: string | null
  /** As the model names its levels, lower case: `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"`, `"turbo"`, `"quality"`. */
  readonly quality: string | null
  /** The price is for a run with reference media (an image or a video it follows). */
  readonly withReference: boolean
  /**
   * Additive, only beside `withReference: true`: the price is for a run that sends
   * a start or end frame together with reference images (Kling 3 Omni). A run of
   * that model from reference images alone is at the price without a reference,
   * so "with a reference" would say too much. Absent everywhere else.
   */
  readonly framesWithReferences?: true
  /** The price is for a video with its own sound. */
  readonly withAudio: boolean
  /**
   * The price is what a request that names no setting is charged. Its `seconds`,
   * `resolution` and `quality` are then what such a request is charged as (the
   * size and length its price is for, "1 MP" where that is what it renders), else
   * the defaults the model declares, else none (worded as the default settings).
   */
  readonly isDefault: boolean
  /**
   * Additive, only on a request that names no setting (`isDefault`) of a model
   * whose run from text and from an image are charged differently: which of the
   * two this row prices (the full table then lists one row for each; a card
   * states the dearer, with no `from`). Absent everywhere else.
   */
  readonly from?: PricingPageStartsFrom
}

/** What a run starts from: a text prompt, or an image (`PricingPageSetting.from`). */
export type PricingPageStartsFrom = "text" | "image"

/**
 * What one price buys. `result`: one image, one video, one music generation or
 * one request. The others are a rate: the price of each started `per`
 * characters, seconds or minutes, and the counts are counts of those units.
 *
 * How the block words a count (decided on 6 December 2026, in code, in this
 * file): a video "videos", an image "images"; voice per request (`result`)
 * "voice clips"; voice by length "minutes of voice", worded as about that many
 * (a `minutes` unit with an `estimate`: the model is priced by characters, and
 * a minute is `estimate.charactersPerMinute` of them); a rate in characters
 * that is not voice "thousand characters", the count of thousands rounded down
 * ({@link pricingPageCharacterThousands}); music "music generations". Never
 * songs: the platform does not price them.
 */
export type PricingPageUnit =
  | { readonly kind: "result" }
  | { readonly kind: "characters"; readonly per: number }
  | { readonly kind: "seconds"; readonly per: number }
  | {
      readonly kind: "minutes"
      readonly per: number
      /**
       * Additive: present where the minute is an estimate, not a minute the
       * platform measures. A voice model is charged by the characters it is
       * sent; its row is shown per minute of voice, a minute being
       * `charactersPerMinute` characters ({@link PRICING_PAGE_VOICE_CHARS_PER_MINUTE},
       * 1,000), and its `credits` is exactly what a request of that many
       * characters is charged. Word its counts as about that many minutes.
       * Absent: the price is per measured minute.
       */
      readonly estimate?: PricingPageVoiceMinuteEstimate
    }

/** How a minute of voice is estimated from characters (`PricingPageUnit`, a `minutes` unit's `estimate`). */
export interface PricingPageVoiceMinuteEstimate {
  readonly from: "characters"
  /** Characters a minute of voice is counted as ({@link PRICING_PAGE_VOICE_CHARS_PER_MINUTE}). */
  readonly charactersPerMinute: number
}

/**
 * The characters the pricing page counts a minute of voice as: 1,000 (decided
 * on 6 December 2026, in code, in this file). It is deliberately MORE than
 * the platform's estimate of how long a script takes to read (12 characters a
 * second, `estimateScriptDurationSec`), and must stay so. That estimate is
 * biased toward a longer clip, which is the safe side for holding credits;
 * read as a price per minute it would be the unsafe side: a real minute of
 * speech holds more than 720 characters, so it would cost more than the page
 * says and buy fewer minutes than it promises. Priced at 1,000 characters, a
 * minute the page states is never cheaper than a minute by that estimate.
 */
export const PRICING_PAGE_VOICE_CHARS_PER_MINUTE = 1000

/** The company that made a model, for its logo. */
export interface PricingPageMaker {
  /** The maker's stable id (`"google"`, `"bytedance"`, …): the key of the logos the app already has. */
  readonly id: string
  readonly name: string
}

/** What one result of a tool is: an image, a video or a sound. */
export type PricingPageResultKind = "image" | "video" | "audio"

/** One model at one request, with what it costs and what each plan and pack makes of it. */
export interface PricingPageModel {
  /** The price-list id its credits are read from. Unique within its list. */
  readonly priceId: string
  /** The model's catalog id. */
  readonly modelId: string
  /** `null` for a model offered under Nodaro's own name. */
  readonly maker: PricingPageMaker | null
  /** The maker's mark this deployment publishes (an SVG address); `null` when it publishes none. */
  readonly logoUrl: string | null
  readonly kind: PricingPageKind
  /**
   * Additive, only on a row whose `kind` is `"other"` (a tool: an upscale, a
   * lip sync, a voice changer…): what one result of it is, as the catalog says
   * (a model's modes), `null` where it is none of the three (a transcript, an
   * analysis) or the catalog does not say. Absent on every other row, whose
   * `kind` says it. A size the tool makes (an upscale to 4K) is in `setting`,
   * as on any row.
   */
  readonly resultKind?: PricingPageResultKind | null
  /** Never empty: the model's own name where nobody wrote another. */
  readonly name: PricingPageText
  /** `""` in a language with no note. */
  readonly note: PricingPageText
  readonly setting: PricingPageSetting
  readonly unit: PricingPageUnit
  /** Credits charged for one `unit`: what the Run button shows, never a price-list row. */
  readonly credits: number
  /**
   * By plan id: how many the plan's monthly credits make, rounded down
   * (`floor(plan credits / credits)`, {@link pricingPageResults}). `0` where
   * the plan cannot run this model.
   */
  readonly perPlan: Readonly<Record<string, number>>
  /** By pack id: how many the pack's credits make, rounded down; `0` for a model held back from credits held with no plan. */
  readonly perPack: Readonly<Record<string, number>>
}

/** How many rows a plan card shows before "more", its big number (the first) among them. */
export const PRICING_PAGE_PLAN_ROWS_SHOWN = 4
/** How many rows a pack card shows before "more". */
export const PRICING_PAGE_PACK_ROWS_SHOWN = 4

/** A model on the cards, in the admin's order. */
export interface PricingPageCardModel extends PricingPageModel {
  /** On a plan card: the card's big number (the first row), one of the rows shown at first with it ({@link PRICING_PAGE_PLAN_ROWS_SHOWN} in all), or under "more". */
  readonly planPlace: "headline" | "shown" | "more"
  /** On a pack card: shown at first, or under "more". */
  readonly packPlace: "shown" | "more"
}

/** A price shown struck through beside the actual one. Only ever higher than the actual price. */
export interface PricingPageStruck {
  readonly price: number
  /** `admin`: the price an admin wrote; `monthly-price`: on yearly billing, the plan's own monthly price. */
  readonly source: "admin" | "monthly-price"
  /** The admin's label beside it, by language (`default` is `""`: a label is written per language); empty for `monthly-price`. */
  readonly label: PricingPageText
}

/**
 * A plan's first month for a new customer, billed monthly: this price once,
 * with the month's full credits, then the plan's own monthly price, with no
 * commitment (decided on 18 December 2026). Only for an account that never paid
 * for a plan (`firstMonthEligible` on `GET /v1/billing/subscription`); the
 * checkout decides it again on the server.
 */
export interface PricingPageFirstMonth {
  readonly price: number
  /** The provider's coupon the checkout applies by itself; nothing is sent back with it. */
  readonly offerId: string | null
}

export interface PricingPageMonthly {
  readonly price: number
  /** What checkout and a plan change take. */
  readonly priceId: string
  readonly struck: PricingPageStruck | null
  /** Absent or `null`: the plan has no first-month price. */
  readonly firstMonth?: PricingPageFirstMonth | null
}

export interface PricingPageYearly {
  /** What a year costs. */
  readonly price: number
  /** The year's price spread over its months (to the currency's minor unit). */
  readonly perMonth: number
  readonly priceId: string
  /** Struck beside `perMonth`. */
  readonly struck: PricingPageStruck | null
  /** Twelve monthly payments less the yearly price; `null` when the plan has no monthly price on sale, or when yearly billing saves nothing. */
  readonly savesPerYear: number | null
}

/** What else a plan includes, each read from where the platform enforces it. */
export interface PricingPagePlanFeatures {
  /** Results carry a watermark. */
  readonly watermark: boolean
  /** Creations can be kept private. */
  readonly privateCreations: boolean
  /** No active model is held back from this plan. */
  readonly allModels: boolean
  /** The longest video in seconds the plan allows; `null` = no limit. */
  readonly videoSecondsLimit: number | null
  /** Generations running at once. */
  readonly parallelRuns: number
  /** Storage for media, in bytes. */
  readonly storageBytes: number
}

export interface PricingPagePlan {
  /** `"starter"`, `"basic"`, `"standard"`, `"pro"`, `"business"`: those on sale. */
  readonly id: string
  readonly name: string
  /** Credits every month, on yearly billing too. */
  readonly credits: number
  /** `null`: not on sale right now (show it as unavailable, never as free). */
  readonly monthly: PricingPageMonthly | null
  readonly yearly: PricingPageYearly | null
  readonly features: PricingPagePlanFeatures
}

/** The free plan, for comparing: what an account that never paid gets. */
export interface PricingPageFreePlan {
  /** Credits granted once, at sign-up. */
  readonly signupCredits: number
  readonly features: PricingPagePlanFeatures
}

export interface PricingPagePack {
  /** `"topup-25"`: the pack's own id. */
  readonly id: string
  readonly price: number
  readonly credits: number
  /** For the fixed-pack checkout; `null`: buy it as a custom amount of `price`. */
  readonly priceId: string | null
  readonly struck: PricingPageStruck | null
}

/**
 * Any whole amount from `min` to `max` buys credits at the packs' rate: a
 * straight line between `points` (an amount and the credits it buys), the
 * first point's rate below it, the last point's rate above it, rounded to the
 * nearest credit. {@link pricingPageCustomCredits} computes it.
 */
export interface PricingPageCustomAmount {
  readonly min: number
  readonly max: number
  readonly points: ReadonlyArray<{ readonly price: number; readonly credits: number }>
}

/** What "What do you make?" starts on. */
export type PricingPageMakes = "image" | "video" | "both"

export interface PricingPageStartingValues {
  readonly makes: PricingPageMakes
  readonly imagesPerMonth: number
  readonly videosPerMonth: number
  /**
   * `usage`: the median of what customers on an active plan made over the
   * last 30 days. `admin`: the fixed values set on Admin → Pricing page (too
   * few such customers, or none of them made anything).
   */
  readonly source: "usage" | "admin"
}

/** Facts the page states, each read from the code that makes it true. */
export interface PricingPageFacts {
  /** Credits bought in a pack or as a custom amount are valid this many days from purchase. */
  readonly packValidityDays: number
  /** Without a plan, credits bought in a pack do not run the site's tools; they run through the API, the SDK, the CLI and MCP. */
  readonly packsNeedPlanForSiteTools: boolean
  /**
   * A generation the model fails gives its credits back. Its scope: a run whose
   * result the model delivered and that failed only after it (while being
   * stored) is charged, and so is a refusal the provider billed on a job whose
   * product is a language model's answer.
   *
   * The page words it, in every language, as "A generation the model could not
   * produce gives its credits back", never as every failure (decided on
   * 6 December 2026, in code, in this file).
   */
  readonly failedResultRefunded: boolean
}

/** Another maker's plan at its regular monthly price (never a sale), counted in the comparison's unit. */
export interface PricingPageRivalPlan {
  readonly maker: string
  readonly plan: string
  /** In the answer's currency. */
  readonly price: number
  /** How many of the unit a month of that plan makes. */
  readonly results: number
  /** Shown beside the cards; else only in the full table. */
  readonly band: boolean
  /** The address (https) of the maker's own mark; absent or `null`: its name alone. */
  readonly logoUrl?: string | null
}

/** The plans here beside other makers', in one unit, as an admin wrote it. */
export interface PricingPageComparison {
  /** The name the rows of this platform's plans carry. */
  readonly ours: string
  /** The unit: the price id of a model on the cards. */
  readonly priceId: string
  /** The plan here the comparison is about. */
  readonly planId: string
  /** When the other makers' prices were read (ISO-8601 date). */
  readonly checkedAt: string
  readonly rivals: readonly PricingPageRivalPlan[]
  /** A plan here that runs the unit's model where the other maker's plan of that level does not. */
  readonly lacking: ReadonlyArray<{ readonly planId: string; readonly maker: string; readonly plan: string }>
  /** How the comparison was made; `null`: no page for it. */
  readonly methodUrl: string | null
}

/** The answer of `GET /v1/billing/pricing-page`. */
export interface PricingPage {
  readonly contract: typeof PRICING_PAGE_CONTRACT
  /** ISO-4217, upper case: the currency of every price here. */
  readonly currency: string
  /** The plan marked as the recommended one; `null` when the admin's choice is not on sale. */
  readonly recommendedPlanId: string | null
  /** The paid plans, from the smallest. */
  readonly plans: readonly PricingPagePlan[]
  readonly freePlan: PricingPageFreePlan | null
  /** The packs on sale, from the smallest. */
  readonly packs: readonly PricingPagePack[]
  readonly customAmount: PricingPageCustomAmount
  /** The models on the cards, in the admin's order (hidden rows and rows that cannot be priced are left out). */
  readonly cardModels: readonly PricingPageCardModel[]
  /** Every active model of the full table, at each request it lists, except the models an admin hid there. */
  readonly tableModels: readonly PricingPageModel[]
  readonly startingValues: PricingPageStartingValues
  readonly facts: PricingPageFacts
  /** Absent: an admin wrote none, or what was written cannot be shown. */
  readonly comparison?: PricingPageComparison | null
  /** When this answer was put together (ISO-8601). */
  readonly generatedAt: string
}

/** The wording of `text` in `locale`: the language's own where it has one, else the default. */
export function pricingPageTextIn(text: PricingPageText, locale: PricingPageLocale): string {
  return text.byLocale[locale] ?? text.default
}

/** How many of a price `credits` make: rounded down; `0` for a price that is not a positive number. */
export function pricingPageResults(credits: number, price: number): number {
  if (!Number.isFinite(credits) || !Number.isFinite(price) || price <= 0 || credits <= 0) return 0
  return Math.floor(credits / price)
}

/**
 * A count of a `characters` rate in thousands of characters, rounded down:
 * `floor(count × per / 1000)` (a 100-character rate's 1,234 units are 123
 * thousand characters). Any other unit: the count itself.
 */
export function pricingPageCharacterThousands(count: number, unit: PricingPageUnit): number {
  if (unit.kind !== "characters") return count
  return Number.isFinite(count) && count > 0 ? Math.floor((count * unit.per) / 1000) : 0
}

/** The credits a custom `amount` buys (see {@link PricingPageCustomAmount}); `null` outside the range or for an amount that is not whole. */
export function pricingPageCustomCredits(custom: PricingPageCustomAmount, amount: number): number | null {
  if (!Number.isInteger(amount) || amount < custom.min || amount > custom.max) return null
  const points = [...custom.points].sort((a, b) => a.price - b.price)
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || !last || first.price <= 0 || last.price <= 0) return null
  if (amount <= first.price) return Math.round(amount * (first.credits / first.price))
  if (amount >= last.price) return Math.round(amount * (last.credits / last.price))
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    if (amount >= a.price && amount <= b.price) {
      return Math.round(a.credits + ((amount - a.price) / (b.price - a.price)) * (b.credits - a.credits))
    }
  }
  return null
}
