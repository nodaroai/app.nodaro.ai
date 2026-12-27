import { describe, expect, it } from "vitest"

import { generateVideoQuoteLane, laneDefaultResolution } from "@nodaro/render-rules"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { resolveVideoProviderForMode, SEEDANCE_V1_PROVIDERS, VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { uiResolutionFill } from "@nodaro/shared/video"

const LANES = ["image-to-video", "text-to-video"] as const

describe("the lane a Generate Video node is quoted in", () => {
  it("is the run's: a frame is an image run, text alone and a start not known are a text run", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) {
      expect(generateVideoQuoteLane(provider, "frame"), provider).toBe("image-to-video")
      expect(generateVideoQuoteLane(provider, "text"), provider).toBe("text-to-video")
      expect(generateVideoQuoteLane(provider, undefined), provider).toBe("text-to-video")
    }
    expect(generateVideoQuoteLane(undefined, "frame")).toBe("image-to-video")
  })

  it("reference images alone are an image run only for a model that takes them there", () => {
    for (const provider of ["grok", "grok-i2v", "vidu-q4"]) expect(generateVideoQuoteLane(provider, "images"), provider).toBe("image-to-video")
    for (const provider of [...SEEDANCE_V1_PROVIDERS, "hailuo-standard", "wan-i2v", "wan", "seedance-2"]) expect(generateVideoQuoteLane(provider, "images"), provider).toBe("text-to-video")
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
