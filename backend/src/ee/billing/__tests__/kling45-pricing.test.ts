// @test-units-by-name Only the named Kling preview and HD pricing rows are read.
import { expect, it, vi } from "vitest"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { KIE_CREDIT_USD, KLING_45_PREVIEW_KIE_TENTHS_PER_SEC } from "../../../providers/kie/models.js"
import { kling45CostUsd } from "../../../providers/kie/default-send-cost.js"
import { resolveVideoRequestNorm } from "../../../lib/video-request-norm.js"
import { videoGenerationRunLevers } from "../../../lib/video-run-levers.js"
import { kling45Problem } from "../../../lib/kling45-inputs.js"

vi.mock("../../../lib/config.js", async original => ({
  ...await original<typeof import("../../../lib/config.js")>(), hasCredits: () => true,
}))

const provider = "kling-4-5-preview"

/** Credits per KIE credit, in tenths: the credit conversion, read from its two figures. */
const CREDITS_PER_KIE_TENTHS = Math.round((KIE_CREDIT_USD / CREDIT_BASE_USD) * 10)
/** A row of the per-second ladder: KIE's bill for `n` seconds at `size` in credits, rounded up to the next 10 (integers, so the step is exact). */
const ladder = (size: "480p" | "1080p", n: number) => Math.ceil((KLING_45_PREVIEW_KIE_TENTHS_PER_SEC[size] * n * CREDITS_PER_KIE_TENTHS) / 1000) * 10

it("derives every row from the two rates, rounded up to the next 10, including HD finalization", () => {
  for (let n = 3; n <= 45; n++) {
    expect(STATIC_CREDIT_COSTS[`${provider}:${n}s:480p`], `${n}s 480p`).toBe(ladder("480p", n))
    expect(STATIC_CREDIT_COSTS[`${provider}:${n}s:1080p`], `${n}s 1080p`).toBe(ladder("1080p", n))
    expect(STATIC_CREDIT_COSTS[`${provider}-hd:${n}s`], `HD ${n}s`).toBe(n === 3 ? undefined : ladder("1080p", n))
  }
  // The bare ids are the default render, 5 s at 1080p.
  expect(STATIC_CREDIT_COSTS[provider]).toBe(ladder("1080p", 5))
  expect(STATIC_CREDIT_COSTS[`${provider}-hd`]).toBe(ladder("1080p", 5))
  // No other row in the family.
  const family = Object.keys(STATIC_CREDIT_COSTS).filter((id) => id === provider || id.startsWith(`${provider}:`) || id.startsWith(`${provider}-hd`))
  expect(family).toHaveLength(2 + 43 * 2 + 42)
  // The ladder's integer step holds only while the conversion is a whole number of tenths.
  expect(Math.abs((KIE_CREDIT_USD / CREDIT_BASE_USD) * 10 - CREDITS_PER_KIE_TENTHS)).toBeLessThan(1e-9)
})

it("prices each row at the least step of 10 that covers what its run is billed", () => {
  for (let n = 3; n <= 45; n++) {
    for (const resolution of ["480p", "1080p"] as const) {
      const row = STATIC_CREDIT_COSTS[`${provider}:${n}s:${resolution}`]!
      expect(row * CREDIT_BASE_USD + 1e-9, `${n}s ${resolution}`).toBeGreaterThanOrEqual(kling45CostUsd({ duration: n, resolution }))
      expect(row * CREDIT_BASE_USD - 10 * CREDIT_BASE_USD, `${n}s ${resolution}`).toBeLessThan(kling45CostUsd({ duration: n, resolution }))
    }
  }
})

it("normalizes draft size identically on direct and workflow runs", () => {
  const input = { provider, draft: true, duration: 45, resolution: "1080p", generateAudio: false, aspectRatio: "9:16" }
  expect(resolveVideoRequestNorm(input).resolution).toBe("480p")
  expect(videoGenerationRunLevers(provider, input)).toMatchObject({ draft: true, resolution: "480p", duration: 45, generateAudio: false })
  expect(videoGenerationRunLevers(provider, { duration: 3, resolution: "480p" })).not.toHaveProperty("draft")
})

it.each([{ generateAudio: false }, { sound: false }, { kling3Sound: false }])("a workflow refuses a silent clip of 3 s, or at 480p, before a hold: %j", silent => {
  expect(() => videoGenerationRunLevers(provider, { duration: 4, resolution: "1080p", ...silent })).not.toThrow()
  expect(() => videoGenerationRunLevers(provider, { duration: 3, resolution: "1080p", ...silent })).toThrow("from 4 to 45 seconds")
  expect(() => videoGenerationRunLevers(provider, { duration: 4, resolution: "480p", ...silent })).toThrow("choose Draft or 1080p")
})

it.each([-1, 2, 4.5, 46])("rejects duration %s before a hold", duration => {
  expect(kling45Problem(provider, { duration })).toBeTruthy()
  expect(() => videoGenerationRunLevers(provider, { duration })).toThrow()
})
