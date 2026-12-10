// @test-units-by-name looks up only the wan-3 / wan-3-prime credit rows it names
import { describe, it, expect, vi, beforeEach } from "vitest"

// ffprobe is stubbed per URL: the settlement tests decide what the delivered
// clip and the reference clips measure.
const probe = vi.hoisted(() => ({
  durations: new Map<string, number | Error>(),
  probeMediaDuration: vi.fn(async (url: string): Promise<number> => {
    const d = probe.durations.get(url)
    if (d === undefined) throw new Error(`unexpected probe of ${url}`)
    if (d instanceof Error) throw d
    return d
  }),
}))
vi.mock("../../../providers/video/ffmpeg-utils.js", () => ({ probeMediaDuration: probe.probeMediaDuration }))
// No `model_pricing` rows: the settlement's stored-row read falls back to the code's table
// (a stored row is wan-3-ref-video-stored-price.test.ts's).
vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  chain.maybeSingle = async () => ({ data: null, error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})

import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import {
  billsReferenceVideoOnOutputLadder,
  billsReferenceVideoSeconds,
  checkRefVideoDurations,
  refVideoRunRendersRequestedLength,
} from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import {
  billedRefVideoSeconds,
  seedance2RefVideoActualBaseCredits,
  seedance2RefVideoActualSeconds,
  seedance2RefVideoBaseCredits,
  seedance2RefVideoBaseCreditsFromDurations,
  seedance2RefVideoExpectedBaseCredits,
} from "../seedance2-ref-video-credits.js"
import { seedance2RefVideoQuote } from "../seedance2-ref-video-quote.js"

/**
 * Wan 3.0 / Wan 3.0 Prime with reference video(s) (decided 2026-12-08): the
 * provider bills `output + Σ reference clips` seconds, so the run is charged
 * the model's OWN ladder row of `ceil(output + Σ clips)` seconds (at most 30,
 * the input + output cap), held from the probed clips and settled on delivery.
 * A run without a reference video is priced exactly as before.
 */
const row = (provider: string, sec: number, res = "720p") => {
  const v = STATIC_CREDIT_COSTS[`${provider}:${sec}s:${res}`]
  if (v === undefined) throw new Error(`no row ${provider}:${sec}s:${res}`)
  return v
}
const held = (provider: string, outputSec: number, durationsSec: number[], resolution = "720p") =>
  seedance2RefVideoBaseCreditsFromDurations({ provider, resolution, outputDurationSec: outputSec, requestedDuration: outputSec, referenceTaskType: undefined, durationsSec })

describe("the gate: Wan 3.0 joins the reference-seconds mechanism", () => {
  it("bills reference-video seconds on its own ladder and renders the requested length", () => {
    for (const p of ["wan-3", "wan-3-prime"]) {
      expect(billsReferenceVideoSeconds(p), p).toBe(true)
      expect(billsReferenceVideoOnOutputLadder(p), p).toBe(true)
      expect(refVideoRunRendersRequestedLength(p, undefined), p).toBe(true)
    }
    // Every other member keeps its own rule.
    expect(billsReferenceVideoOnOutputLadder("seedance-2-5")).toBe(false)
    expect(billsReferenceVideoOnOutputLadder("kling-4")).toBe(false)
    expect(refVideoRunRendersRequestedLength("seedance-2-5", undefined)).toBe(false)
    expect(refVideoRunRendersRequestedLength("kling-4", undefined)).toBe(true)
  })

  it("a run WITHOUT a reference video names the same plain row as before", () => {
    expect(buildVideoCreditModelIdentifier("wan-3", 10, undefined, undefined, undefined, "720p", false)).toBe("wan-3:10s:720p")
    // Wiring a reference never selects another ladder: the identifier is the output's row.
    expect(buildVideoCreditModelIdentifier("wan-3", 10, undefined, undefined, undefined, "720p", true)).toBe("wan-3:10s:720p")
  })
})

describe("billed seconds: ceil(output + Σ clips), at most 30", () => {
  it("adds the clips' seconds and rounds up to a whole second", () => {
    expect(billedRefVideoSeconds("wan-3", 10, 5)).toBe(15)
    expect(billedRefVideoSeconds("wan-3", 5, 7.2)).toBe(13)
    expect(billedRefVideoSeconds("wan-3-prime", 5, 3.01)).toBe(9)
    // A float sum a hair past a whole second does not add one.
    expect(billedRefVideoSeconds("wan-3", 5, 3.0000000001)).toBe(8)
  })

  it("never bills past the provider's 30 s input + output cap", () => {
    expect(billedRefVideoSeconds("wan-3", 20, 15)).toBe(30)
    expect(billedRefVideoSeconds("wan-3", 30, 15)).toBe(30)
  })
})

describe("the price: the existing row of the billed seconds", () => {
  it("10 s out + a 5 s clip at 720p = the 15 s row (more than the 10 s row it was charged before)", () => {
    const price = seedance2RefVideoBaseCredits({ provider: "wan-3", resolution: "720p", outputDurationSec: 10, inputVideoDurationSec: 5 })
    expect(price).toBe(row("wan-3", 15))
    expect(price).toBeGreaterThan(row("wan-3", 10))
  })

  it("at the run's resolution, on each model's own ladder", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "wan-3", resolution: "1080p", outputDurationSec: 8, inputVideoDurationSec: 4 })).toBe(row("wan-3", 12, "1080p"))
    expect(seedance2RefVideoBaseCredits({ provider: "wan-3", resolution: "480p", outputDurationSec: 8, inputVideoDurationSec: 4 })).toBe(row("wan-3", 12, "480p"))
    expect(seedance2RefVideoBaseCredits({ provider: "wan-3-prime", resolution: "720p", outputDurationSec: 10, inputVideoDurationSec: 5 })).toBe(row("wan-3-prime", 15))
    // An unknown tier renders and bills 720p, as the run renders it.
    expect(seedance2RefVideoBaseCredits({ provider: "wan-3", resolution: "4k", outputDurationSec: 10, inputVideoDurationSec: 5 })).toBe(row("wan-3", 15))
  })
})

describe("the hold (every reservation lane prices through this)", () => {
  it("measured clips: the row of output + their sum", () => {
    expect(held("wan-3", 10, [5])).toBe(row("wan-3", 15))
    expect(held("wan-3", 5, [3, 4.2])).toBe(row("wan-3", 13))
  })

  it("an unmeasured clip is held at the worst case (15 s, the per-clip cap), the total at most 15 s, the seconds at most 30", () => {
    expect(held("wan-3", 10, [Number.NaN])).toBe(row("wan-3", 25))
    expect(held("wan-3", 5, [Number.NaN, Number.NaN])).toBe(row("wan-3", 20))
    expect(held("wan-3", 20, [Number.NaN])).toBe(row("wan-3", 30))
  })

  it("the output held is the requested length: a long clip never stretches it", () => {
    // Before Wan joined, the generic hold took max(output, clip) for a model
    // whose output may follow its clip; Wan renders the requested length.
    expect(held("wan-3", 5, [15])).toBe(row("wan-3", 20))
  })

  it("the quote's expected figure is the same row", () => {
    expect(seedance2RefVideoExpectedBaseCredits({ referenceTaskType: undefined, provider: "wan-3", resolution: "720p", outputDurationSec: 10, autoDuration: false, durationsSec: [5] })).toBe(row("wan-3", 15))
  })

  it("the quote: exact with every clip known; a clip not produced yet at the worst case, `min` at the shortest clip (1 s)", () => {
    const charge = (_id: string, base: number) => base
    expect(seedance2RefVideoQuote({ provider: "wan-3", resolution: "720p", duration: 10, referenceTaskType: undefined, durationsSec: [5], unknownClips: 0, charge }))
      .toEqual({ credits: row("wan-3", 15), min: row("wan-3", 15), exact: true })
    expect(seedance2RefVideoQuote({ provider: "wan-3", resolution: "720p", duration: 10, referenceTaskType: undefined, durationsSec: [], unknownClips: 1, charge }))
      .toEqual({ credits: row("wan-3", 25), min: row("wan-3", 11), exact: false })
  })
})

describe("the provider's limits are refused before anything is held", () => {
  it("each clip 1-15 s, ≤ 15 s together, and clips + output ≤ 30 s", () => {
    expect(checkRefVideoDurations("wan-3", [10])).toEqual({ ok: true })
    expect(checkRefVideoDurations("wan-3", [16]).ok).toBe(false)
    expect(checkRefVideoDurations("wan-3", [0.5]).ok).toBe(false)
    expect(checkRefVideoDurations("wan-3", [10, 6]).ok).toBe(false)
    expect(checkRefVideoDurations("wan-3-prime", [10, 6]).ok).toBe(false)
    // The combined cap reads the output the run asks for.
    expect(checkRefVideoDurations("wan-3", [10], 20)).toEqual({ ok: true })
    const over = checkRefVideoDurations("wan-3", [10], 25)
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.message).toContain("30 seconds")
  })

  it("a clip the probe could not read is never refused (it is held at the worst case instead)", () => {
    expect(checkRefVideoDurations("wan-3", [Number.NaN], 30)).toEqual({ ok: true })
  })

  it("other models are not held to an input + output cap", () => {
    expect(checkRefVideoDurations("seedance-2-5", [20], 30)).toEqual({ ok: true })
  })
})

describe("the settlement (charged once the provider delivered)", () => {
  const OUT = "https://cdn.example/out.mp4"
  const REF = "https://r2.example.com/videos/ref.mp4"
  beforeEach(() => {
    probe.durations.clear()
    probe.probeMediaDuration.mockClear()
  })
  const run = (over: Partial<Parameters<typeof seedance2RefVideoActualSeconds>[0]> = {}) => ({
    provider: "wan-3", resolution: "720p", outputUrl: OUT, referenceVideoUrls: [REF],
    requestedDuration: 10, referenceTaskType: undefined, ...over,
  })

  it("a measured clip: charged the row the hold reserved (nothing to refund)", async () => {
    probe.durations.set(OUT, 10.04)
    const r = run({ durationsSec: [5] })
    const seconds = await seedance2RefVideoActualSeconds(r)
    expect(seconds).toMatchObject({ chargedOutputSec: 10, inputSec: 5 })
    await expect(seedance2RefVideoActualBaseCredits(r, seconds)).resolves.toBe(held("wan-3", 10, [5]))
    // The reservation's probe is reused: only the delivered clip is measured.
    expect(probe.probeMediaDuration).toHaveBeenCalledTimes(1)
  })

  it("a clip the hold could not read is measured again: charged its real length, the worst case refunded", async () => {
    probe.durations.set(OUT, 10)
    probe.durations.set(REF, 4.2)
    const r = run({ durationsSec: [Number.NaN] })
    const charged = await seedance2RefVideoActualBaseCredits(r)
    expect(charged).toBe(row("wan-3", 15))
    expect(charged).toBeLessThan(held("wan-3", 10, [Number.NaN]))
  })

  it("a clip that still cannot be read keeps the worst case the hold reserved", async () => {
    probe.durations.set(OUT, 10)
    probe.durations.set(REF, new Error("unreachable"))
    await expect(seedance2RefVideoActualBaseCredits(run({ durationsSec: [Number.NaN] }))).resolves.toBe(held("wan-3", 10, [Number.NaN]))
  })

  it("the output charged is the length asked for, whatever the container measures", async () => {
    // A take a few frames short (9.4 s) is still billed the 10 s asked.
    probe.durations.set(OUT, 9.4)
    const seconds = await seedance2RefVideoActualSeconds(run({ durationsSec: [5] }))
    expect(seconds.chargedOutputSec).toBe(10)
    expect(seconds.deliveredSec).toBe(9)
  })

  it("a delivered clip that cannot be measured throws (the caller commits the hold)", async () => {
    probe.durations.set(OUT, new Error("gone"))
    await expect(seedance2RefVideoActualSeconds(run({ durationsSec: [5] }))).rejects.toThrow()
  })
})
