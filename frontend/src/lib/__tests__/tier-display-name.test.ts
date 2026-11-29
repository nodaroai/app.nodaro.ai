import { describe, it, expect } from "vitest"
import type { LocaleId } from "@nodaro/shared/i18n"
import { tierDisplayName } from "../tier-display-name"
import { PRICING_TIERS } from "../pricing-data"
import { translate, type TFunction } from "@/lib/i18n"

const tIn = (locale: LocaleId): TFunction => (key, vars) => translate(locale, key, vars)

// The pay-as-you-go plan is a PHRASE in the product's own words, not a plan name
// like "Pro" — it must read in the user's language wherever the plan is named
// (the billing page's plan card, the sidebar badge, the pricing page's
// "you're on" line). The other plan names stay as the pricing data spells them.
describe("tierDisplayName", () => {
  it("writes the pay-as-you-go plan in the user's language", () => {
    expect(tierDisplayName("payg", tIn("he"))).toBe(translate("he", "pricing.tier.payg"))
    expect(tierDisplayName("payg", tIn("he"))).not.toBe("Pay as you go")
  })
  it("keeps the English name in English, spelled as the pricing data spells it", () => {
    const payg = PRICING_TIERS.find((tier) => tier.id === "payg")
    expect(tierDisplayName("payg", tIn("en"))).toBe(payg?.name)
  })
  it("leaves the plan names that are names exactly as they are", () => {
    for (const tier of PRICING_TIERS.filter((t) => t.id !== "payg")) {
      expect(tierDisplayName(tier.id, tIn("he"))).toBe(tier.name)
    }
  })
  it("returns undefined for a plan it does not know, so the caller can fall back", () => {
    expect(tierDisplayName("no-such-plan", tIn("he"))).toBeUndefined()
  })
})
