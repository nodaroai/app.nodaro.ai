import { describe, expect, it } from "vitest"
import type { PriceChange, PriceSheet, PriceSheetBeside, PriceSheetOpen, PriceSheetRow, PriceSheetWhat } from "@/ee/lib/price-sheet-types"
import { BARE_VIEW, cellOf, markChipOf, markTone, nameOf, openShown, openViewOf, paysOf, servedBare, sheetViewOf, toneOf } from "../beside"
import { creditsFor, creditsOrNone, keptWords, planBefore, planCount, secondsWords, unitWords } from "../copy"
import {
  categoryOf,
  filterRows,
  isJustNow,
  isPriceChange,
  isSystemChange,
  markOf,
  markedPrice,
  planCountOf,
  plansShown,
  readPriceBox,
  readingOf,
  sameReadingIds,
  undoStateOf,
  unitOf,
  whenWords,
  whoNameOf,
} from "../logic"

const row = (over: Partial<PriceSheetRow>): PriceSheetRow => ({
  id: "x",
  category: null,
  what: null,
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

const what = (over: Partial<PriceSheetWhat>): PriceSheetWhat => ({
  modelId: "vid-one",
  modelName: "Vid One",
  kind: "video",
  seconds: null,
  resolution: null,
  quality: null,
  withReference: false,
  withAudio: false,
  unit: { kind: "result" },
  clean: true,
  ...over,
})

describe("how a price is named", () => {
  it("by its model and its request: the size without its p, and a video's seconds", () => {
    expect(readingOf(row({ id: "vid-one:1080p:10s", what: what({ seconds: 10, resolution: "1080p" }) }))).toEqual({ by: "request", model: "Vid One", size: "1080", seconds: 10 })
    expect(readingOf(row({ id: "pic-one:2K", what: what({ modelId: "pic-one", modelName: "Pic One", kind: "image", resolution: "2K" }) }))).toEqual({ by: "request", model: "Pic One", size: "2K", seconds: null })
    // Seconds name a video's request only.
    expect(readingOf(row({ id: "sound:5s", what: what({ modelId: "sound", modelName: "Sound", kind: "other", seconds: 5 }) }))).toEqual({ by: "request", model: "Sound", size: null, seconds: null })
  })

  it("an id not read whole: by its model and the rest of the id as it is", () => {
    expect(readingOf(row({ id: "vid-one:10s:surprise", what: what({ seconds: 10, clean: false }) }))).toEqual({ by: "rest", model: "Vid One", rest: "10s:surprise" })
  })

  it("an id of no model in the catalog, and a row of a server that does not say: by its id", () => {
    expect(readingOf(row({ id: "free-tool" }))).toEqual({ by: "id" })
    const { what: _what, ...older } = row({ id: "free-tool" })
    expect(readingOf(older as PriceSheetRow)).toEqual({ by: "id" })
  })

  it("rows that read the same are told apart by their ids: every one of them is named", () => {
    const rows = [
      row({ id: "vid-one:1080p:10s", what: what({ seconds: 10, resolution: "1080p" }) }),
      row({ id: "vid-one:1080p:10s:audio", what: what({ seconds: 10, resolution: "1080p", withAudio: true }) }),
      row({ id: "vid-one:720p:10s", what: what({ seconds: 10, resolution: "720p" }) }),
      row({ id: "vid-one:10s:surprise", what: what({ seconds: 10, clean: false }) }),
      row({ id: "free-tool" }),
    ]
    expect([...sameReadingIds(rows)].sort()).toEqual(["vid-one:1080p:10s", "vid-one:1080p:10s:audio"])
    expect(sameReadingIds([])).toEqual(new Set())
  })
})

describe("what one price buys", () => {
  it("a video of its seconds, an image, or a unit of a rate", () => {
    expect(unitOf(row({ what: what({ seconds: 10, resolution: "1080p" }) }))).toEqual({ kind: "seconds", n: 10 })
    expect(unitOf(row({ what: what({ kind: "image", resolution: "2K" }) }))).toEqual({ kind: "image" })
    expect(unitOf(row({ what: what({ kind: "voice", unit: { kind: "characters", per: 1000 } }) }))).toEqual({ kind: "characters", n: 1000 })
    expect(unitOf(row({ what: what({ unit: { kind: "seconds", per: 1 } }) }))).toEqual({ kind: "seconds", n: 1 })
    expect(unitOf(row({ what: what({ kind: "voice", unit: { kind: "minutes", per: 4 } }) }))).toEqual({ kind: "minutes", n: 4 })
  })

  it("nothing is said where it is not known: a video with no seconds, another kind, an id not read whole, an id of no model", () => {
    expect(unitOf(row({ what: what({ resolution: "1080p" }) }))).toBeNull()
    expect(unitOf(row({ what: what({ kind: "music" }) }))).toBeNull()
    expect(unitOf(row({ what: what({ kind: "other", seconds: 5 }) }))).toBeNull()
    expect(unitOf(row({ what: what({ seconds: 10, clean: false }) }))).toBeNull()
    expect(unitOf(row({}))).toBeNull()
  })

  it("is worded beside the credits, in both languages", () => {
    expect(creditsFor(620, { kind: "seconds", n: 10 })).toEqual({ he: "620 קרדיטים ל-10 שניות", en: "620 credits per 10 seconds" })
    expect(creditsFor(63, { kind: "image" })).toEqual({ he: "63 קרדיטים לתמונה", en: "63 credits per image" })
    expect(creditsFor(1250, null)).toEqual({ he: "1,250 קרדיטים", en: "1,250 credits" })
    expect(unitWords({ kind: "characters", n: 1000 })).toEqual({ he: "לכל 1,000 תווים", en: "per 1,000 characters" })
    expect(unitWords({ kind: "seconds", n: 1 })).toEqual({ he: "לשנייה", en: "per second" })
    expect(unitWords({ kind: "minutes", n: 1 })).toEqual({ he: "לדקה", en: "per minute" })
    expect(unitWords({ kind: "minutes", n: 4 })).toEqual({ he: "ל-4 דקות", en: "per 4 minutes" })
    expect(secondsWords(10)).toEqual({ he: "10 שניות", en: "10 seconds" })
    expect(secondsWords(1)).toEqual({ he: "שנייה אחת", en: "1 second" })
  })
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

  it("searches the model's name as well as the id", () => {
    const named = [
      row({ id: "v1:1080p:10s", category: "video", what: what({ modelId: "v1", modelName: "Vid One", seconds: 10, resolution: "1080p" }) }),
      row({ id: "p1:2K", category: "image", what: what({ modelId: "p1", modelName: "Pic One", kind: "image", resolution: "2K" }) }),
      row({ id: "free-tool", category: "other" }),
    ]
    expect(filterRows(named, "all", "vid one").map((r) => r.id)).toEqual(["v1:1080p:10s"])
    expect(filterRows(named, "all", " ONE ").map((r) => r.id)).toEqual(["v1:1080p:10s", "p1:2K"])
    // The id still finds a row whose name does not hold the search.
    expect(filterRows(named, "all", "p1:").map((r) => r.id)).toEqual(["p1:2K"])
    expect(filterRows(named, "video", "one").map((r) => r.id)).toEqual(["v1:1080p:10s"])
  })
})

describe("a typed price", () => {
  const priceOf = (text: string): number | undefined => readPriceBox(text)?.price

  it("is kept as a whole number of credits, 0 or more", () => {
    expect(priceOf("620")).toBe(620)
    expect(priceOf(" 0 ")).toBe(0)
    expect(priceOf("05")).toBe(5)
  })

  it("an empty box is 0; a fraction is rounded down and a minus is 0", () => {
    for (const text of ["", " ", "-5", "-0.4", ".5"]) expect(readPriceBox(text)).toEqual({ price: 0, tail: "" })
    expect(priceOf("12.5")).toBe(12)
    expect(priceOf("12.")).toBe(12)
    expect(priceOf("0.9")).toBe(0)
  })

  it("reads a number as the screen writes it, or in other digits: separators of thousands and spaces are dropped", () => {
    expect(priceOf("1,250")).toBe(1250)
    expect(priceOf("1 250")).toBe(1250)
    expect(priceOf("1 250")).toBe(1250)
    expect(priceOf("1 250")).toBe(1250)
    expect(priceOf("1 250")).toBe(1250)
    expect(priceOf("١٢")).toBe(12)
    expect(priceOf("۱۲۵")).toBe(125)
    expect(priceOf("１２")).toBe(12)
    expect(readPriceBox("1,250.5")).toEqual({ price: 1250, tail: ".5" })
  })

  it("what is not a number is not read at all (null: the price before stays), never a 0", () => {
    for (const text of ["abc", "12a", "1e3", "1e999", "+5", "5-", "12$", "x.5"]) expect(readPriceBox(text), text).toBeNull()
  })

  it("a point and the digits typed after it stay in the box while they are typed, so a digit after a point is never one more digit of the price", () => {
    expect(readPriceBox("12")).toEqual({ price: 12, tail: "" })
    expect(readPriceBox("12.")).toEqual({ price: 12, tail: "." })
    expect(readPriceBox("12.5")).toEqual({ price: 12, tail: ".5" })
    expect(readPriceBox("12.57")).toEqual({ price: 12, tail: ".57" })
    // The number is written as it is held, whatever was typed before the point.
    expect(readPriceBox("012.5")).toEqual({ price: 12, tail: ".5" })
    // Anything that is not a digit after the point is dropped together with the point.
    expect(readPriceBox("12.x")).toEqual({ price: 12, tail: "" })
    expect(readPriceBox("12.5.1")).toEqual({ price: 12, tail: "" })
    expect(readPriceBox("12.5 ")).toEqual({ price: 12, tail: ".5" })
  })

  it("a number too large to keep digit for digit is the largest that is kept so: the box never reads an exponent or other digits", () => {
    expect(priceOf("99999999999999999999")).toBe(Number.MAX_SAFE_INTEGER)
    expect(String(priceOf("99999999999999999999"))).toBe("9007199254740991")
    // Past the price column's own limit a price is still kept as typed: what is refused, and why, is the server's to say.
    expect(priceOf("2147483648")).toBe(2147483648)
    expect(priceOf("9007199254740991")).toBe(9007199254740991)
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

  it("a floor or a price the server did not send is no mark either", () => {
    expect(markOf(500, undefined)).toEqual({ level: "none" })
    expect(markOf(undefined, 700)).toEqual({ level: "none" })
    expect(creditsOrNone(undefined)).toEqual({ en: "No data", he: "אין נתון" })
  })
})

describe("where the deployment hides its provider details", () => {
  it("nothing stands beside the prices, whatever the sheet carries", () => {
    const routed = row({ id: "k", routed: true, routeBaseCredits: 800, floorCredits: 700 })
    const view = sheetViewOf({ plans: [], plansFrom: "on-sale", rows: [routed], beside: { columns: [{ key: "a", label: { en: "A", he: "A" } }], openTitle: { en: "T", he: "T" }, lines: {} } }, true)
    expect(view).toBe(BARE_VIEW)
    expect(view.columns).toEqual([])
    expect(view.note).toBeUndefined()
    expect(view.lines).toEqual({})
    expect(view.drawn).toBe(false)
    expect(view.bare).toBe(true)
  })

  it("a view built where they are shown is never bare", () => {
    expect(sheetViewOf({ plans: [], plansFrom: "on-sale", rows: [] }).bare).toBeUndefined()
  })

  /** A row as such a server sends it: no floor, no route. */
  const served = (full: PriceSheetRow): PriceSheetRow => {
    const { floorCredits: _floor, routed: _routed, routeBaseCredits: _route, ...rest } = full
    return rest
  }

  it("a sheet such a server sends is bare whatever the deployment setting read, so no floor is drawn over rows that carry none", () => {
    const sheet: PriceSheet = { plans: [], plansFrom: "on-sale", rows: [served(row({ id: "a" })), served(row({ id: "b" }))] }
    expect(servedBare(sheet)).toBe(true)
    expect(sheetViewOf(sheet)).toBe(BARE_VIEW)
  })

  it("every other sheet keeps the view it had: a floor of null is a floor sent, and words beside the list are drawn", () => {
    const mixed: PriceSheet = { plans: [], plansFrom: "on-sale", rows: [served(row({ id: "a" })), row({ id: "b", floorCredits: null })] }
    expect(servedBare(mixed)).toBe(false)
    expect(sheetViewOf(mixed).columns.map((c) => c.key)).toEqual(["floor"])
    const words: PriceSheet = { plans: [], plansFrom: "on-sale", rows: [served(row({ id: "a" }))], beside: { columns: [], openTitle: { en: "T", he: "T" }, lines: {} } }
    expect(servedBare(words)).toBe(false)
    expect(sheetViewOf(words).drawn).toBe(true)
    // An empty list says nothing of the server: it keeps the floor's view, as before.
    expect(servedBare({ plans: [], plansFrom: "on-sale", rows: [] })).toBe(false)
  })

  it("a row sent without its route is weighed at the price typed", () => {
    expect(markedPrice(served(row({ routed: true, routeBaseCredits: 900 })), 500)).toBe(500)
    expect(markedPrice({ routed: true }, 500)).toBeNull()
  })
})

describe("what each plan's credits give", () => {
  const saved = { chargedCredits: 682, yields: { basic: 6, pro: 33 } }
  const answer = (baseCredits: number) => ({ baseCredits, chargedCredits: 770, yields: { basic: 5, pro: 29 } })

  it("at the saved price: the sheet's own count, and nothing is waited for", () => {
    expect(plansShown({ saved, savedBase: 620, typed: 620, answer: undefined, failed: false })).toEqual({ figures: saved, differs: false, waiting: false })
    // An answer for another price, left from before, is not this price's.
    expect(plansShown({ saved, savedBase: 620, typed: 620, answer: answer(700), failed: false })).toEqual({ figures: saved, differs: false, waiting: false })
  })

  it("at a price typed: the server's count for that price, once it is the one answered", () => {
    expect(plansShown({ saved, savedBase: 620, typed: 700, answer: answer(700), failed: false })).toEqual({ figures: answer(700), differs: true, waiting: false })
  })

  it("until then: what was shown before, marked as waiting; never a count of the screen's own", () => {
    expect(plansShown({ saved, savedBase: 620, typed: 700, answer: undefined, failed: false })).toEqual({ figures: saved, differs: true, waiting: true })
    expect(plansShown({ saved, savedBase: 620, typed: 710, answer: answer(700), failed: false })).toEqual({ figures: answer(700), differs: true, waiting: true })
  })

  it("a count that could not be read: the saved price's, still marked as not this price's", () => {
    expect(plansShown({ saved, savedBase: 620, typed: 700, answer: answer(690), failed: true })).toEqual({ figures: saved, differs: true, waiting: true })
  })

  it("a price of 0 gives 0 of them; an unknown price gives no count", () => {
    expect(planCountOf({ chargedCredits: 0, yields: { basic: null } }, "basic")).toBe(0)
    expect(planCountOf(saved, "basic")).toBe(6)
    expect(planCountOf({ chargedCredits: null, yields: { basic: null } }, "basic")).toBeNull()
    expect(planCountOf(saved, "no-such-plan")).toBeNull()
  })

  it("is worded with what the price buys, and the saved count beside it", () => {
    expect(planCount(0, "video")).toEqual({ he: "0 סרטונים", en: "0 videos" })
    expect(planCount(0, "image")).toEqual({ he: "0 תמונות", en: "0 images" })
    expect(planCount(0, "other")).toEqual({ he: "0 תוצאות", en: "0 results" })
    // One is said as a word, in the singular.
    expect(planCount(1, "video")).toEqual({ he: "סרטון אחד", en: "one video" })
    expect(planCount(1, "image")).toEqual({ he: "תמונה אחת", en: "one image" })
    expect(planCount(1, "other")).toEqual({ he: "תוצאה אחת", en: "one result" })
    expect(planCount(2, "image")).toEqual({ he: "2 תמונות", en: "2 images" })
    expect(planBefore(23)).toEqual({ he: "במחיר השמור: 23", en: "At the saved price: 23" })
    expect(planBefore(1250)).toEqual({ he: "במחיר השמור: 1,250", en: "At the saved price: 1,250" })
    expect(planBefore(null)).toEqual({ he: "במחיר השמור: אין נתון", en: "At the saved price: No data" })
  })
})

describe("a recorded change", () => {
  it("the price's history shows a change of the price or of its lock, not a switch or a plan limit alone", () => {
    expect(isPriceChange(change({}))).toBe(true)
    expect(isPriceChange(change({ old_credit_cost: 100, new_credit_cost: 100, old_admin_locked: true, new_admin_locked: false, source: "unlock" }))).toBe(true)
    expect(isPriceChange(change({ new_credit_cost: 100, new_admin_locked: false, old_is_enabled: true, new_is_enabled: false }))).toBe(false)
    expect(isPriceChange(change({ change_kind: "created", old_credit_cost: null, new_credit_cost: 50, old_admin_locked: null, new_admin_locked: false }))).toBe(true)
  })

  it("offers an undo of the price wherever the price before the change is not the price now, however old the change; says when it is that price already", () => {
    const moved = change({ old_credit_cost: 980, new_credit_cost: 620 })
    expect(undoStateOf(moved, { baseCredits: 620, adminLocked: true })).toBe("undo")
    // The price moved again since the change: the undo still puts it back to what it was before it.
    expect(undoStateOf(moved, { baseCredits: 700, adminLocked: true })).toBe("undo")
    expect(undoStateOf(moved, { baseCredits: 980, adminLocked: true })).toBe("at-price")
    // A change that moved the price and cleared the lock is undone by its price, like any other.
    const followed = change({ old_credit_cost: 620, new_credit_cost: 980, old_admin_locked: true, new_admin_locked: false, source: "unlock" })
    expect(undoStateOf(followed, { baseCredits: 980, adminLocked: false })).toBe("undo")
    expect(undoStateOf(followed, { baseCredits: 620, adminLocked: false })).toBe("at-price")
  })

  it("a change that cleared a lock and moved no price is undone by locking again, while the row is still unlocked", () => {
    const unlock = change({ old_credit_cost: 620, new_credit_cost: 620, old_admin_locked: true, new_admin_locked: false, source: "unlock" })
    expect(undoStateOf(unlock, { baseCredits: 620, adminLocked: false })).toBe("relock")
    expect(undoStateOf(unlock, { baseCredits: 700, adminLocked: false })).toBe("relock")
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

  it("a change of the last minute is 'just now', also when the server's clock is a little ahead of this one", () => {
    const now = Date.parse("2026-12-03T14:40:30.000Z")
    expect(isJustNow("2026-12-03T14:40:00.000Z", now)).toBe(true)
    expect(isJustNow("2026-12-03T14:40:45.000Z", now)).toBe(true)
    expect(isJustNow("2026-12-03T14:39:30.000Z", now)).toBe(false)
    expect(isJustNow("2026-12-03T14:42:00.000Z", now)).toBe(false)
    expect(isJustNow("not a date", now)).toBe(false)
  })
})

describe("who made a change", () => {
  it("is the first name; without a name, the address; without both, nobody is named", () => {
    expect(whoNameOf({ fullName: "Alex Sample", email: "alex@example.com" })).toBe("Alex")
    expect(whoNameOf({ fullName: "  Alex  ", email: "alex@example.com" })).toBe("Alex")
    expect(whoNameOf({ fullName: "  ", email: "alex@example.com" })).toBe("alex@example.com")
    expect(whoNameOf({ fullName: null, email: " " })).toBeNull()
    expect(whoNameOf(undefined)).toBeNull()
  })
})

describe("what is shown beside the prices: one way of drawing, two sources", () => {
  const W = (en: string, he = en) => ({ en, he })
  const kling = row({ id: "k", category: "video", baseCredits: 620, chargedCredits: 682, floorCredits: 700 })
  const pic = row({ id: "p", category: "image", baseCredits: 63, chargedCredits: 63 })
  const sheet = (beside?: PriceSheetBeside | null): PriceSheet => ({ plans: [], plansFrom: "on-sale", rows: [kling, pic], beside })
  const BESIDE: PriceSheetBeside = {
    columns: [
      { key: "one", label: W("Column A") },
      { key: "two", label: W("Column two") },
    ],
    note: { text: W("See {link} for more."), link: { href: "/admin/panels/x", label: W("the panel") } },
    openTitle: W("Beside the price"),
    lines: { k: { name: W("Model K", "מודל K"), pays: W("Value 1"), cells: { one: { value: W("2.00"), note: W("Column A") } }, mark: { tone: "bad", label: W("Mark X") } } },
  }

  it("draws the plugin's columns, cells and marks where it hands them, and 'No data' where it does not", () => {
    const view = sheetViewOf(sheet(BESIDE))
    expect(view.columns.map((c) => c.label.en)).toEqual(["Column A", "Column two"])
    expect(cellOf(view, "k", "one")).toEqual({ value: W("2.00"), note: W("Column A") })
    expect(cellOf(view, "k", "two")).toEqual({ value: { en: "No data", he: "אין נתון" } })
    expect(cellOf(view, "p", "one")).toEqual({ value: { en: "No data", he: "אין נתון" } })
    expect(markChipOf(view, "k")).toEqual({ tone: "bad", label: W("Mark X") })
    expect(markChipOf(view, "p")).toEqual({ tone: "none", label: { en: "No data", he: "אין נתון" } })
    expect(view.lines.k?.pays).toEqual(W("Value 1"))
    expect(view.openTitle).toEqual(W("Beside the price"))
    expect(view.note?.link?.href).toBe("/admin/panels/x")
  })

  it("draws at most four columns", () => {
    const columns = ["a", "b", "c", "d", "e"].map((key) => ({ key, label: W(key) }))
    expect(sheetViewOf(sheet({ ...BESIDE, columns })).columns.map((c) => c.key)).toEqual(["a", "b", "c", "d"])
  })

  it("words of a shape it did not expect never take the screen down: what is malformed reads 'No data', a language left out takes the other's", () => {
    const NO_DATA = { en: "No data", he: "אין נתון" }
    const odd = {
      columns: "not a list",
      note: { text: { en: "Only English" }, link: { href: 7, label: W("x") } },
      openTitle: { he: "רק עברית" },
      lines: { k: { name: { en: "Only English" }, pays: 5, cells: { one: { value: { he: "ערך" }, note: "x" }, two: "x" }, mark: { tone: "loud", label: { en: "Mark" } } }, p: "not a line" },
    } as unknown as PriceSheetBeside
    const view = sheetViewOf(sheet(odd))
    expect(view.columns).toEqual([])
    expect(view.note).toEqual({ text: W("Only English") })
    expect(view.openTitle).toEqual(W("רק עברית"))
    expect(cellOf(view, "k", "one")).toEqual({ value: W("ערך") })
    expect(cellOf(view, "k", "two")).toEqual({ value: NO_DATA })
    expect(cellOf(view, "p", "one")).toEqual({ value: NO_DATA })
    expect(markChipOf(view, "k")).toEqual({ tone: "none", label: W("Mark") })
    expect(markChipOf(view, "p")).toEqual({ tone: "none", label: NO_DATA })
    expect(nameOf(view, "k")).toEqual(W("Only English"))
    expect(paysOf(view, "k")).toBeNull()
    // Neither a list of columns that is not a list, nor lines that are not an object.
    expect(sheetViewOf(sheet({ ...BESIDE, columns: { 0: "x" }, lines: "x" } as unknown as PriceSheetBeside)).lines).toEqual({})
    const open = { figures: "not a list", paysFigure: { he: "ערך" }, mark: { tone: "bad", title: { en: "T" }, text: 5 }, sub: 9 } as unknown as PriceSheetOpen
    const shown = openViewOf({ view: sheetViewOf(sheet(BESIDE)), open, row: kling, typed: 500, charged: 550 })
    expect(shown.boxes).toEqual([{ label: { he: "הלקוח משלם", en: "Customer pays" }, value: W("ערך"), note: { he: "550 קרדיטים", en: "550 credits" } }])
    expect(shown.mark).toEqual({ tone: "bad", title: W("T") })
    expect(shown.sub).toBeUndefined()
    const boxes = { figures: [{ label: W("L"), value: { en: "V" } }, { label: W("No figure") }, 3], mark: "x" } as unknown as PriceSheetOpen
    const withBoxes = openViewOf({ view: sheetViewOf(sheet(BESIDE)), open: boxes, row: kling, typed: 500, charged: 550 })
    expect(withBoxes.boxes.slice(1)).toEqual([{ label: W("L"), value: W("V") }])
    expect(withBoxes.mark).toEqual({ tone: "none", title: NO_DATA })
  })

  it("without a plugin's words, builds the same view from the floor: one floor column, the floor's mark and the floor's note", () => {
    for (const none of [null, undefined]) {
      const view = sheetViewOf(sheet(none))
      expect(view.columns).toEqual([{ key: "floor", label: { he: "רצפת המחיר", en: "Price floor" } }])
      expect(cellOf(view, "k", "floor")).toEqual({ value: { he: "700 קרדיטים", en: "700 credits" } })
      expect(cellOf(view, "p", "floor")).toEqual({ value: { en: "No data", he: "אין נתון" } })
      expect(markChipOf(view, "k")).toEqual({ tone: "bad", label: { he: "מתחת לרצפה", en: "Below the floor" } })
      expect(markChipOf(view, "p")).toEqual({ tone: "none", label: { en: "No data", he: "אין נתון" } })
      expect(view.openTitle.en).toBe("The floor beside the price")
      expect(view.note?.link).toBeUndefined()
      expect(view.lines.k?.name).toBeUndefined()
    }
  })

  it("the floor's mark of a routed model weighs the route's price", () => {
    const routed = row({ id: "k", routed: true, routeBaseCredits: 800, baseCredits: 620, floorCredits: 700 })
    expect(markChipOf(sheetViewOf({ plans: [], plansFrom: "on-sale", rows: [routed] }), "k").tone).toBe("good")
  })

  it("a tone it does not know is drawn grey; a floor's mark has the tone of its level", () => {
    expect(toneOf("bad")).toBe("bad")
    expect(toneOf("warn")).toBe("warn")
    expect(toneOf("good")).toBe("good")
    expect(toneOf("purple")).toBe("none")
    expect(toneOf(undefined)).toBe("none")
    expect(markTone({ level: "below", gap: 1 })).toBe("bad")
    expect(markTone({ level: "above", gap: 0 })).toBe("good")
    expect(markTone({ level: "none" })).toBe("none")
  })

  it("the open price: 'Customer pays' first with the credits at the price typed under the plugin's figure, then the plugin's boxes (at most 3)", () => {
    const view = sheetViewOf(sheet(BESIDE))
    const box = (n: number) => ({ label: W(`L${n}`), value: W(`V${n}`) })
    const open: PriceSheetOpen = { sub: W("Per 10 seconds."), pays: W("Note 5"), paysFigure: W("Value 5"), figures: [box(1), box(2), box(3), box(4)], mark: { tone: "warn", title: W("T"), text: W("X") } }
    const shown = openViewOf({ view, open, row: { ...kling, what: null }, typed: 500, charged: 550 })
    expect(shown.title).toEqual(W("Beside the price"))
    expect(shown.sub).toEqual(W("Per 10 seconds."))
    expect(shown.boxes[0]).toEqual({ label: { he: "הלקוח משלם", en: "Customer pays" }, value: W("Value 5"), note: { he: "550 קרדיטים", en: "550 credits" } })
    expect(shown.boxes.slice(1).map((b) => b.label.en)).toEqual(["L1", "L2", "L3"])
    expect(shown.mark).toEqual({ tone: "warn", title: W("T"), text: W("X") })
    expect(shown.pays).toEqual(W("Note 5"))
  })

  it("the open price before the plugin's answer: 'Customer pays' alone, and no mark yet; with no mark handed: 'No data'", () => {
    const view = sheetViewOf(sheet(BESIDE))
    const waiting = openViewOf({ view, open: undefined, row: kling, typed: 620, charged: 682 })
    expect(waiting.boxes).toEqual([{ label: { he: "הלקוח משלם", en: "Customer pays" }, value: { he: "682 קרדיטים", en: "682 credits" } }])
    expect(waiting.mark).toBeUndefined()
    expect(waiting.pays).toBeUndefined()
    const unmarked = openViewOf({ view, open: { figures: [] }, row: kling, typed: 620, charged: null })
    expect(unmarked.mark).toEqual({ tone: "none", title: { en: "No data", he: "אין נתון" } })
    expect(unmarked.boxes[0]?.value).toEqual({ en: "No data", he: "אין נתון" })
  })

  it("the open price with no plugin's words (none installed, or it answered nothing): the floor's boxes and mark, as before", () => {
    for (const [beside, open] of [[null, undefined], [BESIDE, null]] as const) {
      const shown = openViewOf({ view: sheetViewOf(sheet(beside)), open, row: kling, typed: 500, charged: 550 })
      expect(shown.title.en).toBe("The floor beside the price")
      expect(shown.sub?.en).toBe("Marked when the price you typed is below the price floor.")
      expect(shown.boxes.map((b) => [b.label.en, b.value.en])).toEqual([
        ["The price you typed", "500 credits"],
        ["The customer pays at the saved price", "682 credits"],
        ["Price floor", "700 credits"],
      ])
      expect(shown.mark).toEqual({ tone: "bad", title: { he: "המחיר מתחת לרצפה", en: "The price is below the floor" }, text: { he: "חסרים 200 קרדיטים עד הרצפה.", en: "200 credits short of the floor." } })
      expect(shown.pays).toBeUndefined()
    }
  })

  it("the plugin's words for the open price: the answer for the price in the box; until it comes, the one before, as waiting; on a failure, none", () => {
    const answer = (baseCredits: number, open?: PriceSheetOpen | null) => ({ id: "k", baseCredits, chargedCredits: 1, routed: false, yields: {}, open })
    const o = { figures: [] }
    expect(openShown({ answer: answer(500, o), typed: 500, failed: false })).toEqual({ open: o, waiting: false })
    expect(openShown({ answer: answer(400, o), typed: 500, failed: false })).toEqual({ open: o, waiting: true })
    expect(openShown({ answer: undefined, typed: 500, failed: false })).toEqual({ open: undefined, waiting: true })
    expect(openShown({ answer: answer(500), typed: 500, failed: false })).toEqual({ open: null, waiting: false })
    expect(openShown({ answer: answer(400, o), typed: 500, failed: true })).toEqual({ open: null, waiting: false })
  })

  it("the search finds a price by the name the plugin hands, in either language", () => {
    const names = { k: W("Model K", "מודל K") }
    expect(filterRows([kling, pic], "all", "מודל", names).map((r) => r.id)).toEqual(["k"])
    expect(filterRows([kling, pic], "all", "model k", names).map((r) => r.id)).toEqual(["k"])
    expect(filterRows([kling, pic], "all", "model k").map((r) => r.id)).toEqual([])
  })
})
