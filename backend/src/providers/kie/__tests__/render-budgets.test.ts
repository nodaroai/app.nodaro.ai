// @test-watches backend/src/providers/kie/video.ts
/**
 * Each KIE video model may declare its own poll budget as data
 * (`renderBudget` on its KieModelConfig), from a measured render. These hold
 * the declarations to the rule long-render.ts applies: one budget per model
 * across both video maps, only where a runner reads it, and every model
 * without one on today's standard ceiling and reconcile kind.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { isVeoProvider } from "@nodaro/shared/models"
import * as kieModels from "../models.js"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, type KieModelConfig } from "../models.js"
import { isLongKieVideoRender, kieRenderBudget, longRenderPollAttempts } from "../long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO, pollDelay } from "../poll-delay.js"
import { providerKindForVideoModel } from "../../../lib/reconcile/provider-kind.js"
import { STALE_THRESHOLD_MS } from "../../../lib/reconcile/types.js"

const VIDEO_MAPS = { KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS } as const
const videoKeys = [...new Set([...Object.keys(KIE_VIDEO_MODELS), ...Object.keys(KIE_TEXT_TO_VIDEO_MODELS)])].sort()
const waitedMs = (attempts: number) => Array.from({ length: attempts }, (_, i) => pollDelay(i + 1)).reduce((a, b) => a + b, 0)

/** Runs these lanes send through their own pollers (kling3-client, runVeoTask, runway-client), which do not read a render budget. */
const OWN_POLLER = (key: string) => key === "kling-3.0" || isVeoProvider(key) || key.startsWith("runway")

describe("KIE video render budgets (renderBudget)", () => {
  it("are declared on the models with a measured render, and no other", () => {
    expect(videoKeys.filter((k) => kieRenderBudget(k))).toEqual(["kling-4", "kling-4-keyframes", "magi-2", "seedance-2-5"])
  })

  it("a model in both video maps declares the same budget in each", () => {
    for (const key of videoKeys) {
      const i2v = KIE_VIDEO_MODELS[key]
      const t2v = KIE_TEXT_TO_VIDEO_MODELS[key]
      if (i2v && t2v) expect(i2v.renderBudget, key).toEqual(t2v.renderBudget)
    }
  })

  it("are declared only on image- and text-to-video models whose runner reads them", () => {
    for (const [name, map] of Object.entries(kieModels)) {
      if (!name.startsWith("KIE_") || !name.endsWith("_MODELS") || typeof map !== "object" || map === null) continue
      for (const [key, cfg] of Object.entries(map as Record<string, KieModelConfig>)) {
        if (!cfg || typeof cfg !== "object" || !("renderBudget" in cfg) || !cfg.renderBudget) continue
        expect(name in VIDEO_MAPS, `${name}.${key}`).toBe(true)
        expect(OWN_POLLER(key), `${key} polls through its own client`).toBe(false)
      }
    }
  })

  it("each budget is a positive measure with its evidence", () => {
    for (const key of videoKeys) {
      const budget = kieRenderBudget(key)
      if (!budget) continue
      expect(budget.secPerOutputSec, key).toBeGreaterThan(0)
      expect(budget.margin, key).toBeGreaterThanOrEqual(1)
      expect(budget.measured.trim().length, key).toBeGreaterThan(0)
    }
  })

  it("the long kind's staleness threshold is above every budget's longest poll", () => {
    for (const key of videoKeys) {
      if (!kieRenderBudget(key)) continue
      const longest = longRenderPollAttempts(key, { resolution: "4k", dynamic_range: "hdr", duration: 0 }, MAX_POLL_ATTEMPTS_VIDEO)
      expect(STALE_THRESHOLD_MS["kie-long-video"], key).toBeGreaterThan(waitedMs(longest))
    }
  })

  it("a model without one keeps the standard ceiling and its own kind at every size and length", () => {
    for (const key of videoKeys) {
      if (kieRenderBudget(key)) continue
      for (const run of [{ resolution: "4k", dynamic_range: "hdr", duration: 30 }, { resolution: "1080p", duration: 0 }, {}]) {
        expect(longRenderPollAttempts(key, run, MAX_POLL_ATTEMPTS_VIDEO), key).toBe(MAX_POLL_ATTEMPTS_VIDEO)
      }
      expect(isLongKieVideoRender(key, "4k", 30, "hdr"), key).toBe(false)
      expect(providerKindForVideoModel(key, { resolution: "4k", dynamicRange: "hdr", duration: 30 }), key).not.toBe("kie-long-video")
    }
  })

  it("Kling 4.0 Flash (720p only, no HDR) is not covered", () => {
    expect(providerKindForVideoModel("kling-4-flash", { resolution: "4k", dynamicRange: "hdr", duration: 20 })).toBe("kie-standard")
  })

  it("Kling 4.0 at 4K or in HDR is a long render at every length; at 720p / 1080p SDR it is not", () => {
    for (const model of ["kling-4", "kling-4-keyframes"]) {
      expect(providerKindForVideoModel(model, { resolution: "4k", duration: 3 })).toBe("kie-long-video")
      expect(providerKindForVideoModel(model, { resolution: "4K" })).toBe("kie-long-video")
      expect(providerKindForVideoModel(model, { resolution: "1080p", dynamicRange: "hdr" })).toBe("kie-long-video")
      expect(providerKindForVideoModel(model, { resolution: "1080p", duration: 30 })).toBe("kie-standard")
      expect(providerKindForVideoModel(model, { resolution: "2160p" })).toBe("kie-standard")
      expect(providerKindForVideoModel(model)).toBe("kie-standard")
    }
  })
})

describe("every image- and text-to-video send in video.ts is polled on its model's budget", () => {
  it("passes no raw standard ceiling to a task before the video-to-video lane", () => {
    const src = readFileSync(join(__dirname, "..", "video.ts"), "utf8")
    const generation = src.slice(0, src.indexOf("  async videoToVideo("))
    const allowed = [
      /^\s+MAX_POLL_ATTEMPTS_VIDEO,$/m, // the import
      /return longRenderPollAttempts\(provider, input, MAX_POLL_ATTEMPTS_VIDEO, /,
      /return longRenderPollAttempts\(modelKey, input, MAX_POLL_ATTEMPTS_VIDEO\)/,
    ]
    let rest = generation
    for (const re of allowed) rest = rest.replace(re, "")
    expect(rest).not.toContain("MAX_POLL_ATTEMPTS_VIDEO")
  })
})
