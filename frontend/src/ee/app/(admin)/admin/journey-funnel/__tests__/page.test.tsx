/**
 * The Funnel page: the steps as narrowing bars with a plain sentence between
 * them, the biggest drop called out, the three channel cards, and a channel
 * chip that asks the server for the channels it stands for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { AccountFunnelView, FunnelView } from "@/ee/components/admin/journey/types"
import { accountFunnelSearch } from "@/ee/components/admin/journey/api"
import { accountStepRows, barWidths, coverageText, rangeOfDays } from "../funnel-copy"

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
    { week: "2026-11-02", signedUp: 201, creditsGranted: 150, firstGeneration: 71, checkoutStarted: 9, paid: 4, finished: true },
    { week: "2026-11-23", signedUp: 188, creditsGranted: 133, firstGeneration: 60, checkoutStarted: 7, paid: 3, finished: false },
  ],
  biggestDrop: { from: "first_generation", to: "checkout_started", lost: 257, rate: 0.15 },
}

/** The account funnel's answer for its route, the consented funnel's for every other. */
const answerFor = (url: unknown): unknown => (String(url).includes("/journey/accounts") ? ACCOUNTS : VIEW)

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
    answerAccounts(() => new Response(JSON.stringify({ ...ACCOUNTS, steps, ever, revenueMeasured: { coverage: "since", measuredFrom: "2026-11-29T11:00:00.000Z" } }), { status: 200 }))
    renderPage()
    const s = await section()
    expect(await within(s).findByText("counted since 29 Nov 2026")).toBeInTheDocument()
    // Checkout gets no rate; paid is 19 of the 301 who made something.
    expect(within(s).getAllByText(/of the step before/).map((n) => n.textContent)).toEqual([
      "79% of the step before", "47% of the step before", "6% of the step before",
    ])
    expect(within(s).getByText("Revenue is counted since 29 Nov 2026.")).toBeInTheDocument()
    expect(within(s).getByText("Opened checkout is counted since 29 Nov 2026: earlier weeks miss it.")).toBeInTheDocument()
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

  it("says from when visits are recorded, under the renamed section of visitors who allowed tracking", async () => {
    renderPage()
    expect(await screen.findByRole("heading", { name: "Visitors who allowed tracking" })).toBeInTheDocument()
    expect(
      await screen.findByText("Visits are recorded from 29 November 2026 and only for visitors who said yes. A range that starts earlier shows the same numbers."),
    ).toBeInTheDocument()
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
    // A step not counted in full keeps the width of the step before it.
    expect(rows.map((r) => r.barCount)).toEqual([10, 8, 5, 5, 5, 1])
    // The count alone decides nothing: 0 counted in full is a step.
    expect(accountStepRows(at([10, 8, 5, 0, 2, 1], ["whole", "whole", "whole", "whole", "whole", "whole"])).map((r) => r.rate)).toEqual([
      null, 0.8, 0.625, 0, null, 0.5,
    ])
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
})
