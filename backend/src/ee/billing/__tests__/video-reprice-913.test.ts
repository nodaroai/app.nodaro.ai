// @test-units-by-name names no node type: it reads Seedance 2.5 price rows by id
import { describe, expect, it } from "vitest"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { applyMarkupPercent } from "../service-margin.js"

/**
 * Seedance 2.5's fixed price list (migration 913): the rows with no reference
 * video at 480p, 720p and 1080p, 4-30 s.
 *
 * The list is scaled from the figures below: what a run of these was charged
 * on the hosted deployment on 2026-12-07 (`POST /v1/credits/model-costs`, the
 * model then priced on its route, not from these rows; the rows themselves
 * held the seeded figures, 350 for 5 s at 480p). Each row now charges that figure × 264 /
 * 242, rounded up, never down (5 s at 480p: 242 → 264), and its base is the
 * smallest whose charged price at the hosted markup (`cost_markup_percent`,
 * 10) reaches it. The bare id is the 8 s 720p row. The reference rows, the
 * 4K rows and the finalize rows did not move.
 *
 * Wan 3.0, repriced by the same migration, is held by wan-3-pricing.test.ts.
 */
const HOSTED_MARKUP_PERCENT = 10
const charged = (base: number) => applyMarkupPercent(base, HOSTED_MARKUP_PERCENT)

const CHARGED_BEFORE: Record<string, readonly number[]> = {
  "480p": [198, 242, 297, 341, 385, 440, 484, 539, 583, 627, 682, 726, 770, 825, 869, 924, 968, 1012, 1067, 1111, 1155, 1210, 1254, 1298, 1353, 1397, 1452],
  "720p": [440, 539, 649, 759, 869, 979, 1078, 1188, 1298, 1408, 1518, 1617, 1727, 1837, 1947, 2057, 2156, 2266, 2376, 2486, 2596, 2695, 2805, 2915, 3025, 3135, 3234],
  "1080p": [1067, 1331, 1595, 1870, 2134, 2398, 2662, 2926, 3190, 3454, 3729, 3993, 4257, 4521, 4785, 5049, 5313, 5588, 5852, 6116, 6380, 6644, 6908, 7183, 7447, 7711, 7975],
}

function smallestBaseCharging(target: number): number {
  let base = Math.floor((target * 100) / (100 + HOSTED_MARKUP_PERCENT)) - 2
  while (charged(base) < target) base++
  return base
}

describe("Seedance 2.5 price list (migration 913)", () => {
  for (const [res, before] of Object.entries(CHARGED_BEFORE)) {
    it(`${res}: every length 4-30 s charges its former price × 264 / 242, rounded up`, () => {
      before.forEach((was, i) => {
        const id = `seedance-2-5:${i + 4}s:${res}`
        const target = Math.ceil((was * 264) / 242)
        expect(STATIC_CREDIT_COSTS[id], id).toBe(smallestBaseCharging(target))
        // A figure no base charges exactly (1068: 970 charges 1067, 971 charges 1069) is charged the next one up.
        expect(charged(STATIC_CREDIT_COSTS[id]!), id).toBeGreaterThanOrEqual(target)
        expect(charged(STATIC_CREDIT_COSTS[id]!) - target, id).toBeLessThanOrEqual(1)
      })
    })
  }

  it("5 s at 480p is charged 264", () => {
    expect(charged(STATIC_CREDIT_COSTS["seedance-2-5:5s:480p"]!)).toBe(264)
  })

  it("the bare id is the 8 s 720p row", () => {
    expect(STATIC_CREDIT_COSTS["seedance-2-5"]).toBe(STATIC_CREDIT_COSTS["seedance-2-5:8s:720p"])
  })
})
