/**
 * Working with stacked layers on the overlay stage: a layer hidden by the eye
 * in the layer list is not drawn, and a press inside the SELECTED layer moves
 * it even where a layer drawn above it covers the spot (full-canvas layers from
 * a split image all cover the whole stage).
 */
import { useEffect, type ComponentProps } from "react"
import { describe, it, expect, vi, beforeAll } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type * as CachedImageModule from "@/components/ui/cached-image"
import { DEFAULT_OVERLAY_LAYER } from "@/types/nodes"

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ src, alt, onLoadDimensions }: ComponentProps<typeof CachedImageModule.CachedImage>) => {
    useEffect(() => { onLoadDimensions?.({ width: 400, height: 200 }) }, [])
    return <img src={src} alt={alt} />
  },
}))

import { ImageOverlayPreview } from "../image-overlay-preview"

const FULL = { ...DEFAULT_OVERLAY_LAYER, width: 100, x: 0, y: 0, anchor: "center" as const }
const BOX = { left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200, x: 0, y: 0, toJSON: () => ({}) }

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { this.cb([{ contentRect: { width: 400, height: 200 } } as ResizeObserverEntry], this as unknown as ResizeObserver) }
    unobserve() {}
    disconnect() {}
  })
  HTMLElement.prototype.getBoundingClientRect = () => BOX as DOMRect
  HTMLElement.prototype.setPointerCapture = () => {}
})

function stage(props: Partial<ComponentProps<typeof ImageOverlayPreview>>) {
  return (
    <ImageOverlayPreview
      baseUrl="https://x/base.png"
      layerUrls={["https://x/a.png", "https://x/b.png", "https://x/c.png"]}
      layers={[FULL, FULL, FULL]}
      selected={null}
      onSelect={vi.fn()}
      onLayerChange={vi.fn()}
      onReorder={vi.fn()}
      {...props}
    />
  )
}

describe("ImageOverlayPreview — stacked layers", () => {
  it("does not draw a hidden layer", () => {
    render(stage({ hidden: new Set([1]) }))
    expect(screen.getByRole("img", { name: "Layer 1" })).toBeInTheDocument()
    expect(screen.queryByRole("img", { name: "Layer 2" })).toBeNull()
    expect(screen.getByRole("img", { name: "Layer 3" })).toBeInTheDocument()
  })

  it("a press on the top layer inside the selected one moves the selected layer", () => {
    const onSelect = vi.fn()
    render(stage({ selected: 0, onSelect }))
    fireEvent.pointerDown(screen.getByRole("img", { name: "Layer 3" }), { clientX: 200, clientY: 100, pointerId: 1 })
    expect(onSelect).toHaveBeenLastCalledWith(0)
  })

  it("with nothing selected, a press picks the layer it lands on", () => {
    const onSelect = vi.fn()
    render(stage({ onSelect }))
    fireEvent.pointerDown(screen.getByRole("img", { name: "Layer 3" }), { clientX: 200, clientY: 100, pointerId: 1 })
    expect(onSelect).toHaveBeenLastCalledWith(2)
  })
})
