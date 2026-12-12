/**
 * Admin → Alerts: where the deployment hides its provider details no alert is
 * set on, or listed for, what generations cost the platform, and the page is
 * not called a page of cost alerts. Elsewhere it is as it was.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const created = vi.fn().mockResolvedValue({})
const ALERT = { threshold: 100, user_id: null, is_enabled: true, created_at: "2026-11-01T00:00:00Z" }
const h = vi.hoisted(() => ({ alerts: [] as object[], hidden: false }))

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({
  useAdminAlerts: () => ({ data: { data: h.alerts }, isLoading: false, error: null }),
  useCreateAlertMutation: () => ({ mutateAsync: created }),
  useUpdateAlertMutation: () => ({ mutateAsync: vi.fn() }),
  useDeleteAlertMutation: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => h.hidden }))

const AdminAlertsPage = (await import("../page")).default

beforeEach(() => {
  created.mockClear()
  h.hidden = false
  h.alerts = [
    { ...ALERT, id: "a1", alert_type: "cost_overrun", threshold: 250 },
    { ...ALERT, id: "a2", alert_type: "credit_low", threshold: 40 },
  ]
})

const openNew = () => fireEvent.click(screen.getByRole("button", { name: /New Alert/ }))

describe("Admin → Alerts where the deployment hides its provider details", () => {
  it("lists no alert on what generations cost, and is not a page of cost alerts", () => {
    h.hidden = true
    render(<AdminAlertsPage />)
    expect(screen.getByRole("heading", { name: "Alerts", level: 1 })).toBeInTheDocument()
    expect(screen.queryByText(/Cost/)).toBeNull()
    expect(screen.queryByText(/\$250/)).toBeNull()
    expect(screen.getByText("Low Credits")).toBeInTheDocument()
    expect(screen.getByText("Threshold: 40 credits")).toBeInTheDocument()
  })

  it("says nothing of cost overruns where only such alerts were set", () => {
    h.hidden = true
    h.alerts = [{ ...ALERT, id: "a1", alert_type: "cost_overrun" }]
    render(<AdminAlertsPage />)
    expect(screen.getByText("No alerts configured yet.")).toBeInTheDocument()
    expect(screen.getByText("Create alerts to monitor low credits and usage spikes.")).toBeInTheDocument()
  })

  it("creates a low-credits alert first, and offers none on cost", async () => {
    h.hidden = true
    render(<AdminAlertsPage />)
    openNew()
    const dialog = screen.getByRole("dialog", { name: "New Alert" })
    expect(within(dialog).getByRole("combobox")).toHaveTextContent("Low Credits")
    expect(within(dialog).getByText("Threshold (credits)")).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Alert" }))
    await waitFor(() => expect(created).toHaveBeenCalledWith({ alertType: "credit_low", threshold: 100, isEnabled: true }))
  })

  it("off: the cost alerts are listed and a cost overrun is the first offered", async () => {
    render(<AdminAlertsPage />)
    expect(screen.getByRole("heading", { name: "Cost Alerts", level: 1 })).toBeInTheDocument()
    expect(screen.getByText("Cost Overrun")).toBeInTheDocument()
    expect(screen.getByText("Threshold: $250")).toBeInTheDocument()
    openNew()
    const dialog = screen.getByRole("dialog", { name: "Create Cost Alert" })
    expect(within(dialog).getByRole("combobox")).toHaveTextContent("Cost Overrun")
    expect(within(dialog).getByText("Threshold (USD)")).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Alert" }))
    await waitFor(() => expect(created).toHaveBeenCalledWith({ alertType: "cost_overrun", threshold: 100, isEnabled: true }))
  })
})
