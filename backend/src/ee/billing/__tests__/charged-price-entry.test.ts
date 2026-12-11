// @test-units-by-name names no node type: it prices the ids it names from rows it builds itself
/**
 * The admin price screens in charged prices (charged-price-entry.ts), where a
 * deployment hides its provider details:
 *  - a charged price typed is stored as the lowest price whose charge, by the
 *    price table's own rule, is exactly that price;
 *  - a price no stored price is charged exactly is refused, with the nearest
 *    prices that can be charged below and above it;
 *  - a price whose charge does not come from its own row (one priced from
 *    other rows, a retired model's id, a model on the alternate route) is set
 *    by the platform: never typed, only sent back as it is charged now.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  rows: new Map<string, number>(),
  error: null as { message: string } | null,
  reads: 0,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "model_pricing") throw new Error(`unexpected table ${table}`)
      let id = ""
      const chain = {
        select: () => chain,
        eq: (_column: string, value: string) => {
          id = value
          return chain
        },
        maybeSingle: async () => {
          db.reads++
          if (db.error) return { data: null, error: db.error }
          return { data: db.rows.has(id) ? { credit_cost: db.rows.get(id) } : null, error: null }
        },
      }
      return chain
    },
  },
}))

import { chargedPriceTableFrom, type ChargedPriceTable } from "../credits.js"
import { MAX_CREDIT_COST } from "../model-pricing-save.js"
import {
  PRICE_SET_BY_PLATFORM,
  chargedPricingOf,
  chargedSaveOf,
  platformPriceBody,
  storedPriceFor,
  unreachablePriceBody,
  unreachablePriceMessage,
} from "../charged-price-entry.js"

/** A model priced by its own row, as most are. */
const PLAIN = "made-up-model"
/** A retired model's id (RETIRED_VIDEO_PROVIDERS): priced as the model it runs as, never by its own row. */
const RETIRED = "seedance:5s:720p"
/** Priced from the Pitch & Tempo rate row, never by a row of its own. */
const FROM_RATE_ROW = "pitch-tempo:3m"
/** The rate row itself: priced by its own row. */
const RATE_ROW = "pitch-tempo"

const pricingAt = (settings: Parameters<typeof chargedPriceTableFrom>[1]) => chargedPricingOf(chargedPriceTableFrom(new Map(), settings))
const TEN_PERCENT = { cost_markup_percent: 10 }

beforeEach(() => {
  db.rows = new Map()
  db.error = null
  db.reads = 0
})

describe("which prices are typed on the admin screens", () => {
  it("a price priced by its own row is typed; the rate row of a priced-from-rates id is too", () => {
    const pricing = pricingAt(TEN_PERCENT)
    expect(pricing.editable(PLAIN)).toBe(true)
    expect(pricing.editable(RATE_ROW)).toBe(true)
  })

  it("a price the platform sets is not: priced from other rows, or a retired model's id", () => {
    const pricing = pricingAt(TEN_PERCENT)
    expect(pricing.editable(FROM_RATE_ROW)).toBe(false)
    expect(pricing.editable(RETIRED)).toBe(false)
  })

  it("a model on the alternate route is not, whatever its row says", () => {
    const base = chargedPriceTableFrom(new Map(), TEN_PERCENT)
    const table: ChargedPriceTable = { ...base, routes: (id: string) => id === PLAIN, unrouted: base }
    expect(chargedPricingOf(table).editable(PLAIN)).toBe(false)
    expect(chargedPricingOf(table).editable("another-made-up-model")).toBe(true)
  })
})

describe("a charged price typed", () => {
  it("is stored as the price whose charge is exactly it, by the table's own rule", () => {
    const table = chargedPriceTableFrom(new Map(), TEN_PERCENT)
    const pricing = chargedPricingOf(table)
    expect(pricing.entryFor(PLAIN, 11)).toEqual({ kind: "base", base: 10 })
    expect(pricing.entryFor(PLAIN, 0)).toEqual({ kind: "base", base: 0 })
    // The stored price found charges exactly what was typed, by the table every run is charged by.
    for (const wanted of [44, 110, 1100, 12_345]) {
      const entry = pricing.entryFor(PLAIN, wanted)
      if (entry.kind === "base") expect(table.charge(PLAIN, entry.base)).toBe(wanted)
    }
  })

  it("is refused when no stored price is charged exactly it, with the nearest prices that can be", () => {
    const pricing = pricingAt(TEN_PERCENT)
    // 10 is charged 11 and 11 is charged 13: nothing is charged 12.
    expect(pricing.entryFor(PLAIN, 12)).toEqual({ kind: "unreachable", below: 11, above: 13 })
    // 0 is charged 0 and 1 is charged 2.
    expect(pricing.entryFor(PLAIN, 1)).toEqual({ kind: "unreachable", below: 0, above: 2 })
  })

  it("every price is either stored exactly or refused between two prices that can be charged", () => {
    const pricing = pricingAt(TEN_PERCENT)
    for (let wanted = 0; wanted <= 300; wanted++) {
      const entry = pricing.entryFor(PLAIN, wanted)
      if (entry.kind === "base") {
        expect(pricing.charged(PLAIN, entry.base)).toBe(wanted)
        // The lowest such price: one below it is charged less.
        if (entry.base > 0) expect(pricing.charged(PLAIN, entry.base - 1)).toBeLessThan(wanted)
        continue
      }
      expect(entry.kind).toBe("unreachable")
      if (entry.kind !== "unreachable") continue
      expect(entry.below).not.toBeNull()
      expect(entry.above).not.toBeNull()
      expect(entry.below!).toBeLessThan(wanted)
      expect(entry.above!).toBeGreaterThan(wanted)
      expect(pricing.entryFor(PLAIN, entry.below!).kind).toBe("base")
      expect(pricing.entryFor(PLAIN, entry.above!).kind).toBe("base")
    }
  })

  it("with no markup, every price typed is the price stored", () => {
    const pricing = pricingAt({ cost_markup_percent: 0 })
    for (const wanted of [0, 1, 7, 999, MAX_CREDIT_COST]) expect(pricing.entryFor(PLAIN, wanted)).toEqual({ kind: "base", base: wanted })
  })

  it("follows a model's own margin, as its charge does", () => {
    const pricing = pricingAt({ cost_markup_percent: 10, service_margin_percent: { [PLAIN]: 25 } })
    expect(pricing.charged(PLAIN, 100)).toBe(125)
    expect(pricing.entryFor(PLAIN, 125)).toEqual({ kind: "base", base: 100 })
  })

  it("never offers a price above what a price may be", () => {
    const entry = pricingAt(TEN_PERCENT).entryFor(PLAIN, MAX_CREDIT_COST)
    if (entry.kind === "unreachable") expect(entry.above === null || entry.above <= MAX_CREDIT_COST).toBe(true)
    else expect(entry.kind).toBe("base")
  })

  it("for a price the platform sets: left as it is when sent as charged now, refused otherwise", () => {
    const pricing = pricingAt(TEN_PERCENT)
    expect(pricing.entryFor(RETIRED, 110, 100)).toEqual({ kind: "unchanged" })
    expect(pricing.entryFor(RETIRED, 111, 100)).toEqual({ kind: "fixed" })
    expect(pricing.entryFor(RETIRED, 110)).toEqual({ kind: "fixed" })
    expect(pricing.entryFor(FROM_RATE_ROW, 110, 100)).toEqual({ kind: "unchanged" })
  })
})

describe("storedPriceFor / chargedSaveOf", () => {
  it("a price typed here is worked out without reading the row", async () => {
    const pricing = pricingAt(TEN_PERCENT)
    expect(await storedPriceFor(pricing, PLAIN, 11)).toEqual({ kind: "base", base: 10 })
    expect(db.reads).toBe(0)
  })

  it("a price the platform sets is read as stored now", async () => {
    const pricing = pricingAt(TEN_PERCENT)
    db.rows.set(RETIRED, 100)
    expect(await storedPriceFor(pricing, RETIRED, 110)).toEqual({ kind: "unchanged" })
    expect(await storedPriceFor(pricing, RETIRED, 200)).toEqual({ kind: "fixed" })
    expect(db.reads).toBe(2)
  })

  it("a row that cannot be read is said so, never guessed", async () => {
    db.error = { message: "connection reset" }
    expect(await storedPriceFor(pricingAt(TEN_PERCENT), RETIRED, 110)).toEqual({ kind: "unread", message: "connection reset" })
  })

  it("what a save stores or answers", async () => {
    const pricing = pricingAt(TEN_PERCENT)
    db.rows.set(RETIRED, 100)
    expect(await chargedSaveOf(pricing, PLAIN, 11)).toEqual({ kind: "store", base: 10 })
    expect(await chargedSaveOf(pricing, RETIRED, 110)).toEqual({ kind: "store", base: undefined })
    expect(await chargedSaveOf(pricing, RETIRED, 200)).toEqual({ kind: "refuse", body: platformPriceBody() })
    expect(await chargedSaveOf(pricing, PLAIN, 12)).toEqual({ kind: "refuse", body: unreachablePriceBody(12, { below: 11, above: 13 }) })
  })
})

describe("what a refusal says", () => {
  it("names the nearest prices, and carries them as fields", () => {
    expect(unreachablePriceBody(12, { below: 11, above: 13 })).toEqual({
      error: {
        code: "validation_error",
        message: "A price of exactly 12 credits cannot be charged here. The nearest prices are 11 and 13 credits.",
        nearest: { below: 11, above: 13 },
      },
    })
  })

  it("one side only, one credit, and large numbers", () => {
    expect(unreachablePriceMessage(1, { below: null, above: 2 })).toBe("A price of exactly 1 credit cannot be charged here. The nearest price is 2 credits.")
    expect(unreachablePriceMessage(5, { below: 1, above: null })).toBe("A price of exactly 5 credits cannot be charged here. The nearest price is 1 credit.")
    expect(unreachablePriceMessage(12_346, { below: 12_345, above: 12_347 })).toBe(
      "A price of exactly 12,346 credits cannot be charged here. The nearest prices are 12,345 and 12,347 credits.",
    )
    expect(unreachablePriceMessage(5, { below: null, above: null })).toBe("A price of exactly 5 credits cannot be charged here.")
  })

  it("a price the platform sets: a neutral sentence that says nothing of how it is set", () => {
    expect(platformPriceBody()).toEqual({ error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } })
    expect(PRICE_SET_BY_PLATFORM).not.toMatch(/rout|provider|markup|margin|base/i)
  })
})
