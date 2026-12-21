// @test-units-by-name looks up only the happywan / happywan-prime credit rows it names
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
// No `model_pricing` rows: the settlement's stored-row read falls back to the code's table.
vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit", "in"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})

import { buildVideoCreditModelIdentifier, referenceVideoInputPartCreditId } from "@nodaro/shared/credits"
import {
  billsReferenceVideoInputPart,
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
import { refVideoInputPartBilledSec } from "../../../lib/ref-video-ladder-seconds.js"

/**
 * HappyWan / HappyWan Prime (decided 2026-12-09, repriced 2026-12-10): a rate per
 * second × seconds, each row rounded up. A reference-video run is charged the output's own row
 * plus a row for the clips' seconds (rounded up, at most 45): HappyWan's clips
 * on its own rows, Prime's on its `happywan-prime-ref-video` input ladder.
 */
const IDS = ["happywan", "happywan-prime"] as const
const RESOLUTIONS = ["480p", "720p", "1080p"] as const
// Credits per second in HUNDREDTHS (integers, so no float lands a row one credit up).
const HUNDREDTHS_PER_SEC: Record<string, Record<string, number>> = {
  "happywan": { "480p": 2660, "720p": 5560, "1080p": 12500 },
  "happywan-prime": { "480p": 4980, "720p": 10360, "1080p": 23300 },
  "happywan-prime-ref-video": { "480p": 2988, "720p": 6216, "1080p": 13980 },
}
const row = (head: string, sec: number, res = "720p") => {
  const v = STATIC_CREDIT_COSTS[`${head}:${sec}s:${res}`]
  if (v === undefined) throw new Error(`no row ${head}:${sec}s:${res}`)
  return v
}
const held = (provider: string, outputSec: number, durationsSec: number[], resolution = "720p", requestedDuration: number = outputSec, referenceTaskType?: string) =>
  seedance2RefVideoBaseCreditsFromDurations({ provider, resolution, outputDurationSec: outputSec, requestedDuration, referenceTaskType, durationsSec })
/** An edit as the routes price it: Auto (-1), priced at the model's longest output (45 s), the edit declared. */
const heldEdit = (provider: string, durationsSec: number[], resolution = "720p") => held(provider, 45, durationsSec, resolution, -1, "edit")

describe("the price ladder", () => {
  it("every row is ceil(rate per second × seconds), 2-45 s at each resolution", () => {
    for (const [head, rates] of Object.entries(HUNDREDTHS_PER_SEC)) {
      for (const res of RESOLUTIONS) {
        for (let s = 2; s <= 45; s++) {
          expect(row(head, s, res), `${head}:${s}s:${res}`).toBe(Math.ceil((rates[res]! * s) / 100))
        }
      }
    }
  })

  // HappyWan Prime at 4K (decided 2026-12-19): the same construction at its 4K
  // rates, the HDR add-on on the output seconds, and its 4K input row. HappyWan
  // itself has no 4K row.
  it("Prime's 4K rows: output, HDR add-on and reference clips, 2-45 s", () => {
    const FOUR_K_HUNDREDTHS: Record<string, number> = { "happywan-prime": 42440, "happywan-prime-hdr": 6660, "happywan-prime-ref-video": 25800 }
    for (const [head, rate] of Object.entries(FOUR_K_HUNDREDTHS)) {
      for (let s = 2; s <= 45; s++) {
        expect(row(head, s, "4k"), `${head}:${s}s:4k`).toBe(Math.ceil((rate * s) / 100))
      }
    }
    expect(row("happywan-prime", 5, "4k")).toBe(2122)
    expect(row("happywan-prime-hdr", 5, "4k")).toBe(333)
    expect(row("happywan-prime-ref-video", 5, "4k")).toBe(1290)
    expect(Object.keys(STATIC_CREDIT_COSTS).filter((k) => /^happywan(-hdr|-ref-video)?:\d+s:4k$/.test(k))).toEqual([])
    // HDR has no row below 4K: it renders at 4K only.
    expect(Object.keys(STATIC_CREDIT_COSTS).filter((k) => k.startsWith("happywan-prime-hdr:") && !k.endsWith(":4k"))).toEqual([])
  })

  it("the bare ids are the default render, 5 s at 720p", () => {
    expect(STATIC_CREDIT_COSTS["happywan"]).toBe(row("happywan", 5))
    expect(STATIC_CREDIT_COSTS["happywan"]).toBe(278)
    expect(STATIC_CREDIT_COSTS["happywan-prime"]).toBe(row("happywan-prime", 5))
    expect(STATIC_CREDIT_COSTS["happywan-prime"]).toBe(518)
  })

  it("no row past 45 s and no -ref dimension", () => {
    for (const id of Object.keys(STATIC_CREDIT_COSTS).filter((k) => k.startsWith("happywan"))) {
      expect(id, id).not.toMatch(/-ref$/)
      const m = /:(\d+)s:/.exec(id)
      if (m) expect(Number(m[1]), id).toBeLessThanOrEqual(45)
    }
  })
})

describe("the gate: HappyWan prices its clips as a part of their own", () => {
  it("bills reference-video seconds, not on the output ladder, and renders the requested length", () => {
    for (const p of IDS) {
      expect(billsReferenceVideoSeconds(p), p).toBe(true)
      expect(billsReferenceVideoInputPart(p), p).toBe(true)
      expect(billsReferenceVideoOnOutputLadder(p), p).toBe(false)
      expect(refVideoRunRendersRequestedLength(p, undefined), p).toBe(true)
    }
    // Wan 3.0 keeps its own rule, untouched.
    expect(billsReferenceVideoInputPart("wan-3")).toBe(false)
    expect(billsReferenceVideoOnOutputLadder("wan-3")).toBe(true)
  })

  it("a run without a reference video names the plain output row", () => {
    expect(buildVideoCreditModelIdentifier("happywan", 10, undefined, undefined, undefined, "720p", false)).toBe("happywan:10s:720p")
    expect(buildVideoCreditModelIdentifier("happywan", 10, undefined, undefined, undefined, "720p", true)).toBe("happywan:10s:720p")
  })

  it("the input part's id: HappyWan's own rows, Prime's input head", () => {
    expect(referenceVideoInputPartCreditId("happywan", 5, "720p")).toBe("happywan:5s:720p")
    expect(referenceVideoInputPartCreditId("happywan-prime", 5, "720p")).toBe("happywan-prime-ref-video:5s:720p")
    expect(referenceVideoInputPartCreditId("happywan-prime", 8, "1080P")).toBe("happywan-prime-ref-video:8s:1080p")
    // Prime renders 4K (decided 2026-12-19): its clips are billed on its 4K input row, in any 4K spelling.
    expect(referenceVideoInputPartCreditId("happywan-prime", 8, "4k")).toBe("happywan-prime-ref-video:8s:4k")
    expect(referenceVideoInputPartCreditId("happywan-prime", 8, "4K")).toBe("happywan-prime-ref-video:8s:4k")
    expect(referenceVideoInputPartCreditId("happywan-prime", 8, "2160p")).toBe("happywan-prime-ref-video:8s:4k")
    // An unknown size bills the 720p row it renders; HappyWan itself has no 4K.
    expect(referenceVideoInputPartCreditId("happywan-prime", 8, "2k")).toBe("happywan-prime-ref-video:8s:720p")
    expect(referenceVideoInputPartCreditId("happywan", 8, "4k")).toBe("happywan:8s:720p")
    expect(referenceVideoInputPartCreditId("happywan", 0, "720p")).toBeUndefined()
    expect(referenceVideoInputPartCreditId("wan-3", 5, "720p")).toBeUndefined()
  })
})

describe("billed clip seconds: rounded up, at most 45", () => {
  it("rounds the clips' total up to a whole second", () => {
    expect(refVideoInputPartBilledSec("happywan", 5)).toBe(5)
    expect(refVideoInputPartBilledSec("happywan", 7.2)).toBe(8)
    expect(refVideoInputPartBilledSec("happywan-prime", 3.0000000001)).toBe(3)
    expect(refVideoInputPartBilledSec("happywan", 0)).toBe(0)
  })

  it("never past the provider's 45 s clip total", () => {
    expect(refVideoInputPartBilledSec("happywan", 60)).toBe(45)
  })

  it("the billed seconds are output + clips (up to 90)", () => {
    expect(billedRefVideoSeconds("happywan", 10, 5)).toBe(15)
    expect(billedRefVideoSeconds("happywan", 45, 45)).toBe(90)
  })
})

describe("the price: the output's row plus the clips' row", () => {
  it("HappyWan: 10 s out + a 5 s clip at 720p", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "happywan", resolution: "720p", outputDurationSec: 10, inputVideoDurationSec: 5 }))
      .toBe(row("happywan", 10) + row("happywan", 5))
  })

  it("Prime: its clips on its input ladder", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "happywan-prime", resolution: "720p", outputDurationSec: 10, inputVideoDurationSec: 5 }))
      .toBe(row("happywan-prime", 10) + row("happywan-prime-ref-video", 5))
  })

  it("Prime at 4K: its 4K output row plus its 4K input row", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "happywan-prime", resolution: "4k", outputDurationSec: 10, inputVideoDurationSec: 5 }))
      .toBe(row("happywan-prime", 10, "4k") + row("happywan-prime-ref-video", 5, "4k"))
  })

  it("45 s out + 45 s of clips is two 45 s rows (output + clips past the ladder never collapse into one)", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "happywan", resolution: "1080p", outputDurationSec: 45, inputVideoDurationSec: 45 }))
      .toBe(2 * row("happywan", 45, "1080p"))
  })

  it("at the run's resolution; an unknown size bills 720p", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "happywan", resolution: "480p", outputDurationSec: 8, inputVideoDurationSec: 4 }))
      .toBe(row("happywan", 8, "480p") + row("happywan", 4, "480p"))
    expect(seedance2RefVideoBaseCredits({ provider: "happywan", resolution: "4k", outputDurationSec: 8, inputVideoDurationSec: 4 }))
      .toBe(row("happywan", 8) + row("happywan", 4))
  })

  it("no clip seconds: the output row alone", () => {
    expect(seedance2RefVideoBaseCredits({ provider: "happywan", resolution: "720p", outputDurationSec: 10, inputVideoDurationSec: 0 }))
      .toBe(row("happywan", 10))
  })
})

describe("the hold", () => {
  it("measured clips: the output row plus the row of their sum, rounded up", () => {
    expect(held("happywan", 10, [5])).toBe(row("happywan", 10) + row("happywan", 5))
    expect(held("happywan", 5, [3, 4.2])).toBe(row("happywan", 5) + row("happywan", 8))
  })

  it("an unmeasured clip is held at the worst case (45 s)", () => {
    expect(held("happywan", 10, [Number.NaN])).toBe(row("happywan", 10) + row("happywan", 45))
  })

  it("Auto is held at the longest output, 45 s", () => {
    expect(held("happywan", 45, [5], "720p", -1)).toBe(row("happywan", 45) + row("happywan", 5))
  })

  it("a long clip never stretches the output held", () => {
    expect(held("happywan-prime", 5, [30])).toBe(row("happywan-prime", 5) + row("happywan-prime-ref-video", 30))
  })
})

describe("the provider's limits are refused before anything is held", () => {
  it("each clip 2-45 s, ≤ 45 s together, clips + output ≤ 90 s", () => {
    expect(checkRefVideoDurations("happywan", [30])).toEqual({ ok: true })
    expect(checkRefVideoDurations("happywan", [1.5]).ok).toBe(false)
    expect(checkRefVideoDurations("happywan", [46]).ok).toBe(false)
    expect(checkRefVideoDurations("happywan-prime", [30, 16]).ok).toBe(false)
    expect(checkRefVideoDurations("happywan", [45], 45)).toEqual({ ok: true })
    const over = checkRefVideoDurations("happywan", [40], 51)
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.message).toContain("90 seconds")
  })
})

describe("the settlement", () => {
  const OUT = "https://cdn.example/out.mp4"
  const REF = "https://r2.example.com/videos/ref.mp4"
  beforeEach(() => {
    probe.durations.clear()
    probe.probeMediaDuration.mockClear()
  })
  const run = (over: Partial<Parameters<typeof seedance2RefVideoActualSeconds>[0]> = {}) => ({
    provider: "happywan", resolution: "720p", outputUrl: OUT, referenceVideoUrls: [REF],
    requestedDuration: 10, referenceTaskType: undefined, ...over,
  })

  it("a fixed length: charged the length asked for and the clips measured at the hold", async () => {
    probe.durations.set(OUT, 9.6)
    const r = run({ durationsSec: [5] })
    const seconds = await seedance2RefVideoActualSeconds(r)
    expect(seconds).toMatchObject({ chargedOutputSec: 10, inputSec: 5 })
    await expect(seedance2RefVideoActualBaseCredits(r, seconds)).resolves.toBe(row("happywan", 10) + row("happywan", 5))
  })

  it("Auto: charged the whole seconds delivered, the 45 s hold refunded", async () => {
    probe.durations.set(OUT, 7.3)
    const r = run({ requestedDuration: -1, durationsSec: [5] })
    const seconds = await seedance2RefVideoActualSeconds(r)
    expect(seconds.chargedOutputSec).toBe(8)
    const charged = await seedance2RefVideoActualBaseCredits(r, seconds)
    expect(charged).toBe(row("happywan", 8) + row("happywan", 5))
    expect(charged).toBeLessThan(held("happywan", 45, [5], "720p", -1))
  })

  it("Auto: a container overhang under a quarter second is ignored, and the charge never passes the hold", async () => {
    probe.durations.set(OUT, 8.1)
    expect((await seedance2RefVideoActualSeconds(run({ requestedDuration: -1, durationsSec: [5] }))).chargedOutputSec).toBe(8)
    probe.durations.set(OUT, 47)
    expect((await seedance2RefVideoActualSeconds(run({ requestedDuration: -1, durationsSec: [5] }))).chargedOutputSec).toBe(45)
  })

  it("a clip the hold could not read is measured again: charged its real length", async () => {
    probe.durations.set(OUT, 10)
    probe.durations.set(REF, 4.2)
    const r = run({ provider: "happywan-prime", durationsSec: [Number.NaN] })
    const charged = await seedance2RefVideoActualBaseCredits(r)
    expect(charged).toBe(row("happywan-prime", 10) + row("happywan-prime-ref-video", 5))
  })
})

describe("an edit (decided 2026-12-09): held at the source + 1 s, charged what is delivered, both tiers", () => {
  const OUT = "https://cdn.example/edit-out.mp4"
  const SRC = "https://r2.example.com/videos/source.mp4"
  beforeEach(() => {
    probe.durations.clear()
    probe.probeMediaDuration.mockClear()
  })
  const settleArgs = (provider: string, durationsSec: number[]) => ({
    provider, resolution: "720p", outputUrl: OUT, referenceVideoUrls: [SRC],
    requestedDuration: -1, referenceTaskType: "edit", durationsSec,
  })

  it("only a declared edit follows its clip; every other HappyWan run renders the length asked", () => {
    for (const p of IDS) {
      expect(refVideoRunRendersRequestedLength(p, "edit"), p).toBe(false)
      expect(refVideoRunRendersRequestedLength(p, "reference"), p).toBe(true)
      expect(refVideoRunRendersRequestedLength(p, "extend"), p).toBe(true)
      expect(refVideoRunRendersRequestedLength(p, undefined), p).toBe(true)
    }
    // Wan 3.0 lists no task type: an edit declaration changes nothing.
    expect(refVideoRunRendersRequestedLength("wan-3", "edit")).toBe(true)
  })

  it.each([2, 4, 10, 45])("Wave edit pricing agrees at every native size for %i s", async (sec) => {
    probe.durations.set(OUT, sec)
    for (const provider of IDS) {
      const inputHead = provider === "happywan" ? provider : "happywan-prime-ref-video"
      for (const resolution of provider === "happywan" ? RESOLUTIONS : [...RESOLUTIONS, "4k"]) {
        const input = row(inputHead, sec, resolution)
        const expected = input + row(provider, sec, resolution)
        const held = input + row(provider, Math.min(sec + 1, 45), resolution)
        expect(heldEdit(provider, [sec], resolution)).toBe(held)
        const args = { ...settleArgs(provider, [sec]), resolution }
        expect(seedance2RefVideoExpectedBaseCredits({ ...args, outputDurationSec: 45, autoDuration: true })).toBe(expected)
        const seconds = await seedance2RefVideoActualSeconds(args)
        await expect(seedance2RefVideoActualBaseCredits(args, seconds)).resolves.toBe(expected)
      }
    }
  })

  it("HappyWan 720p, a 10 s source: held 11 s out + the 10 s clip, both on its own ladder", () => {
    expect(heldEdit("happywan", [10])).toBe(row("happywan", 11) + row("happywan", 10))
  })

  it("Prime 720p, a 10 s source: held 11 s out + the clip on its input ladder", () => {
    expect(heldEdit("happywan-prime", [10])).toBe(row("happywan-prime", 11) + row("happywan-prime-ref-video", 10))
  })

  it("the output held never passes the model's 45 s; an unmeasured source holds the worst case on both parts", () => {
    expect(heldEdit("happywan", [44.5])).toBe(row("happywan", 45) + row("happywan", 45))
    expect(heldEdit("happywan", [Number.NaN])).toBe(row("happywan", 45) + row("happywan", 45))
    expect(heldEdit("happywan-prime", [Number.NaN], "1080p")).toBe(row("happywan-prime", 45, "1080p") + row("happywan-prime-ref-video", 45, "1080p"))
  })

  it("the quote's expected price: the output as long as the source", () => {
    const expected = (provider: string) =>
      seedance2RefVideoExpectedBaseCredits({ provider, resolution: "720p", outputDurationSec: 45, autoDuration: true, referenceTaskType: "edit", durationsSec: [10] })
    expect(expected("happywan")).toBe(row("happywan", 10) + row("happywan", 10))
    expect(expected("happywan-prime")).toBe(row("happywan-prime", 10) + row("happywan-prime-ref-video", 10))
    // Undeclared, an Auto run renders a length the model picks: expected at the priced output.
    expect(seedance2RefVideoExpectedBaseCredits({ provider: "happywan", resolution: "720p", outputDurationSec: 45, autoDuration: true, referenceTaskType: undefined, durationsSec: [10] }))
      .toBe(row("happywan", 45) + row("happywan", 10))
  })

  it("HappyWan: 10.0 s delivered is charged 10 s out + the 10 s clip (the hold's extra second refunded)", async () => {
    probe.durations.set(OUT, 10.0)
    const r = settleArgs("happywan", [10])
    const seconds = await seedance2RefVideoActualSeconds(r)
    expect(seconds).toMatchObject({ chargedOutputSec: 10, inputSec: 10 })
    await expect(seedance2RefVideoActualBaseCredits(r, seconds)).resolves.toBe(row("happywan", 10) + row("happywan", 10))
  })

  it("Prime: 10.1 s delivered (a container overhang) is charged 10 s out + the clip", async () => {
    probe.durations.set(OUT, 10.1)
    const r = settleArgs("happywan-prime", [10])
    const seconds = await seedance2RefVideoActualSeconds(r)
    expect(seconds.chargedOutputSec).toBe(10)
    await expect(seedance2RefVideoActualBaseCredits(r, seconds)).resolves.toBe(row("happywan-prime", 10) + row("happywan-prime-ref-video", 10))
  })

  it("delivered past the hold: charged the hold, and an alert names the job", async () => {
    const alert = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      probe.durations.set(OUT, 13)
      const seconds = await seedance2RefVideoActualSeconds({ ...settleArgs("happywan", [10]), jobId: "job-edit" })
      expect(seconds.chargedOutputSec).toBe(11)
      expect(alert).toHaveBeenCalledWith(expect.stringContaining("Auto edit delivered more than it held"))
      expect(alert).toHaveBeenCalledWith(expect.stringContaining("job=job-edit"))
    } finally {
      alert.mockRestore()
    }
  })

  it("within a container's overhang of the hold: charged the hold, no alert; one past it alerts (both tiers)", async () => {
    const alert = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      for (const provider of IDS) {
        // Held 11 s out for a 10 s source; the charge is ceil(delivered − 0.25), capped at 11.
        for (const delivered of [11.01, 11.1, 11.25]) {
          alert.mockClear()
          probe.durations.set(OUT, delivered)
          const seconds = await seedance2RefVideoActualSeconds({ ...settleArgs(provider, [10]), jobId: "job-edit" })
          expect(seconds.chargedOutputSec, `${provider} ${delivered}`).toBe(11)
          expect(alert, `${provider} ${delivered}`).not.toHaveBeenCalled()
        }
        alert.mockClear()
        probe.durations.set(OUT, 11.26)
        const past = await seedance2RefVideoActualSeconds({ ...settleArgs(provider, [10]), jobId: "job-edit" })
        expect(past.chargedOutputSec, provider).toBe(11)
        expect(alert, provider).toHaveBeenCalledWith(expect.stringContaining("Auto edit delivered more than it held"))
      }
    } finally {
      alert.mockRestore()
    }
  })

  it("a source the hold could not read: held 45 + 45, charged the length delivered and the clip measured now", async () => {
    probe.durations.set(OUT, 12.2)
    probe.durations.set(SRC, 12)
    const r = settleArgs("happywan", [Number.NaN])
    const seconds = await seedance2RefVideoActualSeconds(r)
    expect(seconds).toMatchObject({ chargedOutputSec: 12, inputSec: 12 })
    await expect(seedance2RefVideoActualBaseCredits(r, seconds)).resolves.toBe(row("happywan", 12) + row("happywan", 12))
  })
})
