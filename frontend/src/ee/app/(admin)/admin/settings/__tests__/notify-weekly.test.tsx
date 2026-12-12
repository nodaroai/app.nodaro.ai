/**
 * The weekly summary's post in the team's channel, through the settings page:
 * shown as it is saved, and saved as it is changed.
 */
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
  notify_weekly_summary_enabled: true as boolean | undefined,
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

const post = () => screen.getByLabelText("Weekly summary")
const language = () => screen.getByLabelText("Weekly summary language")
const save = () => screen.getByRole("button", { name: /Save Changes/i })

beforeEach(() => {
  mutateAsync.mockClear()
  settings.notify_weekly_summary_enabled = true
  settings.notify_weekly_summary_language = "he"
})

describe("the weekly summary's post", () => {
  it("is shown as it is saved, and on and in Hebrew where nothing is", () => {
    settings.notify_weekly_summary_enabled = false
    settings.notify_weekly_summary_language = "en"
    const { unmount } = render(<AdminSettingsPage />)
    expect(post()).toHaveAttribute("aria-checked", "false")
    expect(language()).toHaveValue("en")
    unmount()
    settings.notify_weekly_summary_enabled = undefined
    settings.notify_weekly_summary_language = undefined
    render(<AdminSettingsPage />)
    expect(post()).toHaveAttribute("aria-checked", "true")
    expect(language()).toHaveValue("he")
  })

  it("is saved as it is changed, and only then", async () => {
    render(<AdminSettingsPage />)
    expect(save()).toBeDisabled()
    fireEvent.click(post())
    fireEvent.change(language(), { target: { value: "en" } })
    fireEvent.click(save())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ key: "notify_weekly_summary_enabled", value: false }))
    expect(mutateAsync).toHaveBeenCalledWith({ key: "notify_weekly_summary_language", value: "en" })
    expect(mutateAsync).toHaveBeenCalledTimes(2)
  })
})
