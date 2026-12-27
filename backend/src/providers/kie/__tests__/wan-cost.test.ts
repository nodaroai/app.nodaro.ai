// @test-units-by-name names no node type: it reads the Wan price rows by id
import { describe, expect, it } from "vitest"
import { wanRun, type WanRunLane } from "@nodaro/shared/models"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { STATIC_CREDIT_COSTS } from "../../../ee/billing/credits.js"
import { KIE_CREDIT_USD, KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, KIE_VIDEO_TO_VIDEO_MODELS } from "../models.js"
import { wanListedCostUsd, wanListedKieCredits } from "../wan-cost.js"

const RUNS: ReadonlyArray<[provider: string, lane: WanRunLane]> = [
  ["wan-i2v", "image-to-video"], ["wan", "text-to-video"], ["wan", "video-to-video"],
  ["wan-flash", "video-to-video"], ["wan-turbo", "image-to-video"], ["wan-turbo", "text-to-video"],
]

describe("Wan runs: every row follows what KIE lists for that run", () => {
  it.each(RUNS)("%s %s", (provider, lane) => {
    for (const duration of [undefined, 5, 10, 15]) {
      for (const resolution of [undefined, "480p", "720p", "1080p"]) {
        for (const audio of [false, true]) {
          const run = wanRun(provider, lane, { duration, resolution, audio })!
          expect(STATIC_CREDIT_COSTS[run.creditId], run.creditId).toBe(Math.ceil((wanListedKieCredits(run) * 2.5) / 10) * 10)
          expect(wanListedCostUsd(run)).toBeCloseTo(wanListedKieCredits(run) * KIE_CREDIT_USD, 10)
        }
      }
    }
  })

  it("a bare id is the price and the listed cost of the run a request naming nothing makes", () => {
    const configs = { "image-to-video": KIE_VIDEO_MODELS, "text-to-video": KIE_TEXT_TO_VIDEO_MODELS, "video-to-video": KIE_VIDEO_TO_VIDEO_MODELS }
    for (const [provider, lane] of RUNS) {
      const run = wanRun(provider, lane, {})!
      expect(STATIC_CREDIT_COSTS[run.creditId.split(":")[0]!], run.creditId).toBe(STATIC_CREDIT_COSTS[run.creditId])
      expect(configs[lane][provider]!.credits, run.creditId).toBe(wanListedKieCredits(run))
      expect(configs[lane][provider]!.cost, run.creditId).toBeCloseTo(wanListedCostUsd(run), 10)
    }
  })

  it("the length-only ids still price the 720p run, and the catalog states every row at its price", () => {
    for (const s of [5, 10, 15]) expect(STATIC_CREDIT_COSTS[`wan-i2v:${s}s`]).toBe(STATIC_CREDIT_COSTS[`wan-i2v:${s}s:720p`])
    for (const id of ["wan-i2v", "wan", "wan-flash", "wan-turbo"]) {
      for (const row of MODEL_CATALOG[id]!.pricing) expect(row.credits, row.identifier).toBe(STATIC_CREDIT_COSTS[row.identifier])
    }
  })
})
