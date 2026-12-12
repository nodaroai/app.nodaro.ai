/**
 * The Cost tab's dollar view is an admin's look at what runs cost the platform:
 * a deployment that hides its provider details offers it to nobody.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"

vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({
    surface: { providerId: "nodaro-cloud", displayUnit: "credits", mountCostTab: true, canReport: true, canAccount: true, canQuote: false, contract: 2 },
    isLoading: false,
  }),
}))
vi.mock("@/hooks/queries/use-editor-queries", () => ({
  useWorkflowCostSummary: () => ({
    data: { total_credits: 40, total_cost_usd: 0.25, total_jobs: 2, unavailable: 0, breakdown: [] },
    isLoading: false, error: null, refetch: () => {},
  }),
}))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: (sel: (s: { nodes: unknown[] }) => unknown) => sel({ nodes: [] }),
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ isAdmin: true }) }))
vi.mock("@/lib/i18n", () => ({ useT: () => (k: string) => k }))

import { CostTab } from "../cost-tab"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

/** The admin's credits/dollars switch, labelled with the unit it shows now. */
const dollarSwitch = () => screen.queryByRole("button", { name: "credits.unitShort" })

describe("CostTab — the admin's dollar view", () => {
  it("is offered to an admin while the provider details are shown", () => {
    render(<CostTab />)
    expect(dollarSwitch()).toBeTruthy()
  })

  it("is offered to nobody where the deployment hides them", () => {
    standProviderDetailsHidden(true)
    render(<CostTab />)
    expect(dollarSwitch()).toBeNull()
    expect(screen.getByRole("button", { name: "common.refresh" })).toBeTruthy()
  })
})
