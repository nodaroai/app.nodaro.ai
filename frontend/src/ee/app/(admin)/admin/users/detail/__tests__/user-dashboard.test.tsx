/**
 * The per-user admin dashboard: every section renders from its hook, the tabs
 * switch (and "All" stacks everything), Cloud shows the money and the other
 * editions do not, a database without the journey tables says so instead of
 * failing, and the next best action does what its kind asks.
 *
 * The data hooks are stubbed: their wire shapes and rules are the backend's
 * tests. The shared pieces (credit cards, storage, transactions) render for
 * real; the access panel, the message log and the journey panel have their
 * own tests and are stubbed here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import type { OverviewResponse, ProfitResponse, PurchasesResponse, VisitsResponse } from "../types"

const USER_ID = "00000000-0000-4000-8000-0000000000a1"

const h = vi.hoisted(() => ({
  credits: true,
  user: null as AdminUser | null,
  overview: undefined as OverviewResponse | undefined,
  visits: undefined as VisitsResponse | undefined,
  profit: undefined as ProfitResponse | undefined,
  purchases: undefined as PurchasesResponse | undefined,
  profitCalls: [] as string[],
  composer: null as string | null,
  role: "admin",
  payer: false,
}))

vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => h.credits,
}))
vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({
  useAdminUser: () => ({ data: h.user, isLoading: false, error: null, refetch: () => undefined }),
  useAdminChangeRoleMutation: () => ({ mutateAsync: async () => undefined }),
  useAdminUserTransactions: () => ({ data: [], isLoading: false }),
  useAdminUserSubscription: () => ({ data: undefined }),
  useAdminAdjustCreditsMutation: () => ({ mutateAsync: async () => undefined }),
  useAdminChangeTierMutation: () => ({ mutateAsync: async () => undefined }),
  useAdminChangeStorageMutation: () => ({ mutateAsync: async () => undefined }),
}))
vi.mock("@/ee/hooks/queries/use-admin-access", () => ({
  useAdminBlocks: () => ({ data: { users: [], quiet: [] } }),
}))
vi.mock("../api", () => ({
  useUserOverview: () => ({ data: h.overview, isLoading: false, error: null }),
  useUserVisits: () => ({ data: h.visits, isLoading: false, error: null }),
  useUserProfit: (_id: string, period: string, enabled = true) => {
    if (enabled && h.credits) h.profitCalls.push(period)
    return { data: h.credits && enabled ? h.profit : undefined, isLoading: false, error: null }
  },
  useUserPurchases: (_id: string, enabled = true) => ({ data: h.credits && enabled ? h.purchases : undefined, isLoading: false, error: null }),
}))
vi.mock("@/ee/components/admin/journey/api", () => ({
  useUserJourney: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock("@/ee/components/admin/journey/source-api", () => ({
  useFirstTouches: () => ({
    data: { unavailable: false, users: { [USER_ID]: { first: { channel: "ai-assistant", source: "chatgpt", key: "ai-assistant:chatgpt" }, last: "direct" } } },
  }),
}))
vi.mock("@/ee/components/admin/users-linkage/use-users-linkage", () => ({
  useUsersLinkage: () => ({ data: undefined }),
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "00000000-0000-4000-8000-0000000000f0" }, role: h.role }) }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: h.payer }, isLoading: false }) }))
vi.mock("@/ee/components/admin/user-access/user-access-panel", () => ({
  UserAccessPanel: (props: { showFreeCredits: boolean; isSuperAdmin: boolean }) => (
    <div data-testid="access-panel" data-free-credits={String(props.showFreeCredits)} data-super-admin={String(props.isSuperAdmin)} />
  ),
}))
vi.mock("@/ee/components/admin/journey/journey-panel", () => ({
  JourneyPanel: () => <div data-testid="journey-panel" />,
  sameDeviceCount: () => 0,
}))
vi.mock("@/ee/components/admin/user-messages/user-messages-section", () => ({
  UserMessagesSection: ({ composer }: { composer?: { templateId: string | null } }) => {
    h.composer = composer?.templateId ?? null
    return <div data-testid="message-log">{composer?.templateId ? `composer:${composer.templateId}` : "composer closed"}</div>
  },
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import AdminUserDashboardPage from "../page"

const NONE = { image: 0, video: 0, audio: 0, other: 0 }

function makeUser(): AdminUser {
  return {
    id: USER_ID,
    email: "dana@example.com",
    full_name: "Dana Levi",
    subscription_tier: "basic",
    subscription_credits: 900,
    topup_credits: 100,
    daily_spent_credits: 40,
    storage_used_bytes: 1024 * 1024 * 1024,
    storage_limit_bytes: 10 * 1024 * 1024 * 1024,
    role: "user",
    created_at: "2026-10-01T10:00:00.000Z",
    free_grant_state: "granted",
  }
}

function makeOverview(kind: OverviewResponse["health"]["nextAction"]["kind"] = "win-back"): OverviewResponse {
  const no = { reached: false, at: null }
  return {
    consent: {
      status: "granted",
      grantedAt: "2026-10-02T10:00:00.000Z",
      declinedAt: null,
      withdrawnAt: null,
      stoppedAt: null,
      timesShown: 2,
      lastShownAt: "2026-10-02T10:00:00.000Z",
      consentVersion: 3,
      sourceApp: "studio",
      syncPending: true,
    },
    jobs: { allTime: { total: 42, failed: 5, lastAt: "2026-11-20T10:00:00.000Z" }, last30Days: { total: 10, failed: 1, lastAt: null }, adminJobsPath: "/admin/jobs?user=dana%40example.com" },
    milestones: {
      madeSomething: { reached: true, at: "2026-10-01T11:00:00.000Z" },
      firstVideo: no,
      sharedResult: no,
      cameBack: { reached: true, at: "2026-10-03T11:00:00.000Z" },
      usedFreeCredits: no,
      savedWorkflow: { ...no, fromTemplate: false },
      tenResultsInAWeek: no,
      invitedTeammate: no,
    },
    health: {
      score: 35,
      reasons: [{ rule: "recency", points: -25, text: "Last seen 20 days ago" }],
      nextAction: { kind, label: kind === "offer-credits" ? "Offer credits or a plan" : kind === "review-failures" ? "Look into the failed jobs" : "Send a win-back message" },
      weekAgo: { score: 60 },
      change: -25,
    },
  }
}

function makeProfit(): ProfitResponse {
  return {
    unavailable: false,
    period: "this-month",
    from: "2026-11-01T00:00:00.000Z",
    to: "2026-12-01T00:00:00.000Z",
    currency: "USD",
    revenue: 20,
    revenueUnverified: 5,
    refunds: 0,
    testPaymentsExcluded: 0,
    fees: null,
    feesNote: "Payment fees are not stored; Stripe holds them per payment.",
    netRevenue: 20,
    cost: { succeeded: 4, failed: 1, open: 0, total: 5 },
    freeCreditCost: 2,
    freeCreditCostBasis: "jobs-before-first-payment",
    profit: 15,
    profitExcludesFees: true,
    credits: { received: { plan: 1000, topUps: 0, freeGrant: 100, other: 0 }, used: 400 },
    byKind: [{ kind: "image", count: 12, credits: 300, cost: 3 }],
    trend: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((month) => ({ month, revenue: 10, refunds: 0, cost: 2 })),
    truncated: false,
  }
}

const PURCHASES: PurchasesResponse = {
  unavailable: false,
  purchases: [
    {
      id: "p1",
      at: "2026-11-02T10:00:00.000Z",
      kind: "plan",
      description: "Basic plan",
      amount: 20,
      currency: "usd",
      credits: 1000,
      status: "paid",
      liveness: "live",
      stripeId: "in_1",
      documentUrl: "https://invoice.example/in_1",
      pdfUrl: null,
      stripeUrl: "https://dashboard.stripe.com/invoices/in_1",
    },
  ],
  customer: { id: "cus_1", stripeUrl: "https://dashboard.stripe.com/customers/cus_1" },
  subscription: { id: "sub_1", tier: "basic", status: "active", boughtAt: "2026-10-02T10:00:00.000Z", renewsAt: "2026-12-02T10:00:00.000Z", stripeUrl: "https://dashboard.stripe.com/subscriptions/sub_1" },
  invoicesUnavailable: false,
  truncated: false,
}

const VISITS: VisitsResponse = {
  unavailable: false,
  from: null,
  visits: [
    {
      id: "v1",
      startedAt: "2026-11-20T09:00:00.000Z",
      endedAt: "2026-11-20T09:12:00.000Z",
      durationSeconds: 720,
      channel: "direct",
      source: null,
      site: "app.example.com",
      landingPath: "/editor",
      pageCount: 4,
      made: { ...NONE, image: 3 },
      creditsSpent: 60,
    },
  ],
  summary: { visits: 1, totalSeconds: 720, averageSeconds: 720, made: { ...NONE, image: 3 }, madeOutsideVisits: 0, creditsSpent: 60 },
  truncated: false,
}

function HashProbe() {
  return <span data-testid="hash">{useLocation().hash}</span>
}

function renderPage(hash = "") {
  return render(
    <MemoryRouter initialEntries={[`/admin/users/${USER_ID}${hash}`]}>
      <Routes>
        <Route
          path="/admin/users/:id"
          element={
            <>
              <AdminUserDashboardPage />
              <HashProbe />
            </>
          }
        />
        <Route path="/admin/jobs" element={<div>jobs page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

const section = (name: string) => screen.getByRole("region", { name })
const querySection = (name: string) => screen.queryByRole("region", { name })

beforeEach(() => {
  h.role = "admin"
  h.payer = false
  h.credits = true
  h.user = makeUser()
  h.overview = makeOverview()
  h.visits = VISITS
  h.profit = makeProfit()
  h.purchases = PURCHASES
  h.profitCalls = []
  h.composer = null
  Element.prototype.scrollIntoView = vi.fn()
})

describe("per-user dashboard", () => {
  it("renders the header, the actions and every section from the hooks", () => {
    renderPage()
    expect(screen.getByRole("heading", { level: 1, name: "Dana Levi" })).toBeInTheDocument()
    expect(screen.getByText("dana@example.com")).toBeInTheDocument()
    expect(screen.getByText("Active")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Marketing emails: allowed/ })).toBeInTheDocument()
    const actions = screen.getByRole("group", { name: "Actions" })
    expect(within(actions).getByRole("button", { name: "Message this user" })).toBeInTheDocument()
    expect(within(actions).getByRole("link", { name: /See all their jobs/ })).toHaveAttribute("href", "/admin/jobs?user=dana%40example.com")
    expect(within(actions).getByRole("link", { name: /Watch their recordings/ })).toHaveAttribute("href", expect.stringContaining("clarity.microsoft.com"))
    expect(within(actions).getByRole("link", { name: /Open in Stripe/ })).toHaveAttribute("href", "https://dashboard.stripe.com/customers/cus_1")

    const health = section("Health")
    expect(within(health).getByText("Health: at risk")).toBeInTheDocument()
    expect(within(health).getByText(/was 60 a week ago/)).toBeInTheDocument()
    expect(within(health).getByText("Last seen 20 days ago")).toBeInTheDocument()

    const aha = section("Did they get the 'aha'?")
    expect(within(aha).getByText("2 of 8 reached")).toBeInTheDocument()
    expect(within(aha).getAllByText("not yet")).toHaveLength(6)

    const messages = section("Messages to this user")
    expect(within(messages).getByTestId("consent-grid")).toHaveTextContent("Sync pending")
    expect(within(messages).getByText(/This answer is only about marketing/)).toBeInTheDocument()

    const profit = section("Profitability")
    expect(within(profit).getByText("The real cost, line by line")).toBeInTheDocument()
    expect(within(profit).getByText("not recorded")).toBeInTheDocument()
    expect(within(profit).getByText(/not proven to be a real \(live\) payment/)).toBeInTheDocument()

    const visits = section("When they were here")
    expect(within(visits).getByText("app.example.com/editor")).toBeInTheDocument()
    expect(within(visits).getAllByText("3 images").length).toBeGreaterThan(0)

    expect(screen.getByTestId("journey-panel")).toBeInTheDocument()
    expect(section("Credits & plan")).toBeInTheDocument()
    expect(within(section("Payments")).getByText("Basic plan")).toBeInTheDocument()
    expect(section("Storage")).toBeInTheDocument()
    expect(section("Transactions")).toBeInTheDocument()
    expect(within(section("Access & risk")).getByTestId("access-panel")).toBeInTheDocument()
  })

  it("says the free credits paid for everything when the account has not paid", () => {
    h.profit = { ...makeProfit(), revenue: 0, revenueUnverified: 0, netRevenue: 0, freeCreditCost: 5, freeCreditCostBasis: "not-paid-yet" }
    renderPage()
    const profit = section("Profitability")
    expect(within(profit).getByText("All of it: they have not paid yet")).toBeInTheDocument()
    expect(within(profit).queryByText(/An approximation/)).toBeNull()
  })

  it("says why a payment is not verified as live", () => {
    h.purchases = {
      ...PURCHASES,
      purchases: [
        { ...PURCHASES.purchases[0]!, id: "r1", kind: "refund", description: "Refund", amount: -5, liveness: "unverified", unverifiedWhy: "refund", stripeUrl: "https://dashboard.stripe.com/customers/cus_1" },
        { ...PURCHASES.purchases[0]!, id: "p2", liveness: "unverified", unverifiedWhy: "no-record" },
      ],
    }
    renderPage("#payments")
    const payments = section("Payments")
    expect(within(payments).getByText("not verified as live: a refund has no payment record")).toBeInTheDocument()
    expect(within(payments).getByText("not verified as live: no live payment was recorded")).toBeInTheDocument()
  })

  it("names no score of a week ago for an account that did not exist then", () => {
    const overview = makeOverview()
    h.overview = { ...overview, health: { ...overview.health, weekAgo: null, change: null } }
    renderPage()
    expect(section("Health")).toHaveTextContent("joined less than a week ago")
  })

  it("keeps the summary sections in sight, above the tabs, whichever tab is open", async () => {
    renderPage("#storage")
    const tabs = screen.getByRole("tablist", { name: "Account tools" })
    for (const name of ["Health", "Messages to this user", "Profitability", "When they were here"]) {
      expect(section(name).compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it("switches tabs and keeps the choice in the address", async () => {
    renderPage()
    await userEvent.click(screen.getByRole("tab", { name: "Payments" }))
    expect(screen.getByTestId("hash")).toHaveTextContent("#payments")
    expect(section("Payments")).toBeInTheDocument()
    expect(section("Health")).toBeInTheDocument()
    expect(querySection("Credits & plan")).toBeNull()

    await userEvent.click(screen.getByRole("tab", { name: "All" }))
    expect(section("Health")).toBeInTheDocument()
    expect(section("Payments")).toBeInTheDocument()
  })

  it("opens on the tab its address names", () => {
    renderPage("#storage")
    expect(screen.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true")
    expect(section("Storage")).toBeInTheDocument()
    expect(querySection("Payments")).toBeNull()
  })

  it("gives the Access panel free credits only where they exist, and says when the viewer is a super admin", () => {
    renderPage()
    expect(screen.getByTestId("access-panel")).toHaveAttribute("data-free-credits", "true")
    expect(screen.getByTestId("access-panel")).toHaveAttribute("data-super-admin", "false")
  })

  it("gives the Access panel no free credits where one account pays for everyone, or without credits", () => {
    h.payer = true
    const { unmount } = renderPage()
    expect(screen.getByTestId("access-panel")).toHaveAttribute("data-free-credits", "false")
    unmount()
    h.payer = false
    h.credits = false
    renderPage()
    expect(screen.getByTestId("access-panel")).toHaveAttribute("data-free-credits", "false")
  })

  it("tells the Access panel when the viewer is a super admin", () => {
    h.role = "super_admin"
    renderPage()
    expect(screen.getByTestId("access-panel")).toHaveAttribute("data-super-admin", "true")
  })

  it("hides every money part outside Cloud", () => {
    h.credits = false
    renderPage()
    expect(querySection("Profitability")).toBeNull()
    expect(querySection("Payments")).toBeNull()
    expect(screen.queryByRole("tab", { name: "Payments" })).toBeNull()
    expect(within(screen.getByRole("group", { name: "Actions" })).queryByRole("link", { name: /Open in Stripe/ })).toBeNull()
    expect(screen.queryByText("Paid")).toBeNull()
    expect(h.profitCalls).toHaveLength(0)
    expect(section("Health")).toBeInTheDocument()
  })

  it("says tracking is not on this database instead of failing", () => {
    h.visits = { ...VISITS, unavailable: true }
    h.profit = { ...makeProfit(), unavailable: true }
    renderPage()
    expect(within(section("When they were here")).getByText("Tracking is not on this database yet.")).toBeInTheDocument()
    expect(within(section("Profitability")).getByText("Tracking is not on this database yet.")).toBeInTheDocument()
  })

  it("opens the composer from a message-type next action", async () => {
    renderPage()
    expect(screen.getByTestId("message-log")).toHaveTextContent("composer closed")
    await userEvent.click(within(section("Health")).getByRole("button", { name: "Send a win-back message" }))
    expect(screen.getByTestId("message-log")).toHaveTextContent("composer:general_followup")
  })

  it("opens the composer on the template a starter names", async () => {
    renderPage()
    await userEvent.click(within(section("Messages to this user")).getByRole("button", { name: "We refunded credits" }))
    expect(h.composer).toBe("credits_refunded")
  })

  it("takes a credits action to the Credits & plan tab", async () => {
    h.overview = makeOverview("offer-credits")
    renderPage()
    await userEvent.click(within(section("Health")).getByRole("button", { name: "Offer credits or a plan" }))
    expect(screen.getByTestId("hash")).toHaveTextContent("#credits")
    expect(section("Credits & plan")).toBeInTheDocument()
    expect(querySection("Storage")).toBeNull()
  })

  it("links a failures action to their jobs", () => {
    h.overview = makeOverview("review-failures")
    renderPage()
    expect(within(section("Health")).getByRole("link", { name: "Look into the failed jobs" })).toHaveAttribute("href", "/admin/jobs?user=dana%40example.com")
  })

  it("says so when the id names nobody", () => {
    h.user = null
    renderPage()
    expect(screen.getByText("No user with that id, or not one you may see.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /All users/ })).toHaveAttribute("href", "/admin/users")
  })
})
