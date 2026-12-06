/**
 * The cards' rows while nothing is saved on Admin → Pricing page.
 *
 * Decided on 6 December 2026; changeable on Admin → Pricing page (a save
 * replaces this list), and the list itself is in code, in this file.
 *
 * It lives in code, never in a migration: the database is shared between the
 * staging and the production deployments, so content seeded through it on one
 * would show on the other.
 *
 * Each row names the real price ids it may be priced at, in order of
 * preference; the first one the price list prices and the page can word is
 * used. A row none of whose ids can be shown is skipped: nothing is made up.
 * The cards of the packs take the same list.
 */
import type { PricingPageRow } from "./content.js"
import { requestsOf, type ModelsContext } from "./models.js"

export interface DefaultRow {
  /** The row's id, saved as the row's `key` (content.ts). */
  readonly rowId: string
  readonly modelId: string
  /** The price ids, in order of preference. */
  readonly priceIds: readonly string[]
  /** A note written for every language, where the request's own parts cannot say it. */
  readonly note?: string
}

export const DEFAULT_CARD_ROWS: readonly DefaultRow[] = [
  // The plan card's big number.
  { rowId: "default-seedance-2-5", modelId: "seedance-2-5", priceIds: ["seedance-2-5:8s:720p"] },
  // Shown at first with it (four in all).
  { rowId: "default-magi-2", modelId: "magi-2", priceIds: ["magi-2:5s:1080p"] },
  { rowId: "default-minimax-h3", modelId: "minimax-h3", priceIds: ["minimax-h3:6s:768p"] },
  // The bare id is the price of a request that names no size, which the catalog prices as 1K.
  { rowId: "default-nano-banana-2", modelId: "nano-banana-2", priceIds: ["nano-banana-2"], note: "1K" },
  // Under "more" (the next one priced at its bare id too, as 1K).
  { rowId: "default-gpt-image-2", modelId: "gpt-image-2", priceIds: ["gpt-image-2"], note: "1K" },
  { rowId: "default-seedance-2-mini", modelId: "seedance-2-mini", priceIds: ["seedance-2-mini:8s:480p"] },
  { rowId: "default-imagen4-fast", modelId: "imagen4-fast", priceIds: ["imagen4-fast"] },
  // A voice model is priced by length where length pricing is on, else per request.
  { rowId: "default-gemini-tts", modelId: "gemini-3-8-flash-tts", priceIds: ["gemini-3-8-flash-tts:per-1k-chars", "gemini-3-8-flash-tts"] },
  { rowId: "default-suno", modelId: "suno-v6_mini", priceIds: ["suno-v6_mini"] },
]

const row = (d: DefaultRow, priceId: string): PricingPageRow => ({ key: d.rowId, modelId: d.modelId, priceId, shown: true, name: "", note: d.note ?? "", names: {}, notes: {} })

/**
 * The default rows as the price list can show them now: each at its first
 * price id that is priced, switched on and read whole; a row with none is
 * left out. With no price list to ask (`ctx` null), each at its first id.
 */
export function defaultCardRows(ctx: Pick<ModelsContext, "catalog" | "priceRows" | "chargedOf" | "hiddenOf"> | null): PricingPageRow[] {
  if (!ctx) return DEFAULT_CARD_ROWS.map((d) => row(d, d.priceIds[0]!))
  return DEFAULT_CARD_ROWS.flatMap((d) => {
    const entry = ctx.catalog.find((m) => m.id === d.modelId)
    if (!entry) return []
    const requests = requestsOf(entry, ctx)
    const usable = d.priceIds.find((id) => {
      const r = requests.find((q) => q.priceId === id)
      return r !== undefined && r.enabled && r.read.clean && typeof r.credits === "number" && r.credits > 0
    })
    return usable ? [row(d, usable)] : []
  })
}
