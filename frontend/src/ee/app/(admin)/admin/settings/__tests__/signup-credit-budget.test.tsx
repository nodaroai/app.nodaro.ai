import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const mutateAsync = vi.fn().mockResolvedValue({})
const settings = {
  ai_provider: "kie" as const,
  cost_markup_percent: 0,
  carousel_video_autoplay: true,
  apps_page_video_autoplay: true,
  copilot_enabled: true,
  copilot_default_tier: "",
  copilot_tier_caps: {},
  featured_app_ids: [] as string[],
  featured_apps_limit: 20,
  apps_auto_scroll_seconds: 4,
  signup_grant_enabled: false,
  signup_grant_monthly_limit: 1000,
  signupCreditBudget: { monthStart: "2026-12-01", issued: 900, grant: 300 },
  notify_weekly_summary_language: "he" as string | undefined,
}

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({ useAdminSettings: () => ({ data: settings, isLoading: false, error: null }) }))
vi.mock("@/hooks/queries/use-app-settings-queries", () => ({ useUpdateSettingMutation: () => ({ mutateAsync }) }))
vi.mock("@/lib/edition", () => ({ isCloud: () => true, isFeatureEnabled: () => false }))
vi.mock("../import-sources-card", () => ({ ImportSourcesCard: () => null }))
vi.mock("../import-share-card", () => ({ ImportShareCard: () => null }))
// The deployment's answer is read through a query this page test has no client for.
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => false }))

const AdminSettingsPage = (await import("../page")).default

const toggle = () => screen.getByLabelText("Free credits for new accounts")
const limit = () => screen.getByLabelText("Monthly signup credit limit")
const save = () => screen.getByRole("button", { name: /Save Changes/i })

beforeEach(() => {
  mutateAsync.mockClear()
  settings.signup_grant_enabled = false
})

describe("signup credit budget", () => {
  it("checks for a full grant and saves a new cap before resuming", async () => {
    render(<AdminSettingsPage />)
    expect(save()).toBeDisabled()
    fireEvent.click(toggle())
    expect(screen.getByText(/Monthly limit reached/)).toBeInTheDocument()
    fireEvent.change(limit(), { target: { value: "1200" } })
    expect(screen.getByText(/Offer enabled/)).toBeInTheDocument()
    fireEvent.click(save())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
    expect(mutateAsync).toHaveBeenNthCalledWith(1, { key: "signup_grant_monthly_limit", value: 1200 })
    expect(mutateAsync).toHaveBeenNthCalledWith(2, { key: "signup_grant_enabled", value: true })
  })

  it("pauses before clearing the cap and rejects invalid limits", async () => {
    settings.signup_grant_enabled = true
    render(<AdminSettingsPage />)
    fireEvent.click(toggle())
    fireEvent.change(limit(), { target: { value: "-1" } })
    expect(save()).toBeDisabled()
    fireEvent.change(limit(), { target: { value: "" } })
    fireEvent.click(save())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
    expect(mutateAsync).toHaveBeenNthCalledWith(1, { key: "signup_grant_enabled", value: false })
    expect(mutateAsync).toHaveBeenNthCalledWith(2, { key: "signup_grant_monthly_limit", value: "unlimited" })
  })
})
