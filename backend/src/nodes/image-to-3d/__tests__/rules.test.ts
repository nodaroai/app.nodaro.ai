import { describe, expect, it } from "vitest"
import {
  IMAGE_MODEL3D_FACE_COUNTS,
  IMAGE_MODEL3D_IMAGE_INPUTS,
  IMAGE_MODEL3D_QUALITIES,
  IMAGE_MODEL3D_TEXTURES,
  imageModel3dCreditId,
  imageModel3dCreditIds,
  imageModel3dDetailAllowed,
  imageModel3dFormats,
  imageModel3dHoldCreditId,
  imageModel3dProblem,
  imageModel3dProblemText,
  imageModel3dRunSettings,
  imageModel3dWiredImages,
} from "@nodaro/render-rules"

const TYPE = "some-node"

describe("settings", () => {
  it("defaults to medium quality, a 4K texture and GLB", () => {
    expect(imageModel3dRunSettings({})).toEqual({ geometryQuality: "medium", texture: "4k", fileFormat: "glb" })
    expect(imageModel3dRunSettings(null)).toEqual({ geometryQuality: "medium", texture: "4k", fileFormat: "glb" })
  })

  it("reads each setting in any case, and falls back to the default on a value it does not know", () => {
    expect(imageModel3dRunSettings({ geometryQuality: "XHigh", texture: "8K", fileFormat: "USDZ" })).toEqual({ geometryQuality: "xhigh", texture: "8k", fileFormat: "usdz" })
    expect(imageModel3dRunSettings({ geometryQuality: "best", texture: "16k", fileFormat: "blend" })).toEqual({ geometryQuality: "medium", texture: "4k", fileFormat: "glb" })
  })

  it("sends a face count and a geometry detail only when set", () => {
    expect(imageModel3dRunSettings({ geometryQuality: "high", faceCount: 250000, geometryDetail: "smooth" })).toEqual({ geometryQuality: "high", texture: "4k", fileFormat: "glb", faceCount: 250000, geometryDetail: "smooth" })
    expect(imageModel3dRunSettings({ geometryQuality: "high", faceCount: "", geometryDetail: "" })).toEqual({ geometryQuality: "high", texture: "4k", fileFormat: "glb" })
    // A count typed as text is the number it spells.
    expect(imageModel3dRunSettings({ faceCount: "40000" }).faceCount).toBe(40000)
  })

  it("offers STL only without a texture", () => {
    expect(imageModel3dFormats("none")).toEqual(["glb", "obj", "usd", "usdz", "fbx", "3mf", "stl"])
    expect(imageModel3dFormats("4k")).toEqual(["glb", "obj", "usd", "usdz", "fbx", "3mf"])
    expect(imageModel3dFormats("8k")).not.toContain("stl")
  })

  it("offers a geometry detail only from high quality up", () => {
    expect(IMAGE_MODEL3D_QUALITIES.map((q) => [q, imageModel3dDetailAllowed(q)])).toEqual([["low", false], ["medium", false], ["high", true], ["xhigh", true], ["ultra", true]])
  })

  it("states each quality's face range", () => {
    expect(IMAGE_MODEL3D_FACE_COUNTS).toEqual({
      low: { min: 10_000, max: 500_000 },
      medium: { min: 30_000, max: 1_000_000 },
      high: { min: 30_000, max: 2_000_000 },
      xhigh: { min: 1_500_000, max: 2_500_000 },
      ultra: { min: 2_000_000, max: 3_500_000 },
    })
  })
})

describe("imageModel3dProblem", () => {
  it("passes the defaults and every valid combination", () => {
    expect(imageModel3dProblem({})).toBeNull()
    expect(imageModel3dProblem({ geometryQuality: "ultra", texture: "8k", fileFormat: "fbx", faceCount: 3_500_000, geometryDetail: "micro" })).toBeNull()
    expect(imageModel3dProblem({ texture: "none", fileFormat: "stl" })).toBeNull()
  })

  it("refuses a geometry detail below high quality", () => {
    expect(imageModel3dProblem({ geometryQuality: "low", geometryDetail: "micro" })).toEqual({ code: "detail-needs-high", quality: "low" })
    expect(imageModel3dProblem({ geometryDetail: "smooth" })).toEqual({ code: "detail-needs-high", quality: "medium" })
    expect(imageModel3dProblem({ geometryQuality: "high", geometryDetail: "smooth" })).toBeNull()
  })

  it("refuses a geometry detail it does not know", () => {
    expect(imageModel3dProblem({ geometryQuality: "high", geometryDetail: "sharp" })).toEqual({ code: "detail-unknown" })
  })

  it("refuses STL with a texture", () => {
    expect(imageModel3dProblem({ fileFormat: "stl" })).toEqual({ code: "stl-textured" })
    expect(imageModel3dProblem({ fileFormat: "stl", texture: "8k" })).toEqual({ code: "stl-textured" })
  })

  it("refuses a face count outside the quality's range, and one that is not a whole number", () => {
    expect(imageModel3dProblem({ geometryQuality: "low", faceCount: 9_999 })).toEqual({ code: "face-count-range", quality: "low", min: 10_000, max: 500_000 })
    expect(imageModel3dProblem({ geometryQuality: "low", faceCount: 500_001 })).toEqual({ code: "face-count-range", quality: "low", min: 10_000, max: 500_000 })
    expect(imageModel3dProblem({ geometryQuality: "xhigh", faceCount: 1_000_000 })).toEqual({ code: "face-count-range", quality: "xhigh", min: 1_500_000, max: 2_500_000 })
    expect(imageModel3dProblem({ geometryQuality: "low", faceCount: 10_000 })).toBeNull()
    expect(imageModel3dProblem({ geometryQuality: "low", faceCount: 500_000 })).toBeNull()
    expect(imageModel3dProblem({ faceCount: 40_000.5 })).toEqual({ code: "face-count-whole" })
    expect(imageModel3dProblem({ faceCount: "many" })).toEqual({ code: "face-count-whole" })
  })

  it("says each problem in a sentence that names the fix", () => {
    expect(imageModel3dProblemText({ code: "detail-needs-high", quality: "low" })).toBe("Geometry detail needs High quality or above: raise the geometry quality, or clear the geometry detail.")
    expect(imageModel3dProblemText({ code: "detail-unknown" })).toBe("Geometry detail must be micro or smooth.")
    expect(imageModel3dProblemText({ code: "stl-textured" })).toBe("STL files carry no texture: set Texture to None, or pick another file format.")
    expect(imageModel3dProblemText({ code: "face-count-range", quality: "low", min: 10_000, max: 500_000 })).toBe("Face count must be between 10,000 and 500,000 at Low quality.")
    expect(imageModel3dProblemText({ code: "face-count-whole" })).toBe("Face count must be a whole number.")
  })
})

describe("credit ids", () => {
  it("names one row per quality and texture, the unit's type passed in", () => {
    expect(imageModel3dCreditId(TYPE, "medium", "4k")).toBe("some-node:medium:4k")
    expect(imageModel3dCreditId(TYPE, "ultra", "none")).toBe("some-node:ultra:none")
    const ids = imageModel3dCreditIds(TYPE)
    expect(ids).toHaveLength(IMAGE_MODEL3D_QUALITIES.length * IMAGE_MODEL3D_TEXTURES.length)
    expect(new Set(ids).size).toBe(15)
    expect(ids[0]).toBe("some-node:low:none")
    expect(ids.at(-1)).toBe("some-node:ultra:8k")
  })

  it("never reads `quality`, which a server run writes into a node's settings itself", () => {
    expect(imageModel3dHoldCreditId(TYPE, { quality: "ultra", geometryQuality: "low", texture: "none" })).toBe("some-node:low:none")
    expect(imageModel3dRunSettings({ quality: "draft" }).geometryQuality).toBe("medium")
  })

  it("holds the row of the run's quality and texture, whatever its format, face count or detail", () => {
    expect(imageModel3dHoldCreditId(TYPE, {})).toBe("some-node:medium:4k")
    expect(imageModel3dHoldCreditId(TYPE, { geometryQuality: "high", texture: "none", fileFormat: "stl", faceCount: 100_000, geometryDetail: "micro" })).toBe("some-node:high:none")
    expect(imageModel3dHoldCreditId(TYPE, { geometryQuality: "xhigh", texture: "8k", fileFormat: "obj" })).toBe("some-node:xhigh:8k")
  })
})

describe("imageModel3dWiredImages", () => {
  const url = (name: string) => `https://cdn.test/${name}.png`

  it("lists the six views, the front first", () => {
    expect(IMAGE_MODEL3D_IMAGE_INPUTS).toEqual(["front", "back", "left", "right", "top", "bottom"])
  })

  it("reads each wired view by its input id", () => {
    expect(imageModel3dWiredImages({ front: url("f"), top: url("t") })).toEqual({ images: { front: url("f"), top: url("t") } })
  })

  it("needs the front view", () => {
    expect(imageModel3dWiredImages({})).toEqual({ images: {}, code: "front-missing", problem: "Connect a front photo of the object." })
    expect(imageModel3dWiredImages({ back: url("b") })).toMatchObject({ code: "front-missing" })
    expect(imageModel3dWiredImages(null)).toMatchObject({ code: "front-missing" })
  })

  it("refuses a view that is wired but made no picture, or holds something that is not one", () => {
    expect(imageModel3dWiredImages({ front: url("f"), left: "" })).toEqual({ images: { front: url("f") }, code: "view-empty", view: "left", problem: "The left photo is wired, but its input made no picture." })
    expect(imageModel3dWiredImages({ front: "not a link" })).toEqual({ images: {}, code: "view-not-image", view: "front", problem: "The front photo is wired to something that is not a picture." })
  })
})
