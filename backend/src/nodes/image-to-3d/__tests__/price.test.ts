import { describe, it, expect } from "vitest"
import { IMAGE_MODEL3D_QUALITIES, IMAGE_MODEL3D_TEXTURES, imageModel3dCreditIds } from "@nodaro/render-rules"
import { price, staticCosts } from "../price.ee.js"

/** The unit's price rows (decided 2026-12-27): one per quality and texture, and the bare row at the default run's price. */
const TABLE: Record<string, readonly number[]> = {
  none: [76, 98, 184, 227, 983],
  "4k": [206, 227, 314, 357, 1113],
  "8k": [270, 292, 378, 422, 1178],
}

describe("image-to-3d prices", () => {
  it("has exactly the bare row and one row per quality and texture", () => {
    expect(Object.keys(staticCosts).sort()).toEqual(["image-to-3d", ...imageModel3dCreditIds("image-to-3d")].sort())
  })

  it("prices every cell as decided", () => {
    for (const texture of IMAGE_MODEL3D_TEXTURES) {
      IMAGE_MODEL3D_QUALITIES.forEach((quality, i) => {
        expect((staticCosts as Record<string, number>)[`image-to-3d:${quality}:${texture}`], `${quality} ${texture}`).toBe(TABLE[texture]![i])
      })
    }
  })

  it("the bare row is the default run's: medium with a 4K texture", () => {
    expect(staticCosts["image-to-3d"]).toBe(227)
    expect(staticCosts["image-to-3d"]).toBe(staticCosts["image-to-3d:medium:4k"])
    expect(price.creditId!({})).toBe("image-to-3d:medium:4k")
  })

  it("names a run's row from its quality and texture alone", () => {
    expect(price.creditId!({ geometryQuality: "ultra", texture: "none", fileFormat: "stl", faceCount: 3_000_000 })).toBe("image-to-3d:ultra:none")
    expect(price.creditId!({ geometryQuality: "low", texture: "8k", fileFormat: "usdz" })).toBe("image-to-3d:low:8k")
  })
})
