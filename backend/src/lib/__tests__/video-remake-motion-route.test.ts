import { describe, expect, it } from "vitest"
import { engineMotionRoute } from "../video-remake-motion-route.js"
import type { PluginSupports } from "../private-plugins/types.js"

type CastSwap = PluginSupports["castSwap"]
const cs = (over: Record<string, unknown>): CastSwap => ({ roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p"], ...over }) as unknown as CastSwap

describe("engineMotionRoute: what the engine says of pricing a typed motion change its own way", () => {
  it("is the engine's own word, live or not, as a fresh record", () => {
    for (const live of [true, false]) {
      const declared = { live }
      const read = engineMotionRoute(cs({ motionRoute: declared }))
      expect(read).toEqual({ live })
      expect(read).not.toBe(declared)
    }
  })

  it("is null, never `live: false`, when the engine declares nothing readable", () => {
    // An engine from before the declaration may price that way without saying so.
    for (const motionRoute of [undefined, null, true, false, "live", 1, {}, { live: "true" }, { live: 1 }, { live: null }, { routed: true }]) {
      expect(engineMotionRoute(cs({ motionRoute })), JSON.stringify(motionRoute)).toBeNull()
    }
    expect(engineMotionRoute(undefined)).toBeNull()
  })
})
