// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * A voice model priced by length is shown per minute of voice (decided on 6
 * December 2026): its rate row reads as a minute, estimated from characters
 * (1,000 a minute, the page's own count, more than the script estimate's 720),
 * at exactly what a request of 1,000 characters is charged, by the same price
 * table the routes' checks read; its counts are minutes. A minute stated is
 * never cheaper than a minute by the script estimate. While length pricing is
 * off no such row is priced, and the model is shown per request, as before.
 */
import { describe, expect, it, vi } from "vitest"

const flag = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/config.js")>()
  return { ...orig, speechLengthPricingEnabled: () => flag.on }
})

import {
  estimateScriptDurationSec,
  parseSpeechQuoteCreditId,
  speechCreditsFor,
  speechPriceUnits,
  speechQuoteCreditId,
  speechUnitCreditId,
} from "@nodaro/shared/credits"
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { PRICING_PAGE_VOICE_CHARS_PER_MINUTE } from "@nodaro/shared/pricing-page"
import { STATIC_CREDIT_COSTS, chargedCredits } from "@/ee/billing/credits.js"
import { statedPriceTable } from "@/ee/billing/stated-prices.js"
import { requestsOf, tableModels, tableRequestsOf, type ModelsContext, type PriceRowFacts } from "../models.js"
import { VOICE_MINUTE_UNIT, voiceMinuteQuoteId } from "../voice-minute.js"

function ctxOf(): ModelsContext {
  const table = statedPriceTable()
  return {
    catalog: Object.values(MODEL_CATALOG),
    priceRows: new Map<string, PriceRowFacts>(Object.keys(STATIC_CREDIT_COSTS).map((id) => [id, { isEnabled: true, tierRestriction: null }])),
    chargedOf: (id) => {
      try {
        const credits = chargedCredits(table, id)
        return typeof credits === "number" && Number.isFinite(credits) ? credits : null
      } catch {
        return null
      }
    },
    plans: [{ id: "pro", credits: 1000 }],
    packs: [{ id: "small", credits: 500 }],
    logos: new Map(),
  }
}

/** The speech models whose rate in characters the page lists: every voice model priced by length. */
const SPEECH: readonly ModelCatalogEntry[] = Object.values(MODEL_CATALOG).filter((entry) =>
  entry.pricing.some((p) => p.identifier === speechUnitCreditId(entry.id) && parseSpeechQuoteCreditId(speechQuoteCreditId(entry.id, 8)) !== undefined),
)

/** The most characters the script estimate reads as one minute or less (`estimateScriptDurationSec`, 12 a second at normal speed). */
function estimateMinuteChars(): number {
  let chars = 0
  while (estimateScriptDurationSec("x".repeat(chars + 1)) <= 60) chars++
  return chars
}

describe("a minute of voice", () => {
  it("is 1,000 characters, the page's own count, more than a minute by the script estimate (720)", () => {
    expect(PRICING_PAGE_VOICE_CHARS_PER_MINUTE).toBe(1000)
    expect(estimateMinuteChars()).toBe(720)
    expect(PRICING_PAGE_VOICE_CHARS_PER_MINUTE).toBeGreaterThan(estimateMinuteChars())
    expect(VOICE_MINUTE_UNIT).toEqual({ kind: "minutes", per: 1, estimate: { from: "characters", charactersPerMinute: 1000 } })
  })
})

describe("a voice model priced by length, while length pricing is on", () => {
  it("covers every such model in the catalog (the check is not vacuous)", () => {
    expect(SPEECH.length).toBeGreaterThanOrEqual(8)
    expect(SPEECH.map((entry) => entry.id)).toEqual(expect.arrayContaining(["elevenlabs-v3", "elevenlabs-dialogue", "gemini-3-8-flash-tts"]))
  })

  it("lists its rate as one minute of voice, under its rate's price id, at exactly what a request of 1,000 characters is charged", () => {
    flag.on = true
    const ctx = ctxOf()
    const table = statedPriceTable()
    for (const entry of SPEECH) {
      const rateId = speechUnitCreditId(entry.id)
      const row = tableRequestsOf(entry, ctx).find((request) => request.priceId === rateId)
      expect(row?.read.unit, entry.id).toEqual(VOICE_MINUTE_UNIT)
      // The charge of a 1,000-character request: its started hundreds (at least 8) at the rate row, rounded up once, then charged.
      const quoteId = speechQuoteCreditId(entry.id, speechPriceUnits(PRICING_PAGE_VOICE_CHARS_PER_MINUTE))
      const base = speechCreditsFor(entry.id, PRICING_PAGE_VOICE_CHARS_PER_MINUTE, STATIC_CREDIT_COSTS[rateId]!)
      expect(table.base(quoteId), entry.id).toBe(base)
      expect(row?.credits, entry.id).toBe(table.charge(quoteId, base))
      expect(row?.credits, entry.id).toBe(ctx.chargedOf(quoteId))
    }
  })

  it("prices a minute at 10 hundreds, as the docs' example states", () => {
    expect(speechPriceUnits(PRICING_PAGE_VOICE_CHARS_PER_MINUTE)).toBe(10)
    const ctx = ctxOf()
    const v3 = requestsOf(MODEL_CATALOG["elevenlabs-v3"]!, ctx).find((request) => request.priceId === "elevenlabs-v3:per-100-chars")
    expect(v3?.credits).toBe(ctx.chargedOf("elevenlabs-v3:per-100-chars:10u"))
  })

  it("never states a minute cheaper than the charge of a request a minute long by the script estimate", () => {
    const ctx = ctxOf()
    const estimated = speechPriceUnits(estimateMinuteChars())
    for (const entry of SPEECH) {
      const row = tableRequestsOf(entry, ctx).find((request) => request.priceId === speechUnitCreditId(entry.id))
      expect(row?.credits, entry.id).toBeGreaterThanOrEqual(ctx.chargedOf(speechQuoteCreditId(entry.id, estimated))!)
    }
  })

  it("counts each plan's and pack's credits in minutes of voice, rounded down", () => {
    const ctx = ctxOf()
    const row = tableModels(new Set(), ctx).find((model) => model.priceId === "elevenlabs-v3:per-100-chars")
    expect(row?.unit).toEqual(VOICE_MINUTE_UNIT)
    expect(row?.perPlan.pro).toBe(Math.floor(1000 / row!.credits))
    expect(row?.perPack.small).toBe(Math.floor(500 / row!.credits))
  })

  it("never reads another row as a minute: a price per request, a model's other rows, or a model that is not a speech model", () => {
    expect(voiceMinuteQuoteId("elevenlabs-v3", "elevenlabs-v3", { kind: "result" })).toBeNull()
    expect(voiceMinuteQuoteId("tts", "tts:per-100-chars", { kind: "characters", per: 100 })).toBeNull()
    expect(voiceMinuteQuoteId("elevenlabs-v3", "elevenlabs-v4:per-100-chars", { kind: "characters", per: 100 })).toBeNull()
    expect(voiceMinuteQuoteId("gemini-3-8-flash-tts", "gemini-3-8-flash-tts:per-1k-chars", { kind: "characters", per: 1000 })).toBe("gemini-3-8-flash-tts:per-100-chars:10u")
  })
})

describe("while length pricing is off", () => {
  it("prices no minute of voice, and lists the model per request, as before", () => {
    flag.on = false
    try {
      const ctx = ctxOf()
      for (const entry of SPEECH) {
        const rows = tableRequestsOf(entry, ctx)
        expect(rows.some((request) => request.read.unit.kind === "minutes"), entry.id).toBe(false)
        expect(rows.map((request) => request.priceId), entry.id).toContain(entry.id)
      }
    } finally {
      flag.on = true
    }
  })
})
