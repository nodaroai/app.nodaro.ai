import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { translate } from "@/lib/i18n"
import { OutputCard } from "@/components/presentation/output-card"
import { libraryModel3d } from "@/app/(dashboard)/library/library-model3d"
import type { LibraryAsset } from "@/lib/api"
import { livePreviewCount, MODEL3D_MAX_LIVE_PREVIEWS } from "../model3d-preview-pool"
import { MODEL3D_PREVIEW_AUTO_MAX_BYTES, resetWebglProbeForTests } from "../model3d-preview-rules"
import { buildTestGlb } from "./glb-fixture"

// The viewer needs a real WebGL context; here it is a recorder, so the tests see what the preview asks of it.
const engine = vi.hoisted(() => ({
  created: [] as Array<{ bytes: Uint8Array; calls: string[]; surface?: string; plainWheel?: () => void }>,
  fail: false,
}))
vi.mock("../model3d-viewer-engine", () => ({
  createModel3dViewer: async ({ bytes, surface, onPlainWheel }: { bytes: Uint8Array; surface?: string; onPlainWheel?: () => void }) => {
    if (engine.fail) throw new Error("the model could not be drawn")
    const calls: string[] = []
    engine.created.push({ bytes, calls, surface, plainWheel: onPlainWheel })
    let turn = 0
    return {
      orbit: (a: number, p: number) => { calls.push(`orbit ${a.toFixed(2)} ${p.toFixed(2)}`); turn = a < 0 ? 345 : 15 },
      zoom: (f: number) => calls.push(`zoom ${f.toFixed(2)}`),
      pan: (r: number, u: number) => calls.push(`pan ${r.toFixed(1)} ${u.toFixed(1)}`),
      resetView: () => { calls.push("reset"); turn = 0 },
      view: () => ({ turn, tilt: 20, zoom: 100 }),
      resize: () => calls.push("resize"),
      setActive: (on: boolean) => calls.push(`active ${on}`),
      dispose: () => calls.push("dispose"),
    }
  },
}))

import { Model3dPreview } from "../model3d-preview"
import { Model3dPreviewDialog } from "../model3d-preview-dialog"

const URL_ = "https://media.test/models/j1.glb"
const model = (over: Record<string, unknown> = {}) => ({ modelUrl: URL_, downloadUrl: URL_, format: "glb", fileName: "model.glb", bytes: 4_000_000, isArchive: false, previewable: true, ...over }) as never
const en = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) => translate("en", key, vars)

let fetchSpy: ReturnType<typeof vi.fn>
const withWebgl = (on: boolean) => vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue((on ? { getExtension: () => null } : null) as never)

beforeEach(() => {
  engine.created = []
  engine.fail = false
  resetWebglProbeForTests()
  ;(window as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__ = { storageOrigins: ["https://media.test"] }
  fetchSpy = vi.fn(async () => new Response(buildTestGlb() as BodyInit))
  vi.stubGlobal("fetch", fetchSpy)
  // No IntersectionObserver here: a preview counts as in view at once.
  vi.stubGlobal("IntersectionObserver", undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__
})

const view = () => screen.getByRole("region", { name: en("model3d.previewName") })
const ready = () => waitFor(() => expect(screen.queryByRole("button", { name: en("model3d.resetView") })).toBeTruthy())
/** A response whose body is `bytes` bytes of nothing, handed over in pieces, counting what was read. */
const endless = (bytes: number, read: { bytes: number }) => new Response(new ReadableStream<Uint8Array>({
  pull(controller) {
    if (read.bytes >= bytes) return controller.close()
    const piece = new Uint8Array(Math.min(1024 * 1024, bytes - read.bytes))
    read.bytes += piece.length
    controller.enqueue(piece)
  },
}))

describe("the 3D model preview", () => {
  it("loads a small checked GLB by itself: one request for the model file, then the viewer, above the file card", async () => {
    withWebgl(true)
    render(<Model3dPreview model={model()} />)
    await waitFor(() => expect(engine.created).toHaveLength(1))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]![0]).toBe(URL_)
    expect(view()).toBeTruthy()
    await ready()
    // The download stays where it was.
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
    expect(livePreviewCount()).toBe(1)
  })

  it("is a named, focusable view whose instructions are its description, with no value of its own", async () => {
    withWebgl(true)
    render(<Model3dPreview model={model()} surface="canvas" />)
    await ready()
    expect(view().getAttribute("tabindex")).toBe("0")
    expect(screen.queryByRole("slider")).toBeNull()
    expect(screen.queryByRole("application")).toBeNull()
    const help = document.getElementById(view().getAttribute("aria-describedby")!)
    expect(help?.textContent).toBe(en("model3d.previewHelp"))
    cleanup()
    render(<Model3dPreview model={model()} />)
    await ready()
    expect(document.getElementById(view().getAttribute("aria-describedby")!)?.textContent).toBe(en("model3d.previewHelpPage"))
  })

  it("is operable from the keyboard: arrows turn, Shift and arrows move, plus and minus zoom, 0 resets, and the keys go no further", async () => {
    withWebgl(true)
    const outer = vi.fn()
    render(<div onKeyDown={outer} role="presentation"><Model3dPreview model={model()} /></div>)
    await ready()
    const calls = engine.created[0]!.calls
    calls.length = 0
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "0"]) fireEvent.keyDown(view(), { key })
    expect(calls).toEqual(["orbit -0.26 0.00", "orbit 0.26 0.00", "orbit 0.00 -0.26", "orbit 0.00 0.26", "zoom 0.85", "zoom 1.18", "reset"])
    calls.length = 0
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) fireEvent.keyDown(view(), { key, shiftKey: true })
    expect(calls).toEqual(["pan -0.1 0.0", "pan 0.1 0.0", "pan 0.0 0.1", "pan 0.0 -0.1"])
    expect(outer).not.toHaveBeenCalled()
    // Another key is not the preview's, and neither is a key with Ctrl held.
    fireEvent.keyDown(view(), { key: "a" })
    fireEvent.keyDown(view(), { key: "ArrowLeft", ctrlKey: true })
    expect(outer).toHaveBeenCalledTimes(2)
    expect(calls).toHaveLength(4)
  })

  it("says where the view is, politely, after a key or a button changed it", async () => {
    withWebgl(true)
    render(<Model3dPreview model={model()} />)
    await ready()
    const said = screen.getByTestId("model3d-preview-said")
    expect(said.getAttribute("role")).toBe("status")
    expect(said.getAttribute("aria-live")).toBe("polite")
    expect(said.textContent).toBe("")
    fireEvent.keyDown(view(), { key: "ArrowLeft" })
    expect(said.textContent).toBe(en("model3d.viewStatus", { turn: "345", tilt: "20", zoom: "100" }))
    fireEvent.click(screen.getByRole("button", { name: en("model3d.resetView") }))
    expect(said.textContent).toBe(en("model3d.viewStatus", { turn: "0", tilt: "20", zoom: "100" }))
  })

  it("has on-screen buttons to reset the view and to zoom in and out", async () => {
    withWebgl(true)
    render(<Model3dPreview model={model()} />)
    await ready()
    const calls = engine.created[0]!.calls
    calls.length = 0
    fireEvent.click(screen.getByRole("button", { name: en("model3d.zoomIn") }))
    fireEvent.click(screen.getByRole("button", { name: en("model3d.zoomOut") }))
    fireEvent.click(screen.getByRole("button", { name: en("model3d.resetView") }))
    expect(calls).toEqual(["zoom 0.85", "zoom 1.18", "reset"])
    // A key pressed on a button is the button's.
    fireEvent.keyDown(screen.getByRole("button", { name: en("model3d.zoomIn") }), { key: "ArrowLeft" })
    expect(calls).toHaveLength(3)
  })

  it("on the editor's canvas keeps a drag and the wheel for the model; on a page it does not trap the scroll", async () => {
    withWebgl(true)
    render(<Model3dPreview model={model()} surface="canvas" />)
    await ready()
    expect(engine.created[0]!.surface).toBe("canvas")
    for (const name of ["nodrag", "nowheel", "nopan"]) expect(view().parentElement!.classList.contains(name), name).toBe(true)
    cleanup()
    render(<Model3dPreview model={model()} />)
    await ready()
    expect(engine.created[1]!.surface).toBe("page")
    for (const name of ["nodrag", "nowheel", "nopan"]) expect(view().parentElement!.classList.contains(name), name).toBe(false)
    // A plain wheel is the page's: the preview only says how to zoom, for a moment.
    expect(screen.queryByText(en("model3d.wheelHint"))).toBeNull()
    act(() => engine.created[1]!.plainWheel!())
    expect(screen.getByText(en("model3d.wheelHint"))).toBeTruthy()
    await waitFor(() => expect(screen.queryByText(en("model3d.wheelHint"))).toBeNull(), { timeout: 4000 })
  })

  it("frees the viewer and its slot when it unmounts", async () => {
    withWebgl(true)
    const { unmount } = render(<Model3dPreview model={model()} />)
    await ready()
    unmount()
    expect(engine.created[0]!.calls.at(-1)).toBe("dispose")
    expect(livePreviewCount()).toBe(0)
  })

  it("waits for Load preview, with the size, for a model above the automatic size", async () => {
    withWebgl(true)
    render(<Model3dPreview model={model({ bytes: 60 * 1024 * 1024 })} />)
    const button = screen.getByRole("button", { name: en("model3d.loadPreviewSize", { size: "60.0 MB" }) })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.queryByRole("region")).toBeNull()
    fireEvent.click(button)
    await waitFor(() => expect(engine.created).toHaveLength(1))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("stops a download that started by itself at the automatic size, whatever size the result stated, and offers Load preview", async () => {
    withWebgl(true)
    // The result says 4 MB; the file is 40.
    const read = { bytes: 0 }
    fetchSpy.mockImplementation(async () => endless(40 * 1024 * 1024, read))
    render(<Model3dPreview model={model()} />)
    await waitFor(() => expect(screen.getByRole("button", { name: en("model3d.loadPreviewSize", { size: "3.8 MB" }) })).toBeTruthy())
    expect(read.bytes).toBeGreaterThan(MODEL3D_PREVIEW_AUTO_MAX_BYTES)
    expect(read.bytes).toBeLessThanOrEqual(MODEL3D_PREVIEW_AUTO_MAX_BYTES + 2 * 1024 * 1024)
    expect(engine.created).toHaveLength(0)
    expect(livePreviewCount()).toBe(0)
    // Pressed, the same file is read to its end (it is under the largest size), and then judged.
    read.bytes = 0
    fireEvent.click(screen.getByRole("button", { name: en("model3d.loadPreviewSize", { size: "3.8 MB" }) }))
    await waitFor(() => expect(screen.getByTestId("model3d-no-preview")).toBeTruthy())
    expect(read.bytes).toBe(40 * 1024 * 1024)
  })

  it("stops a pressed download at the largest size, and then shows the file card and why", async () => {
    withWebgl(true)
    const read = { bytes: 0 }
    fetchSpy.mockImplementation(async () => endless(200 * 1024 * 1024, read))
    render(<Model3dPreview model={model({ bytes: 60 * 1024 * 1024 })} />)
    fireEvent.click(screen.getByRole("button", { name: en("model3d.loadPreviewSize", { size: "60.0 MB" }) }))
    await waitFor(() => expect(screen.getByText(en("model3d.noPreviewSize"))).toBeTruthy(), { timeout: 4000 })
    expect(read.bytes).toBeLessThanOrEqual(130 * 1024 * 1024)
    expect(engine.created).toHaveLength(0)
  })

  it("starts no more downloads than previews may be live: of 50 previews in view, four load and the rest offer Load preview", async () => {
    withWebgl(true)
    // The downloads do not finish: a slot is held from before the download, not from its end.
    fetchSpy.mockImplementation(() => new Promise<Response>(() => {}))
    render(<>{Array.from({ length: 50 }, (_, i) => <Model3dPreview key={i} model={model({ modelUrl: `https://media.test/models/j${i}.glb` })} />)}</>)
    await waitFor(() => expect(screen.getAllByRole("button", { name: en("model3d.loadPreviewSize", { size: "3.8 MB" }) })).toHaveLength(50 - MODEL3D_MAX_LIVE_PREVIEWS))
    expect(fetchSpy).toHaveBeenCalledTimes(MODEL3D_MAX_LIVE_PREVIEWS)
    expect(livePreviewCount()).toBe(MODEL3D_MAX_LIVE_PREVIEWS)
    // A pressed one takes the place of the one live the longest: still four, and one download more.
    fireEvent.click(screen.getAllByRole("button", { name: en("model3d.loadPreviewSize", { size: "3.8 MB" }) })[0]!)
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(MODEL3D_MAX_LIVE_PREVIEWS + 1))
    expect(livePreviewCount()).toBe(MODEL3D_MAX_LIVE_PREVIEWS)
    expect(screen.getAllByRole("button", { name: en("model3d.loadPreviewSize", { size: "3.8 MB" }) })).toHaveLength(50 - MODEL3D_MAX_LIVE_PREVIEWS)
    // The one let go had its download stopped.
    expect((fetchSpy.mock.calls[0]![1] as { signal: AbortSignal }).signal.aborted).toBe(true)
  })

  it("lets a preview that is out of view go first when another comes into view", async () => {
    withWebgl(true)
    const observers: Array<{ target?: Element; fire: (on: boolean) => void }> = []
    vi.stubGlobal("IntersectionObserver", class {
      private readonly entry: { target?: Element; fire: (on: boolean) => void }
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        this.entry = { fire: (on) => callback([{ isIntersecting: on }]) }
      }
      observe(target: Element) { this.entry.target = target; observers.push(this.entry) }
      disconnect() { const at = observers.indexOf(this.entry); if (at >= 0) observers.splice(at, 1) }
    })
    render(<>{Array.from({ length: 5 }, (_, i) => <div key={i} data-testid={`p${i}`}><Model3dPreview model={model({ modelUrl: `https://media.test/models/j${i}.glb` })} /></div>)}</>)
    const show = (i: number, on: boolean) => act(() => { for (const o of [...observers]) if (screen.getByTestId(`p${i}`).contains(o.target!)) o.fire(on) })
    expect(fetchSpy).not.toHaveBeenCalled()
    for (let i = 0; i < 4; i++) show(i, true)
    await waitFor(() => expect(engine.created).toHaveLength(4))
    // The first scrolls out of view; the fifth comes in and takes its slot.
    show(0, false)
    show(4, true)
    await waitFor(() => expect(engine.created).toHaveLength(5))
    expect(engine.created[0]!.calls.at(-1)).toBe("dispose")
    expect(livePreviewCount()).toBe(4)
    expect(fetchSpy).toHaveBeenCalledTimes(5)
  })

  it("shows the file card, and that this browser cannot show a preview, when WebGL is missing; fetches nothing", () => {
    withWebgl(false)
    render(<Model3dPreview model={model()} />)
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
    expect(screen.getByText(en("model3d.noPreviewWebgl"))).toBeTruthy()
    expect(screen.queryByTestId("model3d-preview")).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("shows the file card and why there is no preview: another format, a file not marked previewable or off the deployment's storage, one too large", () => {
    withWebgl(true)
    const cases: Array<[Record<string, unknown>, Parameters<typeof en>[0]]> = [
      [{ format: "stl", fileName: "model.stl", previewable: false }, "model3d.noPreviewFormat"],
      [{ previewable: false }, "model3d.noPreviewFile"],
      [{ modelUrl: "https://elsewhere.test/models/j1.glb" }, "model3d.noPreviewFile"],
      [{ bytes: 200 * 1024 * 1024 }, "model3d.noPreviewSize"],
    ]
    for (const [over, line] of cases) {
      render(<Model3dPreview model={model(over)} className="h-full" />)
      const box = screen.getByTestId("model3d-no-preview")
      expect(box.textContent).toContain(en(line))
      // The card, with the format and size, in the middle of the space the preview was given.
      expect(screen.getByTestId("model3d-file-card").textContent).toMatch(/(GLB|STL) · /)
      for (const name of ["h-full", "justify-center"]) expect(box.classList.contains(name), name).toBe(true)
      expect(screen.queryByTestId("model3d-preview")).toBeNull()
      cleanup()
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("falls back to the file card, with no Try again, when the downloaded bytes fail the check: nothing reaches the viewer", async () => {
    withWebgl(true)
    fetchSpy.mockImplementation(async () => new Response(buildTestGlb({ images: [{ uri: "https://elsewhere.test/pixel.png" }] }) as BodyInit))
    render(<Model3dPreview model={model()} />)
    await waitFor(() => expect(screen.queryByTestId("model3d-preview")).toBeNull())
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
    expect(screen.getByText(en("model3d.noPreviewFile"))).toBeTruthy()
    expect(screen.queryByRole("button", { name: en("common.tryAgain") })).toBeNull()
    expect(engine.created).toHaveLength(0)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(livePreviewCount()).toBe(0)
  })

  it("falls back to the file card, with no Try again, when the viewer cannot draw the model", async () => {
    withWebgl(true)
    engine.fail = true
    render(<Model3dPreview model={model()} />)
    await waitFor(() => expect(screen.queryByTestId("model3d-preview")).toBeNull())
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
    expect(screen.queryByRole("button", { name: en("common.tryAgain") })).toBeNull()
    expect(livePreviewCount()).toBe(0)
  })

  it("offers Try again when the file could not be fetched, and loads when the next try works", async () => {
    withWebgl(true)
    fetchSpy.mockImplementationOnce(async () => { throw new TypeError("network") })
    render(<Model3dPreview model={model()} />)
    const again = await screen.findByRole("button", { name: en("common.tryAgain") })
    expect(screen.getByText(en("model3d.previewLoadFailed"))).toBeTruthy()
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
    expect(livePreviewCount()).toBe(0)
    fireEvent.click(again)
    await ready()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    cleanup()
    // An answer that is not the file (a 503) is the same.
    fetchSpy.mockImplementationOnce(async () => new Response("", { status: 503 }))
    render(<Model3dPreview model={model()} />)
    expect(await screen.findByRole("button", { name: en("common.tryAgain") })).toBeTruthy()
  })
})

describe("where the preview shows", () => {
  it("a published app's card previews a run's GLB that its output marks previewable", async () => {
    withWebgl(true)
    render(<OutputCard nodeId="n1" nodeType="image-to-3d" label="Model" outputType="model3d" status="completed" clipOutput={{ modelUrl: URL_, modelFormat: "glb", modelFileName: "model.glb", modelBytes: 4_000_000, modelPreviewable: true }} />)
    await waitFor(() => expect(engine.created).toHaveLength(1))
    expect(screen.getByTestId("model3d-file-card")).toBeTruthy()
  })

  it("the Library's dialog shows the model's name and its preview, and holds no viewer once closed", async () => {
    withWebgl(true)
    const onClose = vi.fn()
    const { rerender } = render(<Model3dPreviewDialog model={model()} onClose={onClose} />)
    expect(screen.getByRole("dialog", { name: "model.glb" })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole("button", { name: en("model3d.resetView") })).toBeTruthy())
    expect(engine.created[0]!.surface).toBe("dialog")
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
    // The browser's Back closes it too.
    await new Promise((done) => setTimeout(done, 20))
    act(() => { window.dispatchEvent(new PopStateEvent("popstate")) })
    expect(onClose).toHaveBeenCalledTimes(2)
    rerender(<Model3dPreviewDialog model={null} onClose={onClose} />)
    await waitFor(() => expect(livePreviewCount()).toBe(0))
    expect(engine.created[0]!.calls.at(-1)).toBe("dispose")
  })

  it("a Library file is previewable only when its job recorded that the stored GLB passed the check", () => {
    const asset = (metadata: Record<string, unknown>, filename = "model.glb") =>
      ({ id: "a1", type: "model3d", filename, mimeType: "model/gltf-binary", sizeBytes: 1234, url: URL_, thumbnailUrl: null, createdAt: "2026-12-27T00:00:00Z", jobId: "j1", metadata }) as unknown as LibraryAsset
    expect(libraryModel3d(asset({ modelFormat: "glb", modelPreviewable: true }))?.previewable).toBe(true)
    expect(libraryModel3d(asset({ modelFormat: "glb", modelPreviewable: false }))?.previewable).toBe(false)
    expect(libraryModel3d(asset({ modelFormat: "glb" }))?.previewable).toBe(false)
    expect(libraryModel3d(asset({ modelFormat: "stl", modelPreviewable: true }, "model.stl"))?.previewable).toBe(false)
  })
})
