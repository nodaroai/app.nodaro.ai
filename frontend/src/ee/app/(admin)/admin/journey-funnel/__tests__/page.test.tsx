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
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true }))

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
afterEach(() => vi.unstubAllGlobals())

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
