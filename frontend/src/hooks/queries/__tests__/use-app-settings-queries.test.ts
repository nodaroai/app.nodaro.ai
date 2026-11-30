// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const mockUseQuery = vi.fn()
const mockUseMutation = vi.fn()
const mockUseQueryClient = vi.fn()
const mockIsCommunity = vi.fn()
const mockGetAuthHeaders = vi.fn()
const mockFetch = vi.fn()
const mockInvalidateQueries = vi.fn()

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
  useMutation: (opts: unknown) => mockUseMutation(opts),
  useQueryClient: () => mockUseQueryClient(),
}))

vi.mock("@/lib/edition", () => ({
  isCommunity: () => mockIsCommunity(),
}))

vi.mock("@/lib/api", () => ({
  getAuthHeaders: () => mockGetAuthHeaders(),
}))

vi.mock("@/lib/query-keys", () => ({
  queryKeys: {
    appSettings: { all: ["app-settings"] },
    admin: { settings: () => ["admin", "settings"] },
  },
}))

import { useAppSettings, useUpdateSettingMutation } from "../use-app-settings-queries"
import type { AppSettings } from "../use-app-settings-queries"

const DEFAULT_SETTINGS: AppSettings = {
  ai_provider: "kie",
  cost_markup_percent: 0,
  carousel_video_autoplay: true,
  apps_page_video_autoplay: true,
    copilot_enabled: true,
    content_rights_required: false,
    copilot_default_tier: "",
    copilot_tier_caps: {},
  featured_app_ids: [],
  featured_apps_limit: 20,
  apps_auto_scroll_seconds: 4,
}

describe("useAppSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsCommunity.mockReturnValue(false)
    mockGetAuthHeaders.mockResolvedValue({ Authorization: "Bearer tok" })
    globalThis.fetch = mockFetch as unknown as typeof fetch
  })

  it("passes correct query key", () => {
    mockUseQuery.mockReturnValue({ data: DEFAULT_SETTINGS })
    useAppSettings()
    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["app-settings"],
      })
    )
  })

  it("has 5 minute stale time", () => {
    mockUseQuery.mockReturnValue({ data: DEFAULT_SETTINGS })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.staleTime).toBe(5 * 60_000)
  })

  it("has placeholder data with defaults", () => {
    mockUseQuery.mockReturnValue({ data: DEFAULT_SETTINGS })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.placeholderData).toEqual(DEFAULT_SETTINGS)
  })

  it("queryFn returns defaults for community edition", async () => {
    mockIsCommunity.mockReturnValue(true)
    mockUseQuery.mockReturnValue({ data: DEFAULT_SETTINGS })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    const result = await opts.queryFn()
    expect(result).toEqual(DEFAULT_SETTINGS)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("queryFn fetches from API for non-community", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        settings: { ai_provider: "kie", cost_markup_percent: 30 },
      }),
    })
    mockUseQuery.mockReturnValue({ data: null })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    const result = await opts.queryFn()
    expect(result).toEqual({
      ai_provider: "kie",
      cost_markup_percent: 30,
      carousel_video_autoplay: true,
      apps_page_video_autoplay: true,
    copilot_enabled: true,
    content_rights_required: false,
    copilot_default_tier: "",
    copilot_tier_caps: {},
      featured_app_ids: [],
      featured_apps_limit: 20,
      apps_auto_scroll_seconds: 4,
      consent_enabled: false,
      consent_cadence_hours: 24,
      consent_max_asks: 5,
      consent_withdrawn_cadence_hours: 720,
      consent_login_definition: "session",
      consent_text: "",
      consent_version: 1,
      welcome_offer_enabled: false,
      welcome_offer_split_enabled: false,
      signup_grant_domain_others_max: 0,
      signup_grant_public_email_domains: [],
      notify_digest_enabled: true,
      notify_digest_hour: 8,
      notify_milestones_enabled: true,
      notify_every_signup_enabled: false,
      notify_welcome_offer_enabled: false,
      notify_credits_digest_enabled: true,
      notify_credit_purchases_enabled: true,
      notify_auto_recharge_enabled: true,
      notify_weekly_summary_enabled: true,
      notify_weekly_summary_language: "he",
      notify_slack_webhook_url: "",
      admin_messages_daily_limit: 50,
    })
  })

  it("reads copilot_enabled=false off the wire — the kill switch must not default to on", async () => {
    // The GET-mapping seam. If this line is missing, the admin toggle shows
    // ON while the copilot is OFF (or the reverse), and the operator flips a
    // switch that does nothing — the setting-built-three-times trap.
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ settings: { copilot_enabled: false } }),
    })
    mockUseQuery.mockReturnValue({ data: null })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    const result = await opts.queryFn()
    expect(result.copilot_enabled).toBe(false)
  })

  it("defaults copilot_enabled to ON when the row is absent", async () => {
    // An install that never wrote the row is enabled, matching the seed and
    // the backend default — the switch shows on, not off.
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ settings: {} }) })
    mockUseQuery.mockReturnValue({ data: null })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    const result = await opts.queryFn()
    expect(result.copilot_enabled).toBe(true)
  })
  it("queryFn returns defaults on fetch failure", async () => {
    mockFetch.mockResolvedValue({ ok: false })
    mockUseQuery.mockReturnValue({ data: null })
    useAppSettings()
    const opts = mockUseQuery.mock.calls[0][0]
    const result = await opts.queryFn()
    expect(result).toEqual(DEFAULT_SETTINGS)
  })
})

describe("useUpdateSettingMutation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAuthHeaders.mockResolvedValue({ Authorization: "Bearer tok" })
    mockUseQueryClient.mockReturnValue({ invalidateQueries: mockInvalidateQueries })
    globalThis.fetch = mockFetch as unknown as typeof fetch
  })

  it("calls useMutation", () => {
    mockUseMutation.mockReturnValue({ mutate: vi.fn() })
    useUpdateSettingMutation()
    expect(mockUseMutation).toHaveBeenCalledTimes(1)
  })

  it("mutationFn sends PUT request", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) })
    let captured: any
    mockUseMutation.mockImplementation((opts: any) => {
      captured = opts
      return { mutate: vi.fn() }
    })
    useUpdateSettingMutation()

    await captured.mutationFn({ key: "ai_provider", value: "kie" })
    expect(mockFetch).toHaveBeenCalledWith(
      "/v1/admin/settings/ai_provider",
      expect.objectContaining({ method: "PUT" })
    )
  })

  it("mutationFn throws on failure", async () => {
    mockFetch.mockResolvedValue({ ok: false })
    let captured: any
    mockUseMutation.mockImplementation((opts: any) => {
      captured = opts
      return { mutate: vi.fn() }
    })
    useUpdateSettingMutation()

    await expect(captured.mutationFn({ key: "x", value: "y" })).rejects.toThrow(
      "Failed to update setting"
    )
  })

  it("onSuccess invalidates appSettings and admin.settings queries", async () => {
    let captured: any
    mockUseMutation.mockImplementation((opts: any) => {
      captured = opts
      return { mutate: vi.fn() }
    })
    useUpdateSettingMutation()

    captured.onSuccess()
    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ["app-settings"] })
    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ["admin", "settings"] })
  })
})
