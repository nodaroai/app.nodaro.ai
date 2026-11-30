/**
 * The Funnel page: the steps as narrowing bars with a plain sentence between
 * them, the biggest drop called out, the three channel cards, and a channel
 * chip that asks the server for the channels it stands for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { FunnelView } from "@/ee/components/admin/journey/types"
import { barWidths, rangeOfDays } from "../funnel-copy"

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
}

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(VIEW), { status: 200, headers: { "content-type": "application/json" } }))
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
    const first = new URL(String(fetchMock.mock.calls[0]?.[0]), "http://x")
    expect(first.pathname).toBe("/v1/admin/journey/funnel")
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
      const body = String(url).includes("/analytics/sources") ? { data: SOURCES } : String(url).includes("/analytics/ad-spend") ? { data: [{ month: "2026-10", of: "paid-search:google", usd: 600, updatedAt: "2026-11-02T09:00:00Z" }] } : VIEW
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
      return new Response(JSON.stringify(String(url).includes("/analytics/sources") ? { data: other } : VIEW), { status: 200 })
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

  it("refuses a range that ends before it starts", () => {
    expect(rangeOfDays("2026-11-26", "2026-11-01")).toBeNull()
    expect(rangeOfDays("2026-11-26", "2026-11-26")).not.toBeNull()
  })
})
