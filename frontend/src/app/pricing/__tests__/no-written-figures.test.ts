// @vitest-environment node
// @test-watches frontend/src/app/pricing/*.ts frontend/src/app/pricing/*.tsx
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The pricing page writes no plan, price, credit count or pack of its own:
 * every figure is the platform's (`pricing-figures.ts`). The app's tables of
 * plans and packs (`lib/pricing-data.ts`) still serve other screens; this page
 * reads none of their figures.
 */

const DIR = join(__dirname, "..")
const SOURCES = readdirSync(DIR).filter((name) => /\.tsx?$/.test(name))
const WRITTEN = ["PRICING_TIERS", "TOPUP_PACKAGES", "LOAD_RATE_ANCHORS", "creditsForLoadUsd", "MIN_LOAD_USD", "MAX_LOAD_USD", "FREE_TIER_CREDITS", "getTierPrice", "getAnnualSavingsDollars"]

describe("the pricing page's figures", () => {
  it("has its sources to check", () => {
    expect(SOURCES).toEqual(expect.arrayContaining(["page.tsx", "plan-cards.tsx", "topup-section.tsx", "free-tier-strip.tsx", "pricing-figures.ts"]))
  })

  it.each(SOURCES)("%s reads no plan, price, credit or pack written in the app", (name) => {
    const source = readFileSync(join(DIR, name), "utf8")
    expect(WRITTEN.filter((figure) => new RegExp(`\\b${figure}\\b`).test(source))).toEqual([])
  })
})
