/**
 * Admin → Settings where the deployment hides its provider details: the
 * provider, markup, margin and cost-shortfall settings are neither shown nor
 * saved (the server serves none of them there and refuses a write of one), and
 * no text tells what runs cost or which provider serves them. Elsewhere all of
 * it is as it was.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const mutateAsync = vi.fn().mockResolvedValue({})
const settings = {
  ai_provider: "replicate" as const,
  cost_markup_percent: 20,
  service_margin_percent: {} as Record<string, number>,
  cost_shortfall_auto_pause_enabled: true,
  carousel_video_autoplay: true,
  apps_page_video_autoplay: true,
  copilot_enabled: true,
  copilot_default_tier: "",
  copilot_tier_caps: {},
  featured_app_ids: [] as string[],
  featured_apps_limit: 20,
  apps_auto_scroll_seconds: 4,
}
const edition = vi.hoisted(() => ({ cloud: true }))
const surface = vi.hoisted(() => ({ providerDetailsHidden: false }))

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({ useAdminSettings: () => ({ data: settings, isLoading: false, error: null }) }))
vi.mock("@/hooks/queries/use-app-settings-queries", () => ({ useUpdateSettingMutation: () => ({ mutateAsync }) }))
// Every feature on, so the markup card is there wherever the details are not hidden.
vi.mock("@/lib/edition", () => ({ isCloud: () => edition.cloud, isFeatureEnabled: () => true }))
vi.mock("../import-sources-card", () => ({ ImportSourcesCard: () => null }))
vi.mock("../import-share-card", () => ({ ImportShareCard: () => null }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => surface.providerDetailsHidden }))

const AdminSettingsPage = (await import("../page")).default

const save = () => screen.getByRole("button", { name: /Save Changes/i })
const savedKeys = () => mutateAsync.mock.calls.map(([update]) => (update as { key: string }).key)

beforeEach(() => {
  mutateAsync.mockClear()
  edition.cloud = true
  surface.providerDetailsHidden = false
})

describe("Admin → Settings where the deployment hides its provider details", () => {
  it("shows no markup, margin or cost-shortfall setting, and no text of what runs cost", () => {
    surface.providerDetailsHidden = true
    render(<AdminSettingsPage />)
    expect(screen.queryByRole("heading", { name: "Cost Markup" })).toBeNull()
    expect(screen.queryByLabelText("Markup Percentage")).toBeNull()
    expect(screen.queryByRole("button", { name: /Add service margin/i })).toBeNull()
    expect(screen.queryByRole("heading", { name: "Pricing safety" })).toBeNull()
    expect(screen.queryByLabelText("Switch off models that lose money")).toBeNull()
    expect(screen.getByText("Once a day, at the digest hour: yesterday's charged credits per user and the totals. Sends on zero-credit days too.")).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/cost us|KIE|balance movement/i)
    // What is not about providers stays.
    expect(screen.getByLabelText("Copilot enabled")).toBeInTheDocument()
    expect(screen.getByLabelText("Return the credits of interrupted text runs")).toBeInTheDocument()
  })

  it("never saves a markup typed before the deployment's answer came", async () => {
    const { rerender } = render(<AdminSettingsPage />)
    fireEvent.change(screen.getByLabelText("Markup Percentage"), { target: { value: "35" } })
    expect(save()).toBeEnabled()
    surface.providerDetailsHidden = true
    rerender(<AdminSettingsPage />)
    expect(screen.queryByLabelText("Markup Percentage")).toBeNull()
    // The edit is not a change there: nothing to save.
    expect(save()).toBeDisabled()
    fireEvent.click(screen.getByLabelText("Copilot enabled"))
    fireEvent.click(save())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ key: "copilot_enabled", value: false }))
    expect(savedKeys()).toEqual(["copilot_enabled"])
  })

  it("off: the markup and cost-shortfall settings are there, and a changed markup is saved", async () => {
    render(<AdminSettingsPage />)
    expect(screen.getByRole("heading", { name: "Cost Markup" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Pricing safety" })).toBeInTheDocument()
    expect(screen.getByText(/what those runs cost us in USD/)).toBeInTheDocument()
    // The two rules that decide about credits by themselves, one after the other.
    const cards = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)
    expect(cards[cards.indexOf("Pricing safety") + 1]).toBe("Interrupted text runs")
    fireEvent.change(screen.getByLabelText("Markup Percentage"), { target: { value: "35" } })
    fireEvent.click(save())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ key: "cost_markup_percent", value: 35 }))
    expect(savedKeys()).toEqual(["cost_markup_percent"])
  })

  it("says on another edition where the settings are set, without the choice of a provider", () => {
    edition.cloud = false
    surface.providerDetailsHidden = true
    const { unmount } = render(<AdminSettingsPage />)
    expect(screen.getByText("The settings of this deployment are set on its server.")).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/provider|API token/i)
    unmount()
    surface.providerDetailsHidden = false
    render(<AdminSettingsPage />)
    expect(screen.getByText(/Provider selection is not available in the self-hosted edition/)).toBeInTheDocument()
  })
})
