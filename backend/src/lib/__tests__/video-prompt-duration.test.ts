import { expect, it } from "vitest"
import { validTarget, fitsTimeline, targetTimeline } from "../video-prompt-duration.js"

it("accepts original timing or whole seconds from 10% to 200% with a two-second minimum", () => {
  const plan = { totalMs: 15000, durationSec: 15, maxSeconds: 15 }
  const accepts = (targetSeconds?: unknown) => validTarget(JSON.stringify({ ...plan, targetSeconds }))
  for (const value of [undefined, 2, 9, 10, 15, 22, 30]) expect(accepts(value)).toBe(true)
  for (const value of [null, "10", 1, 10.5, 31, -1]) expect(accepts(value)).toBe(false)
  expect(targetTimeline(plan)).toBeUndefined()
  expect(targetTimeline({ ...plan, targetSeconds: 15 })).toBeUndefined()
  expect(validTarget('{"totalMs":15000,"durationSec":20,"targetSeconds":15}')).toBe(false)
})
it("requires the target end and enforces the independent clip limit", () => {
  const fits = (maxSeconds: number, ...ends: number[]) => fitsTimeline({
    clips: ends.map(endMs => ({ endMs, prompt: "The runner stops." })),
  }, { endMs: 45000, maxSeconds })
  expect(fits(45, 45000)).toBe(true)
  expect(fits(45, 45000, 52112)).toBe(false)
  expect(fits(45, 20000, 45000)).toBe(false)
  expect(fits(30, 20000, 45000)).toBe(true)
  expect(fits(30, 10000, 45000)).toBe(false)
  expect(fits(30, 20000, 20000, 45000)).toBe(false)
  expect(fits(45, 44999)).toBe(false)
})

it.each([
  [15, "source clock"], [40, "Keep all scenes"], [45, "Keep all scenes"],
  [60, ""], [90, "Extend existing movement"], [95, "intermediate movement"], [120, "intermediate movement"],
] as const)("chooses the exact pacing boundary for 60 to %is", (targetSeconds, cue) => {
  const config = { totalMs: 60000, durationSec: 60, maxSeconds: 45, targetSeconds }
  const target = targetTimeline(config)
  expect(validTarget(JSON.stringify(config))).toBe(true)
  if (!cue) return expect(target).toBeUndefined()
  expect(target?.direction).toContain(cue)
  expect(target?.time(30)).toBe(targetSeconds === 15 ? 30 : targetSeconds / 2)
})

it("compares milliseconds before rounding", () => {
  const accepts = (totalMs: number, targetSeconds: number) =>
    validTarget(JSON.stringify({ totalMs, durationSec: totalMs / 1000, targetSeconds }))
  expect(accepts(60001, 6)).toBe(false)
  expect(accepts(59999, 120)).toBe(false)
  expect(accepts(1000, 2)).toBe(true)
  expect(accepts(999, 2)).toBe(false)
})
