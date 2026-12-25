import { describe, it, expect } from "vitest"
import {
  VIDEO_UTIL_PRICING,
  estimateLoopVideoCredits,
  estimateTrimVideoCredits,
  estimateCombineVideosCredits,
  estimateCombineVideosCreditsOfRuns,
  type CombineVideosClipRun,
  type CombineVideosEstimatorInput,
} from "../credit-estimators/video-utils.js"
import {
  estimateLoopTrimAddonCredits,
  type LoopTrimEstimatorInput,
} from "../credit-estimators/video-utils.js"
import { assembleNarratedVideoCredits } from "../credit-estimators/video-utils.js"
import { startedLengthUnits } from "../credit-estimators/length-units.js"

describe("estimateLoopVideoCredits", () => {
  describe("repeat mode", () => {
    it("uses upstream duration when provided", () => {
      // 4× a 5s clip = 20s output → ceil(20/5) = 4 units × 10 credits
      expect(estimateLoopVideoCredits({ mode: "repeat", repeatCount: 4 }, 5)).toBe(40)
    })

    it("falls back to 8s per repeat when upstream duration is missing", () => {
      // 4 × 8 = 32s → ceil(32/5) = 7 units × 10 credits
      expect(estimateLoopVideoCredits({ mode: "repeat", repeatCount: 4 })).toBe(70)
    })

    it("defaults repeatCount to 2 when missing", () => {
      // 2 × 8 = 16s → ceil(16/5) = 4 units × 10 credits
      expect(estimateLoopVideoCredits({ mode: "repeat" })).toBe(40)
    })
  })

  describe("duration mode", () => {
    it("uses targetDuration regardless of upstream", () => {
      // ceil(60/5) = 12 units × 10 credits
      expect(estimateLoopVideoCredits({ mode: "duration", targetDuration: 60 }, 5)).toBe(120)
    })

    it("defaults targetDuration to fallback when missing", () => {
      // ceil(8/5) = 2 units × 10 credits
      expect(estimateLoopVideoCredits({ mode: "duration" })).toBe(20)
    })
  })

  describe("smart-loop-cut adder", () => {
    it("adds ceil(lookback/24) when enabled", () => {
      // 30s base = 6, lookback 16 → ceil(16/24) = 1, total 7
      expect(estimateLoopVideoCredits({
        mode: "duration", targetDuration: 30,
        smartLoopCutBeforeRepeat: true, smartLoopCutLookback: 16,
      })).toBe(70)
    })

    it("uses default lookback 16 when smart-cut on but lookback missing", () => {
      // 60s base = 12, default lookback 16 → +1 = 13 units × 10 credits
      expect(estimateLoopVideoCredits({
        mode: "duration", targetDuration: 60,
        smartLoopCutBeforeRepeat: true,
      })).toBe(130)
    })

    it("max lookback 64 stays within bound", () => {
      // 60s base = 12, lookback 64 → ceil(64/24) = 3, total 15
      expect(estimateLoopVideoCredits({
        mode: "duration", targetDuration: 60,
        smartLoopCutBeforeRepeat: true, smartLoopCutLookback: 64,
      })).toBe(150)
    })

    it("does NOT add when smartLoopCutBeforeRepeat is false", () => {
      expect(estimateLoopVideoCredits({
        mode: "duration", targetDuration: 60,
        smartLoopCutBeforeRepeat: false, smartLoopCutLookback: 64,
      })).toBe(120)
    })
  })

  describe("min-1 floor", () => {
    it("never returns less than one unit — even for sub-second output", () => {
      expect(estimateLoopVideoCredits({ mode: "duration", targetDuration: 0.5 })).toBe(10)
    })
  })

  describe("constants", () => {
    it("exports the expected pricing constants", () => {
      expect(VIDEO_UTIL_PRICING.CREDIT_UNIT).toBe(10)
      expect(VIDEO_UTIL_PRICING.CREDITS_PER_5_SEC).toBe(10)
      expect(VIDEO_UTIL_PRICING.FRAMES_PER_CREDIT).toBe(24)
      expect(VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS).toBe(8)
    })
  })
})

describe("estimateTrimVideoCredits", () => {
  describe("time mode (default)", () => {
    it("computes credits from endTime - startTime", () => {
      // 0–10s = 10s → ceil(10/5) = 2 units × 10 credits
      expect(estimateTrimVideoCredits({ trimMode: "time", startTime: 0, endTime: 10 })).toBe(20)
    })

    it("treats missing trimMode as time mode", () => {
      // ceil(15/5) = 3 units × 10 credits
      expect(estimateTrimVideoCredits({ startTime: 5, endTime: 20 })).toBe(30)
    })

    it("defaults missing start/end to 0", () => {
      // 0-0 = 0s, but min-1 → 1 unit × 10 credits
      expect(estimateTrimVideoCredits({ trimMode: "time" })).toBe(10)
    })
  })

  describe("frames mode", () => {
    it("subtracts trim frames from upstream duration at 24fps", () => {
      // 10s upstream - 24/24 - 24/24 = 8s → ceil(8/5) = 2 units × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "frames", trimStartFrames: 24, trimEndFrames: 24,
      }, 10)).toBe(20)
    })

    it("uses 8s fallback when upstream missing", () => {
      // 8s - 0 - 0 = 8s → ceil(8/5) = 2 units × 10 credits
      expect(estimateTrimVideoCredits({ trimMode: "frames" })).toBe(20)
    })

    it("clamps to 0 if frame trim exceeds duration", () => {
      // 5s - 240/24 - 0 = -5 clamped to 0 → max(1, ceil(0)) = 1 unit × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "frames", trimStartFrames: 240, trimEndFrames: 0,
      }, 5)).toBe(10)
    })
  })

  describe("smart-loop-cut mode", () => {
    it("upstream-based base + lookback adder", () => {
      // 10s upstream → base 2, lookback 16 → +1 = 3 units × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "smart-loop-cut", smartLoopCutLookback: 16,
      }, 10)).toBe(30)
    })

    it("uses default lookback 16 when missing", () => {
      // 8s upstream → base 2, default 16 → +1 = 3 units × 10 credits
      expect(estimateTrimVideoCredits({ trimMode: "smart-loop-cut" })).toBe(30)
    })
  })

  describe("seconds mode (relative trim in seconds)", () => {
    it("subtracts trim seconds from upstream duration", () => {
      // 30s - 2 - 3 = 25s → ceil(25/5) = 5 units × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "seconds", trimStartSeconds: 2, trimEndSeconds: 3,
      }, 30)).toBe(50)
    })

    it("clamps to one unit if trim exceeds duration", () => {
      // 5s - 10 - 0 = -5 clamp to 0 → max(1, ceil(0)) = 1 unit × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "seconds", trimStartSeconds: 10,
      }, 5)).toBe(10)
    })
  })

  describe("keep-first-seconds mode", () => {
    it("output is min(upstream, keepFirstSeconds)", () => {
      // keepFirst=8, upstream=20 → output 8s → ceil(8/5) = 2 units × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "keep-first-seconds", keepFirstSeconds: 8,
      }, 20)).toBe(20)
    })

    it("clamps to upstream when keep > upstream", () => {
      // keepFirst=30, upstream=5 → output 5s → ceil(5/5) = 1 unit × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "keep-first-seconds", keepFirstSeconds: 30,
      }, 5)).toBe(10)
    })
  })

  describe("keep-last-seconds mode", () => {
    it("output is min(upstream, keepLastSeconds)", () => {
      // keepLast=10, upstream=30 → output 10s → ceil(10/5) = 2 units × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "keep-last-seconds", keepLastSeconds: 10,
      }, 30)).toBe(20)
    })

    it("uses 8s fallback when upstream missing", () => {
      // keepLast=10, upstream undefined → upstream=8 → min(8,10)=8 → ceil(8/5)=2 units × 10 credits
      expect(estimateTrimVideoCredits({
        trimMode: "keep-last-seconds", keepLastSeconds: 10,
      })).toBe(20)
    })
  })
})

describe("estimateCombineVideosCredits", () => {
  it("2 inputs with cut transition", () => {
    // 5+5=10s, cut → 0 transition overlap, 0 frame trim, numInputs-2=0
    // → ceil(10/5) + 0 = 2 units × 10 credits
    expect(estimateCombineVideosCredits({ transition: "cut" }, [5, 5])).toBe(20)
  })

  it("3 inputs with fade transition (0.5s)", () => {
    // 10+10+10=30s, 2 fades × 0.5 = 1s overlap → 29s → ceil(29/5)=6
    // numInputs-2 = 1 → 6 + 1 = 7 units × 10 credits
    expect(estimateCombineVideosCredits({
      transition: "fade", transitionDuration: 0.5,
    }, [10, 10, 10])).toBe(70)
  })

  it("5 inputs with dissolve and per-clip frame trim (24+24)", () => {
    // 5×8=40s, 4 transitions × 0.5 = 2s overlap, frame trim 48/24=2s × 5 = 10s
    // → 40 - 2 - 10 = 28s → ceil(28/5) = 6
    // numInputs-2 = 3 → 6 + 3 = 9 units × 10 credits
    expect(estimateCombineVideosCredits({
      transition: "dissolve",
      transitionDuration: 0.5,
      trimStartFrames: 24,
      trimEndFrames: 24,
    }, [8, 8, 8, 8, 8])).toBe(90)
  })

  it("falls back to 8s per missing upstream entry", () => {
    // [undef, undef, undef] → 3×8=24s, cut → ceil(24/5)=5, +1 (numInputs-2) = 6 units × 10 credits
    expect(estimateCombineVideosCredits(
      { transition: "cut" },
      [undefined, undefined, undefined],
    )).toBe(60)
  })

  it("treats empty input array as 2-input fallback", () => {
    // numInputs = 0 || 2 = 2; total = 0 → max(1, …) = 1 unit × 10 credits
    expect(estimateCombineVideosCredits({ transition: "cut" }, [])).toBe(10)
  })

  it("one-unit floor when total clamps to 0", () => {
    // 2 × 0s = 0, no overlap, num-2=0 → max(1, ceil(0)) = 1 unit × 10 credits
    expect(estimateCombineVideosCredits({ transition: "cut" }, [0, 0])).toBe(10)
  })

  it("does not subtract transition overlap on cut", () => {
    // [10, 10] cut → ceil(20/5)=4, numInputs-2=0 → 4 units × 10 credits
    expect(estimateCombineVideosCredits({ transition: "cut", transitionDuration: 999 }, [10, 10])).toBe(40)
  })

  it("uses default transitionDuration 0.5 when missing on a non-cut", () => {
    // [10, 10] fade, no transitionDuration → 20 - 0.5 = 19.5 → ceil(19.5/5)=4 units × 10 credits
    expect(estimateCombineVideosCredits({ transition: "fade" }, [10, 10])).toBe(40)
  })
})

describe("estimateCombineVideosCreditsOfRuns", () => {
  const expand = (runs: readonly CombineVideosClipRun[]) => runs.flatMap((r) => Array.from({ length: r.count }, () => r.sec))
  const SETTINGS: CombineVideosEstimatorInput[] = [
    {},
    { transition: "cut" },
    { transition: "fade", transitionDuration: 1 },
    { transition: "fade", transitionDuration: 30 },
    { trimStartFrames: 1, trimEndFrames: 2 },
    { trimStartFrames: 12, trimEndFrames: 36, trimFramesPerSecond: 30 },
    { transition: "fade", transitionDuration: 0.5, trimStartFrames: 1, trimEndFrames: 2, transitions: [{ index: 0, transition: "cut" }, { index: 2, transition: "dissolve", duration: 2 }, { index: 2, duration: 0.25 }, { index: 99, duration: 5 }] },
  ]
  const LAYOUTS: CombineVideosClipRun[][] = [
    [],
    [{ sec: 4, count: 1 }],
    [{ sec: 4, count: 2 }],
    [{ sec: 4, count: 3 }],
    [{ sec: 6.2, count: 5 }],
    [{ sec: undefined, count: 4 }],
    [{ sec: 3, count: 1 }, { sec: 9, count: 4 }, { sec: 0.4, count: 2 }],
    [{ sec: 12, count: 3 }, { sec: undefined, count: 1 }, { sec: 2.5, count: 6 }],
    [{ sec: 1, count: 1 }, { sec: 1, count: 1 }, { sec: 20, count: 1 }],
  ]

  it("prices runs of clips exactly as every clip listed one by one", () => {
    for (const data of SETTINGS) {
      for (const runs of LAYOUTS) {
        expect(estimateCombineVideosCreditsOfRuns(data, runs), `${JSON.stringify(data)} ${JSON.stringify(runs)}`).toBe(estimateCombineVideosCredits(data, expand(runs)))
      }
    }
  })

  it("a run that stands for very many clips costs the same to price as one clip, and prices finitely", () => {
    const runs = [{ sec: 4, count: 192_119_202 }]
    const started = performance.now()
    const credits = estimateCombineVideosCreditsOfRuns({ transition: "fade", transitionDuration: 0.5, trimStartFrames: 1, trimEndFrames: 2 }, runs)
    expect(performance.now() - started).toBeLessThan(50)
    expect(Number.isFinite(credits)).toBe(true)
    expect(credits).toBeGreaterThan(192_119_202)
  })

  it("a count that is not a whole number of at least 1 adds no clip; one past the largest exact integer counts as it", () => {
    expect(estimateCombineVideosCreditsOfRuns({}, [{ sec: 4, count: 0 }, { sec: 4, count: Number.NaN }, { sec: 4, count: -2 }])).toBe(estimateCombineVideosCredits({}, []))
    expect(estimateCombineVideosCreditsOfRuns({}, [{ sec: 4, count: 2.7 }])).toBe(estimateCombineVideosCredits({}, [4, 4]))
    expect(Number.isFinite(estimateCombineVideosCreditsOfRuns({}, [{ sec: 4, count: Number.POSITIVE_INFINITY }]))).toBe(true)
  })
})

describe("estimateLoopTrimAddonCredits", () => {
  it("returns 0 when loopTrim is undefined", () => {
    expect(estimateLoopTrimAddonCredits(undefined, 8)).toBe(0)
  })

  it("returns 0 when enabled is false", () => {
    expect(estimateLoopTrimAddonCredits({ enabled: false }, 8)).toBe(0)
  })

  // In the video-utility unit (VIDEO_UTIL_PRICING.CREDIT_UNIT = 10), the
  // same as Trim Video's smart loop cut. Worked examples repeated in
  // docs/nodes/ai-video/generate-video.md ("Loop trim add-on").
  it("computes 10 × (ceil(duration/5) + ceil(framesToTest/24)) when enabled", () => {
    // 8s / 5 = 2 (ceil), 16 / 24 = 1 (ceil) → 3 units → 30
    expect(estimateLoopTrimAddonCredits({ enabled: true, framesToTest: 16 }, 8)).toBe(30)
    // 5s / 5 = 1, 16 / 24 = 1 → 2 units → 20
    expect(estimateLoopTrimAddonCredits({ enabled: true, framesToTest: 16 }, 5)).toBe(20)
  })

  it("uses default framesToTest=16 when omitted", () => {
    // 10s / 5 = 2, 16 / 24 = 1 → 3 units → 30
    expect(estimateLoopTrimAddonCredits({ enabled: true }, 10)).toBe(30)
  })

  it("clamps framesToTest to 64 max", () => {
    // 8s / 5 = 2, 64 / 24 = 3 → 5 units → 50
    expect(estimateLoopTrimAddonCredits({ enabled: true, framesToTest: 999 }, 8)).toBe(50)
  })

  it("clamps framesToTest to 1 min", () => {
    // 8s / 5 = 2, 1 / 24 = 1 → 3 units → 30
    expect(estimateLoopTrimAddonCredits({ enabled: true, framesToTest: 0 }, 8)).toBe(30)
  })

  it("scales with output duration", () => {
    // 60s / 5 = 12, 16 / 24 = 1 → 13 units → 130
    expect(estimateLoopTrimAddonCredits({ enabled: true, framesToTest: 16 }, 60)).toBe(130)
  })

  it("returns 0 when framesToTest=64 but enabled is false (precedence)", () => {
    expect(estimateLoopTrimAddonCredits({ enabled: false, framesToTest: 64 }, 60)).toBe(0)
  })
})

describe("assembleNarratedVideoCredits", () => {
  it("matches the worked examples 6→40, 24→70, 60→130", () => {
    expect(assembleNarratedVideoCredits(6)).toBe(40)
    expect(assembleNarratedVideoCredits(24)).toBe(70)
    expect(assembleNarratedVideoCredits(60)).toBe(130)
  })

  it("is 3 flat units at the theoretical N=0 floor (never shown directly — call sites clamp N to 1)", () => {
    expect(assembleNarratedVideoCredits(0)).toBe(30)
  })

  it("returns the 1-block floor of 40 credits", () => {
    expect(assembleNarratedVideoCredits(1)).toBe(40)
  })
})

describe("5-second units counted on whole milliseconds", () => {
  const units = (credits: number) => credits / VIDEO_UTIL_PRICING.CREDIT_UNIT

  it("a cut of exactly 5, 10 or 15 seconds is 1, 2 or 3 units, whatever second it starts on (every 1/30 s over a minute)", () => {
    // Floating point alone gets it wrong: 16.1 − 6.1 is a hair over 10.
    expect(16.1 - 6.1).toBeGreaterThan(10)
    for (let frame = 0; frame <= 30 * 60; frame++) {
      const start = frame / 30
      for (const [span, expected] of [[5, 1], [10, 2], [15, 3]] as const) {
        const end = start + span
        const at = `${start} s + ${span} s`
        expect(units(estimateTrimVideoCredits({ trimMode: "time", startTime: start, endTime: end }, 120)), at).toBe(expected)
        // The same length by the other modes: what is left after trims, and what is kept.
        expect(units(estimateTrimVideoCredits({ trimMode: "seconds", trimStartSeconds: start, trimEndSeconds: 120 - end }, 120)), at).toBe(expected)
        expect(units(estimateTrimVideoCredits({ trimMode: "keep-first-seconds", keepFirstSeconds: end - start }, 120)), at).toBe(expected)
      }
    }
  })

  it("a length genuinely past a boundary still starts the next unit; only sub-millisecond noise is removed", () => {
    expect(units(estimateTrimVideoCredits({ trimMode: "time", startTime: 0, endTime: 10.001 }, 60))).toBe(3)
    expect(units(estimateTrimVideoCredits({ trimMode: "time", startTime: 6.1, endTime: 16.101 }, 60))).toBe(3)
    expect(units(estimateTrimVideoCredits({ trimMode: "time", startTime: 0, endTime: 10.0004 }, 60))).toBe(2)
    expect(units(estimateTrimVideoCredits({ trimMode: "time", startTime: 0, endTime: 9.999 }, 60))).toBe(2)
  })

  it("loops, joins and the loop trim add-on count their worked-out lengths the same way", () => {
    // Eleven copies of a 25/11 s clip are 25 s, though floating point makes them a hair over (the plain count: 6 units).
    expect(11 * (25 / 11)).toBeGreaterThan(25)
    expect(Math.ceil((11 * (25 / 11)) / 5)).toBe(6)
    expect(units(estimateLoopVideoCredits({ mode: "repeat", repeatCount: 11 }, 25 / 11))).toBe(5)
    expect(units(estimateLoopVideoCredits({ mode: "repeat", repeatCount: 11 }, 2.273))).toBe(6)
    // The docs' example: three copies of a 3.333… s clip are 10 s, 2 units.
    expect(units(estimateLoopVideoCredits({ mode: "repeat", repeatCount: 3 }, 10 / 3))).toBe(2)
    // Clips of 0.3, 7.9 and 1.8 s joined by cuts are 10 s, though floating point adds them to a hair over (the plain
    // count: 3 units): 2 units, plus 1 for the third input.
    expect(0 + 0.3 + 7.9 + 1.8).toBeGreaterThan(10)
    expect(Math.ceil((0 + 0.3 + 7.9 + 1.8) / 5)).toBe(3)
    expect(units(estimateCombineVideosCredits({ transition: "cut", trimStartFrames: 0, trimEndFrames: 0 }, [0.3, 7.9, 1.8]))).toBe(2 + 1)
    expect(units(estimateCombineVideosCredits({ transition: "cut", trimStartFrames: 0, trimEndFrames: 0 }, [0.3, 7.9, 1.801]))).toBe(3 + 1)
    // The docs' example: clips of 6.1 s and 3.9 s joined by a cut are 10 s, 2 units, plus nothing for a second input.
    expect(units(estimateCombineVideosCredits({ transition: "cut", trimStartFrames: 0, trimEndFrames: 0 }, [6.1, 3.9]))).toBe(2)
    // 10 s of output and 16 frames searched: 2 + 1 units.
    expect(units(estimateLoopTrimAddonCredits({ enabled: true, framesToTest: 16 }, 16.1 - 6.1))).toBe(3)
  })
})

describe("startedLengthUnits", () => {
  /** A small seeded random source, so a failing length can be run again. */
  const seeded = (seed: number) => {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it("only ever lowers the plain count, and never below one for a positive length (random lengths, units of 1, 5 and 15 s)", () => {
    const random = seeded(7)
    for (let i = 0; i < 20_000; i++) {
      // From sub-millisecond lengths to hours, and lengths a hair either side of a unit's edge.
      const scale = [0.0001, 0.001, 0.01, 1, 10, 100, 10_000][i % 7]!
      const edge = Math.floor(random() * 50) * [1, 5, 15][i % 3]!
      const length = i % 2 === 0 ? random() * scale : edge + (random() - 0.5) * 0.002
      if (!(length > 0)) continue
      for (const unit of [1, 5, 15]) {
        const counted = startedLengthUnits(length, unit)
        expect(counted, `${length} s by ${unit} s`).toBeLessThanOrEqual(Math.ceil(length / unit))
        expect(counted, `${length} s by ${unit} s`).toBeGreaterThanOrEqual(1)
      }
    }
  })

  it("counts any positive length at least one unit, 0 as none, and anything else as the plain count does", () => {
    expect(startedLengthUnits(0.0004, 1)).toBe(1)
    expect(startedLengthUnits(0.0004, 5)).toBe(1)
    expect(startedLengthUnits(0, 5)).toBe(0)
    // The one positive length that starts none: so small that its division by the unit underflows to zero, as the plain count finds too.
    expect(startedLengthUnits(1e-323, 5)).toBe(Math.ceil(1e-323 / 5))
    expect(startedLengthUnits(1e-323, 5)).toBe(0)
    expect(startedLengthUnits(1.5e-323, 5)).toBe(1)
    expect(startedLengthUnits(-3, 5)).toBe(Math.ceil(-3 / 5))
    expect(startedLengthUnits(Number.NaN, 5)).toBeNaN()
    expect(startedLengthUnits(Number.POSITIVE_INFINITY, 5)).toBe(Number.POSITIVE_INFINITY)
  })

  it("counts by a unit that is not a whole number of milliseconds the plain way", () => {
    // A third of a second: 1 s is 3 units, not more.
    expect(startedLengthUnits(1, 1 / 3)).toBe(Math.ceil(1 / (1 / 3)))
    expect(startedLengthUnits(1, 1 / 3)).toBe(3)
    // Under half a millisecond: the plain count, never Infinity.
    expect(startedLengthUnits(0.001, 0.0004)).toBe(Math.ceil(0.001 / 0.0004))
    expect(Number.isFinite(startedLengthUnits(0.001, 0.0004))).toBe(true)
    // A whole number of milliseconds written in decimals is counted on whole milliseconds.
    expect(startedLengthUnits(0.07, 0.035)).toBe(2)
  })
})
