// @test-units-by-name names no node type: it reads routable video models' price ids
import { describe, expect, it } from "vitest"
import { defaultCostUsdOf } from "../admin-pricing.js"
import { CANONICAL_DEFAULT_SENDS, canonicalSendOf } from "../default-send-canonical.js"
import { defaultSendPriceId } from "../default-send-charge.js"
import { DEFAULT_SEND_COST, defaultSendCostUsd } from "../../../providers/kie/default-send-cost.js"

/**
 * `tk.adminPricing.get`'s `defaultCostUsd`: what the default provider bills for
 * the send a price id prices, read back through the canonical sends the
 * price-row check walks (default-send-canonical.ts) — one decoder, the figure
 * the default send's check uses for that very send.
 */
describe("the default provider's figure of a price id", () => {
  it("is, for every canonical send of the covered models, the cost of that send", () => {
    const mismatched: string[] = []
    for (const send of CANONICAL_DEFAULT_SENDS) {
      const id = defaultSendPriceId(send.provider, send.body)!
      const want = defaultSendCostUsd(send.provider, send.body)!
      const got = defaultCostUsdOf(id)
      if (got === undefined || Math.abs(got - want) > 1e-9) mismatched.push(`${id}: ${got} vs ${want}`)
    }
    expect(mismatched).toEqual([])
  })

  it("covers exactly the models with a cost entry", () => {
    expect([...new Set(CANONICAL_DEFAULT_SENDS.map((s) => s.provider))].sort()).toEqual(Object.keys(DEFAULT_SEND_COST).sort())
  })

  it("reads a few ids back to their send", () => {
    expect(defaultCostUsdOf("wan-3:5s:720p")).toBeCloseTo(0.4, 10)
    expect(defaultCostUsdOf("wan-3:30s:1080p")).toBeCloseTo(4.8, 10)
    // A Wan 3.0 row's figure is its send WITHOUT a reference video (the row's own length), whatever a run with clips is charged at it.
    for (const id of ["wan-3:15s:720p", "wan-3-prime:9s:480p"]) {
      const send = canonicalSendOf(id)!
      expect(send.body).not.toHaveProperty("reference_video_urls")
      expect(defaultCostUsdOf(id)).toBeCloseTo(defaultSendCostUsd(send.provider, send.body)!, 10)
    }
    expect(canonicalSendOf("seedance-2-5:8s:720p")).toMatchObject({ provider: "seedance-2-5", body: { duration: 8, resolution: "720p" } })
    expect(defaultCostUsdOf("pixverse-v7:60s:2k")).toBeCloseTo(60 * 0.267, 10)
    expect(defaultCostUsdOf("kling-4-5-preview:3s:480p")).toBeCloseTo(3 * 0.059, 10)
    expect(defaultCostUsdOf("kling-4-5-preview:45s:1080p")).toBeCloseTo(45 * 0.221, 10)
    // MiniMax H3: its 2K row carries no size segment; its 768P row does.
    expect(canonicalSendOf("minimax-h3:5s")).toMatchObject({ provider: "minimax-h3", body: { duration: 5, resolution: "2K" } })
    expect(defaultCostUsdOf("minimax-h3:8s")).toBeCloseTo(36.5 * 8 * 0.005, 10)
    expect(defaultCostUsdOf("minimax-h3:8s:768p")).toBeCloseTo(22.5 * 8 * 0.005, 10)
  })

  it("says nothing for an id it cannot read back with confidence", () => {
    for (const id of ["seedance-2-5:8s:720p-ref", "kling-4:5s:720p", "minimax-h3", "wan-3", "seedance-2-5-hd:8s", "not-a-model"]) {
      expect(defaultCostUsdOf(id), id).toBeUndefined()
    }
  })
})
