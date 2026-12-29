import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildTestGlb } from "./glb-fixture"

// No WebGL here: the renderer and the environment are recorders, the rest of three (the loader, the camera, the controls) is real.
const gpu = vi.hoisted(() => ({ calls: [] as string[], failAt: "" }))
vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>()
  class WebGLRenderer {
    toneMapping = 0
    constructor() {
      if (gpu.failAt === "renderer") throw new Error("no context")
      gpu.calls.push("renderer")
    }
    setPixelRatio() {}
    setClearColor() {}
    setSize() {}
    render() { gpu.calls.push("render") }
    dispose() { gpu.calls.push("renderer.dispose") }
    forceContextLoss() { gpu.calls.push("context.lose") }
  }
  class PMREMGenerator {
    fromScene() {
      if (gpu.failAt === "environment") throw new Error("the environment could not be made")
      return { texture: null, dispose: () => { gpu.calls.push("environment.dispose") } }
    }
    dispose() { gpu.calls.push("pmrem.dispose") }
  }
  return { ...three, WebGLRenderer, PMREMGenerator }
})

import { BufferGeometry } from "three"
import { createModel3dViewer } from "../model3d-viewer-engine"

const wheel = (canvas: HTMLCanvasElement, init: WheelEventInit) => {
  const event = new WheelEvent("wheel", { deltaY: 100, cancelable: true, bubbles: true, ...init })
  canvas.dispatchEvent(event)
  return event
}
const canvasOnPage = () => {
  const canvas = document.createElement("canvas")
  document.body.appendChild(canvas)
  // jsdom has no layout: the controls read the canvas's size.
  Object.defineProperty(canvas, "clientHeight", { value: 300 })
  Object.defineProperty(canvas, "clientWidth", { value: 300 })
  return canvas
}

let geometryDisposed: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  gpu.calls = []
  gpu.failAt = ""
  geometryDisposed = vi.spyOn(BufferGeometry.prototype, "dispose")
  vi.stubGlobal("requestAnimationFrame", () => 1)
  vi.stubGlobal("cancelAnimationFrame", () => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe("what the viewer gives back", () => {
  it("frees the model, the environment, the renderer and the context when a step fails after the context was opened", async () => {
    gpu.failAt = "environment"
    await expect(createModel3dViewer({ canvas: canvasOnPage(), bytes: buildTestGlb(), onContextLost: () => {} })).rejects.toThrow(/environment/)
    expect(gpu.calls).toEqual(["renderer", "pmrem.dispose", "renderer.dispose", "context.lose"])
    expect(geometryDisposed).toHaveBeenCalled()
  })

  it("frees the model when the context cannot be opened at all", async () => {
    gpu.failAt = "renderer"
    await expect(createModel3dViewer({ canvas: canvasOnPage(), bytes: buildTestGlb(), onContextLost: () => {} })).rejects.toThrow(/no context/)
    expect(gpu.calls).toEqual([])
    expect(geometryDisposed).toHaveBeenCalled()
  })

  it("frees everything once on dispose, last taken first, and leaves no listener on the canvas", async () => {
    const canvas = canvasOnPage()
    const lost = vi.fn()
    const plain = vi.fn()
    const viewer = await createModel3dViewer({ canvas, bytes: buildTestGlb(), onContextLost: lost, onPlainWheel: plain })
    viewer.dispose()
    viewer.dispose()
    expect(gpu.calls.filter((call) => call !== "pmrem.dispose")).toEqual(["renderer", "environment.dispose", "renderer.dispose", "context.lose"])
    expect(geometryDisposed).toHaveBeenCalled()
    wheel(canvas, {})
    canvas.dispatchEvent(new Event("webglcontextlost"))
    expect(plain).not.toHaveBeenCalled()
    expect(lost).not.toHaveBeenCalled()
  })
})

describe("the wheel and touch, by where the preview is", () => {
  it("on a page leaves a plain wheel to the page and says so; with Ctrl or ⌘ held the wheel zooms", async () => {
    const canvas = canvasOnPage()
    const plain = vi.fn()
    const viewer = await createModel3dViewer({ canvas, bytes: buildTestGlb(), surface: "page", onContextLost: () => {}, onPlainWheel: plain })
    const before = viewer.view().zoom
    const left = wheel(canvas, {})
    expect(left.defaultPrevented).toBe(false)
    expect(plain).toHaveBeenCalledTimes(1)
    expect(viewer.view().zoom).toBe(before)
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) {
      const zoomed = viewer.view().zoom
      const taken = wheel(canvas, { ...held, deltaY: -100 })
      expect(taken.defaultPrevented).toBe(true)
      expect(viewer.view().zoom).toBeGreaterThan(zoomed)
    }
    expect(plain).toHaveBeenCalledTimes(1)
    // One finger scrolls the page.
    expect(canvas.style.touchAction).toBe("pan-y")
    viewer.dispose()
  })

  it("on the editor's canvas and in a dialog the wheel zooms as it is, and the touch is the preview's", async () => {
    for (const surface of ["canvas", "dialog"] as const) {
      const canvas = canvasOnPage()
      const plain = vi.fn()
      const viewer = await createModel3dViewer({ canvas, bytes: buildTestGlb(), surface, onContextLost: () => {}, onPlainWheel: plain })
      const before = viewer.view().zoom
      const taken = wheel(canvas, { deltaY: -100 })
      expect(taken.defaultPrevented, surface).toBe(true)
      expect(viewer.view().zoom, surface).toBeGreaterThan(before)
      expect(plain).not.toHaveBeenCalled()
      expect(canvas.style.touchAction, surface).toBe("none")
      viewer.dispose()
    }
  })
})

describe("the view from keys and buttons", () => {
  it("turns, tilts, zooms and moves, says where it is, and comes back on reset", async () => {
    const viewer = await createModel3dViewer({ canvas: canvasOnPage(), bytes: buildTestGlb(), onContextLost: () => {} })
    const first = viewer.view()
    expect(first.zoom).toBe(100)
    viewer.orbit(Math.PI / 12, 0)
    expect(viewer.view().turn).toBe((first.turn + 15) % 360)
    viewer.orbit(0, -Math.PI / 12)
    expect(viewer.view().tilt).toBe(first.tilt + 15)
    viewer.zoom(0.5)
    expect(viewer.view().zoom).toBe(200)
    // A move keeps the turn, the tilt and the distance.
    const before = viewer.view()
    viewer.pan(0.1, 0.1)
    expect(viewer.view()).toEqual(before)
    viewer.resetView()
    expect(viewer.view()).toEqual(first)
    viewer.dispose()
  })
})
