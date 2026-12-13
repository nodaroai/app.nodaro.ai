import { describe, expect, it, vi } from "vitest"

vi.mock("../credit-base-cost.js", () => ({
  baseCreditCostFor: vi.fn(async (id: string) => (id === "elevenlabs-dubbing" ? 40 : 999)),
}))

import { dubbingBaseCredits, dubbingBaseCreditsFor, dubbingMinutes, dubbingReservePlan, effectiveDubbedSeconds } from "../dubbing-span.js"

// The worked examples in docs/nodes/ai-audio/dubbing.md are these minutes, charged
// at the deployment settings (docs-charged-prices.test.ts holds the figures).
describe("dubbing span pricing — the docs' worked examples", () => {
  it.each([
    [60, 40],
    // A source a hair past a minute is held and charged that minute (0.05 s, decided 2026-11-14); past it, the next.
    [60.011, 40],
    [60.05, 40],
    [60.06, 80],
    [120, 80],
    [10 * 60, 400],
  ])("%s s → %i credits", async (seconds, credits) => {
    expect(await dubbingBaseCredits("fr", seconds)).toBe(credits)
  })

  it("a 45-minute video with a 0:00–10:00 window is priced by the window (400)", async () => {
    const span = effectiveDubbedSeconds(45 * 60, 0, 10 * 60)
    expect(span).toBe(600)
    expect(await dubbingBaseCredits("fr", span!)).toBe(400)
  })

  it("an unreadable source holds the 30-minute price (1,200)", async () => {
    const plan = dubbingReservePlan(undefined)
    expect(plan).toEqual({ seconds: 1800, ceiling: true })
    expect(await dubbingBaseCredits("fr", plan.seconds)).toBe(1200)
  })
})

describe("dubbing span rules", () => {
  it("rounds to whole started minutes, at least one", () => {
    expect([1, 59, 60, 61, 1800].map(dubbingMinutes)).toEqual([1, 1, 1, 2, 30])
  })

  it("the window never exceeds a known source, and stands alone when the source is unknown", () => {
    expect(effectiveDubbedSeconds(30, 0, 90)).toBe(30)
    expect(effectiveDubbedSeconds(undefined, 10, 70)).toBe(60)
    expect(effectiveDubbedSeconds(200)).toBe(200)
    expect(effectiveDubbedSeconds(undefined)).toBeUndefined()
  })

  it("counts a window's started seconds on whole milliseconds: floating-point noise never adds a second, nor a minute", () => {
    // A 60-second window from 4.1333… s subtracts to a hair over 60 in floating point: still one minute.
    const start = 124 / 30
    expect(start + 60 - start).toBeGreaterThan(60)
    expect(effectiveDubbedSeconds(undefined, start, start + 60)).toBe(60)
    expect(dubbingMinutes(effectiveDubbedSeconds(undefined, start, start + 60)!)).toBe(1)
    for (let frame = 0; frame <= 30 * 60; frame++) {
      const at = frame / 30
      expect(effectiveDubbedSeconds(undefined, at, at + 60), `${at} s`).toBe(60)
    }
    // A window shorter than half a millisecond is still a window of one second, never the whole source.
    expect(effectiveDubbedSeconds(1500, 10, 10.0004)).toBe(1)
    // A window genuinely past a boundary still counts it.
    expect(effectiveDubbedSeconds(undefined, 0, 60.001)).toBe(61)
    expect(dubbingMinutes(effectiveDubbedSeconds(undefined, 0, 60.001)!)).toBe(2)
  })

  it("a known span is reserved as is, not as a ceiling", () => {
    expect(dubbingReservePlan(95)).toEqual({ seconds: 95, ceiling: false })
  })
})

describe("a dub whose row is already known", () => {
  it("is priced on that row, whatever language it speaks", async () => {
    expect(await dubbingBaseCreditsFor("elevenlabs-dubbing-v2", 61)).toBe(2 * 999)
    expect(await dubbingBaseCreditsFor("elevenlabs-dubbing", 61)).toBe(80)
  })

  it("is what a language-priced dub resolves to", async () => {
    expect(await dubbingBaseCredits("he", 125)).toBe(await dubbingBaseCreditsFor("elevenlabs-dubbing-v2", 125))
    expect(await dubbingBaseCredits("fr", 125)).toBe(await dubbingBaseCreditsFor("elevenlabs-dubbing", 125))
  })
})
