/**
 * The cards' rows while nothing is saved (pricing-page/default-rows.ts): the
 * decided order, each at a real price id the price list can show now, a row
 * none of whose ids can be shown skipped, nothing made up.
 */
import { describe, expect, it } from "vitest"
import { parseSpeechQuoteCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG, defaultResolutionFor, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { DEFAULT_CARD_ROWS, defaultCardRows } from "../default-rows.js"
import { readRequest } from "../setting.js"
import type { ModelsContext, PriceRowFacts } from "../models.js"

const catalog = DEFAULT_CARD_ROWS.flatMap((d) => (MODEL_CATALOG[d.modelId] ? [MODEL_CATALOG[d.modelId] as ModelCatalogEntry] : []))

function ctx(priced: readonly string[], over: Partial<ModelsContext> = {}): Pick<ModelsContext, "catalog" | "priceRows" | "chargedOf" | "hiddenOf"> {
  const set = new Set(priced)
  return {
    catalog,
    priceRows: new Map<string, PriceRowFacts>(priced.map((id) => [id, { isEnabled: true, tierRestriction: null }])),
    // A priced voice rate prices its requests too (a minute of voice is one: voice-minute.ts).
    chargedOf: (id) => (set.has(id) || set.has(parseSpeechQuoteCreditId(id)?.unitId ?? "") ? 100 : null),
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
    expect(rows.every((r) => r.shown && r.name === "" && r.note === "")).toBe(true)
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

describe("the default rows at a bare price id", () => {
  /** The size each states, as its approved design words it ("1K · N credits per result"). */
  const SIZE: Readonly<Record<string, string>> = { "nano-banana-2": "1K", "gpt-image-2": "1K" }

  it("carry no note of their own: their row's note is empty, as the design has it", () => {
    for (const d of DEFAULT_CARD_ROWS) expect(Object.keys(d), d.modelId).not.toContain("note")
    expect(defaultCardRows(null).every((r) => r.note === "")).toBe(true)
  })

  it("are worded by the size the catalog prices the bare id at, and fail when the model's default size moves", () => {
    for (const [modelId, size] of Object.entries(SIZE)) {
      const d = DEFAULT_CARD_ROWS.find((r) => r.modelId === modelId)!
      const model = MODEL_CATALOG[modelId]!
      // The bare id: the price of a request that names no size.
      expect(d.priceIds, modelId).toEqual([modelId])
      // The catalog says that price is this size...
      const bare = model.pricing.find((p) => p.identifier === modelId)
      expect(bare?.note, modelId).toMatch(new RegExp(`^${size}(?![0-9A-Za-z])`))
      // ...the catalog declares it the model's default (a run naming no size is sent at it)...
      expect(model.defaultResolution, modelId).toBe(size)
      expect(defaultResolutionFor(modelId), modelId).toBe(size)
      // The request itself states that size, so it is worded "1K", not "default settings".
      expect(readRequest(model, modelId).setting, modelId).toMatchObject({ resolution: size, isDefault: true })
    }
  })
})
