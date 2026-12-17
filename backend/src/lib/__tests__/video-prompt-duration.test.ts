import { expect, it } from "vitest"
import { validTarget, fitsTimeline, targetTimeline } from "../video-prompt-duration.js"

it("accepts original timing or whole seconds from two thirds to three halves", () => {
  const plan = { totalMs: 15000, durationSec: 15, maxSeconds: 15 }
  const accepts = (targetSeconds?: unknown) => validTarget(JSON.stringify({ ...plan, targetSeconds }))
  for (const value of [undefined, 10, 15, 22]) expect(accepts(value)).toBe(true)
  for (const value of [null, "10", 9, 10.5, 23, -1]) expect(accepts(value)).toBe(false)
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
