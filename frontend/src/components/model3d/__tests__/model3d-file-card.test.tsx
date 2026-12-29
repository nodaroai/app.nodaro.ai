import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { translate } from "@/lib/i18n"
import type { LibraryAsset } from "@/lib/api"
import { Model3dFileCard, formatModelBytes, model3dFileFacts } from "../model3d-file-card"
import { OutputCard } from "@/components/presentation/output-card"
import { isPreviewableAsset, libraryModel3d, nextPreviewableIndex } from "@/app/(dashboard)/library/library-model3d"

afterEach(() => {
  cleanup()
  delete (window as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__
})

const FILE = { modelUrl: "https://media.test/models/j1.glb", downloadUrl: "https://media.test/models/j1.glb", format: "glb", fileName: "model.glb", bytes: 13_002_342, isArchive: false, previewable: false } as const
const PACKAGE = { modelArchiveUrl: "https://media.test/models/j1.zip", downloadUrl: "https://media.test/models/j1.zip", format: "obj", fileName: "model-obj.zip", bytes: 52_428_800, isArchive: true, previewable: false } as const

describe("the 3D model file card", () => {
  it("says the file's name, format and size, and downloads the stored file under its name", () => {
    render(<Model3dFileCard model={FILE} />)
    expect(screen.getByText("model.glb")).toBeTruthy()
    expect(screen.getByText("GLB · 12.4 MB")).toBeTruthy()
    const link = screen.getByRole("link", { name: translate("en", "common.download") })
    expect(link.getAttribute("href")).toBe(FILE.downloadUrl)
    expect(link.getAttribute("download")).toBe("model.glb")
  })

  it("on the deployment's own storage, downloads through the app's route, which names the file as the card does", () => {
    ;(window as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__ = { storageOrigins: ["https://media.test"] }
    render(<Model3dFileCard model={PACKAGE} />)
    const link = screen.getByRole("link")
    expect(link.getAttribute("href")).toBe(`/v1/download?url=${encodeURIComponent(PACKAGE.downloadUrl)}&name=model-obj.zip`)
    // Empty: the server's name is used (a browser ignores a name given for another origin's file).
    expect(link.getAttribute("download")).toBe("")
    expect(link.getAttribute("target")).toBeNull()
    cleanup()
    render(<Model3dFileCard model={FILE} />)
    expect(screen.getByRole("link").getAttribute("href")).toBe(`/v1/download?url=${encodeURIComponent(FILE.downloadUrl)}&name=model.glb`)
  })

  it("says a format that is several files is a ZIP package, and downloads the package", () => {
    render(<Model3dFileCard model={PACKAGE} />)
    expect(screen.getByText("OBJ · ZIP · 50.0 MB")).toBeTruthy()
    expect(screen.getByRole("link").getAttribute("href")).toBe(PACKAGE.downloadUrl)
  })

  it("leaves the size out when the result does not state it", () => {
    expect(model3dFileFacts({ ...FILE, bytes: undefined })).toBe("GLB")
    expect(formatModelBytes(512)).toBe("512 B")
    expect(formatModelBytes(2 * 1024 * 1024 * 1024)).toBe("2.00 GB")
  })
})

describe("a published app's output card for a 3D model", () => {
  const card = (over: Record<string, unknown>) => <OutputCard nodeId="n1" nodeType="image-to-3d" label="Model" outputType="model3d" status="completed" {...over} />

  it("shows the download card from the run's output", () => {
    render(card({ clipOutput: { modelUrl: FILE.modelUrl, modelFormat: "glb", modelFileName: "model.glb", modelBytes: FILE.bytes } }))
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
    expect(screen.getByText("model.glb")).toBeTruthy()
    expect(screen.getByRole("link").getAttribute("href")).toBe(FILE.modelUrl)
    expect(document.querySelector("img, video, audio")).toBeNull()
  })

  it("shows the model it is handed (a saved result) with no run output", () => {
    render(card({ model: PACKAGE }))
    expect(screen.getByText("model-obj.zip")).toBeTruthy()
  })

  it("waits, and says a failure, without a file", () => {
    render(card({ status: "idle" }))
    expect(screen.queryByTestId("model3d-file-card")).toBeNull()
    expect(screen.getByText(translate("en", "present.awaitingGeneration"))).toBeTruthy()
    cleanup()
    render(card({ status: "failed" }))
    expect(screen.getByText(translate("en", "present.generationFailed"))).toBeTruthy()
  })

  it("shows no stale file while a new run is working", () => {
    render(card({ status: "running", model: FILE }))
    expect(screen.queryByTestId("model3d-file-card")).toBeNull()
  })
})

describe("a 3D model in the Library", () => {
  const asset = (over: Partial<LibraryAsset>): LibraryAsset => ({
    id: "a1", type: "model3d", filename: "model.glb", mimeType: "model/gltf-binary", sizeBytes: 1234, url: "https://media.test/models/j1.glb",
    thumbnailUrl: null, metadata: { modelFormat: "glb" }, isLibraryItem: false, uploadSource: "generated", createdAt: "2026-12-27T10:00:00.000Z", ...over,
  })

  it("reads the file card's facts off the row", () => {
    expect(libraryModel3d(asset({}))).toEqual({ modelUrl: "https://media.test/models/j1.glb", downloadUrl: "https://media.test/models/j1.glb", format: "glb", fileName: "model.glb", bytes: 1234, isArchive: false, previewable: false })
  })

  it("a format that is several files is its ZIP package, by the recorded format or the package's name", () => {
    const zip = { filename: "model-obj.zip", mimeType: "application/zip", url: "https://media.test/models/j1.zip" }
    expect(libraryModel3d(asset({ ...zip, metadata: { modelFormat: "obj" } }))).toMatchObject({ format: "obj", isArchive: true, modelArchiveUrl: zip.url })
    expect(libraryModel3d(asset({ ...zip, metadata: {} }))).toMatchObject({ format: "obj", isArchive: true })
    expect(libraryModel3d(asset({ filename: "model.stl", metadata: {} }))).toMatchObject({ format: "stl", isArchive: false })
  })

  it("is not a model for any other type, or with no link", () => {
    expect(libraryModel3d(asset({ type: "image" }))).toBeNull()
    expect(libraryModel3d(asset({ url: "" }))).toBeNull()
  })

  it("has no preview: the preview steps over it", () => {
    const list = [{ type: "image" }, { type: "model3d" }, { type: "model3d" }, { type: "video" }] as const
    expect(isPreviewableAsset(list[1])).toBe(false)
    expect(isPreviewableAsset(list[0])).toBe(true)
    expect(nextPreviewableIndex(list, 0, 1)).toBe(3)
    expect(nextPreviewableIndex(list, 3, -1)).toBe(0)
    expect(nextPreviewableIndex(list, 3, 1)).toBeNull()
    expect(nextPreviewableIndex(list, 0, -1)).toBeNull()
  })
})
