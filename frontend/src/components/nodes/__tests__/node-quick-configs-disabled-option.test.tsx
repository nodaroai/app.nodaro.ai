/**
 * A quick-strip option can be GREYED with a reason instead of removed (Speaker
 * View's Crossfade when no speaker change crosses a clock jump, decided
 * 2026-10-08). It must stay reachable by keyboard (so its reason is readable on
 * focus, like the panel's tiles), show the reason on hover and as visible text,
 * and never write a value.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { createContext, useContext, type ComponentProps } from "react"
import type * as SelectUi from "@/components/ui/select"
import type { WorkflowState } from "@/hooks/use-workflow-store"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const updateNodeData = vi.fn<WorkflowState["updateNodeData"]>()
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    // A getter: the factory runs before this file's own declarations.
    get updateNodeData() {
      return updateNodeData
    },
    nodes: [],
    edges: [],
  }),
}))

// Radix Select stubbed down to what the strip hands each item: the props it
// passes (disabled / aria-disabled / title) and the children it draws.
const Ctx = createContext<ComponentProps<typeof SelectUi.Select>["onValueChange"]>(() => {})
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, onValueChange }: ComponentProps<typeof SelectUi.Select>) => <Ctx.Provider value={onValueChange}>{children}</Ctx.Provider>,
  SelectTrigger: ({ children, ...p }: ComponentProps<typeof SelectUi.SelectTrigger>) => <button type="button" aria-label={p["aria-label"]}>{children}</button>,
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <div>{children}</div>,
  SelectItem: ({ children, value, disabled, title, ...p }: ComponentProps<typeof SelectUi.SelectItem>) => {
    const onChange = useContext(Ctx)
    return (
      // `onChange!`: the strip always hands its Select an onValueChange.
      <button type="button" role="option" aria-selected={false} data-testid={`item-${value}`} data-hard-disabled={disabled ? "true" : undefined} aria-disabled={p["aria-disabled"]} title={title} onClick={() => onChange!(value)}>
        {children}
      </button>
    )
  },
  SelectValue: ({ children }: ComponentProps<typeof SelectUi.SelectValue>) => <span>{children}</span>,
}))

import { QuickConfigSelect, type NodeQuickConfigControl } from "../node-quick-configs"

const REASON = "Nothing was cut out between the speakers."
const control: NodeQuickConfigControl = {
  nodeType: "test-node",
  field: "switchType",
  ariaLabel: "Switch",
  options: [
    { value: "cut", label: "Cut" },
    { value: "__crossfade__", label: "Crossfade", disabled: true, reason: REASON },
  ],
}

beforeEach(() => updateNodeData.mockClear())
afterEach(() => cleanup())

describe("QuickConfigSelect: a greyed option", () => {
  it("is aria-disabled, not removed from the tab order, and carries its reason on hover", () => {
    render(<QuickConfigSelect nodeId="n1" control={control} value="cut" data={{}} />)
    const item = screen.getByTestId("item-__crossfade__")
    expect(item).toHaveAttribute("aria-disabled", "true")
    expect(item.dataset.hardDisabled).toBeUndefined()
    expect(item).toHaveAttribute("title", REASON)
  })

  it("shows the reason as visible text under the label", () => {
    render(<QuickConfigSelect nodeId="n1" control={control} value="cut" data={{}} />)
    expect(screen.getByTestId("item-__crossfade__").textContent).toContain(REASON)
    expect(screen.getByTestId("item-cut").textContent).not.toContain(REASON)
  })

  it("never writes when chosen", () => {
    render(<QuickConfigSelect nodeId="n1" control={control} value="cut" data={{}} />)
    fireEvent.click(screen.getByTestId("item-__crossfade__"))
    expect(updateNodeData).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("item-cut"))
    expect(updateNodeData).toHaveBeenCalledWith("n1", { switchType: "cut" })
  })

  it("does not snap a stored value that is only greyed", () => {
    const stored: NodeQuickConfigControl = { ...control, options: [{ value: "cut", label: "Cut" }, { value: "xfade:wipe-left", label: "Wipe Left", disabled: true, reason: REASON }] }
    render(<QuickConfigSelect nodeId="n1" control={stored} value="xfade:wipe-left" data={{}} />)
    expect(updateNodeData).not.toHaveBeenCalled()
  })
})
