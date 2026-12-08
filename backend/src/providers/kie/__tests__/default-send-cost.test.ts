// @test-units-by-name names no node type: it prices routable video models' sends by id
import { describe, expect, it } from "vitest"
import { ROUTABLE_VIDEO_MODELS } from "@nodaro/render-rules"
import { DEFAULT_SEND_COST, NO_DEFAULT_SEND_COST, defaultSendCostUsd, wan3CostUsd, wan3ReferenceSec, wan3SendCostUsd } from "../default-send-cost.js"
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

  it("Wan 3.0's billed seconds are the charge's: output + clips rounded UP to a whole second, at most 30", () => {
    const one = (sec: number, duration = 5) => ({ prompt: "p", resolution: "720P", duration, reference_video_urls: ["https://cdn.example/a.mp4"] })
    // 5 + 3.2 = 8.2 → 9 s (the charge's row), never the raw 8.2.
    expect(defaultSendCostUsd("wan-3", one(3.2), { referenceVideoSec: [3.2] })).toBeCloseTo(0.08 * 9, 10)
    // A float hair over a whole second adds nothing.
    expect(defaultSendCostUsd("wan-3", one(3.0000000001), { referenceVideoSec: [3.0000000001] })).toBeCloseTo(0.08 * 8, 10)
    // Never past the 30 s the provider takes.
    expect(defaultSendCostUsd("wan-3-prime", one(15, 20), { referenceVideoSec: [15] })).toBeCloseTo(0.126 * 30, 10)
    expect(wan3SendCostUsd("wan-3", "1080P", 10, 4.2)).toBeCloseTo(0.16 * 15, 10)
    expect(wan3SendCostUsd("wan-3", "720P", 10, 0)).toBeCloseTo(0.08 * 10, 10)
    expect(wan3SendCostUsd("wan-3", "4K", 10, 0)).toBeNull()
  })

  it("an Auto length is costed at the model's longest", () => {
    expect(defaultSendCostUsd("seedance-2-5", { prompt: "p", resolution: "720p", duration: -1 }))
      .toBeCloseTo(seedance25CostUsd({ resolution: "720p", draft: false, hasVideoRef: false, outputSec: 30, inputSec: 0 }), 10)
    expect(defaultSendCostUsd("wan-3", { prompt: "p", resolution: "720P", duration: 0 })).toBeCloseTo(0.08 * 30, 10)
  })

  it("Wan 3.0 reference clips of unknown length are costed at the most they can be, as the run is held: 15 s of clips, at most 30 s in all", () => {
    const one = { prompt: "p", resolution: "720P", duration: 5, reference_video_urls: ["https://cdn.example/r.mp4"] }
    const two = { ...one, reference_video_urls: ["https://cdn.example/a.mp4", "https://cdn.example/b.mp4"] }
    // Not measured at all, or measured as unreadable: 5 s + 15 s.
    expect(defaultSendCostUsd("wan-3", one)).toBeCloseTo(0.08 * 20, 10)
    expect(defaultSendCostUsd("wan-3", one, { referenceVideoSec: [null] })).toBeCloseTo(0.08 * 20, 10)
    expect(wan3ReferenceSec("wan-3", one, {})).toBe(15)
    // One measured, one not: 4 s + 15 s, capped at the 15 s clip total.
    expect(wan3ReferenceSec("wan-3", two, { referenceVideoSec: [4, null] })).toBe(15)
    // A measurement of the wrong length is no measurement: the worst case.
    expect(wan3ReferenceSec("wan-3", two, { referenceVideoSec: [4] })).toBe(15)
    // Measured: as measured.
    expect(wan3ReferenceSec("wan-3", two, { referenceVideoSec: [4, 6] })).toBe(10)
    // The output and the worst case past 30 s: 30 s (the provider takes no more).
    expect(defaultSendCostUsd("wan-3-prime", { ...one, duration: 25 })).toBeCloseTo(0.126 * 30, 10)
  })

  it("not told: Seedance with a reference video, no length at all, a model with no entry", () => {
    const refs = { prompt: "p", resolution: "720P", duration: 5, reference_video_urls: ["https://cdn.example/r.mp4"] }
    expect(defaultSendCostUsd("seedance-2-5", { ...refs, resolution: "720p" }, { referenceVideoSec: [5] })).toBeNull()
    expect(defaultSendCostUsd("wan-3", { prompt: "p", resolution: "720P" })).toBeNull()
    expect(defaultSendCostUsd("magi-2", { prompt: "p", duration: 5 })).toBeNull()
  })
})
