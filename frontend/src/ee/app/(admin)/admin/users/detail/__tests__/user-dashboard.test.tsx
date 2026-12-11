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
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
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
  /** What is shown is the answer of the period before. */
  otherPeriod: false,
  /** The overview is still read, or the last read of anything failed. */
  overviewLoading: false,
  failed: null as Error | null,
  composer: null as string | null,
  role: "admin",
  payer: false,
  providerDetailsHidden: false,
}))

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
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
  useUserOverview: () => ({ data: h.overviewLoading ? undefined : h.overview, isLoading: h.overviewLoading, error: h.failed }),
  useUserVisits: () => ({ data: h.visits, isLoading: false, error: h.failed, isPlaceholderData: h.otherPeriod }),
  useUserProfit: (_id: string, period: string, enabled = true) => {
    if (enabled && h.credits) h.profitCalls.push(period)
    return { data: h.credits && enabled ? h.profit : undefined, isLoading: false, error: h.failed, isPlaceholderData: h.otherPeriod }
  },
  useUserPurchases: (_id: string, enabled = true) => ({ data: h.credits && enabled ? h.purchases : undefined, isLoading: false, error: h.failed }),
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
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => h.providerDetailsHidden }))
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
vi.mock("sonner", () => ({ toast: toasts }))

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
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  __forgetLanguage("en")
  h.role = "admin"
  h.payer = false
  h.providerDetailsHidden = false
  h.credits = true
  h.user = makeUser()
  h.overview = makeOverview()
  h.visits = VISITS
  h.profit = makeProfit()
  h.purchases = PURCHASES
  h.profitCalls = []
  h.otherPeriod = false
  h.overviewLoading = false
  h.failed = null
  h.composer = null
  Element.prototype.scrollIntoView = vi.fn()
})

/** The overview as Cloud answers it: the customer numbers' own health, the step that goes with staying and the experiment. */
function withNumbers(over: Partial<OverviewResponse["health"]> = {}, rest: Partial<OverviewResponse> = {}): OverviewResponse {
  const base = makeOverview()
  return {
    ...base,
    health: {
      ...base.health,
      score: 64,
      stage: "active",
      risk: "medium",
      reasons: [
        { rule: "failures", points: -20, text: "The last 4 runs failed one after another.", textHe: "4 ההרצות האחרונות נכשלו זו אחר זו." },
        { rule: "recency", points: 15, text: "Active today.", textHe: "פעילות היום." },
      ],
      nextAction: { kind: "win-back", label: "Send a win-back message", labelHe: "לשלוח הודעת חזרה" },
      weekAgo: { score: 81 },
      change: -17,
      days: [{ day: "2026-10-04", score: 81 }, { day: "2026-11-28", score: 64 }],
      failedRuns: [{ id: "7f3a91c2-1111-4111-8111-111111111111", at: "2026-11-27T10:00:00Z", model: "model-a", kind: "Generate video", ran: { name: "generate-video", label: "Generate video" }, what: { en: "No result came in time", he: "לא הגיעה תוצאה בזמן" } }],
      ...over,
    },
    aha: { step: "first-video", words: { en: "Made a video", he: "סרטון ראשון" }, reached: true, proven: false },
    experiments: [],
    ...rest,
  }
}

describe("the customer numbers on the dashboard (Cloud)", () => {
  it("shows the risk of leaving, the last weeks, and the runs behind a reason by their ids", () => {
    h.overview = withNumbers()
    renderPage()
    const health = section("Health")
    expect(within(health).getByText("Health: needs attention")).toBeInTheDocument()
    expect(within(health).getByText(/Risk of leaving/)).toHaveTextContent("Risk of leaving: Medium")
    expect(within(health).getByRole("img", { name: "Score from 81 on 4 Oct 2026 to 64 on 28 Nov 2026" })).toBeInTheDocument()
    expect(within(health).getByRole("link", { name: "7f3a91c2" })).toHaveAttribute("href", "/admin/job/7f3a91c2-1111-4111-8111-111111111111")
    expect(within(health).getByRole("button", { name: /Copy run ID 7f3a91c2-1111/ })).toBeInTheDocument()
  })

  it("takes the band from the risk, not from the score", () => {
    h.overview = withNumbers({ score: 64, risk: "high" })
    renderPage()
    expect(within(section("Health")).getByText("Health: at risk")).toBeInTheDocument()
  })

  it("says when the account has left", () => {
    h.overview = withNumbers({ stage: "left", risk: null })
    renderPage()
    expect(within(section("Health")).getByText(/Left: nothing for 30 days/)).toBeInTheDocument()
  })

  it("reads in Hebrew, reasons and action alike", async () => {
    h.overview = withNumbers()
    renderPage()
    const health = section("Health")
    await userEvent.click(within(health).getByRole("button", { name: "עברית" }))
    expect(within(health).getByText("4 ההרצות האחרונות נכשלו זו אחר זו.")).toBeInTheDocument()
    expect(within(health).getByRole("button", { name: "לשלוח הודעת חזרה" })).toBeInTheDocument()
    expect(within(health).getByText(/היה 81 לפני שבוע/)).toBeInTheDocument()
    await userEvent.click(within(health).getByRole("button", { name: "English" }))
  })

  it("marks the step that goes with staying, and says it is only a candidate until it is proven", () => {
    h.overview = withNumbers()
    renderPage()
    const aha = section("Did they get the 'aha'?")
    expect(within(within(aha).getByTestId("milestone-firstVideo")).getByText("Best candidate so far")).toBeInTheDocument()
    expect(within(aha).getByText(/The step that goes with staying/).closest("p")).toHaveTextContent("Made a video. Reached.")
    expect(within(aha).queryByText(/side by side/)).toBeNull()
  })

  it.each([
    ["second-day", "Ran something on a second day"],
    ["ten-results", "Made ten results"],
    ["from-template", "Started from a template"],
    ["saved-workflow", "Saved a workflow"],
    ["long-visit", "Stayed half an hour in one day"],
  ])("marks no milestone with a step it does not say the same as: %s", (step, en) => {
    h.overview = withNumbers({}, { aha: { step, words: { en, he: "צעד" }, reached: false, proven: false } })
    renderPage()
    const aha = section("Did they get the 'aha'?")
    expect(within(aha).queryByText("Best candidate so far")).toBeNull()
    expect(within(aha).getByText(/The step that goes with staying/).closest("p")).toHaveTextContent(`${en}. Not reached yet.`)
  })

  it("calls it the aha moment once it is proven", () => {
    h.overview = withNumbers({}, { aha: { step: "first-video", words: { en: "Made a video", he: "סרטון ראשון" }, reached: false, proven: true } })
    renderPage()
    const aha = section("Did they get the 'aha'?")
    expect(within(within(aha).getByTestId("milestone-firstVideo")).getByText("The aha moment")).toBeInTheDocument()
    expect(within(aha).getByText(/Not reached yet/)).toBeInTheDocument()
  })

  const experiment = { experiment: "next-action-1", arm: "control" as const, enteredOn: "2026-11-12", action: "win-back", running: true }

  it("suggests no message in the comparison group of a running experiment", () => {
    h.overview = withNumbers({}, { experiments: [experiment] })
    renderPage()
    const health = section("Health")
    expect(within(health).getByText("In the comparison group")).toBeInTheDocument()
    expect(within(health).queryByRole("button", { name: "Send a win-back message" })).toBeNull()
  })

  it("never withholds what is owed to a customer, nor once the experiment is over", () => {
    h.overview = withNumbers({ nextAction: { kind: "save-cancel", label: "Ask why they are leaving" } }, { experiments: [experiment] })
    const first = renderPage()
    expect(within(section("Health")).getByRole("button", { name: "Ask why they are leaving" })).toBeInTheDocument()
    first.unmount()
    h.overview = withNumbers({}, { experiments: [{ ...experiment, running: false }] })
    renderPage()
    expect(within(section("Health")).getByRole("button", { name: "Send a win-back message" })).toBeInTheDocument()
  })

  it("offers to write a tip only to somebody who agreed to marketing emails", () => {
    const unasked = { ...makeOverview().consent, status: "never-asked" }
    h.overview = withNumbers({}, { consent: unasked })
    const first = renderPage()
    const health = section("Health")
    expect(within(health).queryByRole("button", { name: "Send a win-back message" })).toBeNull()
    expect(within(health).getByText("Send a win-back message")).toBeInTheDocument()
    expect(within(health).getByText("They did not agree to marketing emails, so this is not written to them.")).toBeInTheDocument()
    first.unmount()
    // What is owed to a customer is not marketing.
    h.overview = withNumbers({ nextAction: { kind: "save-cancel", label: "Ask why they are leaving" } }, { consent: unasked })
    renderPage()
    expect(within(section("Health")).getByRole("button", { name: "Ask why they are leaving" })).toBeInTheDocument()
  })

  it("says when the account is in the message group, and sends a failed payment to its tab", async () => {
    h.overview = withNumbers({ nextAction: { kind: "fix-payment", label: "Help them fix the payment" } }, { experiments: [{ ...experiment, arm: "message" }] })
    renderPage()
    const health = section("Health")
    expect(within(health).getByText("Experiment: message group")).toBeInTheDocument()
    await userEvent.click(within(health).getByRole("button", { name: "Help them fix the payment" }))
    expect(screen.getByTestId("hash")).toHaveTextContent("#payments")
  })

  it("exports their data, only where there are customer numbers, and says why when it cannot", async () => {
    const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined)
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }))
    const asked: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(String(url))
      return asked.length === 1 ? new Response("{}", { status: 200 }) : new Response(JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Too many requests" } }), { status: 429 })
    }))
    renderPage()
    await userEvent.click(screen.getByRole("button", { name: "Export their data" }))
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
    expect(asked[0]).toMatch(/\/v1\/admin\/analytics\/customers\/[^/]+\/export$/)
    await userEvent.click(screen.getByRole("button", { name: "Export their data" }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Too many requests"))
    expect(saved).toHaveBeenCalledTimes(1)
    saved.mockRestore()
    vi.unstubAllGlobals()
  })

  it("waits in one language, the numbers' own, from its first moment", () => {
    h.overviewLoading = true
    localStorage.setItem("nodaro-admin-numbers-language", "he")
    __forgetLanguage("he")
    renderPage()
    for (const name of ["בריאות", "האם היה רגע ה\"וואו\"?"]) {
      expect(section(name)).toHaveAttribute("dir", "rtl")
      expect(section(name)).toHaveAttribute("lang", "he")
      expect(section(name)).toHaveTextContent("טוען…")
    }
  })

  it("waits in English where there are no customer numbers", () => {
    h.overviewLoading = true
    h.credits = false
    localStorage.setItem("nodaro-admin-numbers-language", "he")
    __forgetLanguage("he")
    renderPage()
    for (const name of ["Health", "Did they get the 'aha'?"]) expect(section(name)).toHaveTextContent("Loading…")
  })

  it("is the dashboard's own without them: no export, no language, no chip", () => {
    h.credits = false
    renderPage()
    expect(screen.queryByRole("button", { name: "Export their data" })).toBeNull()
    const health = section("Health")
    expect(within(health).queryByRole("group", { name: "Language" })).toBeNull()
    expect(within(health).queryByText(/Risk of leaving/)).toBeNull()
    expect(within(health).getByText("Last seen 20 days ago")).toBeInTheDocument()
  })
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
    expect(within(profit).getByText("not known yet")).toBeInTheDocument()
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

  it("takes the payment fees off the profit once they are known, and says the provider has the same", () => {
    const profit = makeProfit()
    h.profit = { ...profit, fees: 1.5, feesNote: "As Stripe had them on 2026-11-28.", provider: { until: "2026-11-28T02:31:00Z", recorded: 20, provider: 20, matches: true } }
    renderPage()
    const profitability = section("Profitability")
    expect(profitability).toHaveTextContent("Matches the payment provider to the cent (28 Nov 2026)")
    expect(profitability).toHaveTextContent("after payment fees")
    expect(profitability).toHaveTextContent("As Stripe had them on 2026-11-28.")
    expect(profitability).not.toHaveTextContent("not known yet")
  })

  it("says what each side has when they differ, a minus before its amount in Hebrew too", () => {
    h.profit = { ...makeProfit(), provider: { until: "2026-11-28T02:31:00Z", recorded: 20, provider: 25, matches: false } }
    const { unmount } = renderPage()
    expect(section("Profitability")).toHaveTextContent("Does not match the payment provider: $25 there, $20 here (28 Nov 2026)")
    unmount()
    h.profit = { ...makeProfit(), provider: { until: "2026-11-28T02:31:00Z", recorded: -12, provider: 0, matches: false } }
    renderPage()
    expect(section("Profitability").textContent).toContain("$0 there, \u200E-$12 here")
  })

  it("shows nobody's money of another period: until this one's is read, none", () => {
    h.otherPeriod = true
    renderPage()
    for (const [name, number] of [["Profitability", "83% margin"], ["When they were here", "12 min"]] as const) {
      expect(section(name).querySelector('[aria-busy="true"]'), name).not.toBeNull()
      expect(section(name), name).toHaveTextContent("Loading…")
      for (const shown of within(section(name)).queryAllByText(new RegExp(number))) expect(shown, name).not.toBeVisible()
    }
    for (const label of within(section("Profitability")).getAllByText("They paid")) expect(label).not.toBeVisible()
  })

  it("says what is left of the money in words that fit a loss", () => {
    h.profit = { ...makeProfit(), revenue: 10, netRevenue: 10, profit: -5, cost: { succeeded: 14, failed: 1, open: 0, total: 15 } }
    renderPage()
    expect(section("Profitability").textContent).toContain("\u200E-50% margin")
    expect(within(section("Profitability")).getAllByText("-$5")[0]).toBeInTheDocument()
  })

  it("keeps what it has when only the next read of it failed, and says that it is from before", () => {
    h.failed = new Error("down")
    renderPage()
    for (const name of ["Health", "Did they get the 'aha'?", "When they were here", "Profitability"]) {
      expect(within(section(name)).getByRole("status"), name).toHaveTextContent("It could not be read again just now")
      expect(section(name), name).not.toHaveTextContent(/^down$/)
    }
    for (const label of within(section("Profitability")).getAllByText("They paid")) expect(label).toBeVisible()
  })

  it("says why where there is nothing to keep", () => {
    h.failed = new Error("down")
    h.profit = undefined
    renderPage()
    expect(section("Profitability")).toHaveTextContent("down")
    expect(within(section("Profitability")).queryByRole("status")).toBeNull()
  })

  it("names no score of a week ago where none was kept, and does not say why there is none", () => {
    const overview = makeOverview()
    h.overview = { ...overview, health: { ...overview.health, weekAgo: null, change: null } }
    renderPage()
    expect(section("Health")).toHaveTextContent("no score of a week ago to compare with")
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

/** The profit as a deployment that hides its provider details serves it: nothing of what the jobs cost. */
function profitWithoutCost(): ProfitResponse {
  const { cost: _cost, freeCreditCost: _free, freeCreditCostBasis: _basis, profit: _profit, profitExcludesFees: _fees, ...rest } = makeProfit()
  return {
    ...rest,
    refunds: 2,
    netRevenue: 18,
    byKind: rest.byKind.map(({ cost: _kindCost, ...kind }) => kind),
    trend: rest.trend.map(({ cost: _monthCost, ...month }) => month),
  }
}

/** Every bar's own words, as its title says them. */
const barTitles = () => [...screen.getByTestId("profit-trend").querySelectorAll("[title]")].map((bar) => bar.getAttribute("title"))

describe("an account's money where the deployment hides its provider details", () => {
  it("is what they paid alone: no cost, no profit, no margin", () => {
    h.providerDetailsHidden = true
    h.profit = profitWithoutCost()
    renderPage()
    expect(querySection("Profitability")).toBeNull()
    const revenue = section("Revenue")
    expect(within(revenue).getByText("They paid")).toBeInTheDocument()
    expect(within(revenue).getByText("Net revenue").parentElement!).toHaveTextContent("$18")
    expect(within(revenue).getByText("After refunds, before payment fees")).toBeInTheDocument()
    expect(within(revenue).getByRole("group", { name: "Period" })).toBeInTheDocument()
    expect(revenue).not.toHaveTextContent(/cost|profit|margin/i)
    expect(within(revenue).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Kind", "Jobs", "Credits"])
    expect(barTitles().every((title) => title?.startsWith("Paid "))).toBe(true)
  })

  it("tells none of it either where an answer still has it", () => {
    h.providerDetailsHidden = true
    renderPage()
    expect(section("Revenue")).not.toHaveTextContent(/cost|profit/i)
  })

  it("tells an answer without the cost as it is, before the deployment's answer came", () => {
    h.profit = profitWithoutCost()
    renderPage()
    expect(section("Revenue")).not.toHaveTextContent(/cost|profit/i)
  })

  it("off: what the jobs cost, the profit and each month's cost are there", () => {
    renderPage()
    const profit = section("Profitability")
    expect(within(profit).getAllByText("Cost to us").length).toBeGreaterThan(0)
    expect(within(profit).getByText("Profit")).toBeInTheDocument()
    expect(within(profit).getByRole("columnheader", { name: "Cost to us" })).toBeInTheDocument()
    expect(barTitles()).toContain("Cost $2")
  })
})
