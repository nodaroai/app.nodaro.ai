import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { PricingExperiment } from "../experiment"
import { axeViolations } from "@/test/axe"

vi.mock("@/lib/api", () => ({ getAuthHeaders: () => ({}) }))

it("puts first subscriptions first, excludes prior subscribers and keeps credit revenue out of conversion", async () => {
  const empty = {
    buyers: 0,
    payments: 0,
    cents: 0,
    refunds: 0,
    firstSubscribers: 0,
  }
  const first = {
    ...empty,
    buyers: 1,
    payments: 1,
    cents: 1200,
    firstSubscribers: 1,
  }
  const topup = { ...empty, buyers: 1, payments: 3, cents: 12500 }
  const amounts = {
    first: empty,
    topup,
    change: empty,
    repeat: empty,
    total: topup,
    refund: empty,
  }
  const qc = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  qc.setQueryData(["admin", "pricing-rollout", ""], {
    revision: 1,
    since: "2026-12-30T23:17:00Z",
    until: "2027-01-01T06:45:00Z",
    bPercent: 0,
    subscriberPack: false,
    sales: {
      ...amounts,
      first,
      total: { ...first, buyers: 2, payments: 4, cents: 13700 },
      attributed: topup,
      earlier: first,
      expired: empty,
      untracked: empty,
      checkout: 1,
      mounted: 1,
      upgrades: 0,
      unverified: 0,
    },
    report: {
      A: {
        visitors: 8,
        eligible: 7,
        viewers: {
          guests: 3,
          newAccounts: 4,
          existingAccounts: 0,
          subscribers: 1,
          former: 0,
        },
        converted: { guests: 0, newAccounts: 0, existingAccounts: 0 },
        firstCents: 0,
        newSubscribers: 0,
        amounts,
        steps: {},
        upgrades: 0,
      },
    },
  })
  const { container } = render(
    <QueryClientProvider client={qc}>
      <PricingExperiment />
    </QueryClientProvider>
  )
  expect(screen.getByText("31 Dec 2026, 01:17")).toBeTruthy()
  expect(screen.getByText("1 · $12.00")).toBeTruthy()
  expect(screen.getByText(/Viewed before this period 1/)).toBeTruthy()
  const card = within(screen.getByText("0 / 7 (0.00%)").parentElement!.parentElement!)
  expect(card.getByText("0 / 3 (0.00%)")).toBeTruthy()
  expect(card.getByText("0 / 4 (0.00%)")).toBeTruthy()
  expect(card.queryByText(/top-up|125\.00/i)).toBeNull()
  expect(screen.getByText(/Top-ups · Buyers 1 · Payments 3/)).toBeTruthy()
  expect(await axeViolations(container)).toEqual([])
})

it("defaults to seven days and changes the report without saving a pricing change", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      revision: 1,
      bPercent: 0,
      subscriberPack: false,
      report: {},
      since: null,
    })
  )
  vi.stubGlobal("fetch", fetcher)
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PricingExperiment />
      </QueryClientProvider>
    )
    await screen.findByText("First subscriptions")
    expect(screen.getByRole("button", { name: "Last 7 days" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByText("Last 48 hours"))
    await screen.findByText("First subscriptions")
    expect(fetcher).toHaveBeenLastCalledWith(
      expect.stringContaining("?range=48h"),
      expect.objectContaining({ method: "GET" })
    )
    fireEvent.click(screen.getByText("Custom dates"))
    fireEvent.change(screen.getByLabelText("Start date"), {
      target: { value: "2025-02-01" },
    })
    fireEvent.change(screen.getByLabelText("End date (inclusive)"), {
      target: { value: "2025-02-03" },
    })
    fireEvent.click(screen.getByText("Apply dates"))
    await screen.findByText("First subscriptions")
    expect(fetcher).toHaveBeenLastCalledWith(
      expect.stringContaining("?range=custom&from=2025-02-01&to=2025-02-03"),
      expect.objectContaining({ method: "GET" })
    )
  } finally {
    vi.unstubAllGlobals()
  }
})
