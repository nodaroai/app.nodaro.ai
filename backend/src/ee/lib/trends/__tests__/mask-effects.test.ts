import { describe, expect, it } from "vitest"
import type { FaceMasking } from "../../../../lib/cast-swap-face-masking.js"
import type { PluginSupports } from "../../../../lib/private-plugins/types.js"
import { trendMaskEffectNeeds, trendMaskEffectsPlatformHold, unsupportedTrendMaskEffect } from "../mask-effects.js"

const masking = {
  mode: "always",
  fill: "depth",
  depthBlur: 22,
  faceMesh: true,
  faceMeshLayers: { eyes: true, lips: true, irises: true },
} satisfies FaceMasking

describe("trend mask effects", () => {
  it("requires explicit trend support even when the engine supports direct Remake effects", () => {
    const engine = {
      depthFillBlur: true,
      faceMeshLayers: true,
      roleKinds: ["person"],
      fixedReferences: true,
      resolutions: ["720p"],
      fullQuality: true,
      trendRun: true,
    } satisfies NonNullable<PluginSupports["castSwap"]>
    expect(trendMaskEffectNeeds(masking)).toEqual(["trendDepthFillBlur", "trendFaceMeshLayers"])
    expect(unsupportedTrendMaskEffect(masking, engine)).toBe("trendDepthFillBlur")
    expect(unsupportedTrendMaskEffect(masking, { ...engine, trendDepthFillBlur: true })).toBe("trendFaceMeshLayers")
    expect(unsupportedTrendMaskEffect(masking, { ...engine, trendDepthFillBlur: true, trendFaceMeshLayers: true })).toBeUndefined()
  })

  it("holds a shared draft until both platforms can read the new fields", async () => {
    const now = new Date().toISOString()
    const staging = { env: "staging", pluginBuildId: null, supports: {}, updatedAt: now, platformClaim: { at: now, supports: { trendMaskEffects: true } } }
    const production = { ...staging, env: "production" }
    expect(await trendMaskEffectsPlatformHold(masking, [staging])).toMatchObject({ code: "platform_unsupported", envs: ["production"] })
    expect(await trendMaskEffectsPlatformHold(masking, [staging, production])).toBeNull()
    expect(await trendMaskEffectsPlatformHold({ mode: "always" }, [])).toBeNull()
  })
})
