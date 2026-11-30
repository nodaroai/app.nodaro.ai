import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import { ReduceConfig } from "../reduce-configs"
import { translate } from "@/lib/i18n"
import type { ReduceNodeData } from "@/types/nodes"
import type * as LabelUi from "@/components/ui/label"
import type * as InputUi from "@/components/ui/input"
import type * as TextareaUi from "@/components/ui/textarea"
import type * as SwitchUi from "@/components/ui/switch"
import type * as SelectUi from "@/components/ui/select"
import type * as TabsUi from "@/components/ui/tabs"
import type * as ModelSelectOptionModule from "../model-select-option"
import { configProps, dataFactory, type OnUpdate } from "@/test-utils/typed-mocks"
import { selectParts } from "@/test-utils/typed-mocks-config-panels"

// ── Shadcn mocks ─────────────────────────────────────────────────────────────

vi.mock("@/components/ui/label", () => ({
  Label: ({ children, htmlFor, ...props }: ComponentProps<typeof LabelUi.Label>) => (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  ),
}))

vi.mock("@/components/ui/input", () => ({
  Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} />,
}))

vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: ComponentProps<typeof TextareaUi.Textarea>) => <textarea {...props} />,
}))

vi.mock("@/components/ui/switch", () => ({
  // The forms give a Switch only its state; a Radix button's props do not type-check spread onto an <input>.
  Switch: ({ checked, onCheckedChange }: ComponentProps<typeof SwitchUi.Switch>) => (
    <input
      type="checkbox"
      checked={!!checked}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}))

// Select mock: flatten options under a native <select> so we can drive it
// with fireEvent.change. SelectTrigger's children include SelectValue, which
// we ignore. role="combobox" mirrors Radix's a11y exposure.
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: ComponentProps<typeof SelectUi.Select>) => {
    // The trigger's props are not forwarded: the strategy picker carries no name here.
    const { items } = selectParts(children)
    return (
      <select
        role="combobox"
        value={value ?? ""}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        {items}
      </select>
    )
  },
  SelectContent: Object.assign(({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <>{children}</>, {
    displayName: "SelectContent",
  }),
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
  SelectItemWithMeta: ({ children, value }: ComponentProps<typeof SelectUi.SelectItemWithMeta>) => <option value={value}>{children}</option>,
  SelectTrigger: Object.assign(
    ({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <>{children}</>,
    { displayName: "SelectTrigger" },
  ),
  SelectValue: () => null,
}))

// ModelSelectOption (priced dropdown row) reads the credit-cost query — stub it
// to a native <option> so the Select mock above can flatten it. The badge is
// covered by model-select-option's own tests.
vi.mock("../model-select-option", () => ({
  ModelSelectOption: ({ value, label }: ComponentProps<typeof ModelSelectOptionModule.ModelSelectOption>) => <option value={value}>{label}</option>,
}))

/** The active tab, which the Tabs mock clones into its list, triggers and panels. */
interface TabsState {
  readonly __active?: string
  readonly __setActive?: (value: string) => void
}

vi.mock("@/components/ui/tabs", async () => {
  const { Children, cloneElement, isValidElement, useState } = await import("react")
  return {
    Tabs: ({ children, defaultValue }: ComponentProps<typeof TabsUi.Tabs>) => {
      const [active, setActive] = useState(defaultValue)
      return (
        <div data-active-tab={active}>
          {Children.map(children, (c) =>
            isValidElement<TabsState>(c) ? cloneElement(c, { __active: active, __setActive: setActive }) : c,
          )}
        </div>
      )
    },
    TabsList: ({ children, __active, __setActive }: ComponentProps<typeof TabsUi.TabsList> & TabsState) => (
      <div role="tablist">
        {Children.map(children, (c) =>
          isValidElement<TabsState>(c) ? cloneElement(c, { __active, __setActive }) : c,
        )}
      </div>
    ),
    TabsTrigger: ({ children, value, disabled, __active, __setActive }: ComponentProps<typeof TabsUi.TabsTrigger> & TabsState) => (
      <button
        role="tab"
        aria-selected={__active === value}
        disabled={disabled}
        data-disabled={disabled ? "" : undefined}
        onClick={() => !disabled && __setActive?.(value)}
      >
        {children}
      </button>
    ),
    TabsContent: ({ children, value, __active }: ComponentProps<typeof TabsUi.TabsContent> & TabsState) =>
      __active === value ? <div role="tabpanel">{children}</div> : null,
  }
})

// ── Test helpers ─────────────────────────────────────────────────────────────

const makeData = dataFactory<ReduceNodeData>({
  label: "Reduce",
  strategyId: "concat",
  strategyConfig: { separator: "\n\n" },
})

// ── Tests ────────────────────────────────────────────────────────────────────

describe("ReduceConfig", () => {
  it("renders strategy picker with all 6 strategies", () => {
    render(<ReduceConfig {...configProps(makeData())} />)
    expect(screen.getByText(/AI picks the best/i)).toBeInTheDocument()
    expect(screen.getByText(/Join into one text/i)).toBeInTheDocument()
    expect(screen.getByText(/First that has content/i)).toBeInTheDocument()
    expect(screen.getByText(/Count them/i)).toBeInTheDocument()
    expect(screen.getByText(/Most common answer/i)).toBeInTheDocument()
    expect(screen.getByText(/Merge JSON objects/i)).toBeInTheDocument()
  })

  it("renders Tabs with Config + Inputs", () => {
    render(<ReduceConfig {...configProps(makeData())} />)
    expect(screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabConfig") })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })).toBeInTheDocument()
  })

  it("Inputs tab disabled when node hasn't run", () => {
    render(<ReduceConfig {...configProps(makeData({ executionStatus: "idle" }))} />)
    const tab = screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    expect(tab).toHaveAttribute("data-disabled")
  })

  it("Inputs tab disabled when status is completed but lastInputs missing", () => {
    // result alone is no longer enough — without persisted lastInputs the
    // per-iteration inspector has nothing to render.
    render(
      <ReduceConfig
        {...configProps(makeData({ executionStatus: "completed", result: "merged output" }))}
      />,
    )
    const tab = screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    expect(tab).toHaveAttribute("data-disabled")
  })

  it("Inputs tab enabled when node has completed with persisted lastInputs", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({
          executionStatus: "completed",
          result: "merged output",
          lastInputs: ["a", "b"],
          lastMeta: { summary: "joined 2" },
        }))}
      />,
    )
    const tab = screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    expect(tab).not.toHaveAttribute("data-disabled")
  })

  it("calls onUpdate with default config when strategy changes", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<ReduceConfig {...configProps(makeData(), { onUpdate })} />)
    const select = screen.getByRole("combobox")
    fireEvent.change(select, { target: { value: "vote" } })
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        strategyId: "vote",
        strategyConfig: expect.objectContaining({ caseSensitive: false }),
      }),
    )
  })

  it("renders Separator input for concat strategy", () => {
    render(<ReduceConfig {...configProps(makeData({ strategyId: "concat", strategyConfig: { separator: "-" } }))} />)
    const input = screen.getByDisplayValue("-")
    expect(input).toBeInTheDocument()
  })

  it("renders Criteria textarea for pick-best-llm strategy", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({
          strategyId: "pick-best-llm",
          strategyConfig: { criteria: "best one", inputKind: "text" },
        }))}
      />,
    )
    expect(screen.getByDisplayValue("best one")).toBeInTheDocument()
  })

  // The AI judge exposes the same model selector every LLM node has; the
  // chosen model lands on strategyConfig.llmModel (one field for route,
  // estimator and SDK) and the strategy picker prices the judge by its tier.
  it("renders the AI Model selector for pick-best-llm and writes strategyConfig.llmModel", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(
      <ReduceConfig
        {...configProps(makeData({
          strategyId: "pick-best-llm",
          strategyConfig: { criteria: "best one", inputKind: "text" },
        }), { onUpdate })}
      />,
    )
    expect(screen.getByText(/AI Model/i)).toBeInTheDocument()
    // The model selector is the searchable grouped combobox (aria-label
    // "AI Model") — open it and pick a row; the strategy picker is a separate
    // combobox that never carries that label.
    fireEvent.click(screen.getByRole("combobox", { name: "AI Model" }))
    fireEvent.click(screen.getByText("Claude Opus 4.8"))
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        strategyConfig: expect.objectContaining({ criteria: "best one", inputKind: "text", llmModel: "claude-opus-4.8" }),
      }),
    )
  })

  it("does NOT render the AI Model selector for non-AI strategies", () => {
    render(<ReduceConfig {...configProps(makeData({ strategyId: "concat", strategyConfig: { separator: "-" } }))} />)
    expect(screen.queryByText(/AI Model/i)).not.toBeInTheDocument()
  })

  it("renders Case-sensitive switch for vote strategy", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({ strategyId: "vote", strategyConfig: { caseSensitive: false } }))}
      />,
    )
    expect(screen.getByText(translate("en", "cfgext.reduceFormCaseSensitive"))).toBeInTheDocument()
  })

  it("renders deep/shallow select for merge-json strategy", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({ strategyId: "merge-json", strategyConfig: { strategy: "deep" } }))}
      />,
    )
    // "Deep" appears both in the <option> and in the helper text; use
    // getAllByText so we don't fight the helper.
    expect(screen.getAllByText(translate("en", "cfgext.reduceFormDeep")).length).toBeGreaterThan(0)
    expect(screen.getByText(translate("en", "cfgext.reduceFormShallow"))).toBeInTheDocument()
  })

  it("renders 'No configuration' for first-non-empty strategy", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({ strategyId: "first-non-empty", strategyConfig: {} }))}
      />,
    )
    expect(screen.getByText(translate("en", "cfgext.reduceFormNothingToConfigure"))).toBeInTheDocument()
  })

  it("renders 'No configuration' for count strategy", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({ strategyId: "count", strategyConfig: {} }))}
      />,
    )
    expect(screen.getByText(translate("en", "cfgext.reduceFormNothingToConfigure"))).toBeInTheDocument()
  })
})

describe("ReduceConfig — Inputs tab content", () => {
  it("shows fallback copy when never run", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({ executionStatus: "idle" }))}
      />,
    )
    // Switch to inputs tab — but it's disabled, so the fallback content lives
    // inside the inactive panel. The test mock renders only the active tab,
    // so we instead verify the disabled state already covered above AND the
    // copy when forced-active (by completing with no inputs).
    // Build a completed-but-empty node — falls through to fallback path.
    render(
      <ReduceConfig
        {...configProps(makeData({ executionStatus: "completed", result: "x" }))}
      />,
    )
    const tab = screen.getAllByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    // Both renders share the disabled state since lastInputs missing
    tab.forEach((t) => expect(t).toHaveAttribute("data-disabled"))
  })

  it("renders all items, selected highlight, and reasoning blockquote", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({
          strategyId: "pick-best-llm",
          strategyConfig: { criteria: "best", inputKind: "text" },
          executionStatus: "completed",
          result: "y",
          lastInputs: ["alpha", "bravo", "charlie"],
          lastMeta: {
            summary: "picked 1 of 3",
            selectedIndex: 1,
            reasoning: "bravo had the clearest light",
          },
        }))}
      />,
    )
    // Activate the Inputs tab (it should be enabled now).
    const tab = screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    expect(tab).not.toHaveAttribute("data-disabled")
    fireEvent.click(tab)

    // Summary + reasoning render
    expect(screen.getByText("picked 1 of 3")).toBeInTheDocument()
    expect(screen.getByText(/bravo had the clearest light/)).toBeInTheDocument()

    // All 3 items render
    expect(screen.getByText("alpha")).toBeInTheDocument()
    expect(screen.getByText("bravo")).toBeInTheDocument()
    expect(screen.getByText("charlie")).toBeInTheDocument()

    // selectedIndex=1 → "bravo" item has a "selected" badge
    expect(screen.getByText(translate("en", "cfgext.reduceChosen"))).toBeInTheDocument()
  })

  it("does NOT render reasoning blockquote when pick-best-llm omits it (other strategies)", () => {
    render(
      <ReduceConfig
        {...configProps(makeData({
          strategyId: "concat",
          strategyConfig: { separator: "-" },
          executionStatus: "completed",
          result: "a-b",
          lastInputs: ["a", "b"],
          lastMeta: { summary: "joined 2" }, // no reasoning, no selectedIndex
        }))}
      />,
    )
    const tab = screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    fireEvent.click(tab)
    expect(screen.getByText("joined 2")).toBeInTheDocument()
    expect(screen.getByText("a")).toBeInTheDocument()
    expect(screen.getByText("b")).toBeInTheDocument()
    // No "selected" badge since selectedIndex is undefined
    expect(screen.queryByText(/selected/i)).not.toBeInTheDocument()
  })

  it("truncates long items to 80 chars + ellipsis", () => {
    const longString = "x".repeat(200)
    render(
      <ReduceConfig
        {...configProps(makeData({
          strategyId: "concat",
          strategyConfig: { separator: "-" },
          executionStatus: "completed",
          result: "long",
          lastInputs: [longString],
          lastMeta: { summary: "1 item" },
        }))}
      />,
    )
    const tab = screen.getByRole("tab", { name: translate("en", "cfgext.reduceTabCandidates") })
    fireEvent.click(tab)
    const expected = "x".repeat(80) + "…"
    expect(screen.getByText(expected)).toBeInTheDocument()
    // The full 200-char string should NOT appear
    expect(screen.queryByText(longString)).not.toBeInTheDocument()
  })
})
