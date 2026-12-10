/**
 * The Funnel page: the steps as narrowing bars with a plain sentence between
 * them, the biggest drop called out, the three channel cards, and a channel
 * chip that asks the server for the channels it stands for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { AccountFunnelView, FunnelView, SiteStepsView } from "@/ee/components/admin/journey/types"
import { accountFunnelSearch } from "@/ee/components/admin/journey/api"
import { accountStepRows, barWidths, coverageText, dayAfter, inputDay, rangeOfDays, weekBeforeMeasured } from "../funnel-copy"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
const edition = vi.hoisted(() => ({ credits: false, payer: false }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: edition.payer }, isLoading: false }) }))
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true, hasCredits: () => edition.credits }))

import AdminJourneyFunnelPage from "../page"

const VIEW: FunnelView = {
  unavailable: false,
  range: { from: "2026-10-27T00:00:00.000Z", to: "2026-11-26T00:00:00.000Z", previousFrom: "2026-09-27T00:00:00.000Z" },
  steps: [
    { key: "visitors", count: 10_000 },
    { key: "signed_up", count: 800 },
    { key: "credits_claimed", count: 560 },
    { key: "first_generation", count: 230 },
    { key: "checkout_started", count: 46 },
    { key: "paid", count: 23 },
  ],
  revenue: [{ currency: "usd", amount: 412 }],
  biggestDrop: { from: "visitors", to: "signed_up", lost: 9200, rate: 0.08 },
  cards: {
    bestPaying: { channel: "paid-search", visitors: 1000, paid: 50, rate: 0.05 },
    mostVisitors: { channel: "organic-search", visitors: 6000, share: 0.6 },
    fastestGrowing: { channel: "ai-assistant", current: 400, previous: 200, ratio: 2 },
  },
  options: { sources: ["google"], campaigns: ["journey-test"], landings: ["/"] },
  visitsSince: "2026-11-29T08:00:00.000Z",
}

const WHOLE = { coverage: "whole", measuredFrom: null } as const
const WHOLE_SINCE = { coverage: "whole", measuredFrom: "2026-01-01T00:00:00.000Z" } as const
const NONE = { coverage: "none", measuredFrom: null } as const
const SINCE = { coverage: "since", measuredFrom: "2026-11-29T10:00:00.000Z" } as const

const ACCOUNTS: AccountFunnelView = {
  unavailable: false,
  range: VIEW.range,
  window: 7,
  steps: [
    { key: "signed_up", count: 812, ...WHOLE },
    { key: "credits_granted", count: 640, withheld: 37, offerNotTaken: 55, ...WHOLE },
    { key: "first_generation", count: 301, ...WHOLE },
    { key: "pricing_opened", count: 0, ...NONE },
    { key: "checkout_started", count: 44, ...WHOLE_SINCE },
    { key: "paid", count: 19, ...WHOLE_SINCE },
  ],
  ever: [
    { key: "signed_up", count: 812, ...WHOLE },
    { key: "credits_granted", count: 702, withheld: 37, offerNotTaken: 41, ...WHOLE },
    { key: "first_generation", count: 355, ...WHOLE },
    { key: "pricing_opened", count: 0, ...NONE },
    { key: "checkout_started", count: 61, ...WHOLE_SINCE },
    { key: "paid", count: 27, ...WHOLE_SINCE },
  ],
  revenue: [{ currency: "usd", amount: 388 }],
  revenueMeasured: WHOLE_SINCE,
  stepsSince: { pricing_opened: null, checkout_started: "2026-01-01T00:00:00.000Z", paid: "2026-01-01T00:00:00.000Z", revenue: "2026-01-01T00:00:00.000Z" },
  unfinished: 0,
  products: ["studio", "voice"],
  weeks: [
    { week: "2026-11-02", signedUp: 201, creditsGranted: 150, firstGeneration: 71, pricingOpened: null, checkoutStarted: 9, paid: 4, finished: true },
    { week: "2026-11-23", signedUp: 188, creditsGranted: 133, firstGeneration: 60, pricingOpened: 23, checkoutStarted: 7, paid: 3, finished: false },
  ],
  weeksMeasured: {
    signed_up: WHOLE, credits_granted: WHOLE, first_generation: WHOLE, pricing_opened: NONE, checkout_started: WHOLE_SINCE, paid: WHOLE_SINCE,
  },
  biggestDrop: { from: "first_generation", to: "checkout_started", lost: 257, rate: 0.15 },
}

const service = (over: Partial<SiteStepsView["services"][number]> & { service: string }): SiteStepsView["services"][number] => ({
  opened: 0, touched: 0, blocked: 0, signedUpAfterBlocked: 0, ranAfterSignIn: 0, newAccountsRan: 0, newAccountsRanMissing: null, ranCountedUnder: null, ranIncludes: [], flagged: false, biggestDrop: null, ...over,
})

const SITE_STEPS: SiteStepsView = {
  unavailable: false,
  markCoverage: {
    visit: { coverage: "whole", countedFrom: "2026-10-01" },
    signin_shown: { coverage: "whole", countedFrom: "2026-10-01" },
    signin_tried: { coverage: "none", countedFrom: null },
    signin_error: { coverage: "none", countedFrom: null },
    signin_closed: { coverage: "none", countedFrom: null },
    pricing_open: { coverage: "whole", countedFrom: "2026-10-01" },
    service_open: { coverage: "whole", countedFrom: "2026-10-01" },
    service_touch: { coverage: "since", countedFrom: "2026-11-12" },
    generate_blocked: { coverage: "whole", countedFrom: "2026-10-01" },
    resumed_run: { coverage: "none", countedFrom: null },
    signup: { coverage: "since", countedFrom: "2026-11-30" },
    held_back: { coverage: "whole", countedFrom: "2026-10-01" },
  },
  visitors: 4321,
  reachedSignIn: 617,
  pricingOpened: 205,
  heldBack: 0,
  heldBackClaimedSignedIn: 0,
  signInReasons: [{ reason: "gift", count: 402 }, { reason: "product-action", count: 251 }],
  signups: { total: 93, countedVisitor: 71, afterBlocked: [{ service: "create-video", count: 29 }] },
  services: [
    service({ service: "create-video", opened: 1234, touched: 987, blocked: 345, signedUpAfterBlocked: 29, ranAfterSignIn: 13, newAccountsRan: 57, ranIncludes: ["video-remake"], biggestDrop: { from: "touched", to: "blocked", lost: 642 } }),
    service({ service: "create-image", opened: 456, touched: 321, blocked: 88, newAccountsRan: 21, flagged: true, biggestDrop: { from: "touched", to: "blocked", lost: 233 } }),
    service({ service: "video-remake", opened: 77, touched: 66, blocked: 5, newAccountsRan: null, newAccountsRanMissing: "counted-under", ranCountedUnder: "create-video", flagged: true, biggestDrop: { from: "blocked", to: "signedUpAfterBlocked", lost: 5 } }),
  ],
  returning: { visitors: 1111 },
  consentRate: 0.37,
  consentRateMissing: null,
  consentByCountry: [
    { country: "DE", visitorDays: 1200, consentedDays: 300, rate: 0.25 },
    { country: "??", visitorDays: 80, consentedDays: 10, rate: 0.125 },
    { country: "FR", visitorDays: 30, consentedDays: 20, rate: null },
  ],
}

/** Each route's answer: the account funnel, the visitor steps, and the consented funnel for every other. */
const answerFor = (url: unknown): unknown =>
  // The path in order has its own tests (chain.test.tsx): here it is not on the database.
  String(url).includes("/journey/chain") ? { unavailable: true } : String(url).includes("/journey/accounts") ? ACCOUNTS : String(url).includes("/journey/site-steps") ? SITE_STEPS : VIEW

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: unknown) => new Response(JSON.stringify(answerFor(url)), { status: 200, headers: { "content-type": "application/json" } }))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  edition.credits = false
  edition.payer = false
  vi.unstubAllGlobals()
})

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AdminJourneyFunnelPage />
    </QueryClientProvider>,
  )
}

describe("AdminJourneyFunnelPage", () => {
  it("shows the steps, the sentences between them, the biggest drop and the cards", async () => {
    renderPage()
    expect(await screen.findByText("10,000")).toBeInTheDocument()
    expect(screen.getByText("8 of 100 signed up")).toBeInTheDocument()
    expect(screen.getByText("4 of 10 made something")).toBeInTheDocument()
    expect(screen.getByText("The biggest drop: after the first visit")).toBeInTheDocument()
    expect(screen.getByText("$412 paid in this range")).toBeInTheDocument()
    expect(screen.getByText("50 of 1,000 visitors paid")).toBeInTheDocument()
    expect(screen.getByText("60% of all visitors")).toBeInTheDocument()
    expect(screen.getByText("2x the period before")).toBeInTheDocument()
  })

  it("asks for the default 30 days, then for both social channels under the Social chip", async () => {
    renderPage()
    await screen.findByText("10,000")
    const first = fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x")).find((u) => u.pathname === "/v1/admin/journey/funnel")!
    expect(first.searchParams.get("channel")).toBeNull()
    const days = (Date.parse(first.searchParams.get("to")!) - Date.parse(first.searchParams.get("from")!)) / 86_400_000
    expect(Math.round(days)).toBe(30)
    fireEvent.click(screen.getByRole("button", { name: "Social" }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x"))
      expect(urls.some((u) => u.searchParams.get("channel") === "organic-social,paid-social")).toBe(true)
    })
  })
})

describe("every account, from sign-up to payment", () => {
  const accountUrls = () =>
    fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x")).filter((u) => u.pathname === "/v1/admin/journey/accounts")

  it("shows each step's count, the side numbers on the credits and what every account did since", async () => {
    renderPage()
    const section = await screen.findByRole("region", { name: "From sign-up to payment: every account" })
    expect(await within(section).findByText("812")).toBeInTheDocument()
    expect(within(section).getByText("640")).toBeInTheDocument()
    expect(within(section).getByText("301")).toBeInTheDocument()
    expect(within(section).getByText("44")).toBeInTheDocument()
    expect(within(section).getByText("19")).toBeInTheDocument()
    expect(within(section).getByText("37 held back by the abuse check")).toBeInTheDocument()
    expect(within(section).getByText("55 saw the offer and had not taken it by day 7")).toBeInTheDocument()
    expect(within(section).getByText("ever: 702")).toBeInTheDocument()
    expect(within(section).getByText("79% of the step before")).toBeInTheDocument()
    expect(within(section).getByText(/The biggest drop: after the first video or image/)).toBeInTheDocument()
    expect(within(section).getByText("$388 paid within 7 days of signing up")).toBeInTheDocument()
  })

  it("says a step the server calls not measured is not measured, and rates the next on the last step counted in full", async () => {
    renderPage()
    const section = await screen.findByRole("region", { name: "From sign-up to payment: every account" })
    expect(await within(section).findByText("not measured yet")).toBeInTheDocument()
    // 44 of the 301 who made something: the unmeasured step is skipped, never a rate out of 0.
    expect(within(section).getByText("15% of the step before")).toBeInTheDocument()
  })

  it("says from when a step is counted, gives it no rate, and rates the next on the last step counted in full", async () => {
    const steps = ACCOUNTS.steps.map((s) => (s.key === "checkout_started" ? { ...s, ...SINCE } : s))
    const ever = ACCOUNTS.ever.map((s) => (s.key === "checkout_started" ? { ...s, ...SINCE } : s))
    const weeksMeasured = { ...ACCOUNTS.weeksMeasured, checkout_started: SINCE }
    answerAccounts(() => new Response(JSON.stringify({ ...ACCOUNTS, steps, ever, weeksMeasured, revenueMeasured: { coverage: "since", measuredFrom: "2026-11-29T11:00:00.000Z" } }), { status: 200 }))
    renderPage()
    const s = await section()
    expect(await within(s).findByText("counted since 29 Nov 2026")).toBeInTheDocument()
    // Checkout gets no rate; paid is 19 of the 301 who made something.
    expect(within(s).getAllByText(/of the step before/).map((n) => n.textContent)).toEqual([
      "79% of the step before", "47% of the step before", "6% of the step before",
    ])
    expect(within(s).getByText("Revenue is counted since 29 Nov 2026.")).toBeInTheDocument()
    expect(within(s).getByText("Opened checkout is counted since 29 Nov 2026: earlier weeks miss it, and show a dash.")).toBeInTheDocument()
  })

  it("notes a weekly column by the first week's Monday, not by the range: whole over the range, partial over the weeks", async () => {
    const weeksMeasured = { ...ACCOUNTS.weeksMeasured, paid: { coverage: "since", measuredFrom: "2026-11-03T08:00:00.000Z" } }
    answerAccounts(() => new Response(JSON.stringify({ ...ACCOUNTS, weeksMeasured }), { status: 200 }))
    renderPage()
    const s = await section()
    await within(s).findByText("812")
    // Over the range paid is counted in full: no note beside its bar.
    expect(within(s).queryByText("counted since 3 Nov 2026")).toBeNull()
    expect(within(s).getByText("Paid is counted since 3 Nov 2026: earlier weeks miss it, and show a dash.")).toBeInTheDocument()
  })

  it("follows the server: a measured step at 0 is drawn and rated like any other", async () => {
    const steps = ACCOUNTS.steps.map((s) => (s.key === "pricing_opened" ? { ...s, ...WHOLE_SINCE } : s))
    answerAccounts(() => new Response(JSON.stringify({ ...ACCOUNTS, steps }), { status: 200 }))
    renderPage()
    const s = await section()
    await within(s).findByText("812")
    expect(within(s).queryByText("not measured yet")).toBeNull()
    expect(within(s).getByText("0% of the step before")).toBeInTheDocument()
  })

  it("says how many accounts can still grow, only when some can", async () => {
    answerAccounts(() => new Response(JSON.stringify({ ...ACCOUNTS, unfinished: 120 }), { status: 200 }))
    renderPage()
    const s = await section()
    expect(await within(s).findByText("120 of these accounts signed up less than 7 days ago; their steps can still grow.")).toBeInTheDocument()
  })

  it("says nothing of unfinished accounts when none is", async () => {
    renderPage()
    const s = await section()
    await within(s).findByText("812")
    expect(within(s).queryByText(/their steps can still grow/)).toBeNull()
    expect(within(s).getByText(/Each row is a whole week, Monday to Sunday in Israel time/)).toBeInTheDocument()
  })

  it("grays a week that is not finished, and says the table covers every product", async () => {
    renderPage()
    const unfinished = (await screen.findByRole("rowheader", { name: /23 Nov 2026/ })).closest("tr")!
    expect(unfinished).toHaveClass("text-muted-foreground")
    expect(unfinished).toHaveAttribute("data-unfinished", "true")
    const finished = screen.getByRole("rowheader", { name: /2 Nov 2026/ }).closest("tr")!
    expect(finished).not.toHaveClass("text-muted-foreground")
    expect(screen.getByText(/This table covers every product/)).toBeInTheDocument()
  })

  it("has an opened-pricing column, with a dash for a week the server does not count it in", async () => {
    renderPage()
    const s = await section()
    const table = await within(s).findByRole("table")
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent)
    expect(headers.indexOf("Opened pricing")).toBe(headers.indexOf("Made a first video or image") + 1)
    const cells = (name: RegExp) => within(within(table).getByRole("rowheader", { name }).closest("tr")!).getAllByRole("cell").map((c) => c.textContent)
    expect(cells(/23 Nov 2026/)).toEqual(["188", "133", "60", "23", "7", "3"])
    expect(cells(/2 Nov 2026/)).toEqual(["201", "150", "71", "—", "9", "4"])
  })

  it("asks for 7 days after sign-up first, and for 14 when 14 is picked", async () => {
    renderPage()
    await screen.findByText("812")
    expect(accountUrls()[0]?.searchParams.get("window")).toBe("7")
    expect(accountUrls()[0]?.searchParams.get("product")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "14 days" }))
    await waitFor(() => expect(accountUrls().some((u) => u.searchParams.get("window") === "14")).toBe(true))
  })

  const section = () => screen.findByRole("region", { name: "From sign-up to payment: every account" })
  const answerAccounts = (respond: (url: URL) => Promise<Response> | Response) =>
    fetchMock.mockImplementation(async (url: unknown) => {
      const u = new URL(String(url), "http://x")
      if (u.pathname === "/v1/admin/journey/accounts") return respond(u)
      return new Response(JSON.stringify(answerFor(url)), { status: 200 })
    })

  it("asks for the picked product, and for none under Every product", async () => {
    renderPage()
    await screen.findByText("812")
    fireEvent.change(screen.getByLabelText("Product"), { target: { value: "studio" } })
    await waitFor(() => expect(accountUrls().some((u) => u.searchParams.get("product") === "studio")).toBe(true))
    fireEvent.change(screen.getByLabelText("Product"), { target: { value: "" } })
    expect(screen.getByLabelText("Product")).toHaveValue("")
    expect(accountFunnelSearch({ from: "a", to: "b", window: 7, product: "" })).toBe("from=a&to=b&window=7")
    expect(accountFunnelSearch({ from: "a", to: "b", window: 30, product: "voice" })).toBe("from=a&to=b&window=30&product=voice")
  })

  it("says when the database has no account funnel yet", async () => {
    answerAccounts(() => new Response(JSON.stringify({ unavailable: true }), { status: 200 }))
    renderPage()
    expect(await within(await section()).findByText("The account funnel is not on this database yet.")).toBeInTheDocument()
  })

  it("shows the server's sentence when the account funnel fails", async () => {
    answerAccounts(() => new Response(JSON.stringify({ error: { message: "The range must run forwards" } }), { status: 400 }))
    renderPage()
    expect(await within(await section()).findByText("The range must run forwards")).toBeInTheDocument()
  })

  it("spins while the first answer loads", async () => {
    answerAccounts(() => new Promise<Response>(() => {}))
    renderPage()
    expect(within(await section()).getAllByLabelText("Loading").length).toBeGreaterThan(0)
    expect(within(await section()).queryByRole("list", { name: "Account steps" })).toBeNull()
  })

  it("gives no rate for a step whose step before had nobody", async () => {
    const steps = [10, 5, 0, 0, 3, 1].map((count, i) => ({ key: ACCOUNTS.steps[i]!.key, count, ...WHOLE }))
    answerAccounts(() => new Response(JSON.stringify({ ...ACCOUNTS, steps, biggestDrop: null }), { status: 200 }))
    renderPage()
    const s = await section()
    expect(await within(s).findByText("50% of the step before")).toBeInTheDocument()
    expect(within(s).queryByText(/NaN/)).toBeNull()
    // Credits 50%, first video 0%, paid 33%; checkout comes after nobody, so it has none.
    expect(within(s).getAllByText(/of the step before/).map((n) => n.textContent)).toEqual(["50% of the step before", "0% of the step before", "33% of the step before"])
  })

  it("dims the earlier numbers while the new window loads", async () => {
    answerAccounts((u) =>
      u.searchParams.get("window") === "14" ? new Promise<Response>(() => {}) : new Response(JSON.stringify(ACCOUNTS), { status: 200 }),
    )
    renderPage()
    const s = await section()
    await within(s).findByText("812")
    expect(s.querySelector('[aria-busy="true"]')).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "14 days" }))
    await waitFor(() => expect(s.querySelector('[aria-busy="true"]')).not.toBeNull())
    const busy = s.querySelector('[aria-busy="true"]')!
    expect(busy).toHaveClass("opacity-60")
    expect(busy).toContainElement(within(s).getByText("812"))
    expect(busy).toContainElement(within(s).getByRole("table"))
  })

  it("dims the consented visitors' earlier numbers while a new filter loads", async () => {
    fetchMock.mockImplementation(async (url: unknown) => {
      const u = new URL(String(url), "http://x")
      if (u.pathname === "/v1/admin/journey/funnel" && u.searchParams.get("channel")) return new Promise<Response>(() => {})
      return new Response(JSON.stringify(answerFor(url)), { status: 200, headers: { "content-type": "application/json" } })
    })
    renderPage()
    const consented = (await screen.findByRole("heading", { name: "Visitors who allowed tracking" })).closest("section")!
    await within(consented).findByText("10,000")
    expect(consented.querySelector('[aria-busy="true"]')).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Social" }))
    await waitFor(() => expect(consented.querySelector('[aria-busy="true"]')).not.toBeNull())
    const busy = consented.querySelector('[aria-busy="true"]')!
    expect(busy).toHaveClass("opacity-60")
    expect(busy).toContainElement(within(consented).getByText("10,000"))
  })

  it("says from when visits are recorded, under the renamed section of visitors who allowed tracking", async () => {
    renderPage()
    expect(await screen.findByRole("heading", { name: "Visitors who allowed tracking" })).toBeInTheDocument()
    expect(
      await screen.findByText("Visits are recorded from 29 November 2026 and only for visitors who said yes. A range that starts earlier shows the same numbers."),
    ).toBeInTheDocument()
  })
})

describe("a week from before a step was recorded", () => {
  it("shows a dash, never a zero, and keeps the zero of a week that was recorded", async () => {
    const weeks = [
      { week: "2026-11-16", signedUp: 160, creditsGranted: 92, firstGeneration: 47, pricingOpened: 0, checkoutStarted: 0, paid: 0, finished: true },
      { week: "2026-11-30", signedUp: 277, creditsGranted: 196, firstGeneration: 102, pricingOpened: 64, checkoutStarted: 21, paid: 0, finished: false },
    ]
    const since = (measuredFrom: string) => ({ coverage: "since", measuredFrom })
    // Recorded from 30 Nov, 00:31 in Israel: the week of 16 Nov ended before it, the week of 30 Nov holds it.
    const weeksMeasured = { ...ACCOUNTS.weeksMeasured, pricing_opened: since("2026-12-02T01:29:06.000Z"), checkout_started: since("2026-11-29T22:31:03.000Z"), paid: since("2026-11-29T22:33:14.000Z") }
    fetchMock.mockImplementation(async (url: unknown) =>
      new Response(JSON.stringify(String(url).includes("/journey/accounts") ? { ...ACCOUNTS, weeks, weeksMeasured } : answerFor(url)), { status: 200 }),
    )
    renderPage()
    const table = await within(await screen.findByRole("region", { name: "From sign-up to payment: every account" })).findByRole("table")
    const cells = (name: RegExp) => within(within(table).getByRole("rowheader", { name }).closest("tr")!).getAllByRole("cell").map((c) => c.textContent)
    expect(cells(/16 Nov 2026/)).toEqual(["160", "92", "47", "—", "—", "—"])
    expect(cells(/30 Nov 2026/)).toEqual(["277", "196", "102", "64", "21", "0"])
  })

  it("takes the week's end in Israel time", () => {
    const since = { coverage: "since", measuredFrom: "2026-11-29T22:31:03.000Z" } as const
    expect(weekBeforeMeasured("2026-11-23", since)).toBe(true)
    expect(weekBeforeMeasured("2026-11-30", since)).toBe(false)
    expect(weekBeforeMeasured("2026-11-23", { coverage: "whole", measuredFrom: null })).toBe(false)
    expect(weekBeforeMeasured("2026-11-23", { coverage: "none", measuredFrom: null })).toBe(true)
  })
})

describe("every visitor, counted without cookies", () => {
  const region = () => screen.findByRole("region", { name: "Visitors (every visitor, no cookies)" })
  const answerSteps = (body: unknown) =>
    fetchMock.mockImplementation(async (url: unknown) => {
      const u = new URL(String(url), "http://x")
      if (u.pathname === "/v1/admin/journey/site-steps") return new Response(JSON.stringify(body), { status: 200 })
      return new Response(JSON.stringify(answerFor(url)), { status: 200 })
    })

  it("comes above the account funnel and asks for the range's days", async () => {
    renderPage()
    const visitors = await region()
    const accounts = await screen.findByRole("region", { name: "From sign-up to payment: every account" })
    expect(visitors.compareDocumentPosition(accounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const url = fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x")).find((u) => u.pathname === "/v1/admin/journey/site-steps")!
    expect(url.searchParams.get("from")).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(url.searchParams.get("to")).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it("shows visitor-days, then sign-in, then sign-up, with what a visitor-day is and from when it is counted", async () => {
    renderPage()
    const s = await region()
    const steps = await within(s).findByRole("list", { name: "Visitor steps" })
    expect(within(steps).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("4,321"),
      expect.stringContaining("617"),
      expect.stringContaining("71"),
    ])
    expect(within(s).getByText("A visitor-day is one person on one day; a person who comes on three days counts three times.")).toBeInTheDocument()
    // Each bar says from when its own step is counted: only the sign-ups start inside the range.
    expect(within(steps).getAllByText(/^counted since/).map((n) => n.textContent)).toEqual(["counted since 30 Nov 2026"])
    expect(within(steps).getAllByRole("listitem")[0]).toHaveTextContent("Signed-out visitor-days")
    expect(within(s).getByText(/signed-in visitors are on their own line/)).toBeInTheDocument()
    expect(within(s).queryByText("Nothing is counted yet.")).toBeNull()
    expect(within(s).getByText(/93 new accounts in all/)).toBeInTheDocument()
    expect(within(s).getByText(/1,111 signed-in visitor-days/)).toBeInTheDocument()
    expect(within(s).getByText(/Gift 402/)).toBeInTheDocument()
  })

  it("lists each service with its steps, its biggest drop marked, a gate nobody passes flagged, and Remake's runs under Create Video", async () => {
    renderPage()
    const s = await region()
    const table = await within(s).findByRole("table", { name: "Each service" })
    const video = within(table).getByRole("rowheader", { name: "Create Video" }).closest("tr")!
    // Each cell's own number; the line under it sets it against earlier days (compare.test.tsx).
    expect([...video.querySelectorAll("td")].map((td) => td.firstChild?.textContent)).toEqual(["1,234", "987", "345", "29", "13", "57"])
    expect(video.querySelector('[data-biggest-drop="true"]')).toHaveTextContent("345")
    const image = within(table).getByRole("rowheader", { name: /Create Image/ }).closest("tr")!
    expect(image).toHaveAttribute("data-flagged", "true")
    expect(within(image).getByText("nobody signed up after")).toBeInTheDocument()
    const remake = within(table).getByRole("rowheader", { name: /Remake/ }).closest("tr")!
    expect(remake).toHaveTextContent("counted under Create Video")
    expect(video).toHaveTextContent("includes Remake’s runs")
    // Each column says from when its own step is counted.
    expect(within(table).getByRole("columnheader", { name: /Touched/ })).toHaveTextContent("counted since 12 Nov 2026")
    expect(within(table).getByRole("columnheader", { name: /Ran after sign-in/ })).toHaveTextContent("not counted yet")
    expect(within(table).getByRole("columnheader", { name: /^Opened$/ })).toBeInTheDocument()
  })

  it("says from which day the estimate is taken when the counter started inside the range", async () => {
    answerSteps({ ...SITE_STEPS, consentFromDay: "2026-12-02" })
    renderPage()
    const s = await region()
    expect(await within(s).findByText(/Taken from 2 Dec 2026, the first whole day counted without cookies\./)).toBeInTheDocument()
  })

  it("opens on the counter's first whole day when it started inside the default range, and leaves days the admin picked", async () => {
    const today = inputDay(new Date())
    const started = dayAfter(today, -5)!
    const firstWhole = dayAfter(today, -4)!
    answerSteps({ ...SITE_STEPS, markCoverage: { ...SITE_STEPS.markCoverage, visit: { coverage: "since", countedFrom: started } } })
    renderPage()
    await waitFor(() => expect(screen.getByLabelText("From")).toHaveValue(firstWhole))
    expect(screen.getByText(/The range starts on .*, the first whole day the visitor counter has/)).toBeInTheDocument()
    // Every section asks for the same UTC days.
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x"))
      expect(urls.some((u) => u.pathname === "/v1/admin/journey/accounts" && u.searchParams.get("from") === `${firstWhole}T00:00:00.000Z`)).toBe(true)
      expect(urls.some((u) => u.pathname === "/v1/admin/journey/site-steps" && u.searchParams.get("from") === firstWhole)).toBe(true)
    })
    // An earlier day the admin picks stays.
    const earlier = dayAfter(today, -20)!
    fireEvent.change(screen.getByLabelText("From"), { target: { value: earlier } })
    await waitFor(() => expect(screen.getByLabelText("From")).toHaveValue(earlier))
    await screen.findByText("Days are UTC days in every section.")
    expect(screen.getByLabelText("From")).toHaveValue(earlier)
  })

  it("says the consent rate as an estimate, and nothing of it from too few visitors", async () => {
    renderPage()
    const s = await region()
    expect(await within(s).findByText(/37% as many visitor-days allowed tracking as there were visitor-days, signed out and signed in/)).toBeInTheDocument()
    expect(within(s).getByText(/an estimate; can pass 100%/)).toBeInTheDocument()
  })

  it("gives the estimate per country, with no rate under 50 visitor-days", async () => {
    renderPage()
    const s = await region()
    const table = await within(s).findByRole("table", { name: "Visitors who allowed tracking, per country" })
    const rows = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("rowheader").concat(within(r).getAllByRole("cell")).map((c) => c.textContent))
    expect(rows).toEqual([
      ["Germany", "1,200", "300", "25%"],
      ["Unknown", "80", "10", "13%"],
      ["France", "30", "20", "—"],
    ])
  })

  it("sums the countries past the first twelve into one row, and says when the countries cannot be read", async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ country: `A${String.fromCharCode(65 + i)}`, visitorDays: 1000 - i, consentedDays: 1, rate: 0.001 }))
    answerSteps({ ...SITE_STEPS, consentByCountry: many })
    renderPage()
    const s = await region()
    const table = await within(s).findByRole("table", { name: "Visitors who allowed tracking, per country" })
    expect(within(table).getByRole("rowheader", { name: "2 more countries" }).closest("tr")).toHaveTextContent("2 more countries1,9752—")
    cleanup()
    answerSteps({ ...SITE_STEPS, consentByCountry: null })
    renderPage()
    expect(await within(await region()).findByText("The estimate per country cannot be read right now.")).toBeInTheDocument()
  })

  it("shows the different people per week and month: active accounts exact, signed-out browsers where counted", async () => {
    answerSteps({
      ...SITE_STEPS,
      unique: {
        range: { accounts: 1234, returning: 400, accountDays: 2100 },
        accountsFrom: "2026-12-08",
        periods: [
          { period: "week", start: "2026-12-07", visitors: 900, visitorsFrom: "2026-12-09", accounts: 700, returning: 250 },
          { period: "week", start: "2026-12-14", visitors: null, visitorsFrom: null, accounts: 650, returning: 300 },
          { period: "month", start: "2026-12-01", visitors: 3100, visitorsFrom: null, accounts: 1234, returning: 400 },
        ],
      },
    })
    renderPage()
    const s = await region()
    const table = await within(s).findByRole("table", { name: "Different people per week and month" })
    const rows = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent))
    expect(rows[0]?.[0]).toMatch(/^900 \(from /)
    expect(rows[0]?.slice(1)).toEqual(["700", "250"])
    expect(rows[1]).toEqual(["—", "650", "300"])
    expect(rows[2]).toEqual(["3,100", "1,234", "400"])
    expect(within(table).getByRole("rowheader", { name: "December 2026" })).toBeInTheDocument()
    expect(within(s).getByText(/1,234 different accounts were active in these days, on 2,100 account-days; 400 of them signed up before these days\./)).toBeInTheDocument()
    expect(within(s).queryByText(/site_steps_unique_periods is off/)).not.toBeInTheDocument()
  })

  it("says when signed-out browsers are not counted per period, when nothing is recorded yet, and when it cannot be read", async () => {
    answerSteps({
      ...SITE_STEPS,
      unique: { range: { accounts: 0, returning: 0, accountDays: 0 }, accountsFrom: null, periods: [{ period: "week", start: "2026-12-07", visitors: null, visitorsFrom: null, accounts: 0, returning: 0 }] },
    })
    renderPage()
    let s = await region()
    expect(await within(s).findByText(/site_steps_unique_periods is off/)).toBeInTheDocument()
    expect(within(s).getByText("No account's activity is recorded yet.")).toBeInTheDocument()
    cleanup()
    answerSteps({ ...SITE_STEPS, unique: null })
    renderPage()
    s = await region()
    expect(await within(s).findByText("The different visitors per week and month cannot be read right now.")).toBeInTheDocument()
  })

  it("says when there are too few visitor-days for the consent rate", async () => {
    answerSteps({ ...SITE_STEPS, consentRate: null, consentRateMissing: "too-few" })
    renderPage()
    const s = await region()
    expect(await within(s).findByText(/Too few visitor-days to estimate/)).toBeInTheDocument()
  })

  it("says the consented visits could not be counted, not that there are too few", async () => {
    answerSteps({ ...SITE_STEPS, consentRate: null, consentRateMissing: "not-read" })
    renderPage()
    const s = await region()
    expect(await within(s).findByText(/the consented visits could not be counted/)).toBeInTheDocument()
    expect(within(s).queryByText(/Too few visitor-days/)).toBeNull()
  })

  it("tells nothing counted yet from since when not known", async () => {
    const none = Object.fromEntries(Object.keys(SITE_STEPS.markCoverage).map((m) => [m, { coverage: "none", countedFrom: null }]))
    answerSteps({ ...SITE_STEPS, visitors: 0, reachedSignIn: 0, markCoverage: none })
    renderPage()
    expect(await within(await region()).findByText("Nothing is counted yet.")).toBeInTheDocument()
    cleanup()
    const unknown = Object.fromEntries(Object.keys(SITE_STEPS.markCoverage).map((m) => [m, { coverage: "unknown", countedFrom: null }]))
    answerSteps({ ...SITE_STEPS, markCoverage: unknown })
    renderPage()
    const s = await region()
    expect((await within(s).findAllByText("since when is not known right now")).length).toBeGreaterThan(0)
    expect(within(s).queryByText("Nothing is counted yet.")).toBeNull()
  })

  it("shows signed-out pricing opens beside the sign-in, with from when they are counted", async () => {
    renderPage()
    const s = await region()
    expect(await within(s).findByText("Opened pricing: 205 signed-out visitor-days.")).toBeInTheDocument()
    cleanup()
    answerSteps({ ...SITE_STEPS, markCoverage: { ...SITE_STEPS.markCoverage, pricing_open: { coverage: "since", countedFrom: "2026-11-20" } } })
    renderPage()
    expect(await within(await region()).findByText("Opened pricing: 205 signed-out visitor-days (counted since 20 Nov 2026).")).toBeInTheDocument()
  })

  it("rates the sign-in only on whole counts, and never rates accounts on visitor-days", async () => {
    renderPage()
    const steps = await within(await region()).findByRole("list", { name: "Visitor steps" })
    const items = within(steps).getAllByRole("listitem")
    expect(items[1]).toHaveTextContent("1 of 10 reached sign-in")
    expect(items[2]).toHaveTextContent("Signed up (accounts)")
    expect(items[2]).toHaveTextContent("In accounts, not visitor-days: no rate on the step before.")
    cleanup()
    answerSteps({ ...SITE_STEPS, markCoverage: { ...SITE_STEPS.markCoverage, signin_shown: { coverage: "since", countedFrom: "2026-11-20" } } })
    renderPage()
    const partial = within(await within(await region()).findByRole("list", { name: "Visitor steps" })).getAllByRole("listitem")
    expect(partial[1]).toHaveTextContent("No rate: one of the two is not counted over the whole range.")
    expect(partial[1]).not.toHaveTextContent("reached sign-in")
  })

  it("says how many visitor-days the per-network cap held back, only when it held any", async () => {
    renderPage()
    const s = await region()
    await within(s).findByRole("list", { name: "Visitor steps" })
    expect(within(s).queryByText(/held back by the per-network cap/)).toBeNull()
    cleanup()
    answerSteps({ ...SITE_STEPS, heldBack: 37 })
    renderPage()
    const line = await within(await region()).findByText(/^37 visitor-days held back by the per-network cap/)
    expect(line).toHaveTextContent(/^37 visitor-days held back by the per-network cap \(more than 50 new visitors from one network in a day\)\.$/)
    cleanup()
    answerSteps({ ...SITE_STEPS, heldBack: 37, heldBackClaimedSignedIn: 5 })
    renderPage()
    expect(await within(await region()).findByText(/5 of them from pages that said their visitor was signed in, with no session/)).toBeInTheDocument()
  })

  it("says a step first counted after the range is not counted in it", async () => {
    answerSteps({ ...SITE_STEPS, markCoverage: { ...SITE_STEPS.markCoverage, resumed_run: { coverage: "later", countedFrom: "2026-12-05" } } })
    renderPage()
    const table = await within(await region()).findByRole("table", { name: "Each service" })
    expect(within(table).getByRole("columnheader", { name: /Ran after sign-in/ })).toHaveTextContent("not counted in this range (counted since 5 Dec 2026)")
  })

  it("says a service with no run origin of its own has no runs to count, and notes the UTC days", async () => {
    answerSteps({ ...SITE_STEPS, services: [...SITE_STEPS.services, service({ service: "apps", opened: 9, newAccountsRan: null, newAccountsRanMissing: "not-a-run-origin" })] })
    renderPage()
    const s = await region()
    const table = await within(s).findByRole("table", { name: "Each service" })
    const apps = within(table).getByRole("rowheader", { name: "Apps" }).closest("tr")!
    expect(apps).toHaveTextContent("no runs of its own")
    expect(apps).not.toHaveTextContent("counted under")
    expect(within(s).getByText(/sign-ups are taken by UTC day, and an account younger than 7 days can still add to it/)).toBeInTheDocument()
  })

  it("says when the counts are not on this database yet", async () => {
    answerSteps({ unavailable: true })
    renderPage()
    expect(await within(await region()).findByText("Visitor counting is not on this database yet.")).toBeInTheDocument()
  })
})

describe("value by channel and who is still here (Cloud)", () => {
  const share = (count: number, of: number) => ({ count, of, share: of > 0 ? count / of : null, sure: of > 0 ? { low: 0.1, high: 0.9 } : null })
  const value = (over: object) => ({
    source: "direct", signedUp: 40, payers: 2, paid: 80, net: 70, cost: 15, payersCost: 10, freeCost: 5, value: 55, valuePerSignup: 1.38, valuePerPayer: 27.5, marginPerPayer: 30,
    spend: null, payersOfSpend: 0, costPerPayer: null, paybackMonths: null, neverPaysBack: false, ...over,
  })
  const SOURCES = {
    asOf: "2026-11-28",
    sources: [
      value({ source: "ai-assistant:chatgpt", signedUp: 90, payers: 9, net: 310, cost: 62.1, marginPerPayer: 27.54, spend: 0 }),
      value({ source: "paid-search:google", payers: 6, net: 210, spend: 600, costPerPayer: 100, paybackMonths: 3.4 }),
      value({}),
    ],
    totals: null,
    retention: {
      all: { key: "all", people: 130, stretches: [] },
      byMonth: [{ key: "2026-08", people: 142, stretches: [share(87, 142), share(62, 142), share(0, 3)] }, { key: "2026-09", people: 233, stretches: [share(128, 233), share(0, 0), share(0, 0)] }],
      bySource: [{ key: "ai-assistant:chatgpt", people: 90, stretches: [share(50, 80), share(30, 70), share(29, 50)] }, { key: "direct", people: 40, stretches: [share(9, 30), share(2, 20), share(3, 9)] }],
      monthsOfSource: { "ai-assistant:chatgpt": [{ key: "2026-08", people: 40, stretches: [share(30, 40)] }] },
    },
  }

  beforeEach(() => {
    edition.credits = true
    localStorage.setItem("nodaro-admin-numbers-language", "en")
    fetchMock.mockImplementation(async (url: string) => {
      const body = String(url).includes("/analytics/sources") ? { data: SOURCES } : String(url).includes("/analytics/ad-spend") ? { data: [{ month: "2026-10", of: "paid-search:google", usd: 600, updatedAt: "2026-11-02T09:00:00Z" }] } : answerFor(url)
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
    })
  })

  it("says what each channel brought in, cost and pays back, and marks the few", async () => {
    renderPage()
    const row = (await screen.findByRole("rowheader", { name: /ChatGPT/ })).closest("tr")!
    expect(row).toHaveTextContent("90 signed up9$310.00$62.10$55.00$27.54$0.00$0.00at once58%")
    expect(screen.getByRole("rowheader", { name: /Google Ads/ }).closest("tr")!).toHaveTextContent("$600.00$100.003.4—")
    const few = screen.getByRole("rowheader", { name: /Direct/ }).closest("tr")!
    expect(few).toHaveTextContent("Few customers yet")
    expect(few).toHaveTextContent("———")
    // Nine people are no share of anything.
    expect(few).not.toHaveTextContent("33%")
    expect(screen.getByText(/Ad spend last entered/)).toHaveTextContent("2 Nov 2026")
    // Whatever the dates above are, it is of all time, and says so.
    expect(screen.getByText(/^Since the beginning, whatever period is chosen on this page/)).toBeInTheDocument()
  })

  it("has no time to pay back for a channel nobody paid from, and no day before the spend was read", async () => {
    const other = { ...SOURCES, sources: [value({ source: "email", payers: 0, spend: 0 })] }
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/analytics/ad-spend")) return new Response(JSON.stringify({ error: { message: "down" } }), { status: 500 })
      return new Response(JSON.stringify(String(url).includes("/analytics/sources") ? { data: other } : answerFor(url)), { status: 200 })
    })
    renderPage()
    expect((await screen.findByRole("rowheader", { name: /Email/ })).closest("tr")!).not.toHaveTextContent("at once")
    expect(screen.getByText(/Ad spend last entered/)).toHaveTextContent("Ad spend last entered: —")
  })

  it("is not there where a deployment pays for everybody", async () => {
    edition.payer = true
    renderPage()
    await screen.findByRole("heading", { level: 1 })
    expect(screen.queryByRole("region", { name: "Value by channel" })).toBeNull()
  })

  it("shows the months, of everyone or of one channel, and says nothing of a month that is too young", async () => {
    renderPage()
    expect(await screen.findByRole("rowheader", { name: "Aug 2026" })).toBeInTheDocument()
    const sep = screen.getByRole("rowheader", { name: "Sep 2026" }).closest("tr")!
    expect([...sep.querySelectorAll("td")].map((td) => td.textContent?.match(/^\d+%?/)?.[0] ?? "")).toEqual(["233", "55%", ""])
    expect(sep.querySelector('[aria-label="Too early to say"]')).not.toBeNull()
    // Three of the 142 who signed up in August have lived through a third month: they do not speak for it.
    expect(screen.queryByRole("columnheader", { name: "Month 3" })).toBeNull()
    const cells = (month: string) => [...screen.getByRole("rowheader", { name: month }).closest("tr")!.querySelectorAll("td")].map((td) => td.textContent?.match(/^\d+%?/)?.[0] ?? "")
    expect(cells("Aug 2026")).toEqual(["142", "61%", "44%"])
    fireEvent.click(screen.getByRole("button", { name: "ChatGPT" }))
    expect(screen.queryByRole("rowheader", { name: "Sep 2026" })).toBeNull()
    expect(cells("Aug 2026").slice(0, 2)).toEqual(["40", "75%"])
  })

  it("takes a month's ad spend", async () => {
    renderPage()
    await screen.findByRole("rowheader", { name: /ChatGPT/ })
    fireEvent.click(screen.getByRole("button", { name: "Enter ad spend" }))
    fireEvent.change(await screen.findByLabelText("Dollars"), { target: { value: "1,250.50" } })
    fireEvent.change(screen.getByRole("combobox", { name: "Channel" }), { target: { value: "paid-search:google" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT")
      expect(JSON.parse(String((put![1] as RequestInit).body))).toMatchObject({ of: "paid-search:google", usd: 1250.5, month: expect.stringMatching(/^20\d{2}-\d{2}$/) })
    })
  })

  it("is not there without credits", async () => {
    edition.credits = false
    renderPage()
    await screen.findByText("10,000")
    expect(screen.queryByText("Value by channel")).toBeNull()
  })
})

describe("funnel copy", () => {
  it("narrows the bars and never widens one below another", () => {
    const widths = barWidths([10_000, 800, 900, 230, 46, 23])
    expect(widths[0]).toBe(100)
    widths.slice(1).forEach((w, i) => expect(w).toBeLessThanOrEqual(widths[i]!))
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(22)
  })

  it("rates each step on the last one counted in full, by the server's coverage alone", () => {
    const at = (counts: number[], coverage: readonly ("whole" | "since" | "none" | "unknown")[]) =>
      counts.map((count, i) => ({ key: ACCOUNTS.steps[i]!.key, count, coverage: coverage[i]!, measuredFrom: null }))
    const rows = accountStepRows(at([10, 8, 5, 0, 2, 1], ["whole", "whole", "whole", "none", "since", "whole"]))
    expect(rows.map((r) => r.rate)).toEqual([null, 0.8, 0.625, null, null, 0.2])
    // Each bar is drawn from its own count; one not counted at all has none.
    expect(rows.map((r) => r.barCount)).toEqual([10, 8, 5, 0, 2, 1])
    // The count alone decides nothing: 0 counted in full is a step.
    expect(accountStepRows(at([10, 8, 5, 0, 2, 1], ["whole", "whole", "whole", "whole", "whole", "whole"])).map((r) => r.rate)).toEqual([
      null, 0.8, 0.625, 0, null, 0.5,
    ])
  })

  it("draws a partial bar from its own count, and never lets it narrow the bars after it", () => {
    // 100 → 64 (partial: 9) → 49: the partial bar is its own width, the next is capped by the last whole bar only.
    const widths = barWidths([100, 64, 9, 49], 22, [true, true, false, true])
    expect(widths).toEqual([100, 80, 30, 70])
    // Never wider than the last whole bar above it.
    expect(barWidths([100, 25, 64], 22, [true, true, false])).toEqual([100, 50, 50])
  })

  it("says what a number does not cover", () => {
    expect(coverageText({ coverage: "whole", measuredFrom: "2026-01-01T00:00:00.000Z" })).toBeNull()
    expect(coverageText({ coverage: "since", measuredFrom: "2026-11-29T10:00:00.000Z" })).toBe("counted since 29 Nov 2026")
    expect(coverageText({ coverage: "none", measuredFrom: null })).toBe("not measured yet")
    expect(coverageText({ coverage: "unknown", measuredFrom: null })).toBe("since when is not known right now")
  })

  it("refuses a range that ends before it starts", () => {
    expect(rangeOfDays("2026-11-26", "2026-11-01")).toBeNull()
    expect(rangeOfDays("2026-11-26", "2026-11-26")).not.toBeNull()
  })

  it("reads the range as UTC days, both included", () => {
    expect(rangeOfDays("2026-12-02", "2026-12-07")).toEqual({ from: "2026-12-02T00:00:00.000Z", to: "2026-12-08T00:00:00.000Z" })
    expect(rangeOfDays("2026-02-30x", "2026-12-07")).toBeNull()
  })
})
