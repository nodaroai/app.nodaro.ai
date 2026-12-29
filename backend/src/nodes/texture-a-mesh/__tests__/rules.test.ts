import { describe, expect, it } from "vitest"
import {
  MESH_TEXTURE_FORMATS,
  MESH_TEXTURE_LINK_MAX_LENGTH,
  MESH_TEXTURE_RESOLUTIONS,
  meshTextureCreditId,
  meshTextureCreditIds,
  meshTextureHoldCreditId,
  meshTextureLinkExtension,
  meshTextureLinkProblem,
  meshTextureModel,
  meshTextureProblem,
  meshTextureProblemPath,
  meshTextureProblemText,
  meshTextureRunSettings,
} from "@nodaro/render-rules"

const TYPE = "some-node"
const GLB = "https://cdn.test/models/job-1.glb"

describe("settings", () => {
  it("defaults to a 4K texture and GLB, with no UV setting", () => {
    expect(meshTextureRunSettings({})).toEqual({ textureResolution: "4k", fileFormat: "glb" })
    expect(meshTextureRunSettings(null)).toEqual({ textureResolution: "4k", fileFormat: "glb" })
  })

  it("reads each setting in any case, and falls back to the default on a value it does not know", () => {
    expect(meshTextureRunSettings({ textureResolution: "8K", fileFormat: "USDZ" })).toEqual({ textureResolution: "8k", fileFormat: "usdz" })
    expect(meshTextureRunSettings({ textureResolution: "16k", fileFormat: "blend" })).toEqual({ textureResolution: "4k", fileFormat: "glb" })
  })

  it("sends the UV setting only when it is on or off", () => {
    expect(meshTextureRunSettings({ preserveUv: true })).toEqual({ textureResolution: "4k", fileFormat: "glb", preserveUv: true })
    expect(meshTextureRunSettings({ preserveUv: false }).preserveUv).toBe(false)
    expect(meshTextureRunSettings({ preserveUv: "true" }).preserveUv).toBe(true)
    expect(meshTextureRunSettings({ preserveUv: "" })).not.toHaveProperty("preserveUv")
    expect(meshTextureRunSettings({ preserveUv: undefined })).not.toHaveProperty("preserveUv")
  })

  it("offers the two texture sizes and every textured format, never STL", () => {
    expect(MESH_TEXTURE_RESOLUTIONS).toEqual(["4k", "8k"])
    expect(MESH_TEXTURE_FORMATS).toEqual(["glb", "obj", "usd", "usdz", "fbx", "3mf"])
  })
})

describe("settings the model refuses", () => {
  it("passes every texture size and format, with or without a UV setting", () => {
    for (const textureResolution of MESH_TEXTURE_RESOLUTIONS) {
      for (const fileFormat of MESH_TEXTURE_FORMATS) {
        expect(meshTextureProblem({ textureResolution, fileFormat })).toBeNull()
        expect(meshTextureProblem({ textureResolution, fileFormat, preserveUv: true })).toBeNull()
      }
    }
    expect(meshTextureProblem({})).toBeNull()
    expect(meshTextureProblem(null)).toBeNull()
  })

  it("refuses STL as the file format, in any case", () => {
    const problem = meshTextureProblem({ fileFormat: "STL" })
    expect(problem).toEqual({ code: "stl-format" })
    expect(meshTextureProblemText(problem!)).toMatch(/STL files carry no texture/)
    expect(meshTextureProblemPath(problem!)).toBe("fileFormat")
  })

  it.each([
    ["textureResolution", "16k", "resolution-unknown", /texture size must be 4k or 8k/i],
    ["textureResolution", "none", "resolution-unknown", /texture size must be 4k or 8k/i],
    ["textureResolution", 4, "resolution-unknown", /texture size must be 4k or 8k/i],
    ["fileFormat", "blend", "format-unknown", /file format must be one of glb, obj, usd, usdz, fbx, 3mf/i],
    ["fileFormat", 7, "format-unknown", /file format must be one of/i],
  ])("refuses %s %j: a run is never priced or sent on a value changed for it", (field, value, code, sentence) => {
    const problem = meshTextureProblem({ [field]: value })
    expect(problem).toEqual({ code })
    expect(meshTextureProblemText(problem!)).toMatch(sentence)
    expect(meshTextureProblemPath(problem!)).toBe(field)
  })

  it("an unset or empty setting is the default, in any case, and is not refused", () => {
    expect(meshTextureProblem({ textureResolution: "", fileFormat: null })).toBeNull()
    expect(meshTextureProblem({ textureResolution: " 8K ", fileFormat: "USDZ" })).toBeNull()
  })

  it("refuses a UV setting that is neither on nor off", () => {
    const problem = meshTextureProblem({ preserveUv: "sometimes" })
    expect(problem).toEqual({ code: "preserve-uv-unknown" })
    expect(meshTextureProblemPath(problem!)).toBe("preserveUv")
    expect(meshTextureProblem({ preserveUv: 1 })).toEqual({ code: "preserve-uv-unknown" })
  })
})

describe("credit ids", () => {
  it("names one row per texture size", () => {
    expect(meshTextureCreditIds(TYPE)).toEqual(["some-node:4k", "some-node:8k"])
    expect(meshTextureCreditId(TYPE, "8k")).toBe("some-node:8k")
  })

  it("a run holds the row of its texture size alone", () => {
    expect(meshTextureHoldCreditId(TYPE, {})).toBe("some-node:4k")
    expect(meshTextureHoldCreditId(TYPE, null)).toBe("some-node:4k")
    for (const fileFormat of MESH_TEXTURE_FORMATS) {
      expect(meshTextureHoldCreditId(TYPE, { textureResolution: "8k", fileFormat, preserveUv: true })).toBe("some-node:8k")
      expect(meshTextureHoldCreditId(TYPE, { textureResolution: "4k", fileFormat, preserveUv: false })).toBe("some-node:4k")
    }
  })
})

describe("the model to texture", () => {
  it("is the wired model, ahead of a link in the node's data", () => {
    expect(meshTextureModel({ model: GLB }, { meshUrl: "https://other.test/a.glb" })).toEqual({ url: GLB })
    expect(meshTextureModel({ model: `  ${GLB} ` }, {})).toEqual({ url: GLB })
  })

  it("is the node's link when nothing is wired", () => {
    expect(meshTextureModel({}, { meshUrl: " https://other.test/a.glb " })).toEqual({ url: "https://other.test/a.glb" })
    expect(meshTextureModel(undefined, { meshUrl: "https://other.test/download?id=7" })).toEqual({ url: "https://other.test/download?id=7" })
  })

  it("refuses a run with no model", () => {
    expect(meshTextureModel({}, {})).toMatchObject({ code: "model-missing", problem: expect.stringMatching(/Connect a 3D model/) })
    expect(meshTextureModel(null, { meshUrl: "   " }).code).toBe("model-missing")
  })

  it("refuses a wired input that holds no model file, never reading it as unwired", () => {
    // A package of several files (OBJ, FBX, USD) has no single model file to hand on.
    expect(meshTextureModel({ model: "" }, { meshUrl: GLB })).toMatchObject({ code: "model-empty", problem: expect.stringMatching(/holds no GLB file/) })
    expect(meshTextureModel({ model: 7 }, {}).code).toBe("model-empty")
  })

  it.each(["usdz", "3mf", "stl", "obj", "fbx", "usd", "zip", "gltf"])("refuses a .%s file by name", (ext) => {
    const refused = meshTextureModel({ model: `https://cdn.test/models/job-1.${ext}` }, {})
    expect(refused).toMatchObject({ code: "model-format", format: ext.toUpperCase() })
    expect(refused.problem).toContain(`${ext.toUpperCase()} files cannot be textured`)
    expect(refused.url).toBeUndefined()
  })

  it("refuses something that is not a link, and a link past the model's limit", () => {
    expect(meshTextureModel({ model: "a chair" }, {}).code).toBe("model-not-link")
    expect(meshTextureModel({}, { meshUrl: "ftp://files.test/a.glb" }).code).toBe("model-not-link")
    const long = `https://cdn.test/${"a".repeat(MESH_TEXTURE_LINK_MAX_LENGTH)}.glb`
    expect(meshTextureLinkProblem(long)?.code).toBe("model-link-long")
  })

  it("reads a link's extension off its path, whatever its query says", () => {
    expect(meshTextureLinkExtension("https://cdn.test/a/b/Model.GLB?x=1.zip")).toBe("glb")
    expect(meshTextureLinkExtension("https://cdn.test/download")).toBe("")
    expect(meshTextureLinkExtension("https://cdn.test/.hidden")).toBe("")
    expect(meshTextureLinkExtension("not a link")).toBe("")
  })
})
