// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const mockUseQuery = vi.fn()
const mockUseMutation = vi.fn()
const mockUseQueryClient = vi.fn()
const mockInvalidateQueries = vi.fn()
const mockGetSubscription = vi.fn()
const mockGetTransactions = vi.fn()
const mockGetManageSubscriptionUrl = vi.fn()
const mockChangePlan = vi.fn()
const mockHasCredits = vi.fn()
const mockCreateClient = vi.fn()
const mockSelfServe = vi.fn()
const mockGetBillingPlans = vi.fn()
const mockGetPricingPage = vi.fn()

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
  useMutation: (opts: unknown) => mockUseMutation(opts),
  useQueryClient: () => mockUseQueryClient(),
}))

vi.mock("@/lib/api", () => ({
  getSubscription: (...args: unknown[]) => mockGetSubscription(...args),
  getTransactions: (...args: unknown[]) => mockGetTransactions(...args),
  getManageSubscriptionUrl: (...args: unknown[]) => mockGetManageSubscriptionUrl(...args),
  changePlan: (...args: unknown[]) => mockChangePlan(...args),
  // useStorageProfile reads the billing surface (useBillingSurface) for the deployment-payer flag.
  getBillingSurface: vi.fn(),
  getBillingPlans: (...args: unknown[]) => mockGetBillingPlans(...args),
  getPricingPage: (...args: unknown[]) => mockGetPricingPage(...args),
  BillingPlansError: class BillingPlansError extends Error {
    constructor(readonly status: number) {
      super(`GET /v1/billing/plans answered ${status}`)
    }
  },
  PricingPageUnreadableError: class PricingPageUnreadableError extends Error {
    constructor(readonly reason: "timeout" | "shape") {
      super(reason)
    }
  },
}))

vi.mock("@/lib/surface-selectors", () => ({
  surfaceBillingSelfServe: () => mockSelfServe(),
}))

const mockUserId = vi.fn((): string | undefined => undefined)
vi.mock("@/hooks/use-auth", () => ({
  useCachedUserId: () => mockUserId(),
}))

vi.mock("@/lib/edition", () => ({
  hasCredits: () => mockHasCredits(),
}))

vi.mock("@/lib/supabase", () => ({
  createClient: () => mockCreateClient(),
}))

vi.mock("@/lib/query-keys", () => ({
  queryKeys: {
    billing: {
      subscription: (id: string) => ["billing", "subscription", id],
      plans: (id: string) => ["billing", "plans", id],
      pricingPage: (id: string) => ["billing", "pricing-page", id],
      transactions: (id: string) => ["billing", "transactions", id],
      storage: (id: string) => ["billing", "storage", id],
    },
    credits: {
      balance: (id: string) => ["credits", "balance", id],
    },
    userSettings: {
      detail: (id: string) => ["user-settings", id],
    },
  },
}))

vi.mock("@/lib/pricing-data", () => ({
  TIER_STORAGE_BYTES: {
    free: 1073741824,
    basic: 10737418240,
    pro: 53687091200,
  },
}))

import { BillingPlansError, PricingPageUnreadableError } from "@/lib/api"
import {
  useBillingPlans,
  usePricingPageData,
  useSubscription,
  useTransactions,
  useStorageProfile,
  useManageSubscriptionMutation,
  useChangePlanMutation,
} from "../use-billing-queries"

describe("useSubscription", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasCredits.mockReturnValue(true)
    mockUseQuery.mockReturnValue({ data: null })
  })

  it("passes correct query key for a given userId", () => {
    useSubscription("user-123")
    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["billing", "subscription", "user-123"],
      })
    )
  })

  it("uses empty string in query key when userId is undefined", () => {
    useSubscription(undefined)
    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["billing", "subscription", ""],
      })
    )
  })

  it("is disabled when userId is undefined", () => {
    useSubscription(undefined)
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.enabled).toBe(false)
  })

  it("is disabled when hasCredits returns false", () => {
    mockHasCredits.mockReturnValue(false)
    useSubscription("user-123")
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.enabled).toBe(false)
  })

  it("has 60s stale time", () => {
    useSubscription("user-123")
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.staleTime).toBe(60_000)
  })
})

describe("useTransactions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasCredits.mockReturnValue(true)
    mockUseQuery.mockReturnValue({ data: null })
  })

  it("passes correct query key", () => {
    useTransactions("user-456")
    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["billing", "transactions", "user-456"],
      })
    )
  })

  it("is disabled when userId is undefined", () => {
    useTransactions(undefined)
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.enabled).toBe(false)
  })

  it("is disabled when hasCredits returns false", () => {
    mockHasCredits.mockReturnValue(false)
    useTransactions("user-456")
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.enabled).toBe(false)
  })

  it("has 60s stale time", () => {
    useTransactions("user-456")
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.staleTime).toBe(60_000)
  })
})

describe("useStorageProfile", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasCredits.mockReturnValue(true)
    mockUseQuery.mockReturnValue({ data: null })
  })

  it("passes correct query key", () => {
    useStorageProfile("user-789")
    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["billing", "storage", "user-789"],
      })
    )
  })

  it("is disabled when userId is undefined", () => {
    useStorageProfile(undefined)
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.enabled).toBe(false)
  })

  it("has 30s stale time", () => {
    useStorageProfile("user-789")
    const opts = mockUseQuery.mock.calls[0][0]
    expect(opts.staleTime).toBe(30_000)
  })

  // A deployment with a payer enforces no per-user ceiling (decided 2026-11-08).
  const answer = (deploymentPayer: boolean) => (opts: { queryKey: readonly unknown[] }) =>
    opts.queryKey[0] === "billing" && opts.queryKey[1] === "surface"
      ? { data: { contract: 2, providerId: "nodaro", displayUnit: "credits", canReport: true, canQuote: true, canAccount: true, mountCostTab: true, deploymentPayer } }
      : { data: { storageUsed: 5_000, storageLimit: 1073741824 } }

  it("on a deployment with a payer the limit is null: usage only, no ceiling", () => {
    mockUseQuery.mockImplementation(answer(true))
    expect(useStorageProfile("user-789").data).toEqual({ storageUsed: 5_000, storageLimit: null })
  })

  it("without a payer the limit is the tier's, as before", () => {
    mockUseQuery.mockImplementation(answer(false))
    expect(useStorageProfile("user-789").data).toEqual({ storageUsed: 5_000, storageLimit: 1073741824 })
  })
})

describe("useManageSubscriptionMutation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMutation.mockReturnValue({ mutate: vi.fn() })
  })

  it("passes mutationFn that calls getManageSubscriptionUrl", () => {
    useManageSubscriptionMutation()
    expect(mockUseMutation).toHaveBeenCalledTimes(1)
    const opts = mockUseMutation.mock.calls[0][0]
    expect(opts.mutationFn).toBeDefined()
  })

  it("mutationFn forwards userId to getManageSubscriptionUrl", async () => {
    mockGetManageSubscriptionUrl.mockResolvedValue({ url: "https://example.com" })
    useManageSubscriptionMutation()
    const opts = mockUseMutation.mock.calls[0][0]
    await opts.mutationFn("user-manage")
    expect(mockGetManageSubscriptionUrl).toHaveBeenCalledWith("user-manage")
  })
})

describe("useChangePlanMutation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseQueryClient.mockReturnValue({ invalidateQueries: mockInvalidateQueries })
    mockUseMutation.mockReturnValue({ mutate: vi.fn() })
  })

  it("passes mutationFn that calls changePlan", async () => {
    mockChangePlan.mockResolvedValue({ success: true })
    useChangePlanMutation()
    const opts = mockUseMutation.mock.calls[0][0]
    await opts.mutationFn({ userId: "u1", priceId: "price_abc" })
    expect(mockChangePlan).toHaveBeenCalledWith("u1", "price_abc")
  })

  it("onSuccess invalidates subscription query key", () => {
    useChangePlanMutation()
    const opts = mockUseMutation.mock.calls[0][0]
    opts.onSuccess(undefined, { userId: "u1" })
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["billing", "subscription", "u1"],
    })
  })

  it("onSuccess invalidates credits balance query key", () => {
    useChangePlanMutation()
    const opts = mockUseMutation.mock.calls[0][0]
    opts.onSuccess(undefined, { userId: "u1" })
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["credits", "balance", "u1"],
    })
  })

  it("onSuccess invalidates storage query key", () => {
    useChangePlanMutation()
    const opts = mockUseMutation.mock.calls[0][0]
    opts.onSuccess(undefined, { userId: "u1" })
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["billing", "storage", "u1"],
    })
  })

  it("onSuccess invalidates userSettings detail query key", () => {
    useChangePlanMutation()
    const opts = mockUseMutation.mock.calls[0][0]
    opts.onSuccess(undefined, { userId: "u1" })
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["user-settings", "u1"],
    })
  })
})

describe("useBillingPlans", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasCredits.mockReturnValue(true)
    mockSelfServe.mockReturnValue(true)
    mockUseQuery.mockReturnValue({ data: undefined })
  })

  it("asks only where the deployment sells: Cloud, with self-serve purchase", () => {
    useBillingPlans()
    expect(mockUseQuery.mock.calls[0][0].enabled).toBe(true)
    mockSelfServe.mockReturnValue(false)
    useBillingPlans()
    expect(mockUseQuery.mock.calls[1][0].enabled).toBe(false)
    mockHasCredits.mockReturnValue(false)
    mockSelfServe.mockReturnValue(true)
    useBillingPlans()
    expect(mockUseQuery.mock.calls[2][0].enabled).toBe(false)
  })

  it("a caller about to use it says so (a dialog while open, the pricing page for a signed-in visitor); never off Cloud", () => {
    mockSelfServe.mockReturnValue(false)
    useBillingPlans({ when: true })
    expect(mockUseQuery.mock.calls[0][0].enabled).toBe(true)
    mockSelfServe.mockReturnValue(true)
    useBillingPlans({ when: false })
    expect(mockUseQuery.mock.calls[1][0].enabled).toBe(false)
    mockHasCredits.mockReturnValue(false)
    useBillingPlans({ when: true })
    expect(mockUseQuery.mock.calls[2][0].enabled).toBe(false)
  })

  it("keys the answer by the signed-in person, so one person's list is never shown to the next on this browser", () => {
    mockUserId.mockReturnValue("user-a")
    useBillingPlans()
    expect(mockUseQuery.mock.calls[0][0].queryKey).toEqual(["billing", "plans", "user-a"])
    mockUserId.mockReturnValue(undefined)
    useBillingPlans()
    expect(mockUseQuery.mock.calls[1][0].queryKey).toEqual(["billing", "plans", ""])
  })

  it("never retries a refusal (4xx); retries a server or network failure once", () => {
    useBillingPlans()
    const { retry } = mockUseQuery.mock.calls[0][0] as { retry: (count: number, error: unknown) => boolean }
    expect(retry(0, new BillingPlansError(403))).toBe(false)
    expect(retry(0, new BillingPlansError(404))).toBe(false)
    expect(retry(0, new BillingPlansError(503))).toBe(true)
    expect(retry(1, new BillingPlansError(503))).toBe(false)
    expect(retry(0, new TypeError("Failed to fetch"))).toBe(true)
  })
})

describe("usePricingPageData", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasCredits.mockReturnValue(true)
    mockSelfServe.mockReturnValue(true)
    mockUseQuery.mockReturnValue({ data: undefined })
  })

  it("reads GET /v1/billing/pricing-page", async () => {
    mockGetPricingPage.mockResolvedValue({ contract: 1 })
    usePricingPageData()
    await expect(mockUseQuery.mock.calls[0][0].queryFn()).resolves.toEqual({ contract: 1 })
    expect(mockGetPricingPage).toHaveBeenCalledTimes(1)
  })

  it("is asked by the plans' rule: where the deployment sells, or when the caller says so; never off Cloud", () => {
    usePricingPageData()
    expect(mockUseQuery.mock.calls[0][0].enabled).toBe(true)
    mockSelfServe.mockReturnValue(false)
    usePricingPageData()
    expect(mockUseQuery.mock.calls[1][0].enabled).toBe(false)
    usePricingPageData({ when: true })
    expect(mockUseQuery.mock.calls[2][0].enabled).toBe(true)
    mockHasCredits.mockReturnValue(false)
    usePricingPageData({ when: true })
    expect(mockUseQuery.mock.calls[3][0].enabled).toBe(false)
  })

  it("is keyed by the signed-in person, as the plans are", () => {
    mockUserId.mockReturnValue("user-a")
    usePricingPageData()
    expect(mockUseQuery.mock.calls[0][0].queryKey).toEqual(["billing", "pricing-page", "user-a"])
    mockUserId.mockReturnValue(undefined)
    usePricingPageData()
    expect(mockUseQuery.mock.calls[1][0].queryKey).toEqual(["billing", "pricing-page", ""])
  })

  it("never retries a refusal (4xx); retries a server or network failure once", () => {
    usePricingPageData()
    const { retry } = mockUseQuery.mock.calls[0][0] as { retry: (count: number, error: unknown) => boolean }
    expect(retry(0, new BillingPlansError(403))).toBe(false)
    expect(retry(0, new BillingPlansError(503))).toBe(true)
    expect(retry(1, new BillingPlansError(503))).toBe(false)
  })

  it("never retries an answer that came too late or in another shape: the page shows the plans list's figures", () => {
    usePricingPageData()
    const { retry } = mockUseQuery.mock.calls[0][0] as { retry: (count: number, error: unknown) => boolean }
    expect(retry(0, new PricingPageUnreadableError("timeout"))).toBe(false)
    expect(retry(0, new PricingPageUnreadableError("shape"))).toBe(false)
  })
})
