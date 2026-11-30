import { describe, it, expect, vi } from "vitest"
import { render } from "@testing-library/react"
import type { ComponentProps } from "react"
import { SelectorConfig } from "../selector-config"
import type { SelectorNodeData } from "@/types/nodes"
import type { FullSelectorMode } from "@nodaro/shared/workflow"
import type * as LabelUi from "@/components/ui/label"
import type * as InputUi from "@/components/ui/input"
import type * as CheckboxUi from "@/components/ui/checkbox"
import type * as RadioGroupUi from "@/components/ui/radio-group"
import type * as SelectUi from "@/components/ui/select"
import { configProps } from "@/test-utils/typed-mocks"
import { selectParts } from "@/test-utils/typed-mocks-config-panels"

// ── Shadcn mocks ─────────────────────────────────────────────────────────────
// Mock UI primitives so snapshots are stable across shadcn / Radix internal
// markup changes. We expose just enough structure (data-* attrs, native form
// controls) for the snapshot to capture per-mode field composition.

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

vi.mock("@/components/ui/checkbox", () => ({
  // The panel gives a Checkbox only its id beside its state.
  Checkbox: ({ id, checked, onCheckedChange }: ComponentProps<typeof CheckboxUi.Checkbox>) => (
    <input
      type="checkbox"
      id={id}
      checked={!!checked}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}))

// React Context-based mock so we don't leak internal props through React.cloneElement
// into the DOM (which would surface as lowercased HTML attributes like __groupvalue).
vi.mock("@/components/ui/radio-group", async () => {
  const { createContext, useContext } = await import("react")
  const RadioCtx = createContext<{ value: string; onValueChange?: (value: string) => void }>({ value: "" })
  return {
    RadioGroup: ({ children, value, onValueChange, ...props }: ComponentProps<typeof RadioGroupUi.RadioGroup>) => (
      <RadioCtx.Provider value={{ value: value ?? "", onValueChange }}>
        <div role="radiogroup" data-value={value ?? ""} {...props}>
          {children}
        </div>
      </RadioCtx.Provider>
    ),
    // The panel gives a RadioGroupItem only its id beside its value.
    RadioGroupItem: ({ id, value }: ComponentProps<typeof RadioGroupUi.RadioGroupItem>) => {
      const ctx = useContext(RadioCtx)
      return (
        <input
          type="radio"
          id={id}
          value={value}
          checked={ctx.value === value}
          onChange={() => ctx.onValueChange?.(value)}
        />
      )
    },
  }
})

vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: ComponentProps<typeof SelectUi.Select>) => {
    const { items, trigger } = selectParts(children)
    return (
      <select
        id={trigger?.id}
        aria-label={trigger?.["aria-label"]}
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
  SelectTrigger: Object.assign(({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <>{children}</>, {
    displayName: "SelectTrigger",
  }),
  SelectValue: () => null,
}))

// ── Test helpers ─────────────────────────────────────────────────────────────

const MODES: FullSelectorMode[] = [
  "item",
  "range",
  "list",
  "random",
  "modulo",
  "predicate",
  "named-key",
]

function makeData(mode: FullSelectorMode): SelectorNodeData {
  return {
    label: "Selector",
    config: { mode },
  }
}

// ── Snapshot tests ───────────────────────────────────────────────────────────

describe("SelectorConfig — per-mode snapshots", () => {
  for (const mode of MODES) {
    it(`renders the ${mode} mode panel`, () => {
      const { container } = render(
        <SelectorConfig {...configProps(makeData(mode))} />,
      )
      expect(container.firstChild).toMatchSnapshot()
    })
  }
})
