/**
 * The comparison of the pricing page, from what an admin wrote (content.ts):
 * shown only where it reads whole. A row with no maker, plan, price or count is
 * left out; with no row in the band, no unit among the cards' models, or no
 * plan here to compare, there is no comparison at all. Nothing is refused.
 */
import type { PricingPageComparison, PricingPagePlan } from "@nodaro/shared/pricing-page"
import type { PricingPageContent } from "./content.js"
import { typedPrice } from "./plans.js"

/** A count as typed: a whole number above 0 ("1,200"), or null. */
function typedCount(text: string): number | null {
  const plain = text.trim().replace(/[,\s]/g, "")
  return /^[1-9]\d{0,8}$/.test(plain) ? Number(plain) : null
}

/** A real calendar day, as `YYYY-MM-DD`. */
function typedDay(text: string): string | null {
  const day = text.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const at = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day ? null : day
}

function typedHttps(text: string): string | null {
  try {
    const url = new URL(text.trim())
    return url.protocol === "https:" ? url.href : null
  } catch {
    return null
  }
}

export function comparisonOf(
  content: Pick<PricingPageContent, "comparison">,
  plans: readonly Pick<PricingPagePlan, "id" | "monthly">[],
  cardPriceIds: ReadonlySet<string>,
): PricingPageComparison | null {
  const typed = content.comparison
  if (!typed) return null
  const ours = typed.ours.trim()
  const checkedAt = typedDay(typed.checkedAt)
  const plan = plans.find((each) => each.id === typed.planId)
  if (!ours || !checkedAt || !plan?.monthly || !cardPriceIds.has(typed.priceId)) return null
  const rivals = typed.rivals.flatMap((row) => {
    const maker = row.maker.trim()
    const name = row.plan.trim()
    const price = typedPrice(row.price)
    const results = typedCount(row.results)
    if (!maker || !name || price === null || results === null) return []
    const logoUrl = typedHttps(row.logoUrl ?? "")
    return [{ maker, plan: name, price, results, band: row.band, ...(logoUrl ? { logoUrl } : {}) }]
  })
  if (!rivals.some((row) => row.band)) return null
  const lacking = typed.lacking.flatMap((row) => {
    const maker = row.maker.trim()
    const name = row.plan.trim()
    return maker && name && plans.some((each) => each.id === row.planId) ? [{ planId: row.planId, maker, plan: name }] : []
  })
  return { ours, priceId: typed.priceId, planId: typed.planId, checkedAt, rivals, lacking, methodUrl: typedHttps(typed.methodUrl) }
}
