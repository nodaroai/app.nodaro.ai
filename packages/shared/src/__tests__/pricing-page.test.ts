import { describe, expect, it } from "vitest"
import { PRICING_PAGE_LOCALES, pricingPageCharacterThousands, pricingPageCustomCredits, pricingPageResults, type PricingPageCustomAmount } from "../pricing-page.js"

const PACK_RATE: PricingPageCustomAmount = {
  min: 5,
  max: 1000,
  points: [
    { price: 10, credits: 3300 },
    { price: 25, credits: 8500 },
    { price: 50, credits: 17500 },
    { price: 100, credits: 36000 },
  ],
}

describe("pricingPageResults: how many of a price some credits make", () => {
  it("divides and rounds down, so a count never overstates", () => {
    expect(pricingPageResults(23000, 869)).toBe(26)
    expect(pricingPageResults(11000, 22)).toBe(500)
    expect(pricingPageResults(4500, 4501)).toBe(0)
  })

  it("is 0 for a price that is not a positive number, and for no credits", () => {
    expect(pricingPageResults(1000, 0)).toBe(0)
    expect(pricingPageResults(1000, -5)).toBe(0)
    expect(pricingPageResults(1000, Number.NaN)).toBe(0)
    expect(pricingPageResults(0, 10)).toBe(0)
  })
})

describe("pricingPageCustomCredits: a custom amount at the packs' rate", () => {
  it("is each pack's own grant at a pack's amount", () => {
    for (const point of PACK_RATE.points) expect(pricingPageCustomCredits(PACK_RATE, point.price)).toBe(point.credits)
  })

  it("runs a straight line between two packs, rounded to the nearest credit", () => {
    // 3300 + (15 / 15) * 5200 at $25; halfway between $10 and $25 is $17.5, so $17 is 7/15 of the way.
    expect(pricingPageCustomCredits(PACK_RATE, 17)).toBe(Math.round(3300 + (7 / 15) * 5200))
    expect(pricingPageCustomCredits(PACK_RATE, 75)).toBe(26750)
  })

  it("takes the first pack's rate below it and the last pack's rate above it", () => {
    expect(pricingPageCustomCredits(PACK_RATE, 5)).toBe(1650)
    expect(pricingPageCustomCredits(PACK_RATE, 1000)).toBe(360000)
  })

  it("answers nothing outside the range or for an amount that is not whole", () => {
    expect(pricingPageCustomCredits(PACK_RATE, 4)).toBeNull()
    expect(pricingPageCustomCredits(PACK_RATE, 1001)).toBeNull()
    expect(pricingPageCustomCredits(PACK_RATE, 12.5)).toBeNull()
    expect(pricingPageCustomCredits({ ...PACK_RATE, points: [] }, 20)).toBeNull()
  })

  it("does not depend on the order the points come in", () => {
    const reversed = { ...PACK_RATE, points: [...PACK_RATE.points].reverse() }
    expect(pricingPageCustomCredits(reversed, 40)).toBe(pricingPageCustomCredits(PACK_RATE, 40))
  })
})

describe("the page's languages", () => {
  it("are the seven every Nodaro product offers", () => {
    expect([...PRICING_PAGE_LOCALES].sort()).toEqual(["de", "en", "es", "he", "ja", "ko", "pt-BR"])
  })
})

describe("pricingPageCharacterThousands: voice by length, in thousands of characters", () => {
  it("turns a count of a characters rate into whole thousands, rounded down", () => {
    expect(pricingPageCharacterThousands(1234, { kind: "characters", per: 100 })).toBe(123)
    expect(pricingPageCharacterThousands(9, { kind: "characters", per: 100 })).toBe(0)
    expect(pricingPageCharacterThousands(57, { kind: "characters", per: 1000 })).toBe(57)
  })

  it("leaves a count of any other unit as it is", () => {
    expect(pricingPageCharacterThousands(40, { kind: "result" })).toBe(40)
    expect(pricingPageCharacterThousands(40, { kind: "seconds", per: 10 })).toBe(40)
  })
})
