import { describe, expect, it } from "vitest"
import {
  MODEL3D_FORMATS,
  MODEL3D_SINGLE_FILE_FORMATS,
  isModel3dFormat,
  model3dContentType,
  model3dFileName,
  model3dIsSingleFile,
  model3dOutputOf,
} from "../model3d.js"

describe("the 3D model result kind", () => {
  it("names the seven file formats, four of them a single file", () => {
    expect([...MODEL3D_FORMATS]).toEqual(["glb", "obj", "usd", "usdz", "fbx", "3mf", "stl"])
    expect([...MODEL3D_SINGLE_FILE_FORMATS]).toEqual(["glb", "usdz", "3mf", "stl"])
    for (const f of MODEL3D_FORMATS) expect(model3dIsSingleFile(f)).toBe(MODEL3D_SINGLE_FILE_FORMATS.includes(f as never))
  })

  it("knows a format only by its exact lower-case name", () => {
    expect(isModel3dFormat("glb")).toBe(true)
    expect(isModel3dFormat("GLB")).toBe(false)
    expect(isModel3dFormat("gltf")).toBe(false)
    expect(isModel3dFormat(undefined)).toBe(false)
  })

  it("names the download: the model file itself for a single-file format, a ZIP package otherwise", () => {
    expect(model3dFileName("glb")).toBe("model.glb")
    expect(model3dFileName("stl")).toBe("model.stl")
    expect(model3dFileName("obj")).toBe("model-obj.zip")
    expect(model3dFileName("fbx")).toBe("model-fbx.zip")
    expect(model3dFileName("usd")).toBe("model-usd.zip")
  })

  it("gives each download its content type", () => {
    expect(model3dContentType("glb")).toBe("model/gltf-binary")
    expect(model3dContentType("usdz")).toBe("model/vnd.usdz+zip")
    expect(model3dContentType("3mf")).toBe("model/3mf")
    expect(model3dContentType("stl")).toBe("model/stl")
    for (const f of ["obj", "fbx", "usd"] as const) expect(model3dContentType(f)).toBe("application/zip")
  })

  describe("model3dOutputOf", () => {
    it("reads a single-file result: the model is the download", () => {
      expect(model3dOutputOf({ modelUrl: "https://cdn.example/models/j.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: 1234 })).toEqual({
        modelUrl: "https://cdn.example/models/j.glb",
        downloadUrl: "https://cdn.example/models/j.glb",
        format: "glb",
        fileName: "model.glb",
        bytes: 1234,
        isArchive: false,
        previewable: false,
      })
    })

    it("reads a package result: the ZIP is the download, and there is no bare model", () => {
      expect(model3dOutputOf({ modelArchiveUrl: "https://cdn.example/models/j.zip", modelFormat: "obj", modelFileName: "model-obj.zip", modelBytes: 99 })).toEqual({
        modelArchiveUrl: "https://cdn.example/models/j.zip",
        downloadUrl: "https://cdn.example/models/j.zip",
        format: "obj",
        fileName: "model-obj.zip",
        bytes: 99,
        isArchive: true,
        previewable: false,
      })
    })

    it("falls back to the format's own file name, and leaves out a size it was not told", () => {
      expect(model3dOutputOf({ modelUrl: "https://cdn.example/models/j.stl", modelFormat: "stl" })).toEqual({
        modelUrl: "https://cdn.example/models/j.stl",
        downloadUrl: "https://cdn.example/models/j.stl",
        format: "stl",
        fileName: "model.stl",
        isArchive: false,
        previewable: false,
      })
    })

    it("says a model may be previewed only for a GLB in one file whose output says the stored file passed the check", () => {
      const glb = { modelUrl: "https://cdn.example/models/j.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: 1234 }
      expect(model3dOutputOf({ ...glb, modelPreviewable: true })?.previewable).toBe(true)
      expect(model3dOutputOf({ ...glb, modelPreviewable: false })?.previewable).toBe(false)
      expect(model3dOutputOf(glb)?.previewable).toBe(false)
      expect(model3dOutputOf({ ...glb, modelPreviewable: "true" })?.previewable).toBe(false)
      // Another format has no preview, whatever its output claims.
      expect(model3dOutputOf({ modelUrl: "https://cdn.example/models/j.stl", modelFormat: "stl", modelPreviewable: true })?.previewable).toBe(false)
      expect(model3dOutputOf({ modelArchiveUrl: "https://cdn.example/models/j.zip", modelFormat: "obj", modelPreviewable: true })?.previewable).toBe(false)
    })

    it("is nothing for an output with no 3D model, an unknown format, or a link that is not one", () => {
      expect(model3dOutputOf({ imageUrl: "https://cdn.example/images/j.png" })).toBeUndefined()
      expect(model3dOutputOf({ modelUrl: "https://cdn.example/models/j.xyz", modelFormat: "xyz" })).toBeUndefined()
      expect(model3dOutputOf({ modelUrl: "", modelFormat: "glb" })).toBeUndefined()
      expect(model3dOutputOf({ modelUrl: 5, modelFormat: "glb" })).toBeUndefined()
      expect(model3dOutputOf(null)).toBeUndefined()
      expect(model3dOutputOf("x")).toBeUndefined()
    })
  })
})
