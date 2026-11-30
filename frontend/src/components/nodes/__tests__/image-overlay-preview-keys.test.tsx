/**
 * The image overlay stage by keyboard (WCAG 2.1.1): a labelled tab stop where
 * Delete or Backspace removes the selected layer, never the node, and Escape
 * clears the selection, as a click on its background does. Inside the overlay
 * editor's dialog, Escape on the stage with a layer selected clears the
 * selection first; the next Escape closes the dialog.
 */
import { useState, type ComponentProps } from "react"
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type * as CachedImageModule from "@/components/ui/cached-image"
import { DEFAULT_OVERLAY_LAYER } from "@/types/nodes"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { escapeIsTheStages } from "@/lib/overlay-stage-keys"

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ src, alt }: ComponentProps<typeof CachedImageModule.CachedImage>) => <img src={src} alt={alt} />,
}))

import { ImageOverlayPreview } from "../image-overlay-preview"

function Stage({ selected, onSelect = vi.fn(), onRemove = vi.fn() }: { selected: number | null; onSelect?: (i: number | null) => void; onRemove?: (i: number) => void }) {
  return (
    <ImageOverlayPreview
      baseUrl="https://x/base.png"
      layerUrls={["https://x/a.png"]}
      layers={[DEFAULT_OVERLAY_LAYER]}
      selected={selected}
      onSelect={onSelect}
      onLayerChange={vi.fn()}
      onReorder={vi.fn()}
      onRemove={onRemove}
    />
  )
}

describe("ImageOverlayPreview — the stage by keyboard", () => {
  it("is a labelled tab stop that names its keys", async () => {
    render(<Stage selected={null} />)
    await userEvent.tab()
    const stage = screen.getByRole("group", { name: "Preview" })
    expect(stage).toHaveFocus()
    expect(stage).toHaveAttribute("aria-keyshortcuts", "Delete Backspace Escape")
  })

  it("Delete and Backspace remove the selected layer and never reach the canvas", async () => {
    const canvasKeys = vi.fn()
    const onRemove = vi.fn()
    render(<div role="presentation" onKeyDown={canvasKeys}><Stage selected={0} onRemove={onRemove} /></div>)
    await userEvent.tab()
    await userEvent.keyboard("{Delete}{Backspace}")
    expect(onRemove.mock.calls).toEqual([[0], [0]])
    expect(canvasKeys).not.toHaveBeenCalled()
  })

  it("Escape clears the selection; with nothing selected it is left to what holds the stage", async () => {
    const outer = vi.fn()
    const onSelect = vi.fn()
    const { rerender } = render(<div role="presentation" onKeyDown={outer}><Stage selected={0} onSelect={onSelect} /></div>)
    await userEvent.tab()
    await userEvent.keyboard("{Escape}")
    expect(onSelect).toHaveBeenCalledWith(null)
    expect(outer).not.toHaveBeenCalled()

    rerender(<div role="presentation" onKeyDown={outer}><Stage selected={null} onSelect={onSelect} /></div>)
    await userEvent.keyboard("{Escape}")
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(outer).toHaveBeenCalledTimes(1)
  })
})

describe("the overlay editor's dialog leaves Escape to the stage while a layer is selected", () => {
  // The same Escape rule the editor's DialogContent carries.
  function Editor({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
    const [selected, setSelected] = useState<number | null>(0)
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent onEscapeKeyDown={(e) => { if (escapeIsTheStages(e, selected)) e.preventDefault() }}>
          <DialogTitle>Overlay</DialogTitle>
          <Stage selected={selected} onSelect={setSelected} />
        </DialogContent>
      </Dialog>
    )
  }

  it("the first Escape on the stage clears the selection, the next closes the dialog", async () => {
    const onOpenChange = vi.fn()
    render(<Editor onOpenChange={onOpenChange} />)
    screen.getByRole("group", { name: "Preview" }).focus()
    expect(screen.getByRole("button", { name: "Bring forward" })).toBeInTheDocument()
    await userEvent.keyboard("{Escape}")
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Bring forward" })).toBeNull()
    await userEvent.keyboard("{Escape}")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("Escape away from the stage closes the dialog at once", () => {
    const stage = document.createElement("div")
    stage.setAttribute("data-overlay-stage", "")
    const inside = document.createElement("span")
    stage.append(inside)
    const elsewhere = document.createElement("button")
    const escapeOn = (target: Element) => {
      const event = new KeyboardEvent("keydown", { key: "Escape" })
      Object.defineProperty(event, "target", { value: target })
      return event
    }
    expect(escapeIsTheStages(escapeOn(inside), 0)).toBe(true)
    expect(escapeIsTheStages(escapeOn(inside), null)).toBe(false)
    expect(escapeIsTheStages(escapeOn(elsewhere), 0)).toBe(false)
  })
})
