import { describe, it, expect } from "vitest"
import { MODEL_CATALOG, VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import { buildVideoCreditModelIdentifier, usdToCredits } from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import {
  billedRefVideoSeconds,
  seedance2RefVideoBaseCredits,
  seedance2RefVideoBaseCreditsFromDurations,
} from "../seedance2-ref-video-credits.js"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS } from "../../../providers/kie/models.js"

/**
 * Seedance 2, Seedance 2 Fast and Seedance 2 Mini have one row for every second
 * of length, 4 to 15, at each resolution they render, with and without a
 * reference video. The expected rows, one per length from 4 s to 15 s.
 */
const LENGTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
const ROWS: Record<string, Record<string, readonly number[]>> = {
  "seedance-2": {
    "480p": [190, 240, 290, 340, 380, 430, 480, 530, 570, 620, 670, 720],
    "480p-ref": [120, 150, 180, 210, 230, 260, 290, 320, 350, 380, 410, 440],
    "720p": [410, 520, 620, 720, 820, 930, 1030, 1130, 1230, 1340, 1440, 1540],
    "720p-ref": [250, 320, 380, 440, 500, 570, 630, 690, 750, 820, 880, 940],
    "1080p": [1020, 1280, 1530, 1790, 2040, 2300, 2550, 2810, 3060, 3320, 3570, 3830],
    "1080p-ref": [620, 780, 930, 1090, 1240, 1400, 1550, 1710, 1860, 2020, 2170, 2330],
    "4k": [2080, 2600, 3120, 3640, 4160, 4680, 5200, 5720, 6240, 6760, 7280, 7800],
    "4k-ref": [1280, 1600, 1920, 2240, 2560, 2880, 3200, 3520, 3840, 4160, 4480, 4800],
  },
  "seedance-2-fast": {
    "480p": [120, 150, 180, 210, 240, 270, 300, 330, 360, 390, 410, 440],
    "480p-ref": [70, 90, 110, 120, 140, 160, 170, 190, 210, 230, 240, 260],
    "720p": [250, 310, 380, 440, 500, 560, 620, 690, 750, 810, 870, 930],
    "720p-ref": [150, 190, 230, 270, 300, 340, 380, 420, 450, 490, 530, 570],
  },
  "seedance-2-mini": {
    "480p": [40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150],
    "480p-ref": [30, 30, 40, 50, 50, 60, 60, 70, 80, 80, 90, 90],
    "720p": [90, 110, 130, 150, 170, 190, 210, 230, 250, 270, 290, 310],
    "720p-ref": [50, 70, 80, 90, 100, 120, 130, 140, 150, 170, 180, 190],
  },
}
const MODELS = Object.keys(ROWS)
const LADDERS = MODELS.flatMap((model) => Object.entries(ROWS[model]!).map(([tier, credits]) => ({ model, tier, credits })))
const REF_LADDERS = LADDERS.filter((l) => l.tier.endsWith("-ref"))

const row = (model: string, seconds: number, tier: string) => STATIC_CREDIT_COSTS[`${model}:${seconds}s:${tier}`]
const priceId = (model: string, duration?: number, resolution?: string, hasVideoRef = false) =>
  buildVideoCreditModelIdentifier(model, duration, undefined, undefined, undefined, resolution, hasVideoRef)

describe("Seedance 2, Fast and Mini: one row per second of length", () => {
  it.each(LADDERS)("$model $tier, 4 to 15 s", ({ model, tier, credits }) => {
    expect(LENGTHS.map((s) => row(model, s, tier))).toEqual(credits)
  })

  it("lists every resolution the catalog offers, and every length", () => {
    for (const model of MODELS) {
      const { resolutions, durations } = MODEL_CATALOG[model]!
      expect(Object.keys(ROWS[model]!).filter((t) => !t.endsWith("-ref")), model).toEqual(resolutions)
      expect(durations, model).toEqual(LENGTHS)
    }
  })

  it("Fast and Mini render 480p and 720p only: no 1080p or 4K row", () => {
    const strays = Object.keys(STATIC_CREDIT_COSTS).filter((id) => /^seedance-2-(fast|mini):.*(1080p|4k)/.test(id))
    expect(strays).toEqual([])
  })
})

describe("what a run of the family is priced on", () => {
  it.each(LADDERS)("$model $tier: each length is priced on its own row", ({ model, tier, credits }) => {
    const resolution = tier.replace("-ref", "")
    LENGTHS.forEach((seconds, i) => {
      const id = priceId(model, seconds, resolution, tier.endsWith("-ref"))
      expect(id).toBe(`${model}:${seconds}s:${tier}`)
      expect(STATIC_CREDIT_COSTS[id], id).toBe(credits[i])
    })
  })

  it.each(MODELS)("%s with no resolution is priced at the 720p it renders, at every length", (model) => {
    for (const seconds of LENGTHS) {
      expect(priceId(model, seconds)).toBe(`${model}:${seconds}s:720p`)
      expect(priceId(model, seconds, undefined, true)).toBe(`${model}:${seconds}s:720p-ref`)
    }
  })

  it.each(MODELS)("%s with nothing set is 8 seconds at 720p, and so is the id with no length", (model) => {
    expect(priceId(model)).toBe(`${model}:8s:720p`)
    expect(STATIC_CREDIT_COSTS[model]).toBe(row(model, 8, "720p"))
  })

  it.each(MODELS)("%s at an automatic length is held at its longest clip, 15 s", (model) => {
    for (const resolution of MODEL_CATALOG[model]!.resolutions!) {
      expect(priceId(model, VIDEO_DURATION_AUTO, resolution)).toBe(`${model}:15s:${resolution}`)
    }
  })

  // Clients on an earlier version of the shared package ask for these four
  // lengths alone: 5 s as the 8 s row, 9 s as the 12 s row, 13 s as the 15 s row.
  it.each(MODELS)("%s: the four lengths an older client asks for are still priced", (model) => {
    for (const tier of Object.keys(ROWS[model]!)) {
      for (const seconds of [4, 8, 12, 15]) expect(row(model, seconds, tier), `${model}:${seconds}s:${tier}`).toBeGreaterThan(0)
    }
  })
})

/**
 * A run with a reference video is priced per second: the model's rate
 * (`videoSecondRateRow`), times the seconds it bills (its clips' and its own),
 * rounded up once.
 *
 * Every `-ref` row is that rate × its length, rounded up to the next ten. The
 * rate is therefore above (row − 10) ÷ length and at most row ÷ length, for
 * every length at once. A run at any billed total is the most it can be × those
 * seconds, and never a whole credit more: a rate read from a row that was
 * rounded up would add its rounding for every second.
 */
describe("a run with a reference video is charged every second it bills, at the model's rate", () => {
  /** The most the price per second behind a ladder can be: no row may be under it. */
  const mostPerSecond = (credits: readonly number[]) => Math.min(...credits.map((c, i) => c / LENGTHS[i]!))

  it.each(REF_LADDERS)("$model $tier: one price per second explains all twelve rows", ({ credits }) => {
    expect(Math.max(...credits.map((c, i) => (c - 10) / LENGTHS[i]!))).toBeLessThan(mostPerSecond(credits))
  })

  it.each(REF_LADDERS)("$model $tier: that price and less than a credit over it, at any length and any reference total", ({ model, tier, credits }) => {
    const resolution = tier.replace("-ref", "")
    const perSecond = mostPerSecond(credits)
    for (const outputDurationSec of LENGTHS) {
      // Reference totals of 1 to 15 s (the most the family takes), in twentieths of a second.
      for (let twentieths = 20; twentieths <= 300; twentieths++) {
        const inputVideoDurationSec = twentieths / 20
        const run = { provider: model, resolution, outputDurationSec, inputVideoDurationSec }
        const billed = billedRefVideoSeconds(model, outputDurationSec, inputVideoDurationSec)
        expect(billed).toBe(outputDurationSec + inputVideoDurationSec)
        const price = seedance2RefVideoBaseCredits(run)
        const over = price - perSecond * billed
        // 1e-9: binary noise (12.5 × 8.8 = 110.00000000000001), no part of a credit.
        if (over < -1e-9 || over >= 1) expect.fail(`${JSON.stringify(run)} is ${price}, against ${perSecond * billed}`)
        // The hold is that price, or more: the model may render the clip's own length.
        const hold = seedance2RefVideoBaseCreditsFromDurations({
          provider: model, resolution, outputDurationSec, requestedDuration: outputDurationSec, referenceTaskType: undefined, durationsSec: [inputVideoDurationSec],
        })
        if (hold < price) expect.fail(`${JSON.stringify(run)} holds ${hold}, under its price ${price}`)
      }
    }
  })
})

/**
 * The provider cost an adapter records when the task record names none. The
 * cost-shortfall check reads it against the charge and pauses a model after
 * repeated losses, so it must not be above what the cheapest run is charged.
 */
describe("the fallback cost of Fast and Mini is below their cheapest run", () => {
  it.each(["seedance-2-fast", "seedance-2-mini"])("%s", (model) => {
    // 4 s at 480p: plain, and with a 2 s reference clip.
    const cheapest = Math.min(
      row(model, 4, "480p")!,
      seedance2RefVideoBaseCredits({ provider: model, resolution: "480p", outputDurationSec: 4, inputVideoDurationSec: 2 }),
    )
    for (const map of [KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS]) {
      expect(usdToCredits(map[model]!.cost)).toBeLessThanOrEqual(cheapest)
      expect(map[model]!.cost).toBeGreaterThan(0)
    }
  })
})
