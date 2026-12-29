import { describe, it, expect } from "vitest"
import { MESH_TEXTURE_FORMATS, MESH_TEXTURE_RESOLUTIONS, meshTextureCreditIds } from "@nodaro/render-rules"
import type { UnitPayloadKit } from "../../kit.js"
import { payload } from "../payload.js"
import { price, staticCosts } from "../price.ee.js"

/** The unit's price rows (decided 2026-12-27): one per texture size, and the bare row at the default run's price. */
const TABLE: Record<string, number> = { "4k": 130, "8k": 195 }

describe("texture-a-mesh prices", () => {
  it("has exactly the bare row and one row per texture size", () => {
    expect(Object.keys(staticCosts).sort()).toEqual(["texture-a-mesh", ...meshTextureCreditIds("texture-a-mesh")].sort())
  })

  it("prices each texture size as decided", () => {
    for (const size of MESH_TEXTURE_RESOLUTIONS) expect((staticCosts as Record<string, number>)[`texture-a-mesh:${size}`], size).toBe(TABLE[size])
  })

  it("the bare row is the default run's: a 4K texture", () => {
    expect(staticCosts["texture-a-mesh"]).toBe(130)
    expect(staticCosts["texture-a-mesh"]).toBe(staticCosts["texture-a-mesh:4k"])
    expect(price.creditId!({})).toBe("texture-a-mesh:4k")
  })

  it("names a run's row from its texture size alone, whatever the format and the UV setting", () => {
    for (const fileFormat of MESH_TEXTURE_FORMATS) {
      for (const preserveUv of [undefined, true, false]) {
        expect(price.creditId!({ textureResolution: "8k", fileFormat, preserveUv })).toBe("texture-a-mesh:8k")
        expect(price.creditId!({ textureResolution: "4k", fileFormat, preserveUv })).toBe("texture-a-mesh:4k")
      }
    }
  })

  it("the workflow payload holds the same row for every setting", () => {
    for (const textureResolution of MESH_TEXTURE_RESOLUTIONS) {
      for (const fileFormat of MESH_TEXTURE_FORMATS) {
        const data = { textureResolution, fileFormat }
        const kit = {
          node: { id: "n1", type: "texture-a-mesh", data }, data, jobId: "job-1", usageLogId: "ul-1",
          resolvedInputs: { unitInputs: { model: "https://cdn.test/models/j.glb", front: "https://media.test/f.png" } },
          ffmpegResult: (jobName: string, p: Record<string, unknown>, modelIdentifier = jobName) => ({ jobName, queueName: "video-generation", payload: p, modelIdentifier }),
        } as unknown as UnitPayloadKit
        expect(payload(kit).modelIdentifier).toBe(price.creditId!(data))
        expect(payload(kit).modelIdentifier).toBe(`texture-a-mesh:${textureResolution}`)
      }
    }
  })
})
