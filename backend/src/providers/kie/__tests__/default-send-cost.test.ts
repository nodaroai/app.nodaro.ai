// @test-units-by-name names no node type: it prices routable video models' sends by id
import { describe, expect, it } from "vitest"
import { ROUTABLE_VIDEO_MODELS } from "@nodaro/render-rules"
import { DEFAULT_SEND_COST, NO_DEFAULT_SEND_COST, defaultSendCostUsd, wan3CostUsd } from "../default-send-cost.js"
import { seedance25CostUsd } from "../seedance-cost.js"

describe("the default send's cost: one entry per routable model, or a named reason", () => {
  it("every routable model is in exactly one of the two lists, and nothing else is", () => {
    const priced = Object.keys(DEFAULT_SEND_COST)
    const named = Object.keys(NO_DEFAULT_SEND_COST)
    expect(priced.filter((m) => named.includes(m))).toEqual([])
    expect([...priced, ...named].sort()).toEqual([...ROUTABLE_VIDEO_MODELS].sort())
  })

  it("Wan 3.0: its tier's rate × the seconds sent, the runner's own figure", () => {
    expect(defaultSendCostUsd("wan-3", { prompt: "p", resolution: "720P", duration: 5 })).toBeCloseTo(0.4, 10)
    expect(defaultSendCostUsd("wan-3", { prompt: "p", resolution: "1080P", duration: 30 })).toBeCloseTo(4.8, 10)
    expect(wan3CostUsd("wan-3", "480P", 10)).toBeCloseTo(0.4, 10)
    expect(defaultSendCostUsd("wan-3-prime", { prompt: "p", resolution: "720P", duration: 5 })).toBeCloseTo(0.63, 10)
  })

  it("Seedance 2.5: the cost function its job records, a draft at 480p", () => {
    expect(defaultSendCostUsd("seedance-2-5", { prompt: "p", resolution: "480p", duration: 5 }))
      .toBeCloseTo(seedance25CostUsd({ resolution: "480p", draft: false, hasVideoRef: false, outputSec: 5, inputSec: 0 }), 10)
    expect(defaultSendCostUsd("seedance-2-5", { prompt: "p", resolution: "1080p", duration: 8, draft: true }))
      .toBeCloseTo(seedance25CostUsd({ resolution: "480p", draft: true, hasVideoRef: false, outputSec: 8, inputSec: 0 }), 10)
  })

  it("Wan 3.0 with reference clips whose lengths are known: the output's seconds plus theirs", () => {
    const body = { prompt: "p", resolution: "720P", duration: 5, reference_video_urls: ["https://cdn.example/a.mp4", "https://cdn.example/b.mp4"] }
    expect(defaultSendCostUsd("wan-3", body, { referenceVideoSec: [4, 6] })).toBeCloseTo(0.08 * 15, 10)
  })

  it("an Auto length is costed at the model's longest", () => {
    expect(defaultSendCostUsd("seedance-2-5", { prompt: "p", resolution: "720p", duration: -1 }))
      .toBeCloseTo(seedance25CostUsd({ resolution: "720p", draft: false, hasVideoRef: false, outputSec: 30, inputSec: 0 }), 10)
    expect(defaultSendCostUsd("wan-3", { prompt: "p", resolution: "720P", duration: 0 })).toBeCloseTo(0.08 * 30, 10)
  })

  it("not told: reference clips of unknown length, Seedance with a reference video, no length at all, a model with no entry", () => {
    const refs = { prompt: "p", resolution: "720P", duration: 5, reference_video_urls: ["https://cdn.example/r.mp4"] }
    expect(defaultSendCostUsd("wan-3", refs)).toBeNull()
    expect(defaultSendCostUsd("wan-3", refs, { referenceVideoSec: [null] })).toBeNull()
    expect(defaultSendCostUsd("seedance-2-5", { ...refs, resolution: "720p" }, { referenceVideoSec: [5] })).toBeNull()
    expect(defaultSendCostUsd("wan-3", { prompt: "p", resolution: "720P" })).toBeNull()
    expect(defaultSendCostUsd("magi-2", { prompt: "p", duration: 5 })).toBeNull()
  })
})
