import { afterEach, describe, expect, it, vi } from "vitest"
import { claimPreviewSlot, livePreviewCount, MODEL3D_MAX_LIVE_PREVIEWS } from "../model3d-preview-pool"
import { guardViewerUrl, MODEL3D_PREVIEW_AUTO_MAX_BYTES, MODEL3D_PREVIEW_MAX_BYTES, model3dNoPreviewReason, model3dPreviewDecision, model3dPreviewReadCap, resetWebglProbeForTests, webglAvailable } from "../model3d-preview-rules"

const GLB = { previewable: true, modelUrl: "https://media.test/models/j1.glb", bytes: 5_000_000, format: "glb" } as { previewable: boolean; modelUrl: string | undefined; bytes: number | undefined; format: "glb" | "stl" }
const HERE = { ownStorage: true, webgl: true }

afterEach(() => {
  vi.restoreAllMocks()
  resetWebglProbeForTests()
})

describe("when a 3D model gets a preview", () => {
  it("loads a small checked GLB on the deployment's own storage by itself", () => {
    expect(model3dPreviewDecision(GLB, HERE)).toBe("auto")
    expect(model3dPreviewDecision({ ...GLB, bytes: MODEL3D_PREVIEW_AUTO_MAX_BYTES }, HERE)).toBe("auto")
    expect(model3dPreviewDecision({ ...GLB, bytes: 0 }, HERE)).toBe("auto")
  })

  it("asks before loading a model above the automatic size, or one whose size is not stated", () => {
    expect(model3dPreviewDecision({ ...GLB, bytes: MODEL3D_PREVIEW_AUTO_MAX_BYTES + 1 }, HERE)).toBe("ask")
    expect(model3dPreviewDecision({ ...GLB, bytes: MODEL3D_PREVIEW_MAX_BYTES }, HERE)).toBe("ask")
    expect(model3dPreviewDecision({ ...GLB, bytes: undefined }, HERE)).toBe("ask")
  })

  it("never previews a model above the largest size", () => {
    expect(model3dPreviewDecision({ ...GLB, bytes: MODEL3D_PREVIEW_MAX_BYTES + 1 }, HERE)).toBe("none")
  })

  it("keeps the file card for a model the server did not mark previewable, a package, a file elsewhere, or a browser without WebGL", () => {
    expect(model3dPreviewDecision({ ...GLB, previewable: false }, HERE)).toBe("none")
    expect(model3dPreviewDecision({ ...GLB, modelUrl: undefined }, HERE)).toBe("none")
    expect(model3dPreviewDecision(GLB, { ownStorage: false, webgl: true })).toBe("none")
    expect(model3dPreviewDecision(GLB, { ownStorage: true, webgl: false })).toBe("none")
  })
})

describe("why a model has no preview, and how much a load may read", () => {
  it("names the reason: its format, the file, the browser, or its size; nothing for a model that has one", () => {
    expect(model3dNoPreviewReason(GLB, HERE)).toBeUndefined()
    expect(model3dNoPreviewReason({ ...GLB, format: "stl", previewable: false }, HERE)).toBe("format")
    expect(model3dNoPreviewReason({ ...GLB, modelUrl: undefined }, HERE)).toBe("format")
    expect(model3dNoPreviewReason({ ...GLB, previewable: false }, HERE)).toBe("file")
    expect(model3dNoPreviewReason(GLB, { ownStorage: false, webgl: true })).toBe("file")
    expect(model3dNoPreviewReason(GLB, { ownStorage: true, webgl: false })).toBe("webgl")
    expect(model3dNoPreviewReason({ ...GLB, bytes: MODEL3D_PREVIEW_MAX_BYTES + 1 }, HERE)).toBe("size")
  })

  it("reads no more than the automatic size unless the person pressed Load preview", () => {
    expect(model3dPreviewReadCap(false)).toBe(MODEL3D_PREVIEW_AUTO_MAX_BYTES)
    expect(model3dPreviewReadCap(true)).toBe(MODEL3D_PREVIEW_MAX_BYTES)
    expect(MODEL3D_PREVIEW_AUTO_MAX_BYTES).toBe(32 * 1024 * 1024)
    expect(MODEL3D_PREVIEW_MAX_BYTES).toBe(128 * 1024 * 1024)
  })
})

describe("the viewer's address rule", () => {
  it("lets through bytes held inline and the loader's own in-memory pictures", () => {
    expect(guardViewerUrl("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=")
    expect(guardViewerUrl("DATA:application/octet-stream;base64,AAAA")).toBe("DATA:application/octet-stream;base64,AAAA")
    expect(guardViewerUrl("blob:https://app.test/3f6c")).toBe("blob:https://app.test/3f6c")
  })

  it("throws for every other address", () => {
    for (const url of [
      "https://elsewhere.test/model.bin", "http://elsewhere.test/a.png", "//elsewhere.test/a.png", "model.bin", "./textures/a.png", "../a.png",
      "/v1/download?url=x", "file:///etc/passwd", "javascript:alert(1)", " data:,x", "", "https://media.test/models/j1.glb",
    ]) {
      expect(() => guardViewerUrl(url), url).toThrow()
    }
    expect(() => guardViewerUrl(undefined as unknown as string)).toThrow()
  })
})

describe("the WebGL probe", () => {
  it("says no when the browser gives no context, and no when asking throws", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
    expect(webglAvailable()).toBe(false)
    resetWebglProbeForTests()
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => { throw new Error("blocked") })
    expect(webglAvailable()).toBe(false)
  })

  it("says yes for a context, gives the probe's context back, and asks only once", () => {
    const loseContext = vi.fn()
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ getExtension: () => ({ loseContext }) } as never)
    expect(webglAvailable()).toBe(true)
    expect(webglAvailable()).toBe(true)
    expect(getContext).toHaveBeenCalledTimes(1)
    expect(loseContext).toHaveBeenCalledTimes(1)
  })
})

describe("the cap on live previews", () => {
  it("lets go of a preview out of view first, and never holds more than the cap", () => {
    const released: string[] = []
    const holder = (name: string, visible: boolean) => ({ release: () => { released.push(name) }, isVisible: () => visible })
    const free: Array<(() => void) | null> = []
    for (let i = 0; i < MODEL3D_MAX_LIVE_PREVIEWS; i++) free.push(claimPreviewSlot(holder(`p${i}`, i !== 2), false))
    expect(livePreviewCount()).toBe(MODEL3D_MAX_LIVE_PREVIEWS)
    // One more, not asked for: the one out of view goes.
    free.push(claimPreviewSlot(holder("next", true), false))
    expect(released).toEqual(["p2"])
    expect(livePreviewCount()).toBe(MODEL3D_MAX_LIVE_PREVIEWS)
    // All in view now: one that was not asked for gets no slot, and nobody is let go.
    expect(claimPreviewSlot(holder("unasked", true), false)).toBeNull()
    expect(released).toEqual(["p2"])
    expect(livePreviewCount()).toBe(MODEL3D_MAX_LIVE_PREVIEWS)
    // One the person pressed for takes the place of the one live the longest.
    free.push(claimPreviewSlot(holder("pressed", true), true))
    expect(released).toEqual(["p2", "p0"])
    expect(livePreviewCount()).toBe(MODEL3D_MAX_LIVE_PREVIEWS)
    // Giving a slot back frees it, once; a let-go preview's give-back changes nothing.
    for (const f of free) f?.()
    for (const f of free) f?.()
    expect(livePreviewCount()).toBe(0)
  })
})
