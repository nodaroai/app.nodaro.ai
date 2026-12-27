import { describe, expect, it } from "vitest"

import { videoGenerationCreditId } from "../credit-identifiers.js"
import { MODEL_CATALOG } from "../model-catalog.js"
import { resolveVideoProviderForMode, VIDEO_GEN_PROVIDERS } from "../model-constants.js"
import { generateVideoQuoteLane, laneDefaultResolution } from "../video-quote-lane.js"
import { uiResolutionFill } from "../video-ui-defaults.js"

const LANES = ["image-to-video", "text-to-video"] as const

describe("the lane a Generate Video node is quoted in", () => {
  it("is the run's: a frame is an image run, text alone and wires not known are a text run", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) {
      expect(generateVideoQuoteLane(provider, "frame"), provider).toBe("image-to-video")
      expect(generateVideoQuoteLane(provider, "text"), provider).toBe("text-to-video")
      expect(generateVideoQuoteLane(provider, undefined), provider).toBe("text-to-video")
    }
    expect(generateVideoQuoteLane(undefined, "frame")).toBe("image-to-video")
  })

  it("reference images alone are an image run only for a model that takes them there", () => {
    expect(["grok", "grok-i2v", "vidu-q4"].map((p) => generateVideoQuoteLane(p, "images"))).toEqual(["image-to-video", "image-to-video", "image-to-video"])
    expect(["bytedance-pro", "hailuo-standard", "wan-i2v", "seedance-2"].map((p) => generateVideoQuoteLane(p, "images"))).toEqual(["text-to-video", "text-to-video", "text-to-video", "text-to-video"])
  })

  it("prices either id of a model under the id its lane runs", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) for (const nodeType of LANES) {
      const ranAs = resolveVideoProviderForMode(provider, nodeType)
      expect(videoGenerationCreditId({ provider, nodeType, duration: 5 }), `${provider} ${nodeType}`).toBe(videoGenerationCreditId({ provider: ranAs, nodeType, duration: 5 }))
    }
  })
})

describe("the size shown when the node names none", () => {
  // Kling 3.0 has no size menu: its size is its `mode` (standard, pro, 4K).
  it.each(LANES)("%s: every model shows the size it is priced at", (nodeType) => {
    const wrong = VIDEO_GEN_PROVIDERS.filter((p) => p !== "kling-3.0").filter((provider) => {
      const shown = laneDefaultResolution(provider, nodeType) ?? uiResolutionFill(provider) ?? MODEL_CATALOG[provider]?.resolutions?.[0]
      const quote = (resolution?: string) => videoGenerationCreditId({ provider, nodeType, duration: 5, resolution })
      return shown !== undefined && quote() !== quote(shown)
    })
    expect(wrong).toEqual([])
  })
})
