import { describe, expect, it } from "vitest"
import { isSeedance2Provider, videoDefaultResolution } from "@nodaro/shared/models"
import { buildVideoCreditModelIdentifier, pricedVideoSelection } from "@nodaro/shared/credits"
import { routeRequestDefaultsOf } from "@nodaro/render-rules"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS } from "../models.js"

/**
 * A Seedance request that names no resolution renders one size, and pays for
 * that size: what the provider request carries on either route, what the run is sent with and
 * the credit id are all `videoDefaultResolution`'s answer.
 */
const LANES = { "image-to-video": KIE_VIDEO_MODELS, "text-to-video": KIE_TEXT_TO_VIDEO_MODELS }

describe("a Seedance request with no resolution", () => {
  for (const [lane, models] of Object.entries(LANES)) {
    const ids = Object.keys(models).filter((id) => isSeedance2Provider(id) && models[id]?.extraParams?.duration === 8)

    it(`${lane} covers the family`, () => {
      expect(ids).toEqual(expect.arrayContaining(["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5", "seedance-2-5-flash"]))
    })

    it.each(ids)(`${lane}: %s is sent, rendered and priced at 720p`, (id) => {
      expect(models[id]?.extraParams?.resolution).toBe("720p")
      expect(videoDefaultResolution(id)).toBe("720p")
      expect(routeRequestDefaultsOf(id).resolution).toBe("720p")
      expect(pricedVideoSelection({ provider: id }).resolution).toBe("720p")
      expect(buildVideoCreditModelIdentifier(id, 8)).toBe(`${id}:8s:720p`)
    })
  }
})
