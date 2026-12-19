import { describe, it, expect } from "vitest"
import { MODEL_CATALOG, MODEL_RECOMMENDATIONS, listModels, groupByFamily, validateModelInput } from "@nodaro/shared/model-catalog"
import { STATIC_CREDIT_COSTS } from "../../../ee/billing/credits.js"
import { parseRateQuoteCreditId, quoteBaseCredits } from "../../unit-quote-rates.js"
import { wholeRequestQuoteOf } from "../../../ee/billing/whole-request-quotes.js"

/**
 * A catalog row's static figure: its `STATIC_CREDIT_COSTS` entry, or — for a
 * whole-run quote id of a per-unit rate the price table prices
 * (`parseRateQuoteCreditId`, the reader the price lookups use: a unit count
 * the rate's runs can have) that belongs to the model listing it (the rate is
 * one of `modelId`'s own rows, `<modelId>:…`) — the rate's row × the units,
 * rounded up once. Undefined for any id the price table cannot price, and for
 * another model's rate.
 */
function staticFigureOf(identifier: string, modelId: string): number | undefined {
  const row = (STATIC_CREDIT_COSTS as Record<string, number | undefined>)[identifier]
  if (row !== undefined) return row
  // A whole-request quote of the model's own rows (a Gemini Omni Flash 1.2
  // Extend run, decided 2026-11-17): priced from them by the registry the price lookups read.
  const whole = wholeRequestQuoteOf(identifier)
  if (whole && !parseRateQuoteCreditId(identifier)) {
    // Lite derives its duration quotes exclusively from Smart analysis anchors.
    const prefix = modelId === "lite-video-analysis" && identifier.startsWith("video-analysis:lite:")
      ? "video-analysis:smart:"
      : `${modelId}:`
    return whole.rows.every((id) => id.startsWith(prefix)) ? whole.base((id) => (STATIC_CREDIT_COSTS as Record<string, number | undefined>)[id]) : undefined
  }
  const quote = parseRateQuoteCreditId(identifier)
  if (!quote || !quote.rateId.startsWith(`${modelId}:`)) return undefined
  const rate = (STATIC_CREDIT_COSTS as Record<string, number | undefined>)[quote.rateId]
  return rate !== undefined ? quoteBaseCredits(rate, quote.units) : undefined
}

describe("Model catalog ↔ STATIC_CREDIT_COSTS", () => {
  it("only permits Lite to derive its prices from Smart analysis rows", () => {
    expect(staticFigureOf("video-analysis:lite:60s", "lite-video-analysis")).toBe(327)
    expect(staticFigureOf("video-analysis:lite:60s", "other")).toBeUndefined()
    expect(staticFigureOf("video-analysis:smart:25s", "lite-video-analysis")).toBeUndefined()
  })

  it("every catalog pricing identifier exists in STATIC_CREDIT_COSTS (or is a whole-run quote of a priced rate) with matching cost", () => {
    const mismatches: string[] = []
    for (const entry of Object.values(MODEL_CATALOG)) {
      for (const variant of entry.pricing) {
        const expected = staticFigureOf(variant.identifier, entry.id)
        if (expected === undefined) {
          mismatches.push(`MISSING in STATIC_CREDIT_COSTS: ${variant.identifier}`)
        } else if (expected !== variant.credits) {
          mismatches.push(
            `MISMATCH ${variant.identifier}: catalog=${variant.credits} static=${expected}`,
          )
        }
      }
    }
    expect(mismatches).toEqual([])
  })

  // A whole-run quote id is accepted only for a rate the price table charges a
  // multiple of, at a unit count its runs can have; anything else still fails.
  it("accepts a whole-run quote id only for a priced per-unit rate of the model listing it", () => {
    const S25 = "seedance-2-5-extend"
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s:9u", S25)).toBe(1710)
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s", S25)).toBe(190)
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s:2.9u", S25)).toBe(551) // the fewest a run can be: 1.8 s sent + 4 s added
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s:2.5u", S25)).toBeUndefined() // under the fewest a run can be
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s:0.5u", S25)).toBeUndefined()
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s:99u", S25)).toBeUndefined() // past the most a run can be
    expect(staticFigureOf("seedance-2-5-extend:8s:720p:9u", S25)).toBeUndefined() // not a per-unit rate
    expect(staticFigureOf("not-a-model:9u", S25)).toBeUndefined()
    // Another model's rate, listed under this one: priced by the table, but not this model's price.
    expect(parseRateQuoteCreditId("topaz-video:per-unit:5u")).toBeDefined()
    expect(staticFigureOf("topaz-video:per-unit:5u", S25)).toBeUndefined()
    expect(staticFigureOf("seedance-2-5-extend:720p:per-2s:9u", "seedance-2-0-extend")).toBeUndefined()
  })

  it("every featured model has a description and useCases", () => {
    for (const entry of Object.values(MODEL_CATALOG)) {
      if (!entry.featured) continue
      expect(entry.description.length, `${entry.id} description`).toBeGreaterThan(10)
      expect(entry.useCases.length, `${entry.id} useCases`).toBeGreaterThan(0)
    }
  })

  it("every recommendation references a real catalog id that isn't mcpHidden", () => {
    const ids = new Set(Object.keys(MODEL_CATALOG))
    for (const rec of MODEL_RECOMMENDATIONS) {
      for (const id of rec.modelIds) {
        expect(ids.has(id), `recommendation references unknown id: ${id}`).toBe(true)
        expect(
          MODEL_CATALOG[id]?.mcpHidden,
          `recommendation references hidden id: ${id}`,
        ).not.toBe(true)
      }
    }
  })

  it("listModels filters by kind / mode / family", () => {
    const images = listModels({ kind: "image" })
    expect(images.every((m) => m.kind === "image")).toBe(true)
    expect(images.length).toBeGreaterThan(0)

    const i2v = listModels({ kind: "video", mode: "i2v" })
    expect(i2v.every((m) => m.modes.includes("i2v"))).toBe(true)
    expect(i2v.length).toBeGreaterThan(0)

    const google = listModels({ family: "google" })
    expect(google.every((m) => m.family.toLowerCase() === "google")).toBe(true)
  })

  it("groupByFamily produces non-empty groups", () => {
    const grouped = groupByFamily(listModels({ kind: "image" }))
    expect(grouped.length).toBeGreaterThan(2)
    for (const g of grouped) {
      expect(g.models.length).toBeGreaterThan(0)
    }
  })
})

describe("validateModelInput", () => {
  it("returns null when input is empty or matches the model", () => {
    expect(validateModelInput("nano-banana-pro", {})).toBeNull()
    expect(
      validateModelInput("nano-banana-pro", { aspectRatio: "9:16", resolution: "4K" }),
    ).toBeNull()
  })

  it("flags an aspect_ratio the model doesn't support", () => {
    const issue = validateModelInput("gpt-image", { aspectRatio: "21:9" })
    expect(issue?.field).toBe("aspectRatio")
    expect(issue?.message).toMatch(/does not support aspect_ratio "21:9"/)
    expect(issue?.allowed).toContain("3:2")
  })

  it("flags a resolution on a model that has no resolution lever", () => {
    // Base nano-banana doesn't expose resolution.
    const issue = validateModelInput("nano-banana", { resolution: "4K" })
    expect(issue?.field).toBe("resolution")
    expect(issue?.message).toMatch(/does not have a resolution lever/)
  })

  it("flags a duration the video model doesn't support", () => {
    // VEO 3 is fixed 8s.
    const issue = validateModelInput("veo3_lite", { duration: 5 })
    expect(issue?.field).toBe("duration")
    expect(issue?.allowed).toContain(8)
  })

  it("ignores unknown model ids (route handler catches those)", () => {
    expect(validateModelInput("totally-fake-model", { aspectRatio: "21:9" })).toBeNull()
  })
})

describe("MCP tool enums match catalog modes", () => {
  // Imports here so the module-load-time enum builders run with the latest
  // catalog state (these arrays are frozen at import).
  it("only permits Lite to derive its prices from Smart analysis rows", () => {
    expect(staticFigureOf("video-analysis:lite:60s", "lite-video-analysis")).toBe(327)
    expect(staticFigureOf("video-analysis:lite:60s", "other")).toBeUndefined()
    expect(staticFigureOf("video-analysis:smart:25s", "lite-video-analysis")).toBeUndefined()
  })

  it("every catalog t2i image model is in the route's IMAGE_GEN_PROVIDERS", async () => {
    const { IMAGE_GEN_PROVIDERS } = await import("@nodaro/shared/models")
    const t2iIds = listModels({ kind: "image", mode: "t2i" }).map((m) => m.id)
    const missing = t2iIds.filter((id) => !IMAGE_GEN_PROVIDERS.includes(id as never))
    expect(missing).toEqual([])
  })

  it("only permits Lite to derive its prices from Smart analysis rows", () => {
    expect(staticFigureOf("video-analysis:lite:60s", "lite-video-analysis")).toBe(327)
    expect(staticFigureOf("video-analysis:lite:60s", "other")).toBeUndefined()
    expect(staticFigureOf("video-analysis:smart:25s", "lite-video-analysis")).toBeUndefined()
  })

  it("every catalog i2i + edit image model is in IMAGE_I2I_PROVIDERS or IMAGE_EDIT_PROVIDERS", async () => {
    const { IMAGE_I2I_PROVIDERS, IMAGE_EDIT_PROVIDERS } = await import("@nodaro/shared/models")
    const i2iIds = listModels({ kind: "image" })
      .filter((m) => m.modes.includes("i2i") || m.modes.includes("edit"))
      .map((m) => m.id)
    const allowed = new Set<string>([
      ...IMAGE_I2I_PROVIDERS,
      ...IMAGE_EDIT_PROVIDERS,
    ])
    const missing = i2iIds.filter((id) => !allowed.has(id))
    expect(missing).toEqual([])
  })

  it("only permits Lite to derive its prices from Smart analysis rows", () => {
    expect(staticFigureOf("video-analysis:lite:60s", "lite-video-analysis")).toBe(327)
    expect(staticFigureOf("video-analysis:lite:60s", "other")).toBeUndefined()
    expect(staticFigureOf("video-analysis:smart:25s", "lite-video-analysis")).toBeUndefined()
  })

  it("every catalog t2v + i2v video model is in TEXT_TO_VIDEO_PROVIDERS or IMAGE_TO_VIDEO_PROVIDERS", async () => {
    const { IMAGE_TO_VIDEO_PROVIDERS, TEXT_TO_VIDEO_PROVIDERS } = await import("@nodaro/shared/models")
    const ids = listModels({ kind: "video" })
      .filter((m) => m.modes.includes("i2v") || m.modes.includes("t2v"))
      .map((m) => m.id)
    const allowed = new Set<string>([
      ...IMAGE_TO_VIDEO_PROVIDERS,
      ...TEXT_TO_VIDEO_PROVIDERS,
    ])
    const missing = ids.filter((id) => !allowed.has(id))
    expect(missing).toEqual([])
  })
})

describe("list_models — the Gemini speech models (decided 2026-11-12)", () => {
  it("lists each with its flat row and its per-1,000-characters rate row, after the ElevenLabs models", () => {
    const rows = listModels({ kind: "audio", mode: "tts" }).filter((m) => m.id.startsWith("gemini-"))
    expect(rows.map((m) => [m.id, m.pricing.map((p) => [p.identifier, p.credits])])).toEqual([
      ["gemini-3-8-flash-lite-tts", [["gemini-3-8-flash-lite-tts", 4], ["gemini-3-8-flash-lite-tts:per-1k-chars", 4]]],
      ["gemini-3-8-flash-tts", [["gemini-3-8-flash-tts", 6], ["gemini-3-8-flash-tts:per-1k-chars", 6]]],
      ["gemini-3-1-flash-tts", [["gemini-3-1-flash-tts", 13], ["gemini-3-1-flash-tts:per-1k-chars", 13]]],
      ["gemini-2-5-pro-tts", [["gemini-2-5-pro-tts", 16], ["gemini-2-5-pro-tts:per-1k-chars", 16]]],
    ])
  })
})

describe("list_models — the speech rows the existing models serve", () => {
  it("the four existing text-to-speech catalog rows are exactly what they were before v4 Turbo was added (decided 2026-10-06)", () => {
    // Characterization written BEFORE the new entry landed: the new id is filtered
    // out, so this passes both before and after — what it pins is that nothing
    // about the four existing rows (id, label, both price rows, the star) moved.
    // The Gemini models (decided 2026-11-12) are filtered out the same way: they add rows, they move none.
    const rows = listModels({ kind: "audio", mode: "tts" }).filter((m) => m.id !== "elevenlabs-v4-turbo" && !m.id.startsWith("gemini-"))
    expect(rows.map((m) => [m.id, m.label, m.pricing.map((p) => [p.identifier, p.credits]), m.featured ?? false])).toEqual([
      ["elevenlabs-v3", "ElevenLabs v3", [["elevenlabs-v3", 30], ["elevenlabs-v3:per-100-chars", 4]], false],
      ["elevenlabs-v4", "ElevenLabs v4", [["elevenlabs-v4", 30], ["elevenlabs-v4:per-100-chars", 4]], true],
      ["elevenlabs-turbo", "ElevenLabs Turbo v2.5", [["elevenlabs-turbo", 15], ["elevenlabs-turbo:per-100-chars", 2]], false],
      ["elevenlabs-multilingual", "ElevenLabs Multilingual v2", [["elevenlabs-multilingual", 30], ["elevenlabs-multilingual:per-100-chars", 4]], false],
    ])
  })
})
