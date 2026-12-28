// @registry-lookup reads the charged price of each catalog price id the page lists (getChargedPriceTable), never the registry itself
/**
 * The pricing page (`GET /v1/billing/pricing-page`), put together from what
 * charges and grants: the plans and packs on sale (`readBillingPlans`), the
 * price list's switches and tier restrictions, the price a run is charged
 * (`getChargedPriceTable`, routing included), the makers' marks, the usage of
 * customers for the starting values, and the admin's content.
 *
 * The public answer is kept for `PRICING_PAGE_CACHE_MS` per process (one build
 * in flight at a time); a save on Admin → Pricing page drops it. The admin
 * screen builds the same page from content it has not saved yet
 * (`assemblePricingPage`), so its preview and the page never differ.
 */
import { PRICING_PAGE_CONTRACT, type PricingPage } from "@nodaro/shared/pricing-page"
import { readAllRows } from "../../../lib/postgrest-read-all.js"
import { supabase } from "../../../lib/supabase.js"
import { isModelDenied } from "../../../lib/surface-deny.js"
import { makerLogoUrls } from "../../../lib/maker-logos.js"
import { chargedCredits, getChargedPriceTable, type ChargedPriceTable } from "../credits.js"
import { signupGrantsEnabled } from "../free-grant-scope.js"
import { plansFor, type Offer } from "../pricing-experiment.js"
import { readBillingPlans, type BillingPlans } from "../plans.js"
import { readPricingPageContent, type PricingPageContent, type StoredPricingPageContent } from "./content.js"
import { comparisonOf } from "./comparison.js"
import { defaultCardRows } from "./default-rows.js"
import { cardModels, listedCatalog, tableModels, type ModelsContext, type PriceRowFacts } from "./models.js"
import { pricingPageFacts } from "./facts.js"
import { plansPart } from "./plans.js"
import { startingValuesFrom, usageMedians, type UsageMedians } from "./starting-values.js"

export { FAILED_RESULT_REFUNDED, pricingPageFacts } from "./facts.js"

/** How long one built answer is served. */
export const PRICING_PAGE_CACHE_MS = 60_000

/** What a run of `priceId` is charged, or null when it cannot be priced or the route refuses it. */
export function chargedOfTable(table: ChargedPriceTable): (priceId: string) => number | null {
  return (priceId) => {
    if (table.refuses?.(priceId)) return null
    try {
      const credits = chargedCredits(table, priceId)
      return typeof credits === "number" && Number.isFinite(credits) ? credits : null
    } catch {
      // An id the table cannot price (a metered key under the rollback): not on the page.
      return null
    }
  }
}

/** How long one read of the price list's switches serves (the admin screen's previews come in bursts). */
export const PRICE_ROWS_CACHE_MS = 10_000

let priceRowsRead: { readonly at: number; readonly rows: ReadonlyMap<string, PriceRowFacts> } | null = null

/** The price list's switches and tier restrictions, by id (read at most every {@link PRICE_ROWS_CACHE_MS}); null when it cannot be read. */
export async function readPriceRows(now: number = Date.now()): Promise<ReadonlyMap<string, PriceRowFacts> | null> {
  if (priceRowsRead && now - priceRowsRead.at < PRICE_ROWS_CACHE_MS) return priceRowsRead.rows
  const rows = await readPriceRowsNow()
  if (rows) priceRowsRead = { at: now, rows }
  return rows
}

export function __forgetPriceRowsForTests(): void {
  priceRowsRead = null
}

async function readPriceRowsNow(): Promise<ReadonlyMap<string, PriceRowFacts> | null> {
  const { data, error } = await readAllRows((from, to) =>
    supabase.from("model_pricing").select("model_identifier, is_enabled, tier_restriction").order("model_identifier", { ascending: true }).range(from, to),
  )
  if (error) {
    console.warn("[pricing-page] the price list could not be read:", error.message)
    return null
  }
  const rows = (data ?? []) as Array<{ model_identifier?: unknown; is_enabled?: unknown; tier_restriction?: unknown }>
  return new Map(
    rows.flatMap((row): Array<[string, PriceRowFacts]> =>
      typeof row.model_identifier === "string"
        ? [[row.model_identifier, { isEnabled: row.is_enabled !== false, tierRestriction: typeof row.tier_restriction === "string" && row.tier_restriction !== "" ? row.tier_restriction : null }]]
        : [],
    ),
  )
}

/** Everything the page is built from but the admin's content. */
export interface PricingPageInputs {
  readonly plans: BillingPlans
  readonly priceRows: ReadonlyMap<string, PriceRowFacts>
  readonly table: ChargedPriceTable
  readonly logos: ReadonlyMap<string, string>
  readonly usage: UsageMedians | null
}

export type PricingPageFailure = "stripe_not_configured" | "plan_prices_unavailable" | "price_list_unavailable"

export type InputsRead = { readonly ok: true; readonly inputs: PricingPageInputs } | { readonly ok: false; readonly code: PricingPageFailure }

/** What the page is built from; a read that throws is an honest "unavailable", never a 500 (and the admin screen stays editable). */
export async function readPricingPageInputs(now: number = Date.now()): Promise<InputsRead> {
  try {
    const plans = await readBillingPlans()
    if (!plans.ok) return { ok: false, code: plans.code }
    const [priceRows, table, logos, usage] = await Promise.all([readPriceRows(now), getChargedPriceTable(), makerLogoUrls(), usageMedians(now)])
    // Without the switches the page could list a model that is switched off: it is not built.
    if (!priceRows) return { ok: false, code: "price_list_unavailable" }
    return { ok: true, inputs: { plans: plans.plans, priceRows, table, logos: new Map(logos), usage } }
  } catch (error) {
    console.error("[pricing-page] what the page is built from could not be read:", error instanceof Error ? error.message : error)
    return { ok: false, code: "price_list_unavailable" }
  }
}

/** What the models are priced in: the listed catalog, the switches, the charged prices and the choices not offered now. */
function contextOf(inputs: PricingPageInputs, part: Pick<ReturnType<typeof plansPart>, "plans" | "packs"> = { plans: [], packs: [] }): ModelsContext {
  const choices = inputs.table.routeChoices
  return {
    catalog: listedCatalog(isModelDenied),
    priceRows: inputs.priceRows,
    chargedOf: chargedOfTable(inputs.table),
    plans: part.plans.map((plan) => ({ id: plan.id, credits: plan.credits })),
    packs: part.packs.map((pack) => ({ id: pack.id, credits: pack.credits })),
    logos: inputs.logos,
    ...(choices ? { hiddenOf: (modelId: string) => choices.hiddenFor(modelId) } : {}),
  }
}

/**
 * The content the page is made from: the saved one, or, while nothing is
 * saved, the defaults with the cards' default rows (default-rows.ts) as the
 * price list can show them now (`inputs` null: each at its first price id).
 */
export function effectiveContent(stored: StoredPricingPageContent, inputs: PricingPageInputs | null): { readonly content: PricingPageContent; readonly isDefault: boolean } {
  if (stored.saved !== null) return { content: stored.content, isDefault: false }
  return { content: { ...stored.content, rows: defaultCardRows(inputs ? contextOf(inputs) : null) }, isDefault: true }
}

/** The page from `content`, and the context its models were priced in (the admin screen reads both). */
export function assemblePricingPage(inputs: PricingPageInputs, content: PricingPageContent, now: number = Date.now()): { readonly page: PricingPage; readonly ctx: ModelsContext } {
  const part = plansPart(inputs.plans, content, inputs.priceRows)
  const ctx = contextOf(inputs, part)
  const cards = cardModels(content.rows, ctx)
  const comparison = comparisonOf(content, part.plans, new Set(cards.map((card) => card.priceId)))
  const page: PricingPage = {
    contract: PRICING_PAGE_CONTRACT,
    currency: part.currency,
    recommendedPlanId: part.recommendedPlanId,
    plans: part.plans,
    freePlan: part.freePlan,
    packs: part.packs,
    customAmount: part.customAmount,
    cardModels: cards,
    tableModels: tableModels(new Set(content.tableHidden), ctx),
    startingValues: startingValuesFrom(inputs.usage, content.start),
    facts: pricingPageFacts(),
    ...(comparison ? { comparison } : {}),
    generatedAt: new Date(now).toISOString(),
  }
  return { page, ctx }
}

export type PricingPageRead = { readonly ok: true; readonly page: PricingPage } | { readonly ok: false; readonly code: PricingPageFailure }

const memo = new Map<string, { at: number; page: PricingPage }>()
const building = new Map<string, Promise<PricingPageRead>>()
/** Moves on every drop: a build started before it is answered once, never kept. */
let generation = 0

/** Drops the built answer: the next request builds it again (after a save on the admin screen). */
export function forgetPricingPage(): void {
  generation += 1
  memo.clear()
  building.clear()
}

/** The public answer, built at most once a minute per process. A failure is never kept. */
export async function readPricingPage(now: number = Date.now(), offer?: Offer): Promise<PricingPageRead> {
  const key = offer ? offer.variant + String(offer.pack) : "default"
  const hit = memo.get(key)
  if (hit && now - hit.at < PRICING_PAGE_CACHE_MS) {
    // The last full grant or the start of a new month can change the offer before prices expire.
    if ((hit.page.freePlan !== null) === await signupGrantsEnabled()) return { ok: true, page: hit.page }
  }
  const pending = building.get(key)
  if (pending) return pending
  const started = generation
  const run = (async (): Promise<PricingPageRead> => {
    const read = await readPricingPageInputs(now)
    if (!read.ok) return read
    const stored = await readPricingPageContent(now)
    try {
      const inputs = offer ? { ...read.inputs, plans: plansFor(read.inputs.plans, offer) } : read.inputs
      const { content } = effectiveContent(stored, inputs)
      const { page } = assemblePricingPage(inputs, offer?.variant === "A" ? { ...content, recommendedPlanId: "standard" } : content, now)
      if (started === generation) memo.set(key, { at: now, page })
      return { ok: true, page }
    } catch (error) {
      console.error("[pricing-page] the page could not be put together:", error instanceof Error ? error.message : error)
      return { ok: false, code: "price_list_unavailable" }
    }
  })()
  building.set(key, run)
  const clear = () => {
    if (building.get(key) === run) building.delete(key)
  }
  run.then(clear, clear)
  return run
}
