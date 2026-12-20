import type { MessageKey, TFunction } from "@/lib/i18n"
import { PRICING_TIERS } from "@/lib/pricing-data"

/**
 * Plan names that are a PHRASE in the product's own words rather than a name
 * ("Pay as you go", unlike "Pro"): they read in the user's language. Each key
 * holds the same English as the plan's `name` in the pricing data
 * (tier-display-name.test.ts holds it), so an English interface is unchanged.
 */
const PHRASE_TIER_NAMES: Readonly<Record<string, MessageKey>> = {
  payg: "pricing.tier.payg",
}

/**
 * A plan's name for display, or undefined for a plan the pricing data does not
 * list (the caller falls back to the raw id).
 */
export function tierDisplayName(tierId: string, t: TFunction): string | undefined {
  const key = PHRASE_TIER_NAMES[tierId]
  if (key) return t(key)
  // Starter is in the plans the platform answers, not in the pricing data's fallback list.
  if (tierId === "starter") return "Starter"
  return PRICING_TIERS.find((tier) => tier.id === tierId)?.name
}
