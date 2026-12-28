import { describe, it, expect } from "vitest"
import {
  minimaxH3BaseCredits,
  minimaxH3BaseCreditsFromDurations,
  minimaxH3BillableRefImageCount,
  MINIMAX_H3_FREE_INPUT_IMAGES,
} from "../minimax-h3-credits.js"

// perSecBase @2K = STATIC_CREDIT_COSTS["minimax-h3:8s"] / 8 = 260 / 8 = 32.5;
// @768P = STATIC_CREDIT_COSTS["minimax-h3:8s:768p"] / 8 = 160 / 8 = 20.
// Extra input image (beyond the first 5) = 10 base credits
// (resolution-independent).
describe("minimaxH3BaseCredits", () => {
  it("zero input video + ≤5 images equals the seeded output composite (8s → 260)", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 8, inputVideoDurationSec: 0, referenceImageCount: 0 })).toBe(260)
  })

  it("bills unit × (input + output): 8s out + 5s ref video → ceil(32.5 × 13) = 423", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 8, inputVideoDurationSec: 5, referenceImageCount: 0 })).toBe(423)
  })

  it("first 5 input images are free (boundary: exactly 5 → no surcharge)", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 6, inputVideoDurationSec: 0, referenceImageCount: MINIMAX_H3_FREE_INPUT_IMAGES }))
      .toBe(Math.ceil(32.5 * 6)) // 195
  })

  it("each image beyond 5 adds 10 base credits: 6s + 9 images → 195 + 4×10 = 235", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 6, inputVideoDurationSec: 0, referenceImageCount: 9 })).toBe(235)
  })

  it("combines both dimensions: 8s out + 5s in + 7 images → ceil(422.5 + 20) = 443", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 8, inputVideoDurationSec: 5, referenceImageCount: 7 })).toBe(443)
  })

  it("768P anchors on the :768p composite: 8s out, no extras → 160", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 8, inputVideoDurationSec: 0, referenceImageCount: 0, resolution: "768P" })).toBe(160)
  })

  it("768P bills input-video seconds at the 768P rate: 8s out + 5s in → 20 × 13 = 260", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 8, inputVideoDurationSec: 5, referenceImageCount: 0, resolution: "768p" })).toBe(260)
  })

  it("768P keeps the resolution-independent image surcharge: 6s + 9 images → 120 + 40 = 160", () => {
    expect(minimaxH3BaseCredits({ outputDurationSec: 6, inputVideoDurationSec: 0, referenceImageCount: 9, resolution: "768P" })).toBe(160)
  })

  it("non-768P resolutions collapse to the 2K anchor (what KIE renders for them)", () => {
    for (const resolution of [undefined, "2K", "2k", "720p", "1080p", 42 as unknown as string]) {
      expect(minimaxH3BaseCredits({ outputDurationSec: 8, inputVideoDurationSec: 0, referenceImageCount: 0, resolution })).toBe(260)
    }
  })
})

// What a run with reference clips holds, from their probed lengths (NaN = the probe could not read it).
describe("minimaxH3BaseCreditsFromDurations", () => {
  const held = (durationsSec: number[], resolution?: string) =>
    minimaxH3BaseCreditsFromDurations({ outputDurationSec: 8, durationsSec, referenceImageCount: 0, resolution })

  it("measured clips count at their own lengths: 8s out + 4s + 5s → ceil(32.5 × 17) = 553", () => {
    expect(held([4, 5])).toBe(553)
  })

  it("a clip that cannot be read counts as 15s: 8s out → ceil(32.5 × 23) = 748", () => {
    expect(held([Number.NaN])).toBe(748)
    expect(held([0])).toBe(748)
  })

  it.each([
    ["two unread", [Number.NaN, Number.NaN]],
    ["three unread", [Number.NaN, Number.NaN, Number.NaN]],
    ["one read, one unread", [4, Number.NaN]],
    ["three read, 15s in all", [5, 5, 5]],
  ])("the clips together never count past the model's 15s: %s", (_name, durationsSec) => {
    expect(held(durationsSec)).toBe(748)
    expect(held(durationsSec, "768P")).toBe(460) // 20 × 23
  })
})

describe("minimaxH3BillableRefImageCount — derived through the SHARED input resolver", () => {
  it("strict frame modes (i2v endpoint) never surcharge: frames alone count 0", () => {
    expect(minimaxH3BillableRefImageCount({ firstFrameUrl: "f" })).toBe(0)
    expect(minimaxH3BillableRefImageCount({ firstFrameUrl: "f", lastFrameUrl: "l" })).toBe(0)
  })

  it("reference mode counts the resolved pool INCLUDING folded frames (6 refs + first frame → 7)", () => {
    expect(minimaxH3BillableRefImageCount({
      referenceImageUrls: ["r1", "r2", "r3", "r4", "r5", "r6"],
      firstFrameUrl: "f",
    })).toBe(7)
  })

  it("caps at the 9-image pool (9 refs + 2 frames → 7 kept refs + 2 frames = 9)", () => {
    expect(minimaxH3BillableRefImageCount({
      referenceImageUrls: ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"],
      firstFrameUrl: "f",
      lastFrameUrl: "l",
    })).toBe(9)
  })

  it("audio ref + frame flips to reference mode (frame folds into the pool → 1)", () => {
    expect(minimaxH3BillableRefImageCount({
      firstFrameUrl: "f",
      referenceAudioUrls: ["a"],
    })).toBe(1)
  })

  it("ignores blank/non-string entries", () => {
    expect(minimaxH3BillableRefImageCount({
      referenceImageUrls: ["r1", "", 42 as unknown as string, undefined as unknown as string],
      referenceVideoUrls: ["v"],
    })).toBe(1)
  })
})
