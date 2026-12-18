// @test-units-by-name Only the named Kling preview and HD pricing rows are read.
import { expect, it, vi } from "vitest"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { resolveVideoRequestNorm } from "../../../lib/video-request-norm.js"
import { videoGenerationRunLevers } from "../../../lib/video-run-levers.js"
import { kling45Problem } from "../../../lib/kling45-inputs.js"

vi.mock("../../../lib/config.js", async original => ({
  ...await original<typeof import("../../../lib/config.js")>(), hasCredits: () => true,
}))

const provider = "kling-4-5-preview"

it("prices each length independently, including HD finalization", () => {
  for (let n = 3; n <= 45; n++) {
    const hd = Math.ceil(88.5 * n / 10) * 10
    expect(STATIC_CREDIT_COSTS[`${provider}:${n}s:480p`]).toBe(Math.ceil(22 * n / 10) * 10)
    expect(STATIC_CREDIT_COSTS[`${provider}:${n}s:1080p`]).toBe(hd)
    expect(STATIC_CREDIT_COSTS[`${provider}-hd:${n}s`]).toBe(n === 3 ? undefined : hd)
  }
})

it("normalizes draft size identically on direct and workflow runs", () => {
  const input = { provider, draft: true, duration: 45, resolution: "1080p", generateAudio: false, aspectRatio: "9:16" }
  expect(resolveVideoRequestNorm(input).resolution).toBe("480p")
  expect(videoGenerationRunLevers(provider, input)).toMatchObject({ draft: true, resolution: "480p", duration: 45, generateAudio: false })
  expect(videoGenerationRunLevers(provider, { duration: 3, resolution: "480p" })).not.toHaveProperty("draft")
})

it.each([-1, 2, 4.5, 46])("rejects duration %s before a hold", duration => {
  expect(kling45Problem(provider, { duration })).toBeTruthy()
  expect(() => videoGenerationRunLevers(provider, { duration })).toThrow()
})
