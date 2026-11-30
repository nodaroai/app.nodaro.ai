/**
 * The two dividers a mouse drags in an app's presentation are sliders a keyboard
 * moves too (WCAG 2.1.1, 4.1.2): the horizontal view's column divider while
 * editing, and the compare view's before/after handle.
 */
import type { ComponentProps } from "react"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { describe, it, expect, vi, afterEach } from "vitest"
import { HorizontalView } from "../horizontal-view"
import { CompareView } from "../compare-view"
import { useLocaleStore } from "@/lib/locale-store"
import type { WorkflowNode } from "@/types/nodes"

vi.mock("../../node-section", () => ({ NodeSection: () => null }))

afterEach(() => {
  cleanup()
  useLocaleStore.setState({ locale: "en", dir: "ltr" })
})

type HorizontalProps = ComponentProps<typeof HorizontalView>
const horizontal = (props: Partial<HorizontalProps>) => ({
  orderedInputNodes: [],
  orderedOutputNodes: [],
  isEditing: true,
  splitRatio: 30,
  containerRef: { current: null },
  handleDividerMouseDown: () => {},
  onSplitRatioChange: () => {},
  ...props,
}) as HorizontalProps

describe("HorizontalView: the column divider", () => {
  it("is a slider of the inputs column's width while editing", () => {
    render(<HorizontalView {...horizontal({})} />)
    const divider = screen.getByRole("slider", { name: "Inputs column width" })
    expect(divider).toHaveAttribute("tabindex", "0")
    expect(divider).toHaveAttribute("aria-valuenow", "30")
    expect(divider).toHaveAttribute("aria-valuemin", "25")
    expect(divider).toHaveAttribute("aria-valuemax", "75")
  })

  it("moves the way the arrow points, and stops at the ends", () => {
    const onSplitRatioChange = vi.fn()
    render(<HorizontalView {...horizontal({ onSplitRatioChange })} />)
    const divider = screen.getByRole("slider", { name: "Inputs column width" })
    fireEvent.keyDown(divider, { key: "ArrowRight" })
    fireEvent.keyDown(divider, { key: "ArrowLeft" })
    fireEvent.keyDown(divider, { key: "PageUp" })
    fireEvent.keyDown(divider, { key: "Home" })
    fireEvent.keyDown(divider, { key: "End" })
    fireEvent.keyDown(divider, { key: "a" })
    expect(onSplitRatioChange.mock.calls.map(([r]) => r)).toEqual([35, 25, 40, 25, 75])
  })

  it("in right-to-left, Left widens the inputs column (it is on the right)", () => {
    useLocaleStore.setState({ dir: "rtl" })
    const onSplitRatioChange = vi.fn()
    render(<HorizontalView {...horizontal({ onSplitRatioChange })} />)
    const divider = screen.getByRole("slider", { name: "Inputs column width" })
    fireEvent.keyDown(divider, { key: "ArrowLeft" })
    fireEvent.keyDown(divider, { key: "ArrowRight" })
    expect(onSplitRatioChange.mock.calls.map(([r]) => r)).toEqual([35, 25])
  })

  it("is no control while not editing", () => {
    render(<HorizontalView {...horizontal({ isEditing: false })} />)
    expect(screen.queryByRole("slider")).toBeNull()
  })
})

const node = (id: string, type: string): WorkflowNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id } }) as WorkflowNode
const RESULTS: Record<string, { url?: string }> = { a: { url: "https://m/a.png" }, b: { url: "https://m/b.png" } }
type CompareProps = ComponentProps<typeof CompareView>
const compare = {
  orderedInputNodes: [],
  orderedOutputNodes: [node("a", "generate-image"), node("b", "generate-image")],
  getNodeStatus: () => "completed",
  getResult: (id: string) => RESULTS[id] ?? {},
  getCardTitle: (n: WorkflowNode) => n.id,
  onBack: () => {},
} as Partial<CompareProps> as CompareProps

describe("CompareView: the before/after handle", () => {
  it("is a slider the arrow keys move", () => {
    render(<CompareView {...compare} initialLeft="a" initialRight="b" />)
    const handle = screen.getByRole("slider", { name: "Comparison divider" })
    expect(handle).toHaveAttribute("tabindex", "0")
    expect(handle).toHaveAttribute("aria-valuenow", "50")
    fireEvent.keyDown(handle, { key: "ArrowRight" })
    expect(handle).toHaveAttribute("aria-valuenow", "55")
    fireEvent.keyDown(handle, { key: "Home" })
    expect(handle).toHaveAttribute("aria-valuenow", "2")
  })
})
