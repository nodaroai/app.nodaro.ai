/**
 * The crop box and its 8 handles work from the keyboard (WCAG 2.1.1, 4.1.2):
 * each is a named control in the Tab order, an arrow moves the focused one as
 * a pointer drag by 1 display pixel would (Shift: 10), kept inside the picture
 * the same way. The pointer's behaviour is pinned in `crop-panel.test.tsx`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { CropPanel } from "../crop-panel"
import type { CropState } from "../utils"
import { axeViolations } from "@/test/axe"

const DISPLAY = { width: 400, height: 300 }

const realRO = globalThis.ResizeObserver
beforeEach(() => {
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { this.cb([{ contentRect: DISPLAY } as ResizeObserverEntry], this as unknown as ResizeObserver) }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  globalThis.ResizeObserver = realRO
  cleanup()
})

const rect = (x: number, y: number, width: number, height: number): CropState => ({ x, y, width, height, zoom: 1, panX: 0, panY: 0 })

function mount(opts: { crop?: CropState; aspectRatio?: string; onAspectRatioChange?: (r: string) => void } = {}) {
  const onCropChange = vi.fn()
  const utils = render(
    <CropPanel
      mediaUrl="https://x/a.png"
      mediaType="image"
      naturalWidth={800}
      naturalHeight={600}
      aspectRatio={opts.aspectRatio ?? "custom"}
      crop={opts.crop ?? rect(100, 50, 200, 150)}
      onCropChange={onCropChange}
      onAspectRatioChange={opts.onAspectRatioChange}
    />,
  )
  // The mount itself may report a crop (a ratio re-fit); only key presses count here.
  onCropChange.mockClear()
  return { ...utils, onCropChange }
}

const box = () => screen.getByRole("button", { name: "Crop area" })
const handle = (name: string) => screen.getByRole("button", { name })
const lastCrop = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0] as CropState

function expectCrop(got: CropState, want: CropState) {
  for (const k of ["x", "y", "width", "height"] as const) expect(got[k]).toBeCloseTo(want[k], 6)
}

const HANDLES = [
  "Top-left corner of the crop",
  "Top-right corner of the crop",
  "Bottom-left corner of the crop",
  "Bottom-right corner of the crop",
  "Top edge of the crop",
  "Bottom edge of the crop",
  "Left edge of the crop",
  "Right edge of the crop",
]

describe("CropPanel keyboard", () => {
  it("names the box and each handle, in the Tab order, with how the keys move them", () => {
    mount()
    for (const el of [box(), ...HANDLES.map(handle)]) {
      expect(el).toHaveAttribute("tabindex", "0")
      expect(el).toHaveAccessibleDescription("Arrow keys move it; hold Shift to move it further.")
    }
  })

  it("leaves the pointer to the box's own drag surface", () => {
    mount()
    expect(box().className).toContain("pointer-events-none")
  })

  it("moves the box by 1 px per arrow, 10 with Shift, kept inside the picture", () => {
    const { onCropChange } = mount()
    fireEvent.keyDown(box(), { key: "ArrowRight" })
    expect(lastCrop(onCropChange)).toEqual(rect(101, 50, 200, 150))
    fireEvent.keyDown(box(), { key: "ArrowUp", shiftKey: true })
    expect(lastCrop(onCropChange)).toEqual(rect(100, 40, 200, 150))
    cleanup()

    const edge = mount({ crop: rect(200, 150, 200, 150) })
    fireEvent.keyDown(box(), { key: "ArrowRight", shiftKey: true })
    expect(lastCrop(edge.onCropChange)).toEqual(rect(200, 150, 200, 150))
  })

  it.each([
    ["Right edge of the crop", "ArrowRight", false, rect(100, 50, 201, 150)],
    ["Left edge of the crop", "ArrowLeft", true, rect(90, 50, 210, 150)],
    ["Top edge of the crop", "ArrowUp", false, rect(100, 49, 200, 151)],
    ["Bottom edge of the crop", "ArrowUp", true, rect(100, 50, 200, 140)],
  ])("an edge (%s, %s, Shift %s) moves along its own axis", (name, key, shiftKey, want) => {
    const { onCropChange } = mount()
    fireEvent.keyDown(handle(name), { key, shiftKey })
    expect(lastCrop(onCropChange)).toEqual(want)
  })

  it("an edge ignores the other axis's arrows, leaving them to the page", () => {
    const { onCropChange } = mount()
    const notHandled = fireEvent.keyDown(handle("Right edge of the crop"), { key: "ArrowUp" })
    expect(notHandled).toBe(true)
    fireEvent.keyDown(handle("Top edge of the crop"), { key: "ArrowLeft" })
    expect(onCropChange).not.toHaveBeenCalled()
  })

  // The box is 4:3; a corner moves along its diagonal, growing or shrinking it at that ratio.
  it.each([
    ["Bottom-right corner of the crop", "ArrowRight", rect(100, 50, 201, 150.75)],
    ["Bottom-right corner of the crop", "ArrowDown", rect(100, 50, 200 + 4 / 3, 151)],
    ["Bottom-right corner of the crop", "ArrowLeft", rect(100, 50, 199, 149.25)],
    ["Top-left corner of the crop", "ArrowLeft", rect(99, 49.25, 201, 150.75)],
    ["Top-left corner of the crop", "ArrowDown", rect(100 + 4 / 3, 51, 200 - 4 / 3, 149)],
    ["Top-right corner of the crop", "ArrowUp", rect(100, 49, 200 + 4 / 3, 151)],
    ["Bottom-left corner of the crop", "ArrowLeft", rect(99, 50, 201, 150.75)],
  ])("a corner (%s, %s) keeps the box's ratio, growing and shrinking", (name, key, want) => {
    const { onCropChange } = mount()
    fireEvent.keyDown(handle(name), { key })
    const got = lastCrop(onCropChange)
    expectCrop(got, want)
    expect(got.width / got.height).toBeCloseTo(4 / 3, 6)
  })

  it("a corner grows by 10 px with Shift", () => {
    const { onCropChange } = mount()
    fireEvent.keyDown(handle("Bottom-right corner of the crop"), { key: "ArrowRight", shiftKey: true })
    expectCrop(lastCrop(onCropChange), rect(100, 50, 210, 157.5))
  })

  it("an edge flips a fixed ratio to custom; a corner or the box does not", () => {
    const onAspectRatioChange = vi.fn()
    mount({ aspectRatio: "4:3", onAspectRatioChange })
    fireEvent.keyDown(box(), { key: "ArrowLeft" })
    fireEvent.keyDown(handle("Bottom-right corner of the crop"), { key: "ArrowRight" })
    expect(onAspectRatioChange).not.toHaveBeenCalled()
    fireEvent.keyDown(handle("Right edge of the crop"), { key: "ArrowRight" })
    expect(onAspectRatioChange).toHaveBeenCalledTimes(1)
    expect(onAspectRatioChange).toHaveBeenCalledWith("custom")
  })

  it("does nothing on other keys or with Ctrl, Alt or Cmd held", () => {
    const { onCropChange } = mount()
    fireEvent.keyDown(box(), { key: "Enter" })
    fireEvent.keyDown(box(), { key: "a" })
    fireEvent.keyDown(box(), { key: "ArrowRight", ctrlKey: true })
    fireEvent.keyDown(box(), { key: "ArrowRight", altKey: true })
    fireEvent.keyDown(handle("Right edge of the crop"), { key: "ArrowRight", metaKey: true })
    expect(onCropChange).not.toHaveBeenCalled()
  })

  it("keeps a handled arrow from reaching the page", () => {
    mount()
    const handled = fireEvent.keyDown(box(), { key: "ArrowDown" })
    expect(handled).toBe(false)
  })

  it("leaves no control inside another (axe clean)", async () => {
    const { container } = mount()
    expect(await axeViolations(container)).toEqual([])
  })
})
