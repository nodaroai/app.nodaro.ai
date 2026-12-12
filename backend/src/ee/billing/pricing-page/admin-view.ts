/**
 * What Admin → Pricing page shows beside the content it edits: every model it
 * can add, with every request it can be priced at (from the price list, with
 * the charged credits), and, for each of the admin's rows, the live figures
 * and why a row would be left off the page. Read only: nothing here changes
 * what is saved, and nothing is ever refused.
 */
import { modelMakerOf } from "@nodaro/shared/model-catalog"
import type { PricingPageKind, PricingPageMaker, PricingPageSetting, PricingPageUnit } from "@nodaro/shared/pricing-page"
import type { PricingPageRow } from "./content.js"
import { countsOf, labelOf, requestsOf, resolveCardRow, type CardRowProblem, type ModelsContext } from "./models.js"
import { kindOf } from "./setting.js"

export interface PricingPageRequestOption {
  readonly priceId: string
  readonly setting: PricingPageSetting
  readonly unit: PricingPageUnit
  /** Every part of the id was read; the full table lists only such requests. */
  readonly clean: boolean
  /** What a run is charged; null when it cannot be priced right now. */
  readonly credits: number | null
  /** The price list's switch for the id. */
  readonly enabled: boolean
}

export interface PricingPageModelOption {
  readonly id: string
  readonly name: string
  readonly maker: PricingPageMaker | null
  readonly kind: PricingPageKind
  readonly requests: readonly PricingPageRequestOption[]
}

/** Every model the page may list, with its requests. A model with none is left out. */
export function modelOptions(ctx: ModelsContext): PricingPageModelOption[] {
  return ctx.catalog.flatMap((entry) => {
    const requests = requestsOf(entry, ctx).map((r) => ({ priceId: r.priceId, setting: r.read.setting, unit: r.read.unit, clean: r.read.clean, credits: r.credits, enabled: r.enabled }))
    if (requests.length === 0) return []
    const maker = modelMakerOf(entry)
    return [{ id: entry.id, name: labelOf(entry), maker: maker ? { id: maker.id, name: maker.name } : null, kind: kindOf(entry), requests }]
  })
}

/** One of the admin's rows as the page would treat it. */
export interface PricingPageRowReport {
  readonly key: string
  /** Why the page leaves it off even when shown; null when it shows (or would, once shown). */
  readonly problem: Exclude<CardRowProblem, "hidden"> | null
  /** The charged credits; null when it cannot be priced. */
  readonly credits: number | null
  /** By plan id, how many the plan's monthly credits make. */
  readonly perPlan: Readonly<Record<string, number>>
  /** By pack id. */
  readonly perPack: Readonly<Record<string, number>>
}

/** Every row, hidden ones too (their figures as if shown). */
export function rowReports(rows: readonly PricingPageRow[], ctx: ModelsContext): PricingPageRowReport[] {
  return rows.map((row) => {
    const resolved = resolveCardRow({ ...row, shown: true }, ctx)
    if ("problem" in resolved) {
      const problem = resolved.problem === "hidden" ? null : resolved.problem
      return { key: row.key, problem, credits: null, perPlan: {}, perPack: {} }
    }
    const credits = resolved.request.credits ?? 0
    return { key: row.key, problem: null, credits, ...countsOf(credits, resolved.request.tierRestriction, resolved.request.priceId, ctx) }
  })
}
