/**
 * Three settings say which route a call takes (the vendor's own API, the
 * cheaper routes to it): Advanced mode's note, the Effort note and the Schedule
 * Trigger's "Cheap lanes only". A deployment that hides its provider details
 * does not say that routes exist; shown, each reads as before.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import type { ReactNode } from "react"

type StubProps = { children?: ReactNode; value?: string }

// The effort picker's Radix Select, as plain elements: the note beside it is under test.
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: StubProps) => <div>{children}</div>,
  SelectTrigger: ({ children }: StubProps) => <div>{children}</div>,
  SelectContent: ({ children }: StubProps) => <div>{children}</div>,
  SelectItem: ({ children, value }: StubProps) => <div data-testid={`item-${value}`}>{children}</div>,
  SelectValue: () => null,
}))

import { tx } from "@/lib/i18n"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"
import { AdvancedModeToggle } from "../advanced-mode-toggle"
import { ReasoningEffortSelect } from "../reasoning-effort-select"
import { ScheduleRetrySection } from "../schedule-retry-section"

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

const RETRY = { afterMinutes: 15, maxAttempts: 2, cheapLanesOnly: true } as const

describe("Advanced mode's note", () => {
  it("says where the switch sends the call while the provider details are shown", () => {
    render(<AdvancedModeToggle feature="llm-chat" modelId="gemini-3.6-flash" onChange={() => {}} />)
    expect(screen.getByText(tx("cfgshared.advancedModeHint"))).toBeInTheDocument()
  })

  it("is not shown where the deployment hides them; the switch stays", () => {
    standProviderDetailsHidden(true)
    render(<AdvancedModeToggle feature="llm-chat" modelId="gemini-3.6-flash" onChange={() => {}} />)
    expect(screen.queryByText(tx("cfgshared.advancedModeHint"))).toBeNull()
    expect(screen.getByRole("switch")).not.toBeDisabled()
  })

  it("a model that cannot run it still says why, hidden or not", () => {
    standProviderDetailsHidden(true)
    render(<AdvancedModeToggle feature="llm-chat" modelId="kimi-k3" onChange={() => {}} />)
    expect(screen.getByText(tx("cfgshared.advancedUnavailable"))).toBeInTheDocument()
  })
})

describe("the Effort note", () => {
  it("says an effort runs the call on the vendor's API while the provider details are shown", () => {
    render(<ReasoningEffortSelect feature="describe-to-picker" modelId="claude-opus-5" onChange={() => {}} />)
    expect(screen.getByText(/choosing an effort runs the call/)).toBeInTheDocument()
  })

  it("is not shown where the deployment hides them", () => {
    standProviderDetailsHidden(true)
    render(<ReasoningEffortSelect feature="describe-to-picker" modelId="claude-opus-5" onChange={() => {}} />)
    expect(screen.queryByText(/choosing an effort runs the call/)).toBeNull()
  })
})

describe("Schedule Trigger's Cheap lanes only", () => {
  it("is offered while the provider details are shown", () => {
    render(<ScheduleRetrySection retry={RETRY} onChange={() => {}} />)
    expect(screen.getByText(tx("sched.retryCheapLanes"))).toBeInTheDocument()
  })

  it("is not offered where the deployment hides them; the retry's other settings stay", () => {
    standProviderDetailsHidden(true)
    render(<ScheduleRetrySection retry={RETRY} onChange={() => {}} />)
    expect(screen.queryByText(tx("sched.retryCheapLanes"))).toBeNull()
    expect(screen.getByText(tx("sched.retryAfterMinutes"))).toBeInTheDocument()
  })
})
