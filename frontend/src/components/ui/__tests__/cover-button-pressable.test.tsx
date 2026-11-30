import { describe, it, expect, vi, afterEach } from "vitest"
import { useState } from "react"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { CoverButton } from "../cover-button"
import { pressable } from "@/lib/pressable"
import { axeViolations } from "@/test/axe"

/**
 * The two ways a clickable card becomes usable from the keyboard (WCAG 2.1.1,
 * 4.1.2): `pressable` for a card with no controls inside, `CoverButton` for a
 * card with buttons of its own.
 */

afterEach(cleanup)

describe("pressable", () => {
  it("makes an element a button that Enter and Space activate, once each", () => {
    const onActivate = vi.fn()
    render(<div {...pressable(onActivate)}>Drop a file or click</div>)
    const el = screen.getByRole("button", { name: "Drop a file or click" })
    expect(el.tabIndex).toBe(0)
    fireEvent.keyDown(el, { key: "Enter" })
    fireEvent.keyDown(el, { key: " " })
    fireEvent.keyDown(el, { key: "a" })
    fireEvent.click(el)
    expect(onActivate).toHaveBeenCalledTimes(3)
  })

  it("ignores keys pressed on something inside it", () => {
    const onActivate = vi.fn()
    render(
      <div {...pressable(onActivate)}>
        <input aria-label="inner" />
      </div>,
    )
    fireEvent.keyDown(screen.getByLabelText("inner"), { key: "Enter" })
    expect(onActivate).not.toHaveBeenCalled()
  })
})

describe("CoverButton", () => {
  // The card's click is the mouse's way in; the keyboard's and a screen
  // reader's is its CoverButton, so the card itself is no control (presentation).
  function Card({ onOpen, onDownload }: { onOpen: () => void; onDownload: () => void }) {
    return (
      <div role="presentation" className="relative" onClick={onOpen}>
        <img src="x.png" alt="" />
        <button type="button" onClick={(e) => { e.stopPropagation(); onDownload() }}>Download</button>
        <CoverButton label="Preview" onActivate={onOpen} />
      </div>
    )
  }

  it("opens the card once from the keyboard, and the card's own buttons still work", () => {
    const onOpen = vi.fn()
    const onDownload = vi.fn()
    render(<Card onOpen={onOpen} onDownload={onDownload} />)
    fireEvent.click(screen.getByRole("button", { name: "Preview" }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Download" }))
    expect(onDownload).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it("lets the mouse through to the card", () => {
    render(<Card onOpen={vi.fn()} onDownload={vi.fn()} />)
    expect(screen.getByRole("button", { name: "Preview" }).className).toContain("pointer-events-none")
  })

  it("leaves no control inside another (axe clean)", async () => {
    const { container } = render(<Card onOpen={vi.fn()} onDownload={vi.fn()} />)
    expect(await axeViolations(container)).toEqual([])
  })

  it("is a plain button unless told it toggles a state", () => {
    render(<CoverButton label="Preview" onActivate={vi.fn()} />)
    expect(screen.getByRole("button", { name: "Preview" })).not.toHaveAttribute("aria-pressed")
  })

  it("says a card's selection as a toggle button's pressed state", async () => {
    function Selectable() {
      const [picked, setPicked] = useState(false)
      return (
        <div role="presentation" className="relative" onClick={() => setPicked((p) => !p)}>
          <img src="x.png" alt="" />
          <CoverButton label="Select" pressed={picked} onActivate={() => setPicked((p) => !p)} />
        </div>
      )
    }
    const { container } = render(<Selectable />)
    const toggle = screen.getByRole("button", { name: "Select" })
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(await axeViolations(container)).toEqual([])
  })
})
