import Fastify from "fastify"
import { describe, expect, it, vi } from "vitest"
import { offeredVideoRemakeDefaults, type VideoRemakeDefaults } from "../../lib/video-remake-defaults.js"
import { registerVideoRemakeDefaultsHook, withVideoRemakeDefaults } from "../video-remake-defaults.js"
import type { VideoRemakeResolutions } from "../../lib/video-remake-delivered-resolution.js"
import type { VideoRemakeQualityOffered } from "../../lib/video-remake-quality.js"

vi.mock("../../lib/app-settings.js", () => ({
  getAppSettings: async () => ({ video_remake_defaults: null }),
  settingsReadFailed: () => false,
}))

const resolutions: VideoRemakeResolutions = { "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["720p"] }
const quality: VideoRemakeQualityOffered = { "nodaro-prism": ["1080p"] }
const stored: VideoRemakeDefaults = { "nodaro-prism": { quality: "full", resolution: "1080p" }, "nodaro-pulse": { resolution: "4k" } }
const defaults = offeredVideoRemakeDefaults(stored, resolutions, quality)
const apply = (body: Record<string, unknown>) => withVideoRemakeDefaults(body, defaults, resolutions, quality)

describe("Video Remake run defaults", () => {
  it("applies the same style before route validation to runs, estimates and intent checks under either spelling", async () => {
    const app = Fastify()
    registerVideoRemakeDefaultsHook(app)
    const paths = ["/v1/cast-swap", "/v1/video-remake"].flatMap((base) =>
      ["", "/estimate", "/intent"].map((suffix) => base + suffix),
    )
    for (const path of paths) {
      app.post(path, {
        schema: { body: { type: "object", required: ["style"], properties: { style: { type: "string" } } } },
      }, async (req) => req.body)
    }
    try {
      for (const path of paths) {
        const res = await app.inject({ method: "POST", url: path, payload: {} })
        expect(res.statusCode, path).toBe(200)
        expect(res.json(), path).toEqual({ style: "motion" })
      }
    } finally {
      await app.close()
    }
  })

  it("starts omitted engines at Prism Flex and resolves defaults for engine aliases", () => {
    expect(apply({})).toEqual({ style: "motion", quality: "full", resolution: "1080p" })
    expect(apply({ engine: "motion-pro" })).toMatchObject({ style: "motion", resolution: "1080p" })
    expect(apply({ engine: "kling-4" })).toEqual({ engine: "kling-4", style: "precise" })
  })

  it("keeps explicit choices and only applies quality at a size that offers it", () => {
    const explicit = { style: "precise", resolution: "720p", quality: "economy" }
    expect(apply(explicit)).toBe(explicit)
    expect(apply({ resolution: "720p" })).toEqual({ resolution: "720p", style: "motion" })
  })

  it("keeps trend, previz, and Flash settings separate and preserves a draft's size and quality", () => {
    for (const body of [{ trendRun: {} }, { clipKind: "previz" }, { engine: "nodaro-prism-flash" }]) {
      expect(apply(body)).toBe(body)
    }
    expect(apply({ draft: true })).toEqual({ draft: true, style: "motion" })
  })
})
