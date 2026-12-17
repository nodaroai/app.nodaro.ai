import { describe, it, expect } from "vitest"
import { buildVideoCreditModelIdentifier } from "../credit-identifiers.js"
import { normalizeVideoRequestParams } from "../model-catalog.js"
import { resolveVideoProviderForMode } from "../model-constants.js"
import { freeVideoLock, FREE_VIDEO_LIMITS_DEFAULTS } from "../free-video-limits.js"
import { uiDurationFill, uiResolutionFill } from "../video-ui-defaults.js"
import { seedanceDraftFinalizeCreditId } from "../seedance-draft.js"

const provider = "kling-4-5-preview"
describe("Kling 4.5 Preview", () => {
  it.each(["image-to-video", "text-to-video"] as const)("prices all whole lengths in %s", lane => {
    expect(uiDurationFill(provider)).toBe(5)
    expect(uiResolutionFill(provider)).toBe("1080p")
    expect(buildVideoCreditModelIdentifier(provider)).toBe(provider + ":5s:1080p")
    for (const resolution of ["480p", "1080p"]) {
      for (let n = 3; n <= 45; n++) {
        expect(buildVideoCreditModelIdentifier(provider, n, true, lane, undefined, resolution)).toBe(`${provider}:${n}s:${resolution}`)
      }
    }
  })

  it("resolves the frame spelling to the same tier, including free access", () => {
    const alias = provider + "-i2i"
    expect(resolveVideoProviderForMode(alias, "image-to-video")).toBe(provider)
    const request = { provider: alias, duration: 4, resolution: "480p" }
    expect(freeVideoLock(request, FREE_VIDEO_LIMITS_DEFAULTS)).toBeNull()
    expect(freeVideoLock({ ...request, duration: 5 }, { enabled: true, maxSeconds: 10 })).toMatchObject({ kind: "duration" })
    expect(freeVideoLock({ ...request, resolution: "1080p" }, FREE_VIDEO_LIMITS_DEFAULTS)).toMatchObject({ kind: "resolution" })
  })

  it("locks a draft to 480p and prices the full take without the Seedance cap", () => {
    expect(normalizeVideoRequestParams(provider, { draft: true, resolution: "1080p" }).resolution).toBe("480p")
    expect(seedanceDraftFinalizeCreditId(45, false, provider)).toBe(provider + "-hd:45s")
  })
})
