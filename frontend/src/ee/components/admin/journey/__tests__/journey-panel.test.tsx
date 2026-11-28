/**
 * The Journey panel in a user's opened row: the summary, the four cards, the
 * exact term only from the ad, the estimate only when there is one, the
 * same-device link from the linkage marks, and the visits in Israel time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { UserJourney } from "../types"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true }))

import { JourneyPanel } from "../journey-panel"

const USER = "33333333-3333-4333-8333-333333333333"

const JOURNEY: UserJourney = {
  unavailable: false,
  user: { id: USER, email: "a@example.com", createdAt: "2026-11-26T07:22:00.000Z", firstTouch: { channel: "paid-search", at: null }, lastTouch: null },
  arrival: {
    channel: "paid-search",
    source: "google",
    medium: "cpc",
    campaign: "journey-test",
    site: "nodaro.ai",
    landingPath: "/ai-video-generator",
    referrerHost: "google.com",
    clickIdKind: "gclid",
    at: "2026-11-26T07:14:00.000Z",
  },
  search: { term: "ai video", fromAd: true },
  estimatedQueries: null,
  where: { country: "IL", device: "desktop" },
  timing: {
    visits: 2,
    firstVisitAt: "2026-11-26T07:14:00.000Z",
    signedUpAt: "2026-11-26T07:22:00.000Z",
    paidAt: "2026-11-26T09:06:00.000Z",
    signupAfterMs: 8 * 60_000,
    paidAfterMs: 112 * 60_000,
  },
  paid: { amount: 12, currency: "usd", item: "basic" },
  visits: [
    {
      id: "s1",
      startedAt: "2026-11-26T07:14:00.000Z",
      channel: "paid-search",
      source: "google",
      campaign: "journey-test",
      site: "nodaro.ai",
      landingPath: "/ai-video-generator",
      referrerHost: "google.com",
      items: [
        { kind: "page", at: "2026-11-26T07:14:00.000Z", site: "nodaro.ai", path: "/ai-video-generator", title: null },
        { kind: "event", at: "2026-11-26T07:22:00.000Z", name: "signup", props: {} },
      ],
    },
    {
      id: "s2",
      startedAt: "2026-11-26T09:02:00.000Z",
      channel: "direct",
      source: null,
      campaign: null,
      site: "nodaro.ai",
      landingPath: "/pricing",
      referrerHost: null,
      items: [{ kind: "event", at: "2026-11-26T09:06:00.000Z", name: "paid", props: { amount: 12, currency: "usd" } }],
    },
  ],
  truncated: false,
}

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function serve(body: unknown) {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }))
}

function renderPanel(props: Partial<Parameters<typeof JourneyPanel>[0]> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <JourneyPanel userId={USER} email="a@example.com" {...props} />
    </QueryClientProvider>,
  )
}

describe("JourneyPanel", () => {
  it("reads the account's journey and shows the summary, cards and visits", async () => {
    serve(JOURNEY)
    renderPanel()
    expect(await screen.findByText(/Came from a Google ad \(campaign "journey-test"\) after searching "ai video"/)).toBeInTheDocument()
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/v1/admin/users/${USER}/journey`)
    expect(screen.getByText("Paid search")).toBeInTheDocument()
    expect(screen.getByText("Exact, from the ad")).toBeInTheDocument()
    expect(screen.getByText("Israel · Computer")).toBeInTheDocument()
    expect(screen.getByText("2 visits")).toBeInTheDocument()
    // Israel time: 07:14 UTC is 09:14.
    expect(screen.getByText("09:14")).toBeInTheDocument()
    expect(screen.getByText("Signed up")).toBeInTheDocument()
    expect(screen.getByText("Paid $12")).toBeInTheDocument()
    expect(screen.getByText(/Visit 2 · same day/)).toBeInTheDocument()
    expect(screen.queryByText(/Estimated searches/)).toBeNull()
  })

  it("shows Search Console's estimate, labelled as one, for an organic arrival", async () => {
    serve({ ...JOURNEY, search: null, estimatedQueries: ["ai video generator", "text to video ai"] })
    renderPanel()
    expect(await screen.findByText("Estimated searches (an estimate only)")).toBeInTheDocument()
    expect(screen.getByText("text to video ai")).toBeInTheDocument()
  })

  it("links to the recordings, and opens the map on the same-device accounts", async () => {
    serve(JOURNEY)
    const onShowOnMap = vi.fn()
    renderPanel({
      onShowOnMap,
      linkage: { clusterId: 1, signals: { device: { token: "t", count: 2 }, browser: null, ip: null }, decision: null, reasons: [], signalAt: null },
    })
    await screen.findByText(/Came from/)
    expect(screen.getByRole("link", { name: /Watch their recordings/ })).toHaveAttribute("href", expect.stringContaining("clarity.microsoft.com"))
    fireEvent.click(screen.getByRole("button", { name: "1 more account opened from the same device" }))
    expect(onShowOnMap).toHaveBeenCalledWith("a@example.com")
  })

  it("says so when the journey tables are not on the database yet", async () => {
    serve({ unavailable: true })
    renderPanel()
    expect(await screen.findByText("Journey tracking is not on this database yet.")).toBeInTheDocument()
  })
})
