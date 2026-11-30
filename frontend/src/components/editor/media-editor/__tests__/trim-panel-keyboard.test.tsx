import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { useState } from "react"
import { TrimPanel } from "../trim-panel"
import type { TrimState } from "../utils"

// jsdom draws no filmstrip and decodes no audio; the handles are what is tested.
vi.mock("../use-filmstrip", () => ({ useFilmstrip: () => ({ frames: [], isLoading: false }) }))
vi.mock("../use-waveform", () => ({ useWaveform: () => ({ waveformData: [], isLoading: false }) }))

afterEach(cleanup)

/**
 * The trim handles work from the keyboard (WCAG 2.1.1, 4.1.2): the start, the
 * end and the playhead are each a slider in the Tab order, the arrows move one
 * by a hundredth of the clip (at least 0.1 s), Home / End to its range's ends.
 */
function Harness({ onTrimChange }: { onTrimChange: (t: TrimState) => void }) {
  const [trim, setTrim] = useState<TrimState>({ startTime: 0, endTime: 10 })
  return (
    <TrimPanel
      mediaUrl="clip.mp3"
      mediaType="audio"
      duration={10}
      trim={trim}
      onTrimChange={(next) => {
        onTrimChange(next)
        setTrim(next)
      }}
    />
  )
}

describe("TrimPanel keyboard", () => {
  it("names the start, the end and the playhead as sliders with their times", () => {
    render(<Harness onTrimChange={vi.fn()} />)
    const start = screen.getByRole("slider", { name: "Trim start" })
    const end = screen.getByRole("slider", { name: "Trim end" })
    const position = screen.getByRole("slider", { name: "Position" })
    for (const s of [start, end, position]) expect(s).toHaveAttribute("tabindex", "0")
    expect(start).toHaveAttribute("aria-valuenow", "0")
    expect(start).toHaveAttribute("aria-valuetext", "00:00.000")
    expect(end).toHaveAttribute("aria-valuenow", "10")
    expect(end).toHaveAttribute("aria-valuetext", "00:10.000")
  })

  it("moves the start and the end, never past each other", () => {
    const onTrimChange = vi.fn()
    render(<Harness onTrimChange={onTrimChange} />)
    const start = screen.getByRole("slider", { name: "Trim start" })
    const end = screen.getByRole("slider", { name: "Trim end" })

    fireEvent.keyDown(start, { key: "ArrowRight" })
    expect(onTrimChange).toHaveBeenLastCalledWith({ startTime: 0.1, endTime: 10 })
    fireEvent.keyDown(start, { key: "PageUp" })
    expect(onTrimChange.mock.lastCall?.[0].startTime).toBeCloseTo(1.1)
    fireEvent.keyDown(end, { key: "PageDown" })
    expect(onTrimChange).toHaveBeenLastCalledWith({ startTime: expect.closeTo(1.1), endTime: 9 })

    fireEvent.keyDown(end, { key: "Home" })
    expect(onTrimChange.mock.lastCall?.[0].endTime).toBeCloseTo(1.2)
    fireEvent.keyDown(start, { key: "End" })
    expect(onTrimChange.mock.lastCall?.[0].startTime).toBeCloseTo(1.1)
    expect(start).toHaveAttribute("aria-valuetext", "00:01.100")
  })

  it("moves the playhead within the trimmed range only", () => {
    render(<Harness onTrimChange={vi.fn()} />)
    const position = screen.getByRole("slider", { name: "Position" })
    fireEvent.keyDown(position, { key: "End" })
    expect(position).toHaveAttribute("aria-valuenow", "10")
    fireEvent.keyDown(position, { key: "ArrowRight" })
    expect(position).toHaveAttribute("aria-valuenow", "10")
    fireEvent.keyDown(position, { key: "ArrowLeft" })
    expect(position).toHaveAttribute("aria-valuenow", "9.9")
  })

  it("leaves the region grip, a mouse-only shortcut, out of the accessibility tree", () => {
    const { container } = render(<Harness onTrimChange={vi.fn()} />)
    const grips = container.querySelectorAll("[data-trim-handle]")
    expect(grips).toHaveLength(4)
    expect(grips[0]).toHaveAttribute("aria-hidden", "true")
  })
})
