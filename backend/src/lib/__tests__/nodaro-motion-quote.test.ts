import { describe, expect, it } from "vitest"
import { MOTION_ROUTE_TOKEN_MAX_CHARS, motionRouteOf, motionRoutePeople, neutralBreakdown, privacyCreditsOf, privacyOutcomeOf, withStepFolded } from "../nodaro-motion-quote.js"

/**
 * The quote's neutral key names: read the new key first,
 * fall back to the old (an engine before 0.395.0), answer the new only.
 */
describe("neutralBreakdown", () => {
  it("renames an older engine's keys (0.393.0: old keys only)", () => {
    expect(neutralBreakdown({ castSwap: 5, seedance: 32, seedanceExpected: 23, references: 3, masking: 2 })).toEqual({
      references: 3, base: 5, motion: 32, motionExpected: 23, privacy: 2,
    })
    expect(neutralBreakdown({ castSwap: 40, kling: 380, references: 0 })).toEqual({ references: 0, base: 40, motion: 380 })
    expect(neutralBreakdown({ castSwap: 5, seedanceHd: 0 })).toEqual({ base: 5, motionHd: 0 })
  })

  it("prefers the new key where both are sent (0.394.0), and drops the old", () => {
    expect(neutralBreakdown({ castSwap: 5, seedance: 99, motion: 32, masking: 9, privacy: 2, seedanceHd: 7, motionHd: 0 })).toEqual({
      base: 5, motion: 32, privacy: 2, motionHd: 0,
    })
  })

  it("keeps the new keys as they are (0.395.0), any other part, and only finite numbers", () => {
    expect(neutralBreakdown({ base: 5, motion: 7, extra: 1, bad: "x", nan: Number.NaN })).toEqual({ base: 5, motion: 7, extra: 1 })
    expect(neutralBreakdown(undefined)).toEqual({})
    expect(neutralBreakdown([1])).toEqual({})
    expect(neutralBreakdown({ seedance: "7" })).toEqual({})
  })

  it("passes a new step's own line through as given (the engine prices Style the role pictures in the quote)", () => {
    expect(neutralBreakdown({ base: 5, motion: 32, references: 3, styleRefs: 4 })).toEqual({ base: 5, motion: 32, references: 3, styleRefs: 4 })
  })
})

/** The base fee: `castSwap` until Cast Swap 0.396.0, both on 0.396.0, `base` only from 0.397.0. */
describe("neutralBreakdown — the engine prompt's LLM part", () => {
  it("passes breakdown.prompt through unchanged, beside the others", () => {
    expect(neutralBreakdown({ base: 5, motion: 32, references: 3, prompt: 2 })).toEqual({ base: 5, motion: 32, references: 3, prompt: 2 })
    expect(neutralBreakdown({ castSwap: 5, seedance: 32, prompt: 0 })).toEqual({ prompt: 0, base: 5, motion: 32 })
  })
})

describe("neutralBreakdown — the base fee", () => {
  it("reads an older engine's castSwap as base (old key only)", () => {
    expect(neutralBreakdown({ castSwap: 5, motion: 7 })).toEqual({ motion: 7, base: 5 })
  })

  it("keeps base as it is (new key only, 0.397.0)", () => {
    expect(neutralBreakdown({ base: 5, motion: 7 })).toEqual({ base: 5, motion: 7 })
  })

  it("prefers base where both are sent (0.396.0), and drops castSwap", () => {
    expect(neutralBreakdown({ castSwap: 99, base: 5, motion: 7 })).toEqual({ base: 5, motion: 7 })
    expect(neutralBreakdown({ castSwap: 5, base: "x" })).toEqual({ base: 5 })
  })

  it("never answers castSwap", () => {
    for (const b of [{ castSwap: 5 }, { base: 5 }, { castSwap: 5, base: 6 }, { castSwap: "5" }]) {
      expect(Object.keys(neutralBreakdown(b))).not.toContain("castSwap")
    }
  })
})

describe("privacyCreditsOf / privacyOutcomeOf", () => {
  it("reads privacyCredits, else maskingCredits", () => {
    expect(privacyCreditsOf({ privacyCredits: 4, maskingCredits: 9 })).toBe(4)
    expect(privacyCreditsOf({ maskingCredits: 9 })).toBe(9)
    expect(privacyCreditsOf({ privacyCredits: "4" })).toBeUndefined()
    expect(privacyCreditsOf(null)).toBeUndefined()
  })

  it("reads the completion's privacy, else faceMasking", () => {
    expect(privacyOutcomeOf({ privacy: { applied: true }, faceMasking: { applied: false } })).toEqual({ applied: true })
    expect(privacyOutcomeOf({ faceMasking: { applied: true, reason: "always" } })).toEqual({ applied: true, reason: "always" })
    expect(privacyOutcomeOf({})).toBeUndefined()
    expect(privacyOutcomeOf("x")).toBeUndefined()
  })
})

describe("withStepFolded", () => {
  it("folds the step's line into the 1080p render's, else the video's, else the job's own steps, the total unchanged", () => {
    expect(withStepFolded({ base: 5, motionHd: 7, upscale: 2 })).toEqual({ base: 5, motionHd: 9 })
    expect(withStepFolded({ base: 5, motion: 30, references: 3, upscale: 2 })).toEqual({ base: 5, motion: 32, references: 3 })
    expect(withStepFolded({ base: 5, upscale: 2 })).toEqual({ base: 7 })
  })

  it("answers a breakdown with no step line as it is (a new object), and one with nothing to fold into too", () => {
    const plain = { base: 5, motionHd: 7 }
    expect(withStepFolded(plain)).toEqual(plain)
    expect(withStepFolded(plain)).not.toBe(plain)
    expect(withStepFolded({ references: 3, upscale: 2 })).toEqual({ references: 3, upscale: 2 })
  })
})

describe("motionRouteOf", () => {
  it("answers the engine's motionRoute when the quote says it was routed, built from its two fields only", () => {
    expect(motionRouteOf({ totalCredits: 300, motionRoute: { routed: true, people: 2 } })).toEqual({ routed: true, people: 2 })
    // Anything else beside them is not passed on.
    expect(motionRouteOf({ totalCredits: 300, motionRoute: { routed: true, people: 1, extra: "x" } })).toEqual({ routed: true, people: 1 })
  })

  it("passes on the sealed decision (token) when it is a non-empty string within its bound, never anything else in its place", () => {
    expect(motionRouteOf({ totalCredits: 300, motionRoute: { routed: true, people: 2, token: "mr1.x" } })).toEqual({ routed: true, people: 2, token: "mr1.x" })
    for (const token of ["", 7, null, { a: 1 }, "x".repeat(MOTION_ROUTE_TOKEN_MAX_CHARS + 1)]) {
      expect(motionRouteOf({ totalCredits: 300, motionRoute: { routed: true, people: 2, token } }), String(token).slice(0, 10)).toEqual({ routed: true, people: 2 })
    }
  })

  it("answers nothing for a routed note without a whole number of people (at least 1)", () => {
    for (const people of [undefined, 0, -1, 1.5, "2", Number.NaN]) {
      expect(motionRouteOf({ totalCredits: 300, motionRoute: { routed: true, people } }), String(people)).toBeUndefined()
    }
  })

  it("answers nothing for a quote without one, or one that does not say routed", () => {
    expect(motionRouteOf({ totalCredits: 300 })).toBeUndefined()
    expect(motionRouteOf({ totalCredits: 300, motionRoute: { routed: false, people: 2 } })).toBeUndefined()
    expect(motionRouteOf({ totalCredits: 300, motionRoute: "yes" })).toBeUndefined()
    expect(motionRouteOf(null)).toBeUndefined()
  })
})

describe("motionRoutePeople", () => {
  it("names one person, or each of several", () => {
    expect(motionRoutePeople({ routed: true, people: 1 })).toBe("the person in the clip")
    expect(motionRoutePeople({ routed: true, people: 3 })).toBe("each of the 3 people in the clip")
  })
})
