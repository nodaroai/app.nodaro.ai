// @test-units-by-name names no node type: it reads the motion models' price rows by id
import { describe, expect, it } from "vitest"
import { LOCATION_ATMOSPHERE_PROVIDERS, OBJECT_MOTION_PROVIDERS, videoDefaultResolution } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../../ee/billing/credits.js"
import { entityMotionCreditId, entityMotionFreeVideoRequest } from "../entity-motion-credit-id.js"

describe("entityMotionCreditId", () => {
  it("prices a Seedance clip with no length at the 8 s, 720p clip it renders", () => {
    expect(entityMotionCreditId("seedance-2")).toBe("seedance-2:8s:720p")
    expect(entityMotionCreditId("seedance-2-mini")).toBe("seedance-2-mini:8s:720p")
  })

  it("prices a Seedance clip with a length at 720p", () => {
    expect(entityMotionCreditId("seedance-2-mini", 4)).toBe("seedance-2-mini:4s:720p")
    expect(entityMotionCreditId("seedance-2-mini", 12)).toBe("seedance-2-mini:12s:720p")
  })

  it("keeps the plain id of a model that declares no default resolution", () => {
    expect(entityMotionCreditId("kling")).toBe("kling")
    expect(entityMotionCreditId("kling-turbo")).toBe("kling-turbo")
  })

  it("names a priced row for every motion model, off its plain id only where the model declares the resolution it renders", () => {
    for (const p of new Set<string>([...LOCATION_ATMOSPHERE_PROVIDERS, ...OBJECT_MOTION_PROVIDERS])) {
      const id = entityMotionCreditId(p)
      expect(STATIC_CREDIT_COSTS[id], id).toBeGreaterThan(0)
      if (videoDefaultResolution(p) === undefined) expect(id).toBe(p)
    }
  })
})

describe("entityMotionFreeVideoRequest", () => {
  it("is the clip that renders: the model's own resolution, which the caller cannot set", () => {
    expect(entityMotionFreeVideoRequest("seedance-2-mini", 4)).toEqual({ provider: "seedance-2-mini", duration: 4, resolution: "720p", videoSize: null, resolutionFixed: true })
    // No length setting, and no declared resolution: both are the model's own.
    expect(entityMotionFreeVideoRequest("kling")).toEqual({ provider: "kling", duration: null, resolution: null, videoSize: null, resolutionFixed: true })
  })
})
