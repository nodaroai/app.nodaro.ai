/**
 * The models of the pricing page: the rows of its cards (the admin's list) and
 * of its full table (every active model, but the ones an admin hid), each with
 * its charged credits and what each plan and pack makes of it; and, for the
 * admin screen, every model with every request it can be priced at.
 *
 * Pure: the price list, the charged prices, the plans and the packs are handed
 * in (build.ts reads them), so every figure here is a function of what charges.
 */
import { listModels, modelMakerOf, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { canonicalVideoProvider } from "@nodaro/shared/models"
import { priceIdMakesHiddenRouteChoice, type RouteHiddenChoices } from "@nodaro/render-rules"
import {
  PRICING_PAGE_KINDS,
  PRICING_PAGE_LOCALES,
  PRICING_PAGE_PACK_ROWS_SHOWN,
  PRICING_PAGE_PLAN_ROWS_SHOWN,
  pricingPageResults,
  type PricingPageCardModel,
  type PricingPageKind,
  type PricingPageModel,
  type PricingPageText,
} from "@nodaro/shared/pricing-page"
import { discoveryText } from "../../../lib/discovery-text.js"
import { pricedAsId } from "../../../lib/retired-price-id.js"
import { modelAvailabilityRefusal } from "../model-availability.js"
import type { PricingPageLocalized, PricingPageRow } from "./content.js"
import { noSettingsCharge, noSettingsCharges, noSettingsSplit } from "./no-settings.js"
import { chargedDefaultRead, isOwnPriceId, kindOf, readRequest, resultKindOf, sameRequest, type ReadRequest } from "./setting.js"
import { VOICE_MINUTE_UNIT, voiceMinuteQuoteId } from "./voice-minute.js"

/** What the page reads of a price-list row. A price id with no row (priced by the platform's own list) runs as enabled and unrestricted. */
export interface PriceRowFacts {
  readonly isEnabled: boolean
  readonly tierRestriction: string | null
}

export interface ModelsContext {
  /** The models the page may list: the catalog as discovery serves it. */
  readonly catalog: readonly ModelCatalogEntry[]
  readonly priceRows: ReadonlyMap<string, PriceRowFacts>
  /** What a run of a price id is charged, or null when it cannot be priced (or the route refuses it). */
  readonly chargedOf: (priceId: string) => number | null
  readonly plans: ReadonlyArray<{ readonly id: string; readonly credits: number }>
  readonly packs: ReadonlyArray<{ readonly id: string; readonly credits: number }>
  readonly logos: ReadonlyMap<string, string>
  /** The choices a model is not offered right now (a size, a length, a reference video), whose requests no customer can run; absent: none. */
  readonly hiddenOf?: (modelId: string) => RouteHiddenChoices | null
}

/** One request of a model, priced. */
export interface PricedRequest {
  readonly priceId: string
  readonly read: ReadRequest
  /** null: it cannot be priced right now. */
  readonly credits: number | null
  readonly enabled: boolean
  readonly tierRestriction: string | null
}

const UNRESTRICTED: PriceRowFacts = { isEnabled: true, tierRestriction: null }

/**
 * The catalog as `GET /v1/models` lists it: no model run by the platform
 * alone, none hidden from discovery, none this deployment withholds, and no
 * retired model (one that now runs as another: an old spelling, not a model a
 * customer picks).
 */
export function listedCatalog(isDenied: (id: string) => boolean): ModelCatalogEntry[] {
  return listModels().filter((m) => m.mcpHidden !== true && !isDenied(m.id) && canonicalVideoProvider(m.id) === m.id)
}

/**
 * A model's name as `GET /v1/models` serves it (lib/discovery-text.ts): where
 * the deployment hides its provider details, a catalog label that names the
 * provider serving the model ("Runway (via …)") is served without it. The
 * same string otherwise.
 */
export const labelOf = (entry: ModelCatalogEntry): string => discoveryText(entry.label)

/** The price list's ids by the part before their first `:` (an own id's model id), built once per price list. */
const idsByHead = new WeakMap<ReadonlyMap<string, PriceRowFacts>, ReadonlyMap<string, readonly string[]>>()

function priceIdsNamedAfter(modelId: string, priceRows: ReadonlyMap<string, PriceRowFacts>): readonly string[] {
  let index = idsByHead.get(priceRows)
  if (!index) {
    const grouped = new Map<string, string[]>()
    for (const id of priceRows.keys()) {
      const head = id.split(":", 1)[0]!
      grouped.set(head, [...(grouped.get(head) ?? []), id])
    }
    index = grouped
    idsByHead.set(priceRows, index)
  }
  return index.get(modelId) ?? []
}

/**
 * Every request of `entry` a customer can run today: its catalog prices and
 * every price-list row named after it, but no old spelling (an id priced as
 * another, `pricedAsId`) and no request of a choice the model is not offered
 * right now. The bare id (a request that names no setting) is priced at what
 * such a run is charged (`noSettingsCharge`, the dearest of its ways of
 * running), which is not always its own row, and it reads as the request that
 * charge is for (`chargedDefaultRead`).
 * A voice model's rate in characters is read as a minute of voice, priced as a
 * request of a minute's characters is charged (`voiceMinuteQuoteId`).
 */
export function requestsOf(entry: ModelCatalogEntry, ctx: Pick<ModelsContext, "priceRows" | "chargedOf" | "hiddenOf">): PricedRequest[] {
  const hidden = ctx.hiddenOf?.(entry.id) ?? null
  const runnable = (id: string) => isOwnPriceId(entry.id, id) && pricedAsId(id) === id && !priceIdMakesHiddenRouteChoice(id, hidden)
  const catalogIds = entry.pricing.map((p) => p.identifier).filter(runnable)
  const listIds = priceIdsNamedAfter(entry.id, ctx.priceRows).filter(runnable)
  return [...new Set([...catalogIds, ...listIds])].sort().map((priceId) => {
    const row = ctx.priceRows.get(priceId) ?? UNRESTRICTED
    const read = readRequest(entry, priceId)
    const minute = voiceMinuteQuoteId(entry.id, priceId, read.unit)
    if (minute !== null) {
      return { priceId, read: { ...read, unit: VOICE_MINUTE_UNIT }, credits: ctx.chargedOf(minute), enabled: row.isEnabled, tierRestriction: row.tierRestriction }
    }
    if (priceId === entry.id) {
      const charge = noSettingsCharge(entry, ctx.chargedOf)
      return { priceId, read: chargedDefaultRead(entry, charge.priceId), credits: charge.credits, enabled: row.isEnabled, tierRestriction: row.tierRestriction }
    }
    return { priceId, read, credits: ctx.chargedOf(priceId), enabled: row.isEnabled, tierRestriction: row.tierRestriction }
  })
}

/**
 * By plan id and by pack id: how many `credits` make; 0 where the model is
 * held back. A plan is gated at its own tier; a pack at the tier of credits
 * held with no plan (`payg`), so a pack never counts a model only a plan runs.
 */
export function countsOf(credits: number, tierRestriction: string | null, priceId: string, ctx: Pick<ModelsContext, "plans" | "packs">): Pick<PricingPageModel, "perPlan" | "perPack"> {
  const heldBack = (tier: string) => modelAvailabilityRefusal(priceId, { isEnabled: true, tierRestriction }, { tierForGates: tier, freeSemantics: false }) !== null
  const perPlan = Object.fromEntries(ctx.plans.map((plan) => [plan.id, heldBack(plan.id) ? 0 : pricingPageResults(plan.credits, credits)]))
  const packHeldBack = heldBack(PACK_TIER)
  const perPack = Object.fromEntries(ctx.packs.map((pack) => [pack.id, packHeldBack ? 0 : pricingPageResults(pack.credits, credits)]))
  return { perPlan, perPack }
}

/** The tier credits held with no plan are gated at (`resolveEffectiveTier`, `@nodaro/shared/credits`). */
const PACK_TIER = "payg"

/**
 * A wording: the one written for every language (else `fallback`), and a
 * language's own only where it differs from it (only those are sent).
 */
export function textOf(fallback: string, all: string, byLocale: PricingPageLocalized = {}): PricingPageText {
  const base = all.trim() || fallback
  const own = PRICING_PAGE_LOCALES.flatMap((locale) => {
    const value = byLocale[locale]?.trim()
    return value && value !== base ? [[locale, value] as const] : []
  })
  return { default: base, byLocale: Object.fromEntries(own) }
}

function modelOf(entry: ModelCatalogEntry, request: PricedRequest & { readonly credits: number }, words: { name: PricingPageText; note: PricingPageText }, ctx: ModelsContext): PricingPageModel {
  const maker = modelMakerOf(entry)
  return {
    priceId: request.priceId,
    modelId: entry.id,
    maker: maker ? { id: maker.id, name: maker.name } : null,
    logoUrl: (maker && ctx.logos.get(maker.id)) || null,
    kind: kindOf(entry),
    // A tool's row says what it makes; every other row's kind says it.
    ...(kindOf(entry) === "other" ? { resultKind: resultKindOf(entry) } : {}),
    name: words.name,
    note: words.note,
    setting: request.read.setting,
    unit: request.read.unit,
    credits: request.credits,
    ...countsOf(request.credits, request.tierRestriction, request.priceId, ctx),
  }
}

/** A request the page can show: priced above 0 and switched on. */
function showable(request: PricedRequest): request is PricedRequest & { readonly credits: number } {
  return request.enabled && typeof request.credits === "number" && request.credits > 0
}

/**
 * Why a card row is left off the page, or null when it shows. `unreadable`: the
 * request has a part the page cannot word (a GIF, a count of input images), so
 * stating it would state another request.
 */
export type CardRowProblem = "hidden" | "no-model" | "no-request" | "not-priced" | "switched-off" | "unreadable"

/** A card row resolved: the model and the request, or why it is left off. */
export function resolveCardRow(row: PricingPageRow, ctx: ModelsContext): { readonly entry: ModelCatalogEntry; readonly request: PricedRequest } | { readonly problem: CardRowProblem } {
  if (!row.shown) return { problem: "hidden" }
  const entry = ctx.catalog.find((m) => m.id === row.modelId)
  if (!entry) return { problem: "no-model" }
  const request = requestsOf(entry, ctx).find((r) => r.priceId === row.priceId)
  if (!request) return { problem: "no-request" }
  if (!request.enabled) return { problem: "switched-off" }
  if (request.credits === null || request.credits <= 0) return { problem: "not-priced" }
  if (!request.read.clean) return { problem: "unreadable" }
  return { entry, request }
}

/**
 * The cards' rows: the admin's shown rows, in order, each that can be shown.
 * On a plan card the first four show (the first of them is the card's big
 * number) and the rest are under "more"; on a pack card the first four show.
 * Four on a plan card, not five: decided on 6 December 2026, in code, here.
 */
export function cardModels(rows: readonly PricingPageRow[], ctx: ModelsContext): PricingPageCardModel[] {
  const shown = rows.flatMap((row) => {
    const resolved = resolveCardRow(row, ctx)
    if ("problem" in resolved || !showable(resolved.request)) return []
    const words = { name: textOf(labelOf(resolved.entry), row.name, row.names), note: textOf("", row.note, row.notes) }
    return [modelOf(resolved.entry, resolved.request, words, ctx)]
  })
  return shown.map((model, i) => ({
    ...model,
    planPlace: i === 0 ? "headline" : i < PRICING_PAGE_PLAN_ROWS_SHOWN ? "shown" : "more",
    packPlace: i < PRICING_PAGE_PACK_ROWS_SHOWN ? "shown" : "more",
  }))
}

/** Whether `named` states everything `bare` states (each of its fields that is set), at the same price. */
function namedRepeatsBare(named: PricedRequest, bare: PricedRequest): boolean {
  const b = bare.read.setting
  const n = named.read.setting
  return (
    named.credits === bare.credits &&
    named.read.unit.kind === "result" &&
    (b.seconds === null || b.seconds === n.seconds) &&
    (b.resolution === null || b.resolution === n.resolution) &&
    (b.quality === null || b.quality === n.quality) &&
    !n.withReference &&
    !n.withAudio
  )
}

/**
 * The full table's requests of one model: its catalog prices read whole,
 * priced and switched on. The bare id (what a request with no setting is
 * charged) is left out where another row states the same request (or the same
 * one more exactly, at the same price), or where the model is priced by a rate
 * (a run is then charged its units, not that figure). Where a request that
 * names no setting is charged differently from text and from an image, it is
 * stated once for each (`setting.from`), under the id each is charged at, a
 * way already stated by a row of its own left to that row.
 */
export function tableRequestsOf(entry: ModelCatalogEntry, ctx: Pick<ModelsContext, "priceRows" | "chargedOf" | "hiddenOf">): Array<PricedRequest & { readonly credits: number }> {
  const listed = new Set(entry.pricing.map((p) => p.identifier))
  const kept = requestsOf(entry, ctx).filter((r) => listed.has(r.priceId) && r.read.clean).filter(showable)
  const others = kept.filter((r) => r.priceId !== entry.id)
  const repeated = (bare: PricedRequest) =>
    others.some((r) => r.read.unit.kind !== "result" || r.priceId === bare.priceId || sameRequest(r.read, bare.read) || namedRepeatsBare(r, bare))
  const charges = noSettingsCharges(entry, ctx.chargedOf)
  if (!kept.some((r) => r.priceId === entry.id) || !noSettingsSplit(charges)) return kept.filter((r) => r.priceId !== entry.id || !repeated(r))
  const hidden = ctx.hiddenOf?.(entry.id) ?? null
  const ways = charges.flatMap((charge): PricedRequest[] => {
    if (priceIdMakesHiddenRouteChoice(charge.priceId, hidden)) return []
    const row = ctx.priceRows.get(charge.priceId) ?? UNRESTRICTED
    const read = chargedDefaultRead(entry, charge.priceId)
    return [{ priceId: charge.priceId, read: { ...read, setting: { ...read.setting, from: charge.from } }, credits: charge.credits, enabled: row.isEnabled, tierRestriction: row.tierRestriction }]
  })
  return [...others, ...ways.filter(showable).filter((way) => !repeated(way))]
}

const KIND_ORDER: Readonly<Record<PricingPageKind, number>> = Object.fromEntries(PRICING_PAGE_KINDS.map((k, i) => [k, i])) as Record<PricingPageKind, number>

/** What a customer reads of a row: the same name, request, unit and price is the same row, whatever id it came from. */
const seenAs = (row: PricingPageModel): string => JSON.stringify([row.name, row.setting, row.unit, row.credits])

/**
 * The full table: every listed model an admin did not hide, at each request it
 * lists that a customer can run today, grouped by kind in the catalog's order.
 * A price id listed under two models, and a row a customer would read the same
 * as one before it, are listed once (decided on 6 December 2026, in code, in
 * this file).
 */
export function tableModels(hidden: ReadonlySet<string>, ctx: ModelsContext): PricingPageModel[] {
  const words = (entry: ModelCatalogEntry) => ({ name: textOf(labelOf(entry), ""), note: textOf("", "") })
  const all = ctx.catalog
    .filter((entry) => !hidden.has(entry.id))
    .flatMap((entry) => tableRequestsOf(entry, ctx).map((request) => modelOf(entry, request, words(entry), ctx)))
  const ids = new Set<string>()
  const readAs = new Set<string>()
  const rows = all.filter((row) => {
    const key = seenAs(row)
    if (ids.has(row.priceId) || readAs.has(key)) return false
    ids.add(row.priceId)
    readAs.add(key)
    return true
  })
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => KIND_ORDER[a.row.kind] - KIND_ORDER[b.row.kind] || a.i - b.i)
    .map(({ row }) => row)
}

/** For a plan, whether no switched-on price row is held back from it (its tier restriction, and the free plan's blocklist). */
export function planRunsEveryModel(planId: string, freeSemantics: boolean, priceRows: ReadonlyMap<string, PriceRowFacts>): boolean {
  for (const [priceId, row] of priceRows) {
    if (!row.isEnabled) continue
    if (modelAvailabilityRefusal(priceId, row, { tierForGates: planId, freeSemantics })) return false
  }
  return true
}
