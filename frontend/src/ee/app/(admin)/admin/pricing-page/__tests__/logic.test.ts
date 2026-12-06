// @vitest-environment node
import { describe, expect, it } from "vitest"
import { PRICING_PAGE_LOCALES, type PricingPageSetting } from "@nodaro/shared/pricing-page"
import { PLATFORM_LANGUAGES } from "@/lib/i18n/platform-languages"
import type { ContentRow, ModelOption, PricingPageContent, RowReport } from "@/ee/lib/pricing-page-admin-types"
import { firstRequest, firstUnderMore, freshKey, moveRow, newRow, overrides, placesOf, removeRow, requestWords, sameContent, searchModels, updateRow, withLocale } from "../logic"

const row = (key: string, over: Partial<ContentRow> = {}): ContentRow => ({ key, modelId: "m", priceId: "m", shown: true, name: "", note: "", names: {}, notes: {}, ...over })
const report = (key: string, problem: RowReport["problem"] = null): RowReport => ({ key, problem, credits: problem ? null : 10, perPlan: {}, perPack: {} })
const setting = (over: Partial<PricingPageSetting> = {}): PricingPageSetting => ({ seconds: null, resolution: null, quality: null, withReference: false, withAudio: false, isDefault: false, ...over })

const MODEL: ModelOption = {
  id: "vid",
  name: "Vid",
  maker: null,
  kind: "video",
  requests: [
    { priceId: "vid", setting: setting({ isDefault: true }), unit: { kind: "result" }, clean: true, credits: null, enabled: true },
    { priceId: "vid:5s:gif", setting: setting({ seconds: 5 }), unit: { kind: "result" }, clean: false, credits: 40, enabled: true },
    { priceId: "vid:8s:720p", setting: setting({ seconds: 8, resolution: "720p" }), unit: { kind: "result" }, clean: true, credits: 90, enabled: true },
  ],
}

describe("editing the rows", () => {
  const rows = [row("a"), row("b"), row("c")]

  it("moves a row up or down, and never past an end, always into a new list", () => {
    expect(moveRow(rows, 1, -1).map((r) => r.key)).toEqual(["b", "a", "c"])
    expect(moveRow(rows, 1, 1).map((r) => r.key)).toEqual(["a", "c", "b"])
    expect(moveRow(rows, 0, -1)).toBe(rows)
    expect(moveRow(rows, 2, 1)).toBe(rows)
    expect(rows.map((r) => r.key)).toEqual(["a", "b", "c"])
  })

  it("updates and removes a row by its key without touching the list it was given", () => {
    const updated = updateRow(rows, "b", { name: "Named" })
    expect(updated[1]!.name).toBe("Named")
    expect(rows[1]!.name).toBe("")
    expect(removeRow(rows, "b").map((r) => r.key)).toEqual(["a", "c"])
  })

  it("starts a new row at a request the page can show and the full table reads whole", () => {
    expect(firstRequest(MODEL)?.priceId).toBe("vid:8s:720p")
    expect(newRow(MODEL, "k")).toEqual({ key: "k", modelId: "vid", priceId: "vid:8s:720p", shown: true, name: "", note: "", names: {}, notes: {} })
    expect(newRow({ ...MODEL, requests: [] }, "k")).toBeNull()
  })

  it("gives a new row a key no row has", () => {
    const now = 1_000_000
    const first = freshKey([], now)
    expect(freshKey([row(first)], now)).not.toBe(first)
  })

  it("sets a language's wording, and clears it back to the wording for all when emptied", () => {
    expect(withLocale({}, "he", "שם")).toEqual({ he: "שם" })
    expect(withLocale({ he: "שם", de: "Name" }, "he", "  ")).toEqual({ de: "Name" })
    expect(overrides(row("a", { names: { he: "x" }, notes: { de: "y", he: "z" } }))).toBe(2)
  })
})

describe("where a row lands on a plan card", () => {
  it("is the big number first, then four shown, then under more; a hidden row and one the page leaves off take no place", () => {
    const rows = [row("hidden", { shown: false }), row("a"), row("gone"), row("b"), row("c"), row("d"), row("e"), row("f")]
    const places = placesOf(rows, [report("gone", "no-model"), ...rows.map((r) => report(r.key)).filter((r) => r.key !== "gone")])
    expect(Object.fromEntries(places)).toEqual({ hidden: "hidden", a: "headline", gone: "left-off", b: "shown", c: "shown", d: "shown", e: "shown", f: "more" })
    expect(firstUnderMore(rows, places)).toBe("f")
    expect(firstUnderMore(rows.slice(0, 4), placesOf(rows.slice(0, 4), []))).toBeNull()
  })
})

describe("requestWords", () => {
  it("words a request in either language", () => {
    expect(requestWords(setting({ seconds: 8, resolution: "720p", withAudio: true }), { kind: "result" }, "en")).toBe("8 s · 720p · with sound")
    expect(requestWords(setting({ seconds: 8, resolution: "720p" }), { kind: "result" }, "he")).toBe("8 שניות · 720p")
    expect(requestWords(setting({ quality: "high", resolution: "2K" }), { kind: "result" }, "en")).toBe("2K · high quality")
    expect(requestWords(setting(), { kind: "characters", per: 100 }, "en")).toBe("per 100 characters")
    expect(requestWords(setting({ isDefault: true, seconds: 6 }), { kind: "result" }, "en")).toBe("default settings · 6 s")
  })
})

describe("searchModels and sameContent", () => {
  it("finds a model by its name or id", () => {
    expect(searchModels([MODEL], "VI")).toHaveLength(1)
    expect(searchModels([MODEL], "720")).toHaveLength(0)
    expect(searchModels([MODEL], " ")).toHaveLength(1)
  })

  it("tells content that would change on a save", () => {
    const content: PricingPageContent = { rows: [row("a")], tableHidden: [], recommendedPlanId: "pro", struck: { plans: {}, packs: {} }, start: { makes: "video", images: 50, videos: 5 } }
    expect(sameContent(content, { ...content })).toBe(true)
    expect(sameContent(content, { ...content, recommendedPlanId: "basic" })).toBe(false)
  })
})

describe("the page's languages", () => {
  it("are the languages every Nodaro product offers", () => {
    expect([...PRICING_PAGE_LOCALES].sort()).toEqual([...PLATFORM_LANGUAGES].sort())
  })
})
