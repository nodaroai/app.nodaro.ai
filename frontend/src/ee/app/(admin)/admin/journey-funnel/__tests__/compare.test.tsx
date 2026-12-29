/**
 * Picking days in one press, and every number of the page set against the
 * same days 7, 14 and 21 days before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { AccountChainView, AccountFunnelView, AccountStep, SiteStepsView } from "@/ee/components/admin/journey/types"
import { changeOf, changeText, referencesOf } from "../compare"
import { daysIn, presetOf, presetRange, shiftDays, stepRange } from "../range-presets"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: false }, isLoading: false }) }))
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true, hasCredits: () => false }))

import AdminJourneyFunnelPage from "../page"
import { Deltas } from "../deltas"
import { RangeInputs } from "../funnel-filters"

describe("the days in one press", () => {
  // A Monday.
  const today = "2026-12-07"

  it("gives each preset's days, both ends included, a week from Monday to Sunday", () => {
    const days = (id: Parameters<typeof presetRange>[0]) => Object.values(presetRange(id, today)).join(" → ")
    expect(days("today")).toBe("2026-12-07 → 2026-12-07")
    expect(days("yesterday")).toBe("2026-12-06 → 2026-12-06")
    expect(days("last-7")).toBe("2026-12-01 → 2026-12-07")
    expect(days("last-14")).toBe("2026-11-24 → 2026-12-07")
    expect(days("last-30")).toBe("2026-11-08 → 2026-12-07")
    expect(days("this-week")).toBe("2026-12-07 → 2026-12-07")
    expect(days("last-week")).toBe("2026-11-30 → 2026-12-06")
    expect(days("this-month")).toBe("2026-12-01 → 2026-12-07")
    expect(days("last-month")).toBe("2026-11-01 → 2026-11-30")
    // A Sunday belongs to the week of the Monday before it.
    expect(presetRange("this-week", "2026-12-06")).toEqual({ fromDay: "2026-11-30", toDay: "2026-12-06" })
    // January's last month is December of the year before.
    expect(presetRange("last-month", "2027-01-15")).toEqual({ fromDay: "2026-12-01", toDay: "2026-12-31" })
  })

  it("knows the preset the days are, and none for other days", () => {
    expect(presetOf({ fromDay: "2026-11-30", toDay: "2026-12-06" }, today)).toBe("last-week")
    expect(presetOf({ fromDay: "2026-11-29", toDay: "2026-12-06" }, today)).toBeNull()
  })

  it("steps a range by its own length, and never past today", () => {
    const week = { fromDay: "2026-11-23", toDay: "2026-11-29" }
    expect(daysIn(week)).toBe(7)
    expect(stepRange(week, -1, today)).toEqual({ fromDay: "2026-11-16", toDay: "2026-11-22" })
    expect(stepRange(week, 1, today)).toEqual({ fromDay: "2026-11-30", toDay: "2026-12-06" })
    expect(stepRange({ fromDay: "2026-12-01", toDay: "2026-12-07" }, 1, today)).toBeNull()
    expect(stepRange({ fromDay: "2026-12-06", toDay: "2026-12-06" }, 1, today)).toEqual({ fromDay: "2026-12-07", toDay: "2026-12-07" })
    expect(shiftDays({ fromDay: "2026-03-01", toDay: "2026-03-01" }, -1)).toEqual({ fromDay: "2026-02-28", toDay: "2026-02-28" })
  })

  it("picks a preset, steps back and forward, and still takes two dates", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"))
    try {
      const onChange = vi.fn()
      render(<RangeInputs fromDay="2026-11-23" toDay="2026-11-29" onChange={onChange} />)
      expect(screen.getByText("7 days")).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Last week" }))
      expect(onChange).toHaveBeenLastCalledWith({ fromDay: "2026-11-30", toDay: "2026-12-06" })
      fireEvent.click(screen.getByRole("button", { name: "The 7 days before" }))
      expect(onChange).toHaveBeenLastCalledWith({ fromDay: "2026-11-16", toDay: "2026-11-22" })
      fireEvent.click(screen.getByRole("button", { name: "The 7 days after" }))
      expect(onChange).toHaveBeenLastCalledWith({ fromDay: "2026-11-30", toDay: "2026-12-06" })
      fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-29" } })
      expect(onChange).toHaveBeenLastCalledWith({ fromDay: "2026-11-29", toDay: "2026-11-29" })
      expect(screen.getByRole("button", { name: "Last week" })).toHaveAttribute("aria-pressed", "false")
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows the pressed preset and stops at today", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"))
    try {
      render(<RangeInputs fromDay="2026-12-07" toDay="2026-12-07" onChange={() => {}} />)
      expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true")
      expect(screen.getByText("1 day")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "The 1 day after" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "The 1 day before" })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("the same days earlier", () => {
  it("moves the days and the instants back 7, 14 and 21 days, and reads the accounts as they stood then", () => {
    const now = Date.parse("2026-12-07T10:00:00.000Z")
    const refs = referencesOf({ fromDay: "2026-12-01", toDay: "2026-12-07" }, { from: "2026-12-01T00:00:00.000Z", to: "2026-12-08T00:00:00.000Z" }, now)
    expect(refs.map((r) => r.offset)).toEqual([7, 14, 21])
    expect(refs[0]).toEqual({
      offset: 7,
      days: { fromDay: "2026-11-24", toDay: "2026-11-30" },
      range: { from: "2026-11-24T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" },
      asOf: "2026-11-30T10:00:00.000Z",
    })
    expect(refs[2]?.days).toEqual({ fromDay: "2026-11-10", toDay: "2026-11-16" })
    expect(refs[2]?.asOf).toBe("2026-11-16T10:00:00.000Z")
  })

  it("says the change as a share of the earlier number, and nothing where there is none to tell", () => {
    expect(changeText(changeOf(112, 100))).toBe("+12%")
    expect(changeText(changeOf(97, 100))).toBe("−3%")
    expect(changeText(changeOf(100, 100))).toBe("0%")
    expect(changeText(changeOf(4400, 1000))).toBe("+340%")
    expect(changeText(changeOf(5, 0))).toBe("—")
    expect(changeText(changeOf(null, 100))).toBe("—")
    expect(changeText(changeOf(100, null))).toBe("—")
    // A percentage against a percentage is the same sum: 40% after 50% is a fifth less.
    expect(changeText(changeOf(0.4, 0.5))).toBe("−20%")
  })

  it("puts the three changes side by side under a number, the earlier number in each one's title", () => {
    render(<Deltas current={120} earlier={[{ offset: 7, value: 100 }, { offset: 14, value: 150 }, { offset: 21, value: null }]} />)
    const line = screen.getByTestId("deltas")
    expect(line).toHaveTextContent("7d +20%14d −20%21d —")
    expect(within(line).getByTitle("7 days before: 100")).toBeInTheDocument()
    expect(within(line).getByTitle("21 days before: not counted over these days")).toBeInTheDocument()
  })

  it("compares a number's rate on the step before when percentages are compared, and says so", () => {
    // 20 of 50 now after 10 of 20 then: twice the count, a fifth less of the step before.
    const earlier = [{ offset: 7, value: 10 }, { offset: 14, value: 20 }, { offset: 21, value: 5 }]
    const rate = { current: 0.4, earlier: [{ offset: 7, value: 0.5 }, { offset: 14, value: 0.4 }, { offset: 21, value: null }] }
    const { rerender } = render(<Deltas current={20} earlier={earlier} rate={rate} compare="share" />)
    const line = screen.getByTestId("deltas")
    expect(line).toHaveTextContent("rate7d −20%14d 0%21d —")
    expect(within(line).getByTitle("7 days before: 50% of the step before; count 10")).toBeInTheDocument()
    expect(within(line).getByTitle("21 days before: no rate of the same step; count 5")).toBeInTheDocument()
    // Comparing counts, the same line is of the count.
    rerender(<Deltas current={20} earlier={earlier} rate={rate} compare="count" />)
    expect(screen.getByTestId("deltas")).toHaveTextContent("7d +100%14d 0%21d +300%")
    // A number with no rate keeps its count's change, with no "rate" before it.
    rerender(<Deltas current={20} earlier={earlier} rate={{ current: null, earlier: [] }} compare="share" />)
    expect(screen.getByTestId("deltas")).toHaveTextContent("7d +100%14d 0%21d +300%")
    rerender(<Deltas current={20} earlier={earlier} compare="share" />)
    expect(screen.getByTestId("deltas")).toHaveTextContent("7d +100%14d 0%21d +300%")
  })
})

const WHOLE = { coverage: "whole", measuredFrom: null } as const
const KEYS = ["signed_up", "credits_granted", "first_generation", "pricing_opened", "checkout_started", "paid"] as const
const steps = (counts: readonly number[]): AccountStep[] => KEYS.map((key, i) => ({ key, count: counts[i]!, ...WHOLE }))
const chainOf = (counts: readonly number[], asOf: string | null = null): AccountChainView => ({
  unavailable: false,
  range: { from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z", previousFrom: "2026-11-23T00:00:00.000Z" },
  window: 7,
  asOf,
  steps: steps(counts),
  ever: steps(counts),
  own: steps(counts),
  unfinished: 0,
  biggestDrop: null,
})
const accountsOf = (counts: readonly number[]): AccountFunnelView => ({
  unavailable: false,
  range: { from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z", previousFrom: "2026-11-23T00:00:00.000Z" },
  window: 7,
  steps: steps(counts),
  ever: steps(counts),
  revenue: [],
  revenueMeasured: WHOLE,
  stepsSince: null,
  unfinished: 0,
  products: [],
  weeks: [],
  weeksMeasured: { signed_up: WHOLE, credits_granted: WHOLE, first_generation: WHOLE, pricing_opened: WHOLE, checkout_started: WHOLE, paid: WHOLE },
  biggestDrop: null,
})
const mark = { coverage: "whole", countedFrom: "2026-10-01" } as const
/** The sign-in outcomes, not sent by any page in these days. */
const NOT_YET = { coverage: "none", countedFrom: null } as const
const siteOf = (visitors: number, reachedSignIn: number, opened: number): SiteStepsView => ({
  unavailable: false,
  markCoverage: { visit: mark, signin_shown: mark, signin_tried: NOT_YET, signin_error: NOT_YET, signin_closed: NOT_YET, pricing_open: mark, service_open: mark, service_touch: mark, generate_blocked: mark, resumed_run: mark, signup: mark, held_back: mark },
  visitors,
  reachedSignIn,
  pricingOpened: 0,
  heldBack: 0,
  heldBackClaimedSignedIn: 0,
  signInReasons: [],
  signups: { total: 0, countedVisitor: 50, afterBlocked: [] },
  services: [{ service: "create-video", opened, touched: 0, blocked: 0, signedUpAfterBlocked: 0, ranAfterSignIn: 0, newAccountsRan: 0, newAccountsRanMissing: null, ranCountedUnder: null, ranIncludes: [], flagged: false, biggestDrop: null }],
  returning: { visitors: 0 },
  consentRate: null,
  consentRateMissing: "too-few",
  consentFromDay: null,
  consentByCountry: null,
  unique: null,
})

describe("every section set against the same days earlier", () => {
  const fetchMock = vi.fn()
  const WEEK = { fromDay: "2026-11-30", toDay: "2026-12-06" }
  const RANGE = { from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" }
  const urls = (path: string) => fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x")).filter((u) => u.pathname === path)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-07T10:02:00Z"))
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: unknown) => {
      const u = new URL(String(url), "http://x")
      const from = u.searchParams.get("from") ?? ""
      // The days picked, then 7, 14 and 21 days before them.
      const at = ["2026-11-30", "2026-11-23", "2026-11-16", "2026-11-09"].findIndex((d) => from.startsWith(d))
      const body =
        u.pathname === "/v1/admin/journey/chain"
          ? [chainOf([280, 200, 100, 40, 20, 10]), chainOf([250, 200, 80, 40, 10, 5], "x"), chainOf([140, 100, 50, 20, 10, 5], "x"), chainOf([0, 0, 0, 0, 0, 0], "x")][at]
          : u.pathname === "/v1/admin/journey/site-steps"
            ? [siteOf(2000, 500, 120), siteOf(1600, 500, 100), siteOf(1000, 250, 0), siteOf(4000, 1000, 240)][at]
            : u.pathname === "/v1/admin/journey/accounts"
              ? [accountsOf([280, 200, 100, 40, 20, 10])][at]
              : { unavailable: true }
      return new Response(JSON.stringify(body ?? { unavailable: true }), { status: 200, headers: { "content-type": "application/json" } })
    })
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const wrap = (node: React.ReactNode) =>
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>)

  it("reads the earlier accounts as they stood 7, 14 and 21 days ago, at a moment that holds still", async () => {
    const { ChainWithReferences } = await import("./chain-with-references")
    wrap(<ChainWithReferences days={WEEK} range={RANGE} />)
    await screen.findByTestId("gate-paid-21")
    await waitFor(() => expect(urls("/v1/admin/journey/chain")).toHaveLength(4))
    expect(urls("/v1/admin/journey/chain").map((u) => [u.searchParams.get("from"), u.searchParams.get("asOf")]).sort()).toEqual([
      ["2026-11-09T00:00:00.000Z", "2026-11-16T10:00:00.000Z"],
      ["2026-11-16T00:00:00.000Z", "2026-11-23T10:00:00.000Z"],
      ["2026-11-23T00:00:00.000Z", "2026-11-30T10:00:00.000Z"],
      ["2026-11-30T00:00:00.000Z", null],
    ])
    expect(urls("/v1/admin/journey/site-steps").map((u) => u.searchParams.get("from")).sort()).toEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"])
  })

  it("gives each gate its earlier percentage and its change as a share of it, with the count below", async () => {
    const { ChainWithReferences } = await import("./chain-with-references")
    wrap(<ChainWithReferences days={WEEK} range={RANGE} />)
    const cell = async (key: string, offset: number) => (await screen.findByTestId(`gate-${key}-${offset}`)).textContent
    // The first step has no percentage: its count and the change.
    await waitFor(async () => expect(await cell("visitors", 7)).toBe("1,600+25%"))
    // 500 of 2,000 saw the sign-in window now, 500 of 1,600 then: the same count, a smaller share.
    expect(await cell("signin_shown", 7)).toBe("31%−20%count 500 · 0%")
    // 280 of the 500 that saw the sign-in window now, 250 of 500 then.
    expect(await cell("signed_up", 7)).toBe("≈ 50%+12%count 250 · +12%")
    // 100 of 200 made something now, 80 of 200 then.
    expect(await cell("first_generation", 7)).toBe("40%+25%count 80 · +25%")
    // Twice the payments, the same share of the checkouts.
    expect(await cell("paid", 14)).toBe("50%0%count 5 · +100%")
    // Twice the new accounts of a window twice as large: the count doubled, the share did not move.
    expect(await cell("signed_up", 14)).toBe("≈ 56%0%count 140 · +100%")
    // Nobody signed up 21 days before: no change to tell, and its share was of another step, so no change of it either.
    expect(await cell("paid", 21)).toBe("0—")
  })

  it("switches the earlier columns to counts: the count, its change, and the percentage's change below", async () => {
    const { ChainWithReferences } = await import("./chain-with-references")
    wrap(<ChainWithReferences days={WEEK} range={RANGE} />)
    const cell = async (key: string, offset: number) => (await screen.findByTestId(`gate-${key}-${offset}`)).textContent
    await screen.findByTestId("gate-paid-21")
    expect(screen.getByRole("button", { name: "Percentages" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Counts" }))
    await waitFor(async () => expect(await cell("signed_up", 7)).toBe("250+12%percentage +12%"))
    expect(await cell("visitors", 14)).toBe("1,000+100%")
    expect(await cell("visitors", 21)).toBe("4,000−50%")
    expect(await cell("first_generation", 7)).toBe("80+25%percentage +25%")
    expect(await cell("paid", 14)).toBe("5+100%percentage 0%")
    expect(await cell("paid", 21)).toBe("0—")
  })

  it("sets the visitor bars, each service and each account step of the page against the earlier days", async () => {
    vi.setSystemTime(new Date("2026-12-07T10:02:00Z"))
    wrap(<AdminJourneyFunnelPage />)
    fireEvent.click(await screen.findByRole("button", { name: "Last week" }))
    expect(screen.getByTestId("compare-note")).toHaveTextContent("The comparisons below use the same days 7, 14 and 21 days before")
    expect(screen.getByTestId("compare-note")).not.toHaveTextContent("Today is not over yet")
    const visitors = await screen.findByRole("region", { name: "Visitors (every visitor, no cookies)" })
    const bars = within(visitors).getByRole("list", { name: "Visitor steps" })
    await waitFor(() => expect(within(bars).getAllByTestId("deltas")[0]).toHaveTextContent("7d +25%14d +100%21d −50%"))
    const video = within(visitors).getByRole("rowheader", { name: "Create Video" }).closest("tr")!
    // Opened by 120 now; by 100, by none and by 240 before.
    expect(video.querySelector("td")).toHaveTextContent("1207d +20%14d —21d −50%")
    // The one switch of the page compares percentages first. A bar with a rate on the bar before it is compared by
    // that rate: 500 of 2,000 reached the sign-in now, 500 of 1,600, 250 of 1,000 and 1,000 of 4,000 before.
    expect(screen.getByRole("button", { name: "Percentages" })).toHaveAttribute("aria-pressed", "true")
    expect(within(bars).getAllByTestId("deltas")[1]).toHaveTextContent("rate7d −20%14d 0%21d 0%")
    expect(within(bars).getByTitle("7 days before: 31% of the step before; count 500")).toBeInTheDocument()
    // The last bar is in accounts and has no rate: its count.
    expect(within(bars).getAllByTestId("deltas")[2]).toHaveTextContent("7d 0%14d 0%21d 0%")
    const accounts = await screen.findByRole("list", { name: "Account steps" })
    const step = (i: number) => within(accounts).getAllByTestId("deltas")[i]
    // The first step has no step before it: its count. Nobody signed up 21 days before.
    await waitFor(() => expect(step(0)).toHaveTextContent("7d +12%14d +100%21d —"))
    // 200 of 280 took the credits now; 200 of 250 and 100 of 140 before, and of nobody 21 days before.
    expect(step(1)).toHaveTextContent("rate7d −11%14d 0%21d —")
    // 100 of 280 signups requested a run, against 80 of 250 and 50 of 140.
    expect(step(2)).toHaveTextContent("rate7d +12%14d 0%21d —")
    // Comparing counts, every line is of its count again, and so are the columns of the whole path.
    fireEvent.click(screen.getByRole("button", { name: "Counts" }))
    expect(within(bars).getAllByTestId("deltas")[1]).toHaveTextContent("7d 0%14d +100%21d −50%")
    expect(step(1)).toHaveTextContent("7d 0%14d +100%21d —")
    expect(step(2)).toHaveTextContent("7d +25%14d +100%21d —")
    expect(await screen.findByTestId("gate-signed_up-7")).toHaveTextContent("250+12%percentage +12%")
    fireEvent.click(screen.getByRole("button", { name: "Percentages" }))
    fireEvent.click(screen.getByRole("button", { name: "Today" }))
    expect(screen.getByTestId("compare-note")).toHaveTextContent("Today is not over yet")
  })
})
