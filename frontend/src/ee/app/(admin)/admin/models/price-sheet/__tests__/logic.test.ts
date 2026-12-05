import { describe, expect, it } from "vitest"
import type { PriceChange, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { keptWords } from "../copy"
import { categoryOf, filterRows, isPriceChange, isSystemChange, markOf, markedPrice, parsePrice, undoStateOf, whenWords } from "../logic"

const row = (over: Partial<PriceSheetRow>): PriceSheetRow => ({
  id: "x",
  category: null,
  isEnabled: true,
  baseCredits: 100,
  chargedCredits: 100,
  routed: false,
  routeBaseCredits: null,
  seededBaseCredits: null,
  adminLocked: false,
  floorCredits: null,
  yields: {},
  ...over,
})

const change = (over: Partial<PriceChange>): PriceChange => ({
  id: "c-1",
  model_identifier: "x",
  change_kind: "updated",
  old_credit_cost: 100,
  new_credit_cost: 120,
  old_is_enabled: true,
  new_is_enabled: true,
  old_tier_restriction: null,
  new_tier_restriction: null,
  old_admin_locked: false,
  new_admin_locked: true,
  category: "video",
  source: "admin",
  changed_by: "u-1",
  reason: null,
  reverts: null,
  changed_at: "2026-12-03T14:40:00.000Z",
  ...over,
})

describe("the rows a filter shows", () => {
  const rows = [
    row({ id: "kling-4:1080p", category: "video" }),
    row({ id: "nano-banana-pro:2k", category: "image" }),
    row({ id: "veo-3-fast", category: null }),
    row({ id: "suno-v5", category: "audio" }),
  ]

  it("a row with no category is read from its id, as the Models table reads it", () => {
    expect(categoryOf(row({ id: "veo-3-fast", category: null }))).toBe("video")
    expect(categoryOf(row({ id: "veo-3-fast", category: "  " }))).toBe("video")
    expect(categoryOf(row({ id: "veo-3-fast", category: "image" }))).toBe("image")
  })

  it("filters by type and by a part of the id, any case, in the sheet's order", () => {
    expect(filterRows(rows, "all", "").map((r) => r.id)).toEqual(["kling-4:1080p", "nano-banana-pro:2k", "veo-3-fast", "suno-v5"])
    expect(filterRows(rows, "video", "").map((r) => r.id)).toEqual(["kling-4:1080p", "veo-3-fast"])
    expect(filterRows(rows, "image", "").map((r) => r.id)).toEqual(["nano-banana-pro:2k"])
    expect(filterRows(rows, "all", " NANO ").map((r) => r.id)).toEqual(["nano-banana-pro:2k"])
    expect(filterRows(rows, "image", "kling")).toEqual([])
  })
})

describe("a typed price", () => {
  it("is a whole number of credits, 0 or more", () => {
    expect(parsePrice("620")).toBe(620)
    expect(parsePrice(" 0 ")).toBe(0)
  })

  it("anything else is no price, never 0", () => {
    for (const text of ["", " ", "-5", "12.5", "1e3", "abc", "99999999999999999999"]) expect(parsePrice(text)).toBeNull()
  })
})

describe("the mark beside a price", () => {
  it("below the floor, by how many credits", () => {
    expect(markOf(500, 700)).toEqual({ level: "below", gap: 200 })
  })

  it("at the floor or over it is not below", () => {
    expect(markOf(700, 700)).toEqual({ level: "above", gap: 0 })
    expect(markOf(900, 700)).toEqual({ level: "above", gap: 200 })
  })

  it("no floor, or no price, is no mark: a missing floor is never read as 0", () => {
    expect(markOf(500, null)).toEqual({ level: "none" })
    expect(markOf(null, 700)).toEqual({ level: "none" })
    expect(markOf(0, null)).toEqual({ level: "none" })
  })
})

describe("a recorded change", () => {
  it("the price's history shows a change of the price or of its lock, not a switch or a plan limit alone", () => {
    expect(isPriceChange(change({}))).toBe(true)
    expect(isPriceChange(change({ old_credit_cost: 100, new_credit_cost: 100, old_admin_locked: true, new_admin_locked: false, source: "unlock" }))).toBe(true)
    expect(isPriceChange(change({ new_credit_cost: 100, new_admin_locked: false, old_is_enabled: true, new_is_enabled: false }))).toBe(false)
    expect(isPriceChange(change({ change_kind: "created", old_credit_cost: null, new_credit_cost: 50, old_admin_locked: null, new_admin_locked: false }))).toBe(true)
  })

  it("offers an undo while the price is still the one the change set; says when it is back already, or changed again since", () => {
    const moved = change({ old_credit_cost: 980, new_credit_cost: 620 })
    expect(undoStateOf(moved, { baseCredits: 620, adminLocked: true })).toBe("undo")
    expect(undoStateOf(moved, { baseCredits: 980, adminLocked: true })).toBe("at-price")
    expect(undoStateOf(moved, { baseCredits: 700, adminLocked: true })).toBe("changed-since")
  })

  it("a change that cleared a lock is undone by locking again, while the row is still unlocked", () => {
    const unlock = change({ old_credit_cost: 620, new_credit_cost: 620, old_admin_locked: true, new_admin_locked: false, source: "unlock" })
    expect(undoStateOf(unlock, { baseCredits: 620, adminLocked: false })).toBe("undo")
    expect(undoStateOf(unlock, { baseCredits: 620, adminLocked: true })).toBe("none")
  })

  it("a change that only locked the row, or that created it, offers no undo", () => {
    expect(undoStateOf(change({ old_credit_cost: 620, new_credit_cost: 620, old_admin_locked: false, new_admin_locked: true }), { baseCredits: 620, adminLocked: true })).toBe("none")
    const created = change({ change_kind: "created", old_credit_cost: null, new_credit_cost: 50 })
    expect(undoStateOf(created, { baseCredits: 50, adminLocked: false })).toBe("none")
  })

  it("the mark weighs a routed row at the route's price, any other at the price typed", () => {
    expect(markedPrice({ routed: true, routeBaseCredits: 900 }, 500)).toBe(900)
    expect(markedPrice({ routed: true, routeBaseCredits: null }, 500)).toBeNull()
    expect(markedPrice({ routed: false, routeBaseCredits: null }, 500)).toBe(500)
  })

  it("is the system's when a release seeded it or nobody named made it", () => {
    expect(isSystemChange(change({ source: "seed" }))).toBe(true)
    expect(isSystemChange(change({ source: "system" }))).toBe(true)
    for (const source of ["admin", "revert", "unlock"] as const) expect(isSystemChange(change({ source }))).toBe(false)
  })
})

describe("what an undo left", () => {
  it("names one part, or joins the last of several with 'and' (in Hebrew, each with its own מ)", () => {
    expect(keptWords(["credit_cost"])).toEqual({
      he: "השינוי הוחזר, חוץ מהמחיר: הוא שונה שוב אחרי השינוי הזה, ולכן לא הוחזר.",
      en: "The change was undone, but for the price: changed again since that change, it stays as now.",
    })
    expect(keptWords(["credit_cost", "tier_restriction"])).toEqual({
      he: "השינוי הוחזר, חוץ מהמחיר ומההגבלה למנוי: הם שונו שוב אחרי השינוי הזה, ולכן לא הוחזרו.",
      en: "The change was undone, but for the price and the plan limit: changed again since that change, they stay as now.",
    })
    expect(keptWords(["credit_cost", "is_enabled", "tier_restriction"]).he).toBe(
      "השינוי הוחזר, חוץ מהמחיר, מההפעלה של המודל ומההגבלה למנוי: הם שונו שוב אחרי השינוי הזה, ולכן לא הוחזרו.",
    )
  })
})

describe("when a change was made", () => {
  it("is told in Israel time, as day.month.year, hours:minutes", () => {
    expect(whenWords("2026-12-03T14:40:00.000Z")).toBe("3.12.2026, 16:40")
    expect(whenWords("2026-07-01T21:05:00.000Z")).toBe("2.7.2026, 00:05")
  })
})
