// @test-units-by-name it looks up only the video models' price rows, by id, never a node unit
/**
 * A run priced by the second (a reference clip's seconds with the output's, a
 * stitched run's segments, a replaced span) costs its model's rate × its
 * seconds, rounded up once. The rate is read from a price row, and the row has
 * to hold the rate itself: one that was rounded up to a whole price charges its
 * rounding again for every second of the run. Every figure is BASE credits
 * (before the deployment's markup).
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import {
  GVP_EXTEND_PROVIDERS,
  VIDEO_GEN_PROVIDERS,
  billsReferenceVideoInputPart,
  billsReferenceVideoOnOutputLadder,
  billsReferenceVideoSeconds,
  geminiOmniBillsSourceClip,
  isGeminiOmniPerSecondProvider,
  isMinimaxH3Provider,
} from "@nodaro/shared/models"
import { gvpOfferedResolutions, videoSecondRateRow } from "@nodaro/render-rules"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { minimaxH3BaseCredits } from "../minimax-h3-credits.js"
import { computeEditVideoProPricing, computeGenerateVideoProPricing } from "../video-pro-run-pricing.js"
import { seedance2RefVideoBaseCredits } from "../seedance2-ref-video-credits.js"

/** What the models with a rate row cost a second, with nothing rounded. */
const RATES = {
  "seedance-2-fast": { "480p": { plain: 29.25, ref: 17 }, "720p": { plain: 62, ref: 37.5 } },
  "seedance-2-mini": { "480p": { plain: 9.5, ref: 6 }, "720p": { plain: 20.5, ref: 12.5 } },
} as const
const RATED = Object.entries(RATES).flatMap(([provider, sizes]) =>
  Object.entries(sizes).map(([resolution, rate]) => ({ provider, resolution, ...rate })))

/** A run long enough to read its rate a second off: 1,000 s made from a 1,000 s clip. */
const refRateOf = (provider: string, resolution: string): number =>
  (isMinimaxH3Provider(provider)
    ? minimaxH3BaseCredits({ outputDurationSec: 1000, inputVideoDurationSec: 1000, referenceImageCount: 0, resolution })
    : seedance2RefVideoBaseCredits({ provider, resolution, outputDurationSec: 1000, inputVideoDurationSec: 1000 })) / 2000

describe("Seedance 2 Fast and Mini: billed seconds × the rate, rounded up once", () => {
  it("15 s made from a 15 s reference clip is 30 billed seconds", () => {
    const base = (provider: string, resolution: string) =>
      seedance2RefVideoBaseCredits({ provider, resolution, outputDurationSec: 15, inputVideoDurationSec: 15 })
    expect(base("seedance-2-fast", "480p")).toBe(510)
    expect(base("seedance-2-fast", "720p")).toBe(1125)
    expect(base("seedance-2-mini", "480p")).toBe(180)
    expect(base("seedance-2-mini", "720p")).toBe(375)
  })

  it("a fractional clip is billed as measured", () => {
    // 5 + 9.4 = 14.4 seconds.
    expect(seedance2RefVideoBaseCredits({ provider: "seedance-2-fast", resolution: "480p", outputDurationSec: 5, inputVideoDurationSec: 9.4 })).toBe(245)
    expect(seedance2RefVideoBaseCredits({ provider: "seedance-2-mini", resolution: "720p", outputDurationSec: 5, inputVideoDurationSec: 9.4 })).toBe(180)
  })

  it.each(RATED)("$provider at $resolution: a reference-video run, Generate Video Pro and Edit Video Pro read one rate", async ({ provider, resolution, plain, ref }) => {
    expect(refRateOf(provider, resolution)).toBe(ref)
    const pro = await computeGenerateVideoProPricing({ provider, resolution, durationSec: 60 })
    expect([pro.noRefPerSec, pro.refPerSec]).toEqual([plain, ref])
    const edit = await computeEditVideoProPricing({ provider, spanStart: 0, spanEnd: 8 })
    expect(edit.refPerSecByResolution[resolution]).toBe(ref)
  })

  it("Generate Video Pro, 60 s: the fee, 15 s at the plain rate, then the rest and each segment's tail at the reference rate", async () => {
    const reserve = async (provider: string, resolution: string) => (await computeGenerateVideoProPricing({ provider, resolution, durationSec: 60 })).reserveBase
    // Five segments, 62 s in all: 47 s after the first, and four 2 s tails.
    expect(await reserve("seedance-2-fast", "480p")).toBe(100 + Math.ceil(15 * 29.25) + 55 * 17)
    expect(await reserve("seedance-2-fast", "720p")).toBe(100 + 15 * 62 + Math.ceil(55 * 37.5))
    expect(await reserve("seedance-2-mini", "480p")).toBe(100 + Math.ceil(15 * 9.5) + 55 * 6)
    expect(await reserve("seedance-2-mini", "720p")).toBe(100 + Math.ceil(15 * 20.5) + Math.ceil(55 * 12.5))
  })
})

describe("the rate of every model priced by the second is its own", () => {
  /** Where a run's rate comes from, over every model and size: with a reference video, and Generate Video Pro's segments without one. */
  const readings = [
    ...(VIDEO_GEN_PROVIDERS as readonly string[])
      .filter((p) => isMinimaxH3Provider(p) || (billsReferenceVideoSeconds(p) && !billsReferenceVideoInputPart(p) &&
        !billsReferenceVideoOnOutputLadder(p) && !geminiOmniBillsSourceClip(p) && !isGeminiOmniPerSecondProvider(p)))
      .flatMap((provider) => (MODEL_CATALOG[provider]?.resolutions ?? []).map((resolution) => ({ provider, resolution, ref: true, rate: refRateOf(provider, resolution) }))),
    ...GVP_EXTEND_PROVIDERS.flatMap((provider) => gvpOfferedResolutions(provider).map((resolution) => {
      const row = videoSecondRateRow(provider, resolution, false)
      return { provider: provider as string, resolution, ref: false, rate: STATIC_CREDIT_COSTS[row.id]! / row.seconds }
    })),
  ]

  /** The row of one clip of `seconds`, at the size and with the reference its rate prices. */
  const clipRow = (r: { provider: string; resolution: string; ref: boolean }, seconds: number): number | undefined =>
    STATIC_CREDIT_COSTS[isMinimaxH3Provider(r.provider)
      ? `${r.provider}:${seconds}s${r.resolution === "768P" ? ":768p" : ""}`
      : `${r.provider}:${seconds}s:${r.resolution}${r.ref ? "-ref" : ""}`]

  /**
   * Prices that are no rate × the length, on purpose (their rows' notes in
   * credits.ts): Seedance 2.5 without a reference video has a fixed price for
   * each length below 4K, and Kling 4.0 Flash's 8-second row with one is
   * rounded up.
   */
  const pricedOnPurpose = (r: { provider: string; resolution: string; ref: boolean }) =>
    (r.provider === "seedance-2-5" && !r.ref && r.resolution !== "4k") || (r.provider === "kling-4-flash" && r.ref)

  it("each length's own price is that rate × the length, rounded up once", () => {
    expect(readings.length).toBeGreaterThan(20)
    const wrong: string[] = []
    for (const reading of readings) {
      if (pricedOnPurpose(reading)) continue
      const rows = (MODEL_CATALOG[reading.provider]?.durations ?? []).map(Number)
        .flatMap((seconds) => { const row = clipRow(reading, seconds); return row === undefined ? [] : [{ seconds, row }] })
      expect(rows.length, JSON.stringify(reading)).toBeGreaterThan(5)
      // Most models' prices are whole tens; Seedance 2.6's are whole credits.
      const step = rows.every(({ row }) => row % 10 === 0) ? 10 : 1
      for (const { seconds, row } of rows) {
        const price = Math.ceil((reading.rate * seconds) / step - 1e-9) * step
        if (price !== row) wrong.push(`${reading.provider} ${reading.resolution}${reading.ref ? "-ref" : ""} ${seconds}s: ${reading.rate} a second is ${price}, its price is ${row}`)
      }
    }
    expect(wrong).toEqual([])
  })

  /**
   * The check above cannot see a rounding that lands on a whole rate (Mini at
   * 480p, 9.5 a second, read as 10). So the models that take their rate from an
   * 8-second row are named here: before one joins them, its 8-second row has to
   * be 8 × its rate with nothing rounded. One whose row is rounded gets a rate
   * row (`videoSecondRateRow`) instead.
   */
  it("only these read their rate from an 8-second row", () => {
    const eight = readings.filter((r) => videoSecondRateRow(r.provider, r.resolution, r.ref).seconds === 8)
    expect([...new Set(eight.map((r) => r.provider))].sort()).toEqual([
      "kling-4", "kling-4-flash", "minimax-h3", "seedance-2", "seedance-2-5", "seedance-2-5-flash",
    ])
  })
})
