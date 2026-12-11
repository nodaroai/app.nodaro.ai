/**
 * The price sheet in charged prices (a deployment that hides its provider
 * details), pure: which form a sheet and a row are in, the price a row is
 * typed and recorded in, what "Undo" does there, the plan counts at a charged
 * price typed, and the nearest prices a refused save names. Every figure here
 * is made up.
 */
import { describe, expect, expectTypeOf, it } from "vitest"
import type { usePriceSheet } from "@/ee/hooks/queries/use-admin-price-sheet"
import {
  isChargedRow,
  nearestPricesOf,
  type ChargedPriceSheet,
  type ChargedSheetRow,
  type PriceChange,
  type PriceSheet,
  type PriceSheetRow,
  type ServedPriceSheet,
} from "@/ee/lib/price-sheet-types"
import { filterRows, plansShown, sameReadingIds, savedPriceOf, undoStateOf } from "../logic"

const stored = (over: Partial<PriceSheetRow> & { id: string }): PriceSheetRow => ({
  category: "video",
  what: null,
  isEnabled: true,
  baseCredits: 620,
  chargedCredits: 682,
  routed: false,
  routeBaseCredits: null,
  seededBaseCredits: null,
  adminLocked: false,
  floorCredits: null,
  yields: {},
  ...over,
})

const charged = (over: Partial<ChargedSheetRow> & { id: string }): ChargedSheetRow => ({
  category: "video",
  what: null,
  isEnabled: true,
  chargedCredits: 682,
  seededChargedCredits: null,
  adminLocked: false,
  priceEditable: true,
  yields: {},
  ...over,
})

const change = (over: Partial<PriceChange>): PriceChange => ({
  id: "c1",
  model_identifier: "vid-one:1080p:10s",
  change_kind: "updated",
  old_credit_cost: 650,
  new_credit_cost: 682,
  old_is_enabled: true,
  new_is_enabled: true,
  old_tier_restriction: null,
  new_tier_restriction: null,
  old_admin_locked: false,
  new_admin_locked: true,
  category: "video",
  source: "admin",
  changed_by: null,
  reason: null,
  reverts: null,
  changed_at: "2026-11-01T10:00:00.000Z",
  charged_at_current_rule: true,
  ...over,
})

/**
 * The price each row is typed at, by the form the sheet's own answer names: a
 * charged price where it is typed here, else the stored price. Each side reads
 * a member only its own form has, so this compiles only while `prices` tells
 * the two forms apart.
 */
const typedPrices = (sheet: ServedPriceSheet): ReadonlyArray<number | null> =>
  sheet.prices === "charged" ? sheet.rows.map((r) => (r.priceEditable ? r.chargedCredits : null)) : sheet.rows.map((r) => r.baseCredits)

describe("the form of a sheet and of a row", () => {
  const plans = [{ id: "basic", name: "Basic", monthlyCredits: 4500 }]

  it("the sheet the screen reads is either form a server answers", () => {
    expectTypeOf<NonNullable<ReturnType<typeof usePriceSheet>["data"]>>().toEqualTypeOf<ServedPriceSheet>()
  })

  it("is read from the answer itself: `prices: \"charged\"` is the sheet in charged prices", () => {
    const inCharged: ChargedPriceSheet = { prices: "charged", plans, plansFrom: "on-sale", rows: [charged({ id: "a" }), charged({ id: "b", priceEditable: false })] }
    const inStored: PriceSheet = { plans, plansFrom: "on-sale", rows: [stored({ id: "a" })] }
    expect(typedPrices(inCharged)).toEqual([682, null])
    expect(typedPrices(inStored)).toEqual([620])
  })

  it("a row with no stored price is a row of the sheet in charged prices", () => {
    expect(isChargedRow(charged({ id: "a" }))).toBe(true)
    expect(isChargedRow(stored({ id: "a" }))).toBe(false)
  })

  it("rows of either form are filtered and named alike", () => {
    const rows = [charged({ id: "vid-one:1080p:10s" }), charged({ id: "pic-one:2K", category: "image" })]
    expect(filterRows(rows, "image", "").map((r) => r.id)).toEqual(["pic-one:2K"])
    expect(filterRows(rows, "all", "vid").map((r) => r.id)).toEqual(["vid-one:1080p:10s"])
    expect(sameReadingIds(rows).size).toBe(0)
  })
})

describe("the price a row is typed and recorded in", () => {
  it("is its stored price in the sheet in stored prices, and what a run is charged in the sheet in charged prices", () => {
    expect(savedPriceOf(stored({ id: "a", baseCredits: 620, chargedCredits: 682 }))).toBe(620)
    expect(savedPriceOf(charged({ id: "a", chargedCredits: 682 }))).toBe(682)
    expect(savedPriceOf(charged({ id: "a", chargedCredits: null }))).toBeNull()
  })
})

describe("Undo, in charged prices", () => {
  it("weighs the price before the change against what the row charges now", () => {
    const moved = change({ old_credit_cost: 650, new_credit_cost: 682 })
    expect(undoStateOf(moved, charged({ id: "a", chargedCredits: 682, adminLocked: true }))).toBe("undo")
    expect(undoStateOf(moved, charged({ id: "a", chargedCredits: 650, adminLocked: true }))).toBe("at-price")
  })

  it("offers nothing where the row cannot be priced now", () => {
    expect(undoStateOf(change({}), charged({ id: "a", chargedCredits: null }))).toBe("none")
  })

  it("a change with no prices (a price the platform sets) moves no price: only its lock can be undone", () => {
    const unlocked = change({ old_credit_cost: null, new_credit_cost: null, old_admin_locked: true, new_admin_locked: false, source: "unlock" })
    expect(undoStateOf(unlocked, charged({ id: "a", adminLocked: false }))).toBe("relock")
  })

  it("is unchanged in the sheet in stored prices", () => {
    const moved = change({ old_credit_cost: 980, new_credit_cost: 620 })
    expect(undoStateOf(moved, { baseCredits: 620, adminLocked: true })).toBe("undo")
    expect(undoStateOf(moved, { baseCredits: 980, adminLocked: true })).toBe("at-price")
  })
})

describe("the plan counts at a charged price typed", () => {
  const saved = { chargedCredits: 682, yields: { basic: 6 } }
  const answer = (chargedCredits: number, basic: number | null) => ({ chargedCredits, yields: { basic } })

  it("are the server's count for the price in the box once it is the one answered", () => {
    expect(plansShown({ saved, savedBase: 682, typed: 900, answer: answer(900, 5), failed: false })).toEqual({ figures: answer(900, 5), differs: true, waiting: false })
  })

  it("wait while the answer is for another price, and the saved price's are the sheet's own", () => {
    expect(plansShown({ saved, savedBase: 682, typed: 901, answer: answer(900, 5), failed: false })).toEqual({ figures: answer(900, 5), differs: true, waiting: true })
    expect(plansShown({ saved, savedBase: 682, typed: 682, answer: answer(900, 5), failed: false })).toEqual({ figures: saved, differs: false, waiting: false })
  })

  it("show no count at a price that cannot be charged exactly", () => {
    expect(plansShown({ saved, savedBase: 682, typed: 700, answer: answer(700, null), failed: false }).figures.yields).toEqual({ basic: null })
  })
})

describe("the nearest prices a refused save names", () => {
  it("reads both sides, and a side with none as null", () => {
    expect(nearestPricesOf({ error: { code: "validation_error", message: "m", nearest: { below: 11, above: 13 } } })).toEqual({ below: 11, above: 13 })
    expect(nearestPricesOf({ error: { nearest: { below: null, above: 2 } } })).toEqual({ below: null, above: 2 })
    expect(nearestPricesOf({ error: { nearest: { below: 4 } } })).toEqual({ below: 4, above: null })
  })

  it("reads nothing where the refusal names none, and no side that is not a whole number of credits", () => {
    expect(nearestPricesOf({ error: { code: "validation_error", message: "This price is set by the platform and cannot be changed here." } })).toBeNull()
    expect(nearestPricesOf(null)).toBeNull()
    expect(nearestPricesOf("text")).toBeNull()
    expect(nearestPricesOf({ error: { nearest: [1, 2] } })).toBeNull()
    expect(nearestPricesOf({ error: { nearest: { below: 1.5, above: "13" } } })).toEqual({ below: null, above: null })
    expect(nearestPricesOf({ error: { nearest: { below: -1, above: Number.NaN } } })).toEqual({ below: null, above: null })
  })
})
