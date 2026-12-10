/**
 * The whole path in order: every gate from a visit to a payment in one table,
 * each with its share of the step before it or of one step picked for all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { AccountChainView, AccountStep, SiteStepsView } from "@/ee/components/admin/journey/types"
import { gateNumbers, gateRows, gatesOf, shareText, wholePeriodOf, type Gate } from "../chain-gates"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true, hasCredits: () => false }))

import { FunnelChainSection } from "../funnel-chain"

const WHOLE = { coverage: "whole", measuredFrom: null } as const
const KEYS = ["signed_up", "credits_granted", "first_generation", "pricing_opened", "checkout_started", "paid"] as const
const steps = (counts: readonly number[], over: Partial<Record<(typeof KEYS)[number], Partial<AccountStep>>> = {}): AccountStep[] =>
  KEYS.map((key, i) => ({ key, count: counts[i]!, ...WHOLE, ...over[key] }))

const CHAIN: AccountChainView = {
  unavailable: false,
  range: { from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z", previousFrom: "2026-11-23T00:00:00.000Z" },
  window: 7,
  asOf: null,
  steps: steps([280, 200, 100, 40, 20, 10]),
  ever: steps([280, 210, 120, 50, 22, 11]),
  own: steps([280, 200, 104, 66, 21, 12]),
  unfinished: 263,
  biggestDrop: { from: "credits_granted", to: "first_generation", lost: 100, rate: 0.5 },
}

const mark = (coverage: "whole" | "since" | "none", countedFrom: string | null = "2026-10-01") => ({ coverage, countedFrom })
const SITE: SiteStepsView = {
  unavailable: false,
  markCoverage: {
    visit: mark("whole"), signin_shown: mark("whole"), signin_tried: mark("whole"), signin_error: mark("whole"), signin_closed: mark("whole"), pricing_open: mark("whole"), service_open: mark("whole"), service_touch: mark("whole"),
    generate_blocked: mark("whole"), resumed_run: mark("whole"), signup: mark("whole"), held_back: mark("whole"),
  },
  visitors: 2000,
  reachedSignIn: 500,
  pricingOpened: 15,
  heldBack: 0,
  heldBackClaimedSignedIn: 0,
  signInReasons: [],
  signInOutcomes: {
    tried: 420,
    errors: 30,
    closed: 60,
    triedBy: [{ reason: "google", count: 400 }, { reason: "password", count: 25 }],
    errorsBy: [{ reason: "wrong-password", count: 20 }, { reason: "network", count: 10 }],
    closedBy: [{ reason: "product-action", count: 45 }, { reason: "signup-button", count: 15 }],
  },
  signups: { total: 259, countedVisitor: 251, afterBlocked: [] },
  services: [],
  returning: { visitors: 270 },
  consentRate: null,
  consentRateMissing: "too-few",
  consentFromDay: null,
  consentByCountry: null,
  unique: {
    range: { accounts: 400, returning: 120, accountDays: 900 },
    accountsFrom: "2026-11-01",
    periods: [
      { period: "week", start: "2026-11-30", visitors: 1250, visitorsFrom: null, accounts: 400, returning: 120 },
      { period: "month", start: "2026-11-01", visitors: 3000, visitorsFrom: null, accounts: 700, returning: 200 },
    ],
  },
}

const WEEK = { fromDay: "2026-11-30", toDay: "2026-12-06" }
const count = (gates: readonly Gate[], key: string) => gates.find((g) => g.key === key)?.count

describe("the gates of the path", () => {
  it("lists them in order, each in its unit", () => {
    const gates = gatesOf(SITE, CHAIN, WEEK)
    expect(gates.map((g) => [g.key, g.unit, g.count])).toEqual([
      ["visitors", "visitor-days", 2000],
      ["different_visitors", "browsers", 1250],
      ["signin_shown", "visitor-days", 500],
      ["signin_not_tried", "visitor-days", 80],
      ["signin_tried", "visitor-days", 420],
      ["signin_error", "visitor-days", 30],
      // Only the accounts that existed before these days; the new ones are the next row.
      ["signed_in", "accounts", 120],
      ["signed_up", "accounts", 280],
      ["credits_granted", "accounts", 200],
      ["first_generation", "accounts", 100],
      ["pricing_opened", "accounts", 40],
      ["checkout_started", "accounts", 20],
      ["paid", "accounts", 10],
    ])
    expect(gates.find((g) => g.key === "signed_in")?.note).toBe("accounts that signed up before these days and used a site signed in on them")
  })

  it("has different visitors only for days that are exactly a whole week or month", () => {
    expect(wholePeriodOf(SITE.unique!.periods, WEEK)?.period).toBe("week")
    expect(wholePeriodOf(SITE.unique!.periods, { fromDay: "2026-11-01", toDay: "2026-11-30" })?.period).toBe("month")
    expect(wholePeriodOf(SITE.unique!.periods, { fromDay: "2026-11-30", toDay: "2026-12-05" })).toBeNull()
    const part = gatesOf(SITE, CHAIN, { fromDay: "2026-12-01", toDay: "2026-12-06" }).find((g) => g.key === "different_visitors")
    expect(part).toMatchObject({ count: null, whole: false })
    expect(part?.note).toMatch(/whole UTC week/)
  })

  it("says the count of different visitors is switched off, never a zero", () => {
    const off = { ...SITE, unique: { ...SITE.unique!, periods: SITE.unique!.periods.map((p) => ({ ...p, visitors: null })) } }
    expect(gatesOf(off, CHAIN, WEEK).find((g) => g.key === "different_visitors")).toMatchObject({ count: null, note: "not counted: the setting site_steps_unique_periods is off" })
  })

  it("keeps the account steps when the visitor counts cannot be read", () => {
    const gates = gatesOf(null, CHAIN, WEEK)
    expect(count(gates, "visitors")).toBeNull()
    expect(count(gates, "paid")).toBe(10)
  })

  it("says since when the signed-in accounts are recorded, and sets nothing against them", () => {
    const late = { ...SITE, unique: { ...SITE.unique!, accountsFrom: "2026-12-03" } }
    const gate = gatesOf(late, CHAIN, WEEK).find((g) => g.key === "signed_in")
    expect(gate).toMatchObject({ whole: false, note: "accounts that signed up before these days and used a site signed in on them; recorded since 3 Dec 2026" })
  })
})

describe("what the people who saw the sign-in window did there", () => {
  const gate = (site: SiteStepsView | null, key: string) => gatesOf(site, CHAIN, WEEK).find((g) => g.key === key)!

  it("is three parts of that step, numbered under it, in its own unit", () => {
    const gates = gatesOf(SITE, CHAIN, WEEK)
    expect(gateNumbers(gates)).toEqual(["1", "2", "3", "3a", "3b", "3c", "4", "5", "6", "7", "8", "9", "10"])
    expect(gate(SITE, "signin_not_tried")).toMatchObject({ count: 80, unit: "visitor-days", detail: true, whole: true })
    expect(gate(SITE, "signin_not_tried").note).toBe("the window less the tries; 60 of them were seen closing the window (offered by: An action in a product 45 · Sign up button 15); the rest left the page")
    expect(gate(SITE, "signin_tried")).toMatchObject({ count: 420, note: "Google 400 · Email and password 25" })
    expect(gate(SITE, "signin_error")).toMatchObject({ count: 30, note: "also counted in the tries, also when a later try worked; Wrong email or password 20 · No connection 10" })
  })

  it("never takes them off the window, and sets no step against them", () => {
    const rows = gateRows(gatesOf(SITE, CHAIN, WEEK), { kind: "step" })
    const row = (key: string) => rows.find((r) => r.gate.key === key)!
    expect(row("signin_tried")).toMatchObject({ of: { key: "signin_shown" }, less: null, approximate: false })
    expect(row("signed_in")).toMatchObject({ of: { key: "signin_shown" }, less: null })
    expect(row("signed_up")).toMatchObject({ of: { key: "signin_shown" }, less: { key: "signed_in" } })
  })

  it("has no number before the pages send it, and no \"did not try\" over days only partly counted", () => {
    const never = { ...SITE, markCoverage: { ...SITE.markCoverage, signin_tried: mark("none", null) } }
    expect(gate(never, "signin_tried")).toMatchObject({ count: null, note: "not counted yet", whole: false })
    expect(gate(never, "signin_not_tried")).toMatchObject({ count: null, whole: false })
    const since = { ...SITE, markCoverage: { ...SITE.markCoverage, signin_tried: mark("since", "2026-12-03") } }
    expect(gate(since, "signin_tried")).toMatchObject({ count: 420, whole: false })
    expect(gate(since, "signin_tried").note).toMatch(/counted since 3 Dec 2026$/)
    // The window of the days before has no tries to take off.
    expect(gate(since, "signin_not_tried")).toMatchObject({ count: null, whole: false })
    const older = { ...SITE, signInOutcomes: undefined }
    expect(gate(older, "signin_error")).toMatchObject({ count: null, note: "not counted yet" })
    expect(gate(null, "signin_error")).toMatchObject({ count: null, note: "cannot be read right now" })
  })
})

describe("each gate's share", () => {
  const shares = (rows: ReturnType<typeof gateRows>) => Object.fromEntries(rows.map((r) => [r.gate.key, shareText(r)]))

  it("of the step before: every step against the step of the path above it, the new accounts against the sign-in window less the accounts that came back", () => {
    expect(shares(gateRows(gatesOf(SITE, CHAIN, WEEK), { kind: "step" }))).toEqual({
      visitors: "—",
      // Beside the path: nothing is set against them.
      different_visitors: "—",
      signin_shown: "25%",
      // What the 500 did in the window: 80 did not try, 420 tried, 30 of those got an error.
      signin_not_tried: "16%",
      signin_tried: "84%",
      signin_error: "6%",
      // 120 accounts that came back, against the 500 that saw the sign-in window.
      signed_in: "≈ 24%",
      // 280 new accounts against the 500 that saw the sign-in window less the 120 that came back.
      signed_up: "≈ 74%",
      credits_granted: "71%",
      first_generation: "50%",
      pricing_opened: "40%",
      checkout_started: "50%",
      paid: "50%",
    })
  })

  it("takes the accounts that came back off the sign-in window only for the new accounts, and only where both are counted", () => {
    const gates = gatesOf(SITE, CHAIN, WEEK)
    const row = (rows: ReturnType<typeof gateRows>, key: string) => rows.find((r) => r.gate.key === key)!
    const rows = gateRows(gates, { kind: "step" })
    expect(row(rows, "signed_in")).toMatchObject({ of: { key: "signin_shown" }, less: null })
    expect(row(rows, "signed_up")).toMatchObject({ of: { key: "signin_shown" }, less: { key: "signed_in" }, approximate: true })
    expect(row(rows, "credits_granted")).toMatchObject({ of: { key: "signed_up" }, less: null })
    // The accounts that came back are not recorded over every day: the whole window is the base.
    const late = gatesOf({ ...SITE, unique: { ...SITE.unique!, accountsFrom: "2026-12-03" } }, CHAIN, WEEK)
    expect(row(gateRows(late, { kind: "step" }), "signed_up")).toMatchObject({ share: 280 / 500, less: null })
    // Nobody is left once they are taken off: no percentage.
    const all = gates.map((g) => (g.key === "signed_in" ? { ...g, count: 500 } : g))
    expect(row(gateRows(all, { kind: "step" }), "signed_up")).toMatchObject({ share: null, of: null, less: null })
    // Against one step picked, nothing is taken off.
    expect(gateRows(gates, { kind: "pivot", pivot: "signin_shown" }).every((r) => r.less === null)).toBe(true)
  })

  it("of one step: every gate from it down against it, and none above it", () => {
    expect(shares(gateRows(gatesOf(SITE, CHAIN, WEEK), { kind: "pivot", pivot: "signed_up" }))).toEqual({
      visitors: "—", different_visitors: "—", signin_shown: "—", signin_not_tried: "—", signin_tried: "—", signin_error: "—", signed_in: "—",
      signed_up: "100%", credits_granted: "71%", first_generation: "36%", pricing_opened: "14%", checkout_started: "7%", paid: "4%",
    })
    const ofVisitors = shares(gateRows(gatesOf(SITE, CHAIN, WEEK), { kind: "pivot", pivot: "visitors" }))
    expect(ofVisitors).toMatchObject({ visitors: "100%", signin_shown: "25%", signed_up: "≈ 14%", paid: "≈ 0.5%" })
  })

  it("skips a gate not counted over every day: no share for it, and the next is set against the last whole one", () => {
    const partial = { ...CHAIN, steps: steps([280, 200, 100, 40, 20, 10], { pricing_opened: { coverage: "since", measuredFrom: "2026-12-02T00:00:00.000Z" }, checkout_started: { coverage: "none" } }) }
    const rows = gateRows(gatesOf(SITE, partial, WEEK), { kind: "step" })
    const row = (key: string) => rows.find((r) => r.gate.key === key)!
    expect(row("pricing_opened").share).toBeNull()
    expect(row("checkout_started").gate.count).toBeNull()
    expect(row("paid").of?.key).toBe("first_generation")
    expect(shareText(row("paid"))).toBe("10%")
  })

  it("gives no share against a pivot that has no whole number", () => {
    const off = gatesOf(SITE, CHAIN, { fromDay: "2026-12-01", toDay: "2026-12-06" })
    expect(gateRows(off, { kind: "pivot", pivot: "different_visitors" }).every((r) => r.share === null)).toBe(true)
  })
})

describe("FunnelChainSection", () => {
  const fetchMock = vi.fn()
  let chainAnswer: unknown
  beforeEach(() => {
    chainAnswer = CHAIN
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: unknown) =>
      new Response(JSON.stringify(String(url).includes("/journey/chain") ? chainAnswer : SITE), { status: 200, headers: { "content-type": "application/json" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const renderSection = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FunnelChainSection days={WEEK} range={{ from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" }} window={7} />
      </QueryClientProvider>,
    )

  const cells = (key: string) => within(screen.getByTestId(`gate-${key}`)).getAllByRole("cell").map((c) => c.textContent)

  it("shows every gate with its count and its share of the step before", async () => {
    renderSection()
    expect(await screen.findByText("The whole path, in order")).toBeInTheDocument()
    await screen.findByTestId("gate-paid")
    expect(screen.getAllByRole("row")).toHaveLength(14)
    expect(cells("signin_not_tried").slice(0, 3)).toEqual(["80", "", "16%of step 3"])
    expect(cells("signin_error").slice(0, 3)).toEqual(["30", "", "6%of step 3"])
    expect(within(screen.getByTestId("gate-signin_tried")).getByRole("rowheader")).toHaveTextContent("3b. Tried to sign in (visitor-days, part of the step above)Google 400 · Email and password 25")
    expect(cells("visitors")[0]).toBe("2,000")
    expect(cells("signed_up").slice(0, 3)).toEqual(["280", "", "≈ 74%of step 3 − step 4"])
    expect(cells("paid")[0]).toBe("10")
    expect(screen.getByTestId("paid-any-order")).toHaveTextContent("12 accounts paid within 7 days in any order; 2 of them did not take every step above in this order.")
    expect(screen.getByText(/263 of the new accounts signed up less than 7 days ago/)).toBeInTheDocument()
  })

  it("asks for the range, the window and every product, as of now", async () => {
    renderSection()
    await screen.findByTestId("gate-paid")
    const url = fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://x")).find((u) => u.pathname === "/v1/admin/journey/chain")!
    expect(Object.fromEntries(url.searchParams)).toEqual({ from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z", window: "7" })
  })

  it("takes every percentage of one step once it is picked", async () => {
    renderSection()
    await screen.findByTestId("gate-paid")
    fireEvent.click(screen.getByRole("button", { name: "One step" }))
    expect(cells("signin_shown")[2]).toBe("25%")
    fireEvent.change(screen.getByLabelText("The step every percentage is taken of"), { target: { value: "signed_up" } })
    expect(cells("visitors")[2]).toBe("—")
    expect(cells("credits_granted")[2]).toBe("71%")
    expect(cells("paid")[2]).toBe("4%")
  })

  it("says so when the path is not on the database yet", async () => {
    chainAnswer = { unavailable: true }
    renderSection()
    expect(await screen.findByText("The path in order is not on this database yet.")).toBeInTheDocument()
  })
})
