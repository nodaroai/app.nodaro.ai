// @test-units-by-name names no node type: it prices Seedance 2.6 and 2.6 Flash reference-video and extend runs by their credit ids
/**
 * Seedance 2.6 and 2.6 Flash are priced per exact billed second (decided
 * 2026-12-21): a run with a reference video, a Flash edit and a Flash extend
 * are held and charged at the billed seconds × the model's rate per second,
 * rounded UP to a whole credit once — no 8-second row ÷ 8, no 2-second units.
 * The rates are not whole credits, so each is stored as the price of 2,000
 * seconds (the fewest seconds that make all five whole). Every figure below is
 * BASE credits (before the deployment's markup).
 */
import { describe, expect, it } from "vitest"
import { seedanceExtendSourceCreditId, seedanceExtendFullWindowCreditId } from "@nodaro/shared/credits"
import { seedanceExtendPrice } from "@nodaro/render-rules"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { seedance2RefVideoBaseCredits, SEEDANCE_REF_VIDEO_RATE_ROW_SECONDS, seedanceRefVideoRateRowId } from "../seedance2-ref-video-credits.js"
import { seedance2RefVideoQuote } from "../seedance2-ref-video-quote.js"
import { routedPriceIdOf } from "../video-route-listing.js"
import { parseQuoteCreditId, quoteBaseCredits } from "../../../lib/unit-quote-rates.js"

/** The base of a whole-run quote id, read back as every price lookup reads it. */
function quotedBase(id: string): number {
  const parts = parseQuoteCreditId(id)
  expect(parts, id).toBeDefined()
  const row = STATIC_CREDIT_COSTS[parts!.rateId]
  expect(row, parts!.rateId).toBeDefined()
  return quoteBaseCredits(row!, parts!.units, parts!.rowUnits ?? 1)
}

describe("the rate rows: the price of 2,000 billed seconds, each decided rate exactly", () => {
  it("Seedance 2.6 at 720p / 1080p / 4K and Seedance 2.6 Flash at 720p / 1080p", () => {
    expect(SEEDANCE_REF_VIDEO_RATE_ROW_SECONDS).toBe(2000)
    expect(seedanceRefVideoRateRowId("seedance-2-6", "720p")).toBe("seedance-2-6:720p-ref:per-2000s")
    expect(STATIC_CREDIT_COSTS["seedance-2-6:720p-ref:per-2000s"]).toBe(128635) // 64.3175 a second
    expect(STATIC_CREDIT_COSTS["seedance-2-6:1080p-ref:per-2000s"]).toBe(318247) // 159.1235
    expect(STATIC_CREDIT_COSTS["seedance-2-6:4k-ref:per-2000s"]).toBe(528629) // 264.3145
    expect(STATIC_CREDIT_COSTS["seedance-2-6-flash:720p-ref:per-2000s"]).toBe(51409) // 25.7045
    expect(STATIC_CREDIT_COSTS["seedance-2-6-flash:1080p-ref:per-2000s"]).toBe(102970) // 51.485
    // The extend at Flash's rates, on rows of its own; its two-second rows are gone.
    expect(STATIC_CREDIT_COSTS["seedance-2-6-flash-extend:720p:per-2000s"]).toBe(51409)
    expect(STATIC_CREDIT_COSTS["seedance-2-6-flash-extend:1080p:per-2000s"]).toBe(102970)
    expect(STATIC_CREDIT_COSTS["seedance-2-6-flash-extend:720p:per-2s"]).toBeUndefined()
    expect(STATIC_CREDIT_COSTS["seedance-2-6-flash-extend:1080p:per-2s"]).toBeUndefined()
  })
})

describe("Seedance 2.6 Flash Extend: billed seconds × the Flash rate, rounded up once", () => {
  it("+8 s on a 10 s tail at 720p: 18 billed seconds = 463 (two-second units made it 468)", () => {
    const price = seedanceExtendPrice({ provider: "seedance-2-6-flash-extend", duration: 8, resolution: "720p", sourcePictureSec: 10 })
    expect(price.rateId).toBe("seedance-2-6-flash-extend:720p:per-2000s")
    expect(quoteBaseCredits(STATIC_CREDIT_COSTS[price.rateId]!, price.units)).toBe(463)
    // The whole-run quote id a client names, read back as the price lookups read it.
    const id = seedanceExtendSourceCreditId(10, 8, "720p", "seedance-2-6-flash-extend")!
    expect(quotedBase(id)).toBe(463)
    expect(quotedBase(seedanceExtendFullWindowCreditId(8, "720p", "seedance-2-6-flash-extend"))).toBe(463)
  })

  it("+4 s on a 2 s source at 720p: billed the 5/3 floor, 7 s = 180 (two-second units made it 182)", () => {
    const price = seedanceExtendPrice({ provider: "seedance-2-6-flash-extend", duration: 4, resolution: "720p", sourcePictureSec: 2 })
    expect(quoteBaseCredits(STATIC_CREDIT_COSTS[price.rateId]!, price.units)).toBe(180)
    expect(quotedBase(seedanceExtendSourceCreditId(2, 4, "720p", "seedance-2-6-flash-extend")!)).toBe(180)
  })

  it("a measured, fractional source: 8.3 s sent + 8 s added = 16.3 billed seconds = ceil(418.98) = 419", () => {
    const id = seedanceExtendSourceCreditId(8.3, 8, "720p", "seedance-2-6-flash-extend")!
    expect(quotedBase(id)).toBe(419)
    const price = seedanceExtendPrice({ provider: "seedance-2-6-flash-extend", duration: 8, resolution: "720p", sourcePictureSec: 8.3 })
    expect(quoteBaseCredits(STATIC_CREDIT_COSTS[price.rateId]!, price.units)).toBe(419)
  })

  it("1080p: +8 s on a 10 s tail = ceil(18 × 51.485) = 927", () => {
    expect(quotedBase(seedanceExtendSourceCreditId(10, 8, "1080p", "seedance-2-6-flash-extend")!)).toBe(927)
  })

  it("the run's ids still name Seedance 2.6 Flash's extend to the route", () => {
    expect(routedPriceIdOf("seedance-2-6-flash-extend:720p:per-2000s")).toMatchObject({ model: "seedance-2-6-flash", kind: "extend", resolution: "720p" })
    expect(routedPriceIdOf("seedance-2-6-flash-extend:1080p:per-2000s")).toMatchObject({ model: "seedance-2-6-flash", kind: "extend", resolution: "1080p" })
  })

  it("Seedance 2.5 Flash Extend keeps its two-second rows", () => {
    const price = seedanceExtendPrice({ provider: "seedance-2-5-flash-extend", duration: 8, resolution: "720p", sourcePictureSec: 10 })
    expect(price.rateId).toBe("seedance-2-5-flash-extend:720p:per-2s")
    expect(price.units).toBe(9)
  })
})

describe("a Seedance 2.6 / 2.6 Flash run with a reference video: billed seconds × the rate, rounded up once", () => {
  const base = (provider: string, resolution: string, outputDurationSec: number, inputVideoDurationSec: number) =>
    seedance2RefVideoBaseCredits({ provider, resolution, outputDurationSec, inputVideoDurationSec })

  it("Flash 720p, 4 s with a 2 s clip: the 5/3 floor, 7 s = 180 (the 8 s row ÷ 8 made it 181)", () => {
    expect(base("seedance-2-6-flash", "720p", 4, 2)).toBe(180)
  })

  it("a fractional clip is billed as measured: 2.6 720p, 8 s + 12.2 s = ceil(20.2 × 64.3175) = 1300", () => {
    expect(base("seedance-2-6", "720p", 8, 12.2)).toBe(1300)
  })

  it("2.6 4K, 8 s with a 30 s clip: ceil(38 × 264.3145) = 10044", () => {
    expect(base("seedance-2-6", "4k", 8, 30)).toBe(10044)
  })

  it("whole billed seconds land on the per-length rows (each already ceil(N × the rate))", () => {
    for (const [provider, res] of [["seedance-2-6", "720p"], ["seedance-2-6", "1080p"], ["seedance-2-6", "4k"], ["seedance-2-6-flash", "720p"], ["seedance-2-6-flash", "1080p"]] as const) {
      for (const n of [8, 14, 30]) {
        // n billed seconds: an n-second output with no clip seconds above the floor is not reachable, so bill it as output + clip.
        expect(base(provider, res, 4, n - 4), `${provider} ${res} ${n}`).toBe(Math.max(STATIC_CREDIT_COSTS[`${provider}:${n}s:${res}-ref`]!, STATIC_CREDIT_COSTS[`${provider}:7s:${res}-ref`]!))
      }
    }
  })

  it("the quote and the estimate price the same run at the same figure", () => {
    const quote = seedance2RefVideoQuote({
      provider: "seedance-2-6-flash", resolution: "720p", duration: 4, draft: false, referenceTaskType: undefined,
      durationsSec: [2], unknownClips: 0, charge: (_id, b) => b,
    })
    expect(quote.credits).toBe(180)
  })

  it("Seedance 2.5 keeps its 8 s row ÷ 8", () => {
    const row = STATIC_CREDIT_COSTS["seedance-2-5:8s:720p-ref"]!
    expect(base("seedance-2-5", "720p", 8, 12.2)).toBe(Math.ceil((row / 8) * 20.2))
  })
})
