import { afterEach, describe, expect, it, vi } from "vitest"
import { inspectGlbBytes } from "@nodaro/render-rules"
import { fetchModelForPreview, Model3dPreviewRefused } from "../model3d-fetch"
import { azimuthDegrees, disposeModel, orbitedPosition, parseGlbForPreview, parseGlbForPreviewWhole, tiltDegrees } from "../model3d-viewer-engine"
import { buildTestGlb } from "./glb-fixture"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Every way the browser could reach the network, watched. */
function watchNetwork() {
  const fetchSpy = vi.fn(async () => { throw new Error("the viewer must not fetch") })
  vi.stubGlobal("fetch", fetchSpy)
  const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, "open")
  const imageSrc = vi.fn()
  const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!
  vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (this: HTMLImageElement, value: string) {
    imageSrc(value)
    descriptor.set!.call(this, value.startsWith("data:") ? value : "")
  })
  return { fetchSpy, xhrOpen, imageSrc }
}

describe("the viewer's loader", () => {
  it("parses the downloaded bytes where they are: no copy of the whole file", async () => {
    watchNetwork()
    const glb = buildTestGlb()
    const slices: number[] = []
    const slice = ArrayBuffer.prototype.slice
    vi.spyOn(ArrayBuffer.prototype, "slice").mockImplementation(function (this: ArrayBuffer, begin?: number, end?: number) {
      const copy = slice.call(this, begin, end)
      if (this === glb.buffer) slices.push(copy.byteLength)
      return copy
    })
    disposeModel(await parseGlbForPreview(glb))
    // The loader keeps its own copies of the parts it needs; none of them is the file.
    expect(slices.every((bytes) => bytes < glb.byteLength)).toBe(true)
    // Bytes that are a part of a larger buffer are still parsed as themselves.
    const inside = new Uint8Array(glb.byteLength + 64)
    inside.set(glb, 32)
    let meshes = 0
    const root = await parseGlbForPreview(inside.subarray(32, 32 + glb.byteLength))
    root.traverse((object) => { if ((object as { isMesh?: boolean }).isMesh) meshes++ })
    expect(meshes).toBe(1)
    disposeModel(root)
  })

  it("parses a GLB that is complete in itself, fetching nothing", async () => {
    const net = watchNetwork()
    const root = await parseGlbForPreview(buildTestGlb())
    let meshes = 0
    root.traverse((object) => { if ((object as { isMesh?: boolean }).isMesh) meshes++ })
    expect(meshes).toBe(1)
    expect(net.fetchSpy).not.toHaveBeenCalled()
    expect(net.xhrOpen).not.toHaveBeenCalled()
    expect(() => disposeModel(root)).not.toThrow()
  })

  it("loads no animation and no skin: the model as it stands, their data never read", async () => {
    watchNetwork()
    // Were either loaded, the load would fail: both name an accessor that is not there.
    const glb = buildTestGlb({
      nodes: [{ mesh: 0, skin: 0 }, {}],
      scenes: [{ nodes: [0, 1] }],
      skins: [{ joints: [1], inverseBindMatrices: 999 }],
      animations: [{
        samplers: [{ input: 999, output: 998 }],
        channels: Array.from({ length: 2000 }, () => ({ sampler: 0, target: { node: 1, path: "translation" } })),
      }],
    })
    const loaded = await parseGlbForPreviewWhole(glb)
    expect(loaded.animations).toHaveLength(0)
    let meshes = 0
    let skinned = 0
    let bones = 0
    loaded.scene.traverse((object) => {
      const o = object as { isMesh?: boolean; isSkinnedMesh?: boolean; isBone?: boolean }
      if (o.isMesh) meshes++
      if (o.isSkinnedMesh) skinned++
      if (o.isBone) bones++
    })
    expect([meshes, skinned, bones]).toEqual([1, 0, 0])
    disposeModel(loaded.scene)
  })

  it("makes none of the file's lights: the preview lights the model itself", async () => {
    watchNetwork()
    const glb = buildTestGlb({
      extensionsUsed: ["KHR_lights_punctual"],
      extensions: { KHR_lights_punctual: { lights: [{ type: "point", intensity: 5 }] } },
      nodes: [{ mesh: 0 }, ...Array.from({ length: 500 }, () => ({ extensions: { KHR_lights_punctual: { light: 0 } } }))],
      scenes: [{ nodes: Array.from({ length: 501 }, (_, i) => i) }],
    })
    const root = await parseGlbForPreview(glb)
    let lights = 0
    root.traverse((object) => { if ((object as { isLight?: boolean }).isLight) lights++ })
    expect(lights).toBe(0)
    disposeModel(root)
  })

  it("fails instead of fetching when a buffer names a file outside the GLB (were one to get past the check)", async () => {
    const net = watchNetwork()
    for (const uri of ["https://elsewhere.test/model.bin", "model.bin", "//elsewhere.test/model.bin"]) {
      const glb = buildTestGlb({ buffers: [{ byteLength: 36, uri }] })
      await expect(parseGlbForPreview(glb), uri).rejects.toBeTruthy()
    }
    expect(net.fetchSpy).not.toHaveBeenCalled()
    expect(net.xhrOpen).not.toHaveBeenCalled()
  })

  it("fails instead of fetching when a picture names a file outside the GLB", async () => {
    const net = watchNetwork()
    const glb = buildTestGlb({
      images: [{ uri: "https://elsewhere.test/pixel.png" }],
      textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    })
    await expect(parseGlbForPreview(glb)).rejects.toBeTruthy()
    expect(net.fetchSpy).not.toHaveBeenCalled()
    expect(net.xhrOpen).not.toHaveBeenCalled()
    expect(net.imageSrc.mock.calls.every(([value]) => String(value).startsWith("data:"))).toBe(true)
  })
})

describe("downloading the model for the preview", () => {
  const respond = (bytes: Uint8Array, init: ResponseInit = {}) => vi.fn(async () => new Response(bytes as BodyInit, init))

  it("makes one request, without credentials or a referrer, refusing redirects, and hands on bytes that pass the check", async () => {
    const glb = buildTestGlb()
    const fetchSpy = respond(glb)
    vi.stubGlobal("fetch", fetchSpy)
    const bytes = await fetchModelForPreview("https://media.test/models/j1.glb", 1_000_000, new AbortController().signal)
    expect(Array.from(bytes)).toEqual(Array.from(glb))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]).toEqual(["https://media.test/models/j1.glb", expect.objectContaining({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" })])
  })

  it("refuses bytes that name a file outside the GLB, are not a GLB, or need a decoder", async () => {
    const cases = [
      buildTestGlb({ buffers: [{ byteLength: 36, uri: "https://elsewhere.test/model.bin" }] }),
      buildTestGlb({ images: [{ uri: "pixel.png" }] }),
      buildTestGlb({ extensionsUsed: ["KHR_draco_mesh_compression"] }),
      new TextEncoder().encode("<html>not a model</html>"),
    ]
    for (const body of cases) {
      vi.stubGlobal("fetch", respond(body))
      expect((await inspectGlbBytes(body)).previewable).toBe(false)
      await expect(fetchModelForPreview("https://media.test/models/j1.glb", 1_000_000, new AbortController().signal)).rejects.toThrow(/not loaded/)
    }
  })

  it("refuses a file larger than the cap, by its stated length and by its real one, and a failed answer", async () => {
    const glb = buildTestGlb()
    vi.stubGlobal("fetch", respond(glb, { headers: { "content-length": "999999999" } }))
    await expect(fetchModelForPreview("https://media.test/m.glb", 1_000_000, new AbortController().signal)).rejects.toThrow(/larger/)
    vi.stubGlobal("fetch", respond(glb))
    await expect(fetchModelForPreview("https://media.test/m.glb", glb.length - 1, new AbortController().signal)).rejects.toThrow(/larger/)
    vi.stubGlobal("fetch", respond(glb, { status: 404 }))
    await expect(fetchModelForPreview("https://media.test/m.glb", 1_000_000, new AbortController().signal)).rejects.toThrow(/404/)
  })
})

describe("why a download was not handed to the viewer", () => {
  const respond = (bytes: Uint8Array | string, init: ResponseInit = {}) => vi.fn(async () => new Response(bytes as BodyInit, init))
  const kindOf = async (maxBytes = 1_000_000) => {
    try {
      await fetchModelForPreview("https://media.test/m.glb", maxBytes, new AbortController().signal)
      return "loaded"
    } catch (error) {
      return error instanceof Model3dPreviewRefused ? error.kind : `other: ${String(error)}`
    }
  }

  it("says network for a file that could not be fetched, too_large past the cap, file for bytes that fail the check", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch") }))
    expect(await kindOf()).toBe("network")
    vi.stubGlobal("fetch", respond("", { status: 503 }))
    expect(await kindOf()).toBe("network")
    vi.stubGlobal("fetch", respond(buildTestGlb()))
    expect(await kindOf(64)).toBe("too_large")
    vi.stubGlobal("fetch", respond("<html>not a model</html>"))
    expect(await kindOf()).toBe("file")
    vi.stubGlobal("fetch", respond(buildTestGlb({ accessors: [{ componentType: 5126, count: 300_000_000, type: "VEC3" }] })))
    expect(await kindOf()).toBe("file")
    vi.stubGlobal("fetch", respond(buildTestGlb()))
    expect(await kindOf()).toBe("loaded")
  })

  it("rejects with the abort itself when the load was stopped", async () => {
    const abort = new AbortController()
    vi.stubGlobal("fetch", vi.fn(async () => { abort.abort(); throw new DOMException("stopped", "AbortError") }))
    await expect(fetchModelForPreview("https://media.test/m.glb", 1_000_000, abort.signal)).rejects.toMatchObject({ name: "AbortError" })
  })

  it("joins the body once, into a buffer of the stated length, and still reads a body whose length was stated wrong", async () => {
    const glb = buildTestGlb()
    const pieces = (step: number) => new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < glb.length; at += step) controller.enqueue(glb.slice(at, at + step))
        controller.close()
      },
    })
    for (const stated of [String(glb.length), String(glb.length - 10), String(glb.length + 10), undefined]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(pieces(7), stated ? { headers: { "content-length": stated } } : {})))
      const bytes = await fetchModelForPreview("https://media.test/m.glb", 1_000_000, new AbortController().signal)
      expect(Array.from(bytes), String(stated)).toEqual(Array.from(glb))
      // Stated honestly, the bytes are the whole of their buffer: the viewer parses them with no copy.
      if (stated === String(glb.length)) expect(bytes.byteLength).toBe(bytes.buffer.byteLength)
    }
  })
})

describe("turning the view from the keyboard", () => {
  it("states the tilt in whole degrees above or below level", () => {
    expect(tiltDegrees(Math.PI / 2)).toBe(0)
    expect(tiltDegrees(Math.PI / 4)).toBe(45)
    expect(tiltDegrees((3 * Math.PI) / 4)).toBe(-45)
    expect(Object.is(tiltDegrees(Math.PI / 2 + 0.0001), 0)).toBe(true)
  })

  const limits = { minDistance: 1, maxDistance: 100 }
  const target = { x: 1, y: 2, z: 3 }

  it("turns around the target at the same distance", () => {
    const eye = { x: 1, y: 2, z: 13 }
    const next = orbitedPosition(eye, target, { azimuth: Math.PI / 2, ...limits })
    expect(next.x).toBeCloseTo(11)
    expect(next.y).toBeCloseTo(2)
    expect(next.z).toBeCloseTo(3)
  })

  it("states the turn in whole degrees from 0 to 359", () => {
    expect(azimuthDegrees(0)).toBe(0)
    expect(azimuthDegrees(Math.PI / 2)).toBe(90)
    expect(azimuthDegrees(-Math.PI / 2)).toBe(270)
    expect(azimuthDegrees(Math.PI)).toBe(180)
    expect(azimuthDegrees(-Math.PI)).toBe(180)
    expect(Object.is(azimuthDegrees(-0.0001), 0)).toBe(true)
    expect(azimuthDegrees(2 * Math.PI - 0.0001)).toBe(0)
  })

  it("stops short of the poles and keeps the distance inside its limits", () => {
    const eye = { x: 1, y: 2, z: 13 }
    const over = orbitedPosition(eye, target, { polar: -10, ...limits })
    expect(over.y).toBeCloseTo(12, 1)
    expect(Number.isFinite(over.x) && Number.isFinite(over.z)).toBe(true)
    expect(orbitedPosition(eye, target, { zoom: 0.001, ...limits }).distanceTo({ x: 1, y: 2, z: 3 } as never)).toBeCloseTo(1)
    expect(orbitedPosition(eye, target, { zoom: 1000, ...limits }).distanceTo({ x: 1, y: 2, z: 3 } as never)).toBeCloseTo(100)
  })
})
