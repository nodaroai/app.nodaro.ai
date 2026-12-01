// @test-units-by-name names no node type: it reads the Seedance reference-video price ids a video route lists
import { describe, expect, it } from "vitest"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { routedPriceIdOf } from "../video-route-listing.js"
import { defaultChargedForListedId } from "../video-route-default-price.js"

/**
 * Admin → Video route's default-provider column prices the SAME run as the
 * route's listed price beside it. A route lists a `-ref` id as a whole run
 * whose reference video is as long as its output; the default provider's
 * `-ref` row is a per-second rate, and its reference run is held at
 * rate × (reference seconds + output seconds). Showing the row there made a
 * cheaper route look dearer on every reference row.
 */
const marks: string[] = []
const table = {
  base: (id: string) => STATIC_CREDIT_COSTS[id],
  // No markup, so the figures are base credits; the identifier each figure is marked up at is recorded.
  charge: (id: string, base: number) => (marks.push(id), base),
}
const priced = (id: string) => {
  marks.length = 0
  return defaultChargedForListedId(id, routedPriceIdOf(id)!, table)
}

describe("defaultChargedForListedId", () => {
  it("an id without a reference video is its own row", () => {
    expect(priced("seedance-2-5-hd:10s")).toBe(STATIC_CREDIT_COSTS["seedance-2-5-hd:10s"])
    expect(priced("seedance-2-5:10s:720p")).toBe(STATIC_CREDIT_COSTS["seedance-2-5:10s:720p"])
  })

  it("an HD finalize -ref id is a draft with a reference as long as itself: rate × (reference + output) seconds", () => {
    const perSec = STATIC_CREDIT_COSTS["seedance-2-5-hd:8s-ref"]! / 8
    expect(priced("seedance-2-5-hd:10s-ref")).toBe(Math.ceil(perSec * 20))
    // 1900 / 8 × 20: the finalize's per-second reference rate over 10 s of reference and 10 s of output.
    expect(priced("seedance-2-5-hd:10s-ref")).toBe(4750)
    // Never the rate row, which prices the output seconds alone.
    expect(priced("seedance-2-5-hd:10s-ref")).toBeGreaterThan(STATIC_CREDIT_COSTS["seedance-2-5-hd:10s-ref"]!)
    expect(marks).toEqual(["seedance-2-5-hd:10s-ref"])
  })

  it("a generation -ref id is a run with one reference video as long as its output, marked up at the id", () => {
    for (const [model, res] of [["seedance-2-5", "720p"], ["seedance-2-5", "1080p"], ["seedance-2-5-flash", "480p"], ["seedance-2", "720p"]] as const) {
      const sec = model === "seedance-2" ? 8 : 10
      const id = `${model}:${sec}s:${res}-ref`
      const perSec = STATIC_CREDIT_COSTS[`${model}:8s:${res}-ref`]! / 8
      expect(priced(id), id).toBe(Math.ceil(perSec * 2 * sec))
      expect(marks, id).toEqual([id])
    }
  })

  it("every -ref id a route can list prices as a finite whole run, at least its rate row, marked up at the id", () => {
    // The admin page lists every id the route offers: one that threw would fail the whole page (policy and holds included).
    const refIds = Object.keys(STATIC_CREDIT_COSTS).filter((id) => routedPriceIdOf(id)?.hasRefVideo === true)
    expect(refIds.length).toBeGreaterThan(100)
    for (const id of refIds) {
      const credits = priced(id)
      // Only an id that names no seconds has no whole run to price.
      if (credits === null) {
        expect(routedPriceIdOf(id)!.seconds, id).toBeUndefined()
        continue
      }
      expect(Number.isFinite(credits), id).toBe(true)
      expect(credits, id).toBeGreaterThanOrEqual(STATIC_CREDIT_COSTS[id]!)
      expect(marks, id).toEqual([id])
    }
  })

  it("null when the default provider does not price the id, or a -ref id names no seconds", () => {
    expect(defaultChargedForListedId("seedance-2-5:10s:720p-ref", routedPriceIdOf("seedance-2-5:10s:720p-ref")!, { base: () => undefined, charge: (_id, b) => b })).toBeNull()
    expect(defaultChargedForListedId("seedance-2-5:720p-ref", routedPriceIdOf("seedance-2-5:720p-ref")!, { base: () => 50, charge: (_id, b) => b })).toBeNull()
  })
})
