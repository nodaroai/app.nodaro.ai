/**
 * The cards' rows while nothing is saved (pricing-page/default-rows.ts): the
 * decided order, each at a real price id the price list can show now, a row
 * none of whose ids can be shown skipped, nothing made up.
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG, defaultResolutionFor, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { DEFAULT_CARD_ROWS, defaultCardRows } from "../default-rows.js"
import type { ModelsContext, PriceRowFacts } from "../models.js"

const catalog = DEFAULT_CARD_ROWS.flatMap((d) => (MODEL_CATALOG[d.modelId] ? [MODEL_CATALOG[d.modelId] as ModelCatalogEntry] : []))

function ctx(priced: readonly string[], over: Partial<ModelsContext> = {}): Pick<ModelsContext, "catalog" | "priceRows" | "chargedOf" | "hiddenOf"> {
  const set = new Set(priced)
  return {
    catalog,
    priceRows: new Map<string, PriceRowFacts>(priced.map((id) => [id, { isEnabled: true, tierRestriction: null }])),
    chargedOf: (id) => (set.has(id) ? 100 : null),
    ...over,
  }
}

const EVERY_FIRST_ID = DEFAULT_CARD_ROWS.map((d) => d.priceIds[0]!)

describe("the default rows", () => {
  it("are the decided order: Seedance 2.5 first, three shown with it, the rest under more", () => {
    expect(DEFAULT_CARD_ROWS.map((d) => d.modelId)).toEqual([
      "seedance-2-5",
      "magi-2",
      "minimax-h3",
      "nano-banana-2",
      "gpt-image-2",
      "seedance-2-mini",
      "imagen4-fast",
      "gemini-3-8-flash-tts",
      "suno-v6_mini",
    ])
    expect(DEFAULT_CARD_ROWS[0]!.priceIds).toEqual(["seedance-2-5:8s:720p"])
  })

  it("name models the catalog has, at price ids that are each model's own", () => {
    for (const d of DEFAULT_CARD_ROWS) {
      expect(MODEL_CATALOG[d.modelId], d.modelId).toBeDefined()
      for (const id of d.priceIds) expect(id === d.modelId || id.startsWith(`${d.modelId}:`), id).toBe(true)
    }
  })

  it("take each row at its first id the price list prices, shown and read whole", () => {
    const rows = defaultCardRows(ctx(EVERY_FIRST_ID))
    expect(rows.map((r) => r.priceId)).toEqual(EVERY_FIRST_ID)
    expect(rows.every((r) => r.shown && r.name === "")).toBe(true)
    expect(rows.find((r) => r.modelId === "nano-banana-2")!.note).toBe("1K")
  })

  it("take a voice model per request where it is not priced by length", () => {
    const priced = EVERY_FIRST_ID.filter((id) => id !== "gemini-3-8-flash-tts:per-1k-chars").concat("gemini-3-8-flash-tts")
    expect(defaultCardRows(ctx(priced)).find((r) => r.modelId === "gemini-3-8-flash-tts")!.priceId).toBe("gemini-3-8-flash-tts")
  })

  it("skip a row none of whose ids can be shown, and make nothing up", () => {
    const priced = EVERY_FIRST_ID.filter((id) => id !== "magi-2:5s:1080p")
    const rows = defaultCardRows(ctx(priced))
    expect(rows.some((r) => r.modelId === "magi-2")).toBe(false)
    expect(rows).toHaveLength(DEFAULT_CARD_ROWS.length - 1)
    const off = defaultCardRows(ctx(EVERY_FIRST_ID, { priceRows: new Map([["seedance-2-5:8s:720p", { isEnabled: false, tierRestriction: null }]]) }))
    expect(off.some((r) => r.modelId === "seedance-2-5")).toBe(false)
  })

  it("with no price list to ask, take each row at its first id", () => {
    expect(defaultCardRows(null).map((r) => r.priceId)).toEqual(EVERY_FIRST_ID)
  })
})

describe("the default rows' notes", () => {
  it("state the size the catalog prices the bare id at, and fail when the model's default size moves", () => {
    const noted = DEFAULT_CARD_ROWS.filter((d) => d.note)
    expect(noted.map((d) => d.modelId)).toEqual(["nano-banana-2", "gpt-image-2"])
    for (const d of noted) {
      const model = MODEL_CATALOG[d.modelId]!
      // The note is on the bare id only: the price of a request that names no size.
      expect(d.priceIds, d.modelId).toEqual([d.modelId])
      // The catalog says that price is the note's size...
      const bare = model.pricing.find((p) => p.identifier === d.modelId)
      expect(bare?.note, d.modelId).toMatch(new RegExp(`^${d.note}(?![0-9A-Za-z])`))
      // ...and a request with no size lands on it: the declared default, else the first size offered.
      expect(defaultResolutionFor(d.modelId) ?? model.resolutions?.[0], d.modelId).toBe(d.note)
    }
  })
})
