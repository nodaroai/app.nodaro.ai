// @registry-enumerates prices the credit ids a quoted part names through CreditsService — credit ids, not node types, so not a @registry-lookup
/**
 * The server's price of each paid part of an agent-started Edit with AI run's
 * quote (decided 2026-12-12: "quote the ceiling, refuse the rest").
 *
 * The tab never states what a part costs: it says what the part needs (its
 * `price`), and this server prices it with the functions the part's routes
 * hold with. The figure is the most the part can cost, which is what its jobs
 * may hold: the run's claims (`run-claims.ts`) never let a part's holds add up
 * to more, and a job that does not fit is refused.
 *
 *  - `fixed`: `{ items: [{ creditId, count }] }`: each credit id at its charged
 *    price (`CreditsService.getModelCreditCost`, the price its route reserves),
 *    `count` times. A part priced per unit names its whole-run unit quote id
 *    (`<rate>:<units>u`), as the panel's price line asks for it.
 *  - `llm`: `{ model, effort? }`: one `llm-structured` call. Its input (for the
 *    creative pass, the video's words) does not exist when the run is quoted,
 *    so the part is quoted at a ceiling: the hold of a request of
 *    `LLM_CEILING_FIXED_TOKENS` plus `LLM_CEILING_TOKENS_PER_SECOND` for each
 *    second of the quoted video, priced as the route's own guard prices a body
 *    of that length (`llmPrecheckBaseCredits`, in credits as the hold is). Where
 *    model calls are not metered (the rollback), the call is held at its tier's
 *    price, and so is the part. The part's jobs may hold only that model's
 *    charge id.
 *
 * A part that cannot be priced (no price set, a model with no rate or one the
 * LLM catalog does not know, an effort off the catalog's list, a price of
 * nothing, no video length for a model call) is listed as `unpriced` with why;
 * an agent cannot start a run whose quote lists one. A priced part names only
 * what the server knows: its credit ids have a price, its model is the
 * catalog's id for it.
 */
import { z } from "zod"
import { LLM_REASONING_EFFORTS, getLlmModel, resolveLlmCreditId } from "@nodaro/shared/llm-models"
import { LLM_STRUCTURED_SYSTEM_MAX, LLM_TEXT_INPUT_MAX } from "@nodaro/shared/models"
import { llmMeteredPricing } from "../../../lib/config.js"
import { RUN_PART_PRICING, QUOTABLE_PART_CODES, type QuotablePart } from "./run-parts.js"
import { BROLL_MAX, PICTURE_SHOTS_MAX, type EditStep, type RunPlan } from "./run-plan.js"

/** Tokens a quoted model call is held for beyond the video's words: its instructions, its schema, the run's own framing. */
export const LLM_CEILING_FIXED_TOKENS = 12_000
/** Tokens each second of the video is held for: well above speech in any script (a non-Latin script counts a token a character). */
export const LLM_CEILING_TOKENS_PER_SECOND = 20

const CREDIT_ID = /^[a-z0-9][a-z0-9:._-]{0,119}$/
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/

/** What the tab says a part needs, for the server to price it. */
export const partPrice = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("fixed"),
      items: z.array(z.object({ creditId: z.string().regex(CREDIT_ID), count: z.number().int().min(1).max(100) }).strict()).min(1).max(8),
    })
    .strict(),
  z.object({ kind: z.literal("llm"), model: z.string().regex(MODEL_ID), effort: z.string().regex(/^[a-z]{1,16}$/).optional() }).strict(),
])
export type PartPrice = z.infer<typeof partPrice>

/** A quoted part as the tab sends it: its code and what it needs. Any figure the tab adds is not read. */
export const tabQuotePart = z
  .object({ part: z.enum(QUOTABLE_PART_CODES), price: partPrice })
  .strict()
  .refine((p) => p.price.kind === RUN_PART_PRICING[p.part], { message: "the part is priced another way", path: ["price", "kind"] })
export type TabQuotePart = z.infer<typeof tabQuotePart>

/** A part as the server priced it, kept on the quote. */
export interface PricedPart {
  part: QuotablePart
  /** The most it can cost: what its jobs may hold together. */
  credits: number
  /** It settles at what it uses (a model call), which may be below its ceiling. */
  estimate: boolean
  price: PartPrice
  /** The charge ids its jobs may be held under; absent: any (a part priced by its credit ids cannot settle above its hold). */
  chargeIds?: string[]
}

/** A part the server could not price, and why. */
export interface UnpricedPart {
  part: QuotablePart
  why: "price_not_configured" | "llm_model_unpriced" | "zero_price" | "video_length_unknown" | "price_unreadable"
}

export interface RunPricing {
  /** A credit id's charged price, what its route reserves; throws `PriceNotConfiguredError` when it has none. */
  creditPrice(creditId: string): Promise<number>
  /** One `llm-structured` call of `model`/`effort` on a body of `chars` characters: its hold in credits and its charge id, or its tier price where calls are not metered. */
  llmHold(model: string, effort: string | undefined, chars: number): Promise<{ credits: number; chargeId: string }>
}

const defaultPricing: RunPricing = {
  async creditPrice(creditId) {
    const { CreditsService } = await import("../../billing/credits.js")
    return CreditsService.getModelCreditCost(creditId)
  },
  async llmHold(model, effort, chars) {
    const body = { llmModel: model, ...(effort ? { reasoningEffort: effort } : {}) }
    if (!llmMeteredPricing()) {
      // Not metered here (the rollback): the call is held at its tier's price, as the route holds it.
      const chargeId = resolveLlmCreditId("llm-structured", body)
      return { credits: await defaultPricing.creditPrice(chargeId), chargeId }
    }
    const { llmPrecheckBaseCredits } = await import("../../../lib/llm-billing.js")
    const base = await llmPrecheckBaseCredits("llm-structured", body, chars)
    if (base === undefined) throw Object.assign(new Error("metered pricing turned off while the call was priced"), { name: "PriceNotConfiguredError" })
    const [{ getAppSettings }, { applyServiceMarkup }, { llmChargeId }] = await Promise.all([
      import("../../../lib/app-settings.js"),
      import("../../billing/service-margin.js"),
      import("../../billing/llm-metered.js"),
    ])
    const chargeId = llmChargeId("llm-structured", model)
    return { credits: applyServiceMarkup(Math.max(1, base), await getAppSettings(), chargeId), chargeId }
  },
}

/** The steps a quoted part needs in the plan, one of which must be there: a part of a step the plan does not take is never quoted. */
const PART_NEEDS: Readonly<Record<QuotablePart, readonly EditStep[] | "any">> = {
  // An agent's run always names its plan: the request is never read.
  read: [],
  choose: ["broll", "titles", "zoom"],
  listen: "any",
  pack: ["clips", "trailer", "chapters"],
  mistakes: ["mistakes"],
  music: ["music"],
  broll: ["broll"],
  picture: ["picture"],
  // The face tracking one job makes for any of them: quoted once, whichever of them the plan takes.
  faces: ["phone", "layout", "clips"],
  cameras: ["cameras"],
}

/** How many credit ids a part may name, and how many times each: bounded by the plan where the plan says. */
function itemBounds(part: QuotablePart, plan: RunPlan): { items: number; count: number; total?: number } {
  if (part === "broll") return { items: 1, count: plan.brollCount ?? BROLL_MAX, total: plan.brollCount ?? BROLL_MAX }
  // The changed shot: trimmed, then changed, once for each shot.
  if (part === "picture") return { items: 2, count: plan.pictureShots ?? PICTURE_SHOTS_MAX }
  // The music, and its one refit to the cut.
  if (part === "music") return { items: 1, count: 2 }
  return { items: 1, count: 1 }
}

/**
 * Why a quote's parts do not fit its plan, or null: a part listed twice, the
 * reading (an agent's run names its plan), a part of a step the plan does not
 * take, or more credit ids or times than the part's step can use. The tab
 * says what a part needs; this holds it to what the plan can need.
 */
export function planProblemOf(parts: readonly TabQuotePart[], plan: RunPlan): string | null {
  const seen = new Set<string>()
  for (const { part, price } of parts) {
    if (seen.has(part)) return `the part ${part} is listed twice`
    seen.add(part)
    const needs = PART_NEEDS[part]
    if (needs !== "any" && !needs.some((step) => plan.steps.includes(step))) return `the plan takes no step the part ${part} is for`
    if (price.kind !== "fixed") continue
    const bounds = itemBounds(part, plan)
    if (price.items.length > bounds.items) return `the part ${part} names more credit ids than it can use`
    if (price.items.some((item) => item.count > bounds.count)) return `the part ${part} is counted more times than the plan can use`
    if (bounds.total !== undefined && price.items.reduce((sum, item) => sum + item.count, 0) > bounds.total) return `the part ${part} is counted more times than the plan can use`
  }
  return null
}

/**
 * The most a `llm-structured` request can count as, in tokens: the largest
 * instructions, input and schema the route accepts, every character a token.
 * A call is never held for more, so no ceiling needs to be higher.
 */
export const LLM_ROUTE_MAX_TOKENS = LLM_STRUCTURED_SYSTEM_MAX + LLM_TEXT_INPUT_MAX + 64 * 1024

/** The characters a quoted model call is held for, for a video of `seconds` (3 a token, as the hold counts text), at most the route's largest request. */
export function llmCeilingChars(seconds: number): number {
  const tokens = LLM_CEILING_FIXED_TOKENS + Math.ceil(Math.max(0, seconds)) * LLM_CEILING_TOKENS_PER_SECOND
  return Math.min(tokens, LLM_ROUTE_MAX_TOKENS) * 3
}

/**
 * A model call's price as the catalog names it: the model's own catalog id (an alias the catalog reads is named by
 * it), and an effort of `LLM_REASONING_EFFORTS`. Null for a model the catalog does not know or an effort off the list.
 */
function catalogCall(price: Extract<PartPrice, { kind: "llm" }>): Extract<PartPrice, { kind: "llm" }> | null {
  const model = getLlmModel(price.model)
  if (!model) return null
  if (price.effort !== undefined && !(LLM_REASONING_EFFORTS as readonly string[]).includes(price.effort)) return null
  return { kind: "llm", model: model.id, ...(price.effort !== undefined ? { effort: price.effort } : {}) }
}

function whyOf(err: unknown): UnpricedPart["why"] {
  const name = (err as { name?: unknown; code?: unknown } | null)?.name
  const code = (err as { code?: unknown } | null)?.code
  if (name === "PriceNotConfiguredError") return "price_not_configured"
  if (code === "llm_model_unpriced" || name === "LlmUnpricedModelError") return "llm_model_unpriced"
  return "price_unreadable"
}

/** Every part of a quote, priced on the server; the ones it could not price, apart. */
export async function priceQuoteParts(
  parts: readonly TabQuotePart[],
  videoSeconds: number | null,
  pricing: RunPricing = defaultPricing,
): Promise<{ parts: PricedPart[]; unpriced: UnpricedPart[] }> {
  const priced: PricedPart[] = []
  const unpriced: UnpricedPart[] = []
  for (const { part, price } of parts) {
    try {
      if (price.kind === "llm") {
        // Only a model of the catalog, and an effort of its list: an id the catalog does not know is never priced at a
        // tier's fallback, and what a priced part names is the catalog's own id, never the tab's words.
        const known = catalogCall(price)
        if (known === null) {
          unpriced.push({ part, why: "llm_model_unpriced" })
          continue
        }
        if (videoSeconds === null) {
          unpriced.push({ part, why: "video_length_unknown" })
          continue
        }
        const hold = await pricing.llmHold(known.model, known.effort, llmCeilingChars(videoSeconds))
        if (!(hold.credits > 0)) {
          unpriced.push({ part, why: "zero_price" })
          continue
        }
        priced.push({ part, credits: Math.ceil(hold.credits), estimate: true, price: known, chargeIds: [hold.chargeId] })
        continue
      }
      // A credit id is priced only when it has a price (`getModelCreditBaseCost` throws for any other: no default), so a
      // priced part names only ids the server prices.
      let credits = 0
      for (const item of price.items) credits += (await pricing.creditPrice(item.creditId)) * item.count
      if (!(credits > 0) || !Number.isFinite(credits)) {
        unpriced.push({ part, why: "zero_price" })
        continue
      }
      priced.push({ part, credits: Math.ceil(credits), estimate: false, price })
    } catch (err) {
      unpriced.push({ part, why: whyOf(err) })
    }
  }
  return { parts: priced, unpriced }
}
