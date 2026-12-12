/**
 * Admin → Numbers: what the numbers were checked against, the money, the people,
 * the experiment and the runs, in English and Hebrew, for a period; and what the
 * page says before anything was counted.
 */
import { beforeEach, describe, expect, it, vi, onTestFinished } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import type { Check, ExperimentResult, ExperimentSettings, MoneyMonth, Numbers, NumbersResponse, RevenueMonth } from "@/ee/components/admin/numbers/types"
import { checkDetail, checksTold, countedAt, examplesOf, lastMade, lastWholeMonth, missingChecks, moneyOf, moneyUntil, monthsOf, newestChecks, verdictNow, verdictWords } from "../derive"
import { actionOf } from "../operations-panels"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
const payer = vi.hoisted(() => ({ on: false, loading: false }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: payer.on }, isLoading: payer.loading }) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<object>()), hasAdmin: () => true, hasCredits: () => true }))
const surface = vi.hoisted(() => ({ providerDetailsHidden: false }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => surface.providerDetailsHidden }))

import AdminNumbersPage from "../page"

const share = (count: number, of: number) => ({ count, of, share: of > 0 ? count / of : null, sure: of > 0 ? { low: 0.1, high: 0.5 } : null })
const two = (a: ReturnType<typeof share>, b: ReturnType<typeof share>) => ({ a, b, difference: 0.1, sure: null, p: 0.01 })
/** The month of the day they were counted on: whatever day the tests run. */
const THIS_MONTH = "2026-11"

const money = (month: string, over: Partial<MoneyMonth> = {}): MoneyMonth => ({ month, currency: "usd", paymentsMinor: 45_000, returnedMinor: 1_600, disputedMinor: 0, feesMinor: 2_130, netMinor: 41_200, payments: 20, ...over })
const month = (over: Partial<RevenueMonth> = {}): RevenueMonth => ({
  month: "2026-10", open: false, startMinor: 30_000, newMinor: 5_000, returnedMinor: 0, expansionMinor: 6_400, contractionMinor: 1_800, churnMinor: 4_000, failedPaymentMinor: 1_800, endMinor: 33_800,
  payersStart: 20, payersEnd: 22, payersLeft: 3, netRetention: 0.96, grossRetention: 0.7467, ...over,
})
const check = (over: Partial<Check>): Check => ({ name: "revenue", period: "2026-11", ok: true, ours: 412, theirs: 412, detail: {}, checkedAt: "2026-11-29T02:40:00Z", ...over })

const NUMBERS: Numbers = {
  asOf: "2026-11-29", computedAt: "2026-11-29T02:41:00Z",
  overview: { customers: 1_657, newIn30Days: 300, activeIn30Days: 80, neverRan: 1_093, everPaid: 27, payingNow: 18, visitsSince: null, stages: { new: 200, active: 231, left: 1_226 }, risks: { high: 352, medium: 12, low: 67 } },
  aha: {
    people: 900, payers: 27, askedBack: 800, moment: null, candidate: "second-day",
    rows: [{ action: "second-day", words: { en: "Came back on another day", he: "חזרה ביום נוסף" }, paid: two(share(10, 100), share(17, 800)), paidChance: 0.2, back: two(share(60, 100), share(50, 700)), backChance: 0.0001 }],
  },
  sources: null, retention: null,
  revenue: { currency: "usd", until: "2026-11-29T02:30:05Z", months: [month({ month: "2026-09", endMinor: 30_000 }), month(), month({ month: THIS_MONTH, open: true, endMinor: 34_000 })], listMonthlyMinor: 34_000, liveMonthlyMinor: 34_000 },
  money: [money("2025-01", { netMinor: 99_900 }), money("2026-10", { netMinor: 10_000, feesMinor: 500, returnedMinor: 0 }), money(THIS_MONTH)],
  costs: [{ month: "2025-01", usd: 900 }, { month: "2026-10", usd: 10 }, { month: THIS_MONTH, usd: 118.4 }],
  risk: { moments: ["2026-10-01"], bands: [{ risk: "high", left: share(222, 229) }, { risk: "medium", left: share(20, 23) }, { risk: "low", left: share(6, 11) }], highAgainstRest: two(share(222, 229), share(26, 34)), byScore: [], holds: true },
  experiment: { key: "next-action-1", startedOn: null, endedOn: null, members: 0, counted: 0, among: two(share(0, 0), share(0, 0)), neededPerArm: 424, verdict: "not-started" },
}

const RESPONSE: NumbersResponse = {
  numbers: NUMBERS,
  checks: [
    check({}), check({ period: "2026-10", ours: 300, theirs: 300 }), check({ period: "2026-09", ours: 200, theirs: 200 }), check({ name: "model-cost", period: "2026-10", ok: false, ours: 97.9, theirs: 100, detail: { lanes: [{ lane: "kie", ours: 97.9, invoice: 100, gap: -2.1, ok: false }] } }),
    check({ name: "risk", period: "now", ours: 0.97, theirs: 0.76 }), check({ name: "payments", period: "now", ok: false, ours: 40, theirs: 42, detail: { missing: 2, missingUsd: 24, examples: ["ch_one", "ch_two"] } }),
  ],
  runs: [{ id: "r1", started_by: "schedule", status: "partial", started_at: "2026-11-29T02:30:00Z", finished_at: "2026-11-29T02:41:00Z", steps: [{ step: "numbers", status: "ok", ms: 5 }, { step: "warehouse", status: "failed", ms: 3, problem: "answered 503" }] }],
  experiment: { key: "next-action-1", controlShare: 0.5, startedOn: null, endedOn: null, before: null },
  setup: { runsHere: true, warehouse: { on: true, problems: [] }, recordings: { on: false }, mailing: { on: true } },
}

/** The numbers as a deployment that hides its provider details serves them: no cost by month. */
const { costs: _costs, ...NUMBERS_WITHOUT_COST } = NUMBERS

/** One channel of "Value by channel", with every figure. */
const VALUE_SOURCE = {
  source: "direct", signedUp: 3, payers: 1, paid: 12, net: 10, cost: 1, payersCost: 1, freeCost: 0, value: 9, valuePerSignup: 3, valuePerPayer: 9, marginPerPayer: 9,
  spend: 40, payersOfSpend: 1, costPerPayer: 40, paybackMonths: 4.4, neverPaysBack: false,
}

const h = {
  response: RESPONSE as NumbersResponse, sources: {} as object, down: false, calls: [] as { url: string; method: string; body: unknown }[],
  /** How every write is refused. */
  refused: null as { code: string; message: string } | null,
}

beforeEach(() => {
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  __forgetLanguage("en")
  payer.on = false
  payer.loading = false
  surface.providerDetailsHidden = false
  h.response = RESPONSE
  h.sources = { asOf: null, computedAt: null, until: null, sources: [], totals: null, retention: null }
  h.down = false
  h.refused = null
  h.calls = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    h.calls.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined })
    const path = String(url)
    if (h.refused && init.method) return new Response(JSON.stringify({ error: h.refused }), { status: 409 })
    if (h.down) return new Response(JSON.stringify({ error: { code: "internal_error", message: "Failed to load the numbers" } }), { status: 500 })
    const data = path.endsWith("/numbers") ? h.response : path.endsWith("/sources") ? h.sources : path.includes("/ad-spend") || path.includes("/provider-invoices") ? [] : { started: true }
    return new Response(JSON.stringify({ data }), { status: 200 })
  }))
})

const renderPage = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AdminNumbersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )

/** A tile, by its label. */
const tile = (label: string): HTMLElement => screen.getByText(label, { selector: "dt" }).parentElement!

describe("the Numbers page", () => {
  it("starts with what the numbers were checked against, the newest two of each", async () => {
    renderPage()
    const checks = await screen.findByRole("region", { name: "Checked against the outside" })
    expect(within(checks).getByText("Nov 2026: $412.00 net here and in the provider's balance report, to the cent (every account, the company's own too)")).toBeInTheDocument()
    expect(within(checks).getByText(/^Oct 2026: \$300/)).toBeInTheDocument()
    expect(within(checks).queryByText(/^Sep 2026: \$200/)).toBeNull()
    expect(within(checks).getByText("2 payments are missing ($24.00)")).toBeInTheDocument()
    expect(within(checks).getByText("ch_one, ch_two")).toBeInTheDocument()
    expect(within(checks).getByText("Flagged high: 97% left. Everyone else: 76%")).toBeInTheDocument()
    // The gap of each provider, where an invoice was entered.
    expect(within(checks).getByRole("rowheader", { name: "KIE" }).closest("tr")!).toHaveTextContent(/\$97\.90\$100\.00\u200E?-\$2\.10/)
  })

  it("says when a check was not made with the numbers, and which were never made", async () => {
    h.response = { ...RESPONSE, checks: [check({ name: "revenue", period: "2026-11", checkedAt: "2026-11-27T02:40:00Z" }), check({ name: "payments", period: "now" })] }
    renderPage()
    const checks = await screen.findByRole("region", { name: "Checked against the outside" })
    expect(within(checks).getByText("Revenue against the payment provider").closest("li")!).toHaveTextContent("last made on 27 Nov 2026")
    expect(within(checks).getByText("Every payment is in the app").closest("li")!).not.toHaveTextContent("last made")
    expect(within(checks).getByText("At risk really leave more").closest("li")!).toHaveTextContent("WaitingAt risk really leave moreNot made yet")
  })

  it("shows the money of the period asked for", async () => {
    // The page's periods count back from today; the fixtures are November 2026.
    vi.useFakeTimers({ now: new Date("2026-11-29T12:00:00Z"), toFake: ["Date"] })
    onTestFinished(() => { vi.useRealTimers() })
    renderPage()
    await screen.findByText("Net revenue")
    expect(screen.getByText("after $21.30 fees and $16.00 returned")).toBeInTheDocument()
    expect(screen.getByText("$118.40")).toBeInTheDocument()
    expect(screen.getByText("71%")).toBeInTheDocument()
    expect(screen.getAllByText("$412.00").length).toBeGreaterThan(0)
    expect(screen.getByText("27 have ever paid")).toBeInTheDocument()
    expect(screen.getByText("ran something")).toBeInTheDocument()
    expect(tile("Net revenue")).toHaveTextContent("$412.00")
    await userEvent.click(screen.getByRole("button", { name: "Last 12 months" }))
    // The month before is in it, and nothing older than a year.
    expect(tile("Net revenue")).toHaveTextContent("$512.00after $26.30 fees and $16.00 returned")
    expect(tile("Model cost")).toHaveTextContent("$128.40")
    expect(tile("Gross margin")).toHaveTextContent("75%")
  })

  it("marks the month that is not over, where there is no other", async () => {
    h.response = { ...RESPONSE, numbers: { ...NUMBERS, revenue: { ...NUMBERS.revenue!, months: [month({ month: THIS_MONTH, open: true })] } } }
    renderPage()
    const kept = await screen.findByRole("region", { name: "Revenue kept from paying customers" })
    expect(kept).toHaveTextContent("Monthly plan revenue over Nov 2026, which is not over, from what was paid.")
    expect(kept).toHaveTextContent("The same customers, now")
    expect(tile("Revenue kept")).toHaveTextContent("in Nov 2026 so far")
  })

  it("keeps the page when only the next read failed, and what was typed in an open dialog", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    renderPage(client)
    const checks = await screen.findByRole("region", { name: "Checked against the outside" })
    await userEvent.click(within(checks).getByRole("button", { name: "Enter provider invoices" }))
    await userEvent.type(await screen.findByLabelText("Dollars"), "12.5")
    h.down = true
    await client.refetchQueries({ queryKey: ["admin", "numbers", "company"] })
    expect(await screen.findByText("It could not be read again just now: this is from before.")).toBeInTheDocument()
    expect(screen.getByLabelText("Dollars")).toHaveValue("12.5")
    expect(screen.getByText("Net revenue")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("shows what last month's customers pay now, step by step", async () => {
    renderPage()
    const kept = await screen.findByRole("region", { name: "Revenue kept from paying customers" })
    expect(kept).toHaveTextContent("96% of the revenue at the start of the month is still here; 75% without what grew.")
    expect(kept).toHaveTextContent("Stopped paying−$40.00")
    expect(kept).toHaveTextContent("Pay more+$64.00")
    expect(within(kept).getByText("until now")).toBeInTheDocument()
  })

  it("says which step may be the aha moment, and that it is only a candidate", async () => {
    renderPage()
    const aha = await screen.findByRole("region", { name: "The aha moment" })
    expect(aha).toHaveTextContent("Came back on another day is the best candidate: it goes with coming back. With 27 paying accounts it is too early")
    const row = within(aha).getByRole("rowheader", { name: "Came back on another day" }).closest("tr")!
    expect(within(row).getAllByRole("cell").map((c) => c.childNodes[0]?.textContent?.trim())).toEqual(["10%", "2%", "may be chance", "60%", "7%", "not chance"])
    // Where the true share is, for who has no pointer to rest on it.
    expect(row).toHaveTextContent("(10/100)10 of 100; truly between 10% and 50%")
  })

  it("says from when visits are part of being active", async () => {
    h.response = { ...RESPONSE, numbers: { ...NUMBERS, overview: { ...NUMBERS.overview!, visitsSince: "2026-12-02" } } }
    renderPage()
    expect(await screen.findByText("ran or visited something; visits are kept since 2 Dec 2026")).toBeInTheDocument()
  })

  it("says whether being flagged means leaving", async () => {
    renderPage()
    const risk = await screen.findByRole("region", { name: "At risk really leave more?" })
    expect(risk).toHaveTextContent("It holds")
    expect(within(risk).getByRole("rowheader", { name: "High" }).closest("tr")!).toHaveTextContent("97% (222/229)222 of 229; truly between 10% and 50%")
    // The number is of those at high risk; the list is of everybody who may leave.
    expect(tile("May leave")).toHaveTextContent("364352 of them at high risk. See who")
    expect(screen.getByRole("link", { name: "See who" })).toHaveAttribute("href", "/admin/users?risk=leaving")
  })

  it("starts the experiment only after asking", async () => {
    renderPage()
    const panel = await screen.findByRole("region", { name: "Does the message help?" })
    expect(panel).toHaveTextContent("Has not started")
    expect(panel).toHaveTextContent("424 people who may be written to are needed in each half")
    // Before it starts nobody is withheld anything, and nobody's next step is sent.
    expect(panel).toHaveTextContent("Once it starts, 50% get no message. Until then the mailing tool is told nobody's next step.")
    await userEvent.click(within(panel).getByRole("button", { name: "Start the experiment" }))
    expect(h.calls.some((c) => c.method === "PUT")).toBe(false)
    // The question has the keyboard's place, and gives it back.
    const question = within(panel).getByRole("group", { name: /^From tonight the mailing tool is told/ })
    expect(question).toHaveFocus()
    await userEvent.click(within(question).getByRole("button", { name: "No" }))
    expect(within(panel).getByRole("button", { name: "Start the experiment" })).toHaveFocus()
    await userEvent.click(within(panel).getByRole("button", { name: "Start the experiment" }))
    await userEvent.click(within(panel).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(h.calls.find((c) => c.method === "PUT")).toMatchObject({ url: "/v1/admin/analytics/experiment", body: { action: "start" } }))
    // What was asked for is another button now, or none: the keyboard goes to what the panel says.
    await waitFor(() => expect(within(panel).getByText("Has not started")).toHaveFocus())
  })

  it("says a refusal once, in the reader's language: the app's own notice of it is English", async () => {
    const toasted = vi.fn()
    h.refused = { code: "already_running", message: "A run is already under way." }
    localStorage.setItem("nodaro-admin-numbers-language", "he")
    __forgetLanguage("he")
    renderPage(new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { onError: toasted } } }))
    await userEvent.click(await screen.findByRole("button", { name: "להריץ עכשיו" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("הרצה כבר פועלת.")
    // Since when it runs is in the log: it is read again.
    await waitFor(() => expect(h.calls.filter((c) => c.method === "GET" && c.url.endsWith("/analytics/numbers"))).toHaveLength(2))
    await userEvent.click(screen.getByRole("button", { name: "התחלת הניסוי" }))
    await userEvent.click(screen.getByRole("button", { name: "כן" }))
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2))
    expect(toasted).not.toHaveBeenCalled()
  })

  it("does not say it runs once it was stopped, and offers another only beside its answer, once everybody was counted", async () => {
    const stopped: ExperimentSettings = { key: "next-action-1", controlShare: 0.5, startedOn: "2026-06-01", endedOn: "2026-11-29", before: null }
    const ran: ExperimentResult = { ...NUMBERS.experiment!, startedOn: "2026-06-01", members: 900, counted: 900, among: two(share(40, 424), share(10, 424)), verdict: "running" }
    h.response = { ...RESPONSE, experiment: stopped, numbers: { ...NUMBERS, experiment: ran } }
    const first = renderPage()
    let panel = await screen.findByRole("region", { name: "Does the message help?" })
    expect(panel).toHaveTextContent("Stopped: the last 14 days are still being counted")
    expect(panel).not.toHaveTextContent("Running")
    expect(within(panel).queryByRole("button")).toBeNull()
    first.unmount()

    // Twenty of them have not had their days: the answer is there, and they stay in their half until then.
    h.response = { ...RESPONSE, experiment: stopped, numbers: { ...NUMBERS, experiment: { ...ran, counted: 880, endedOn: "2026-11-29", verdict: "helps" } } }
    const early = renderPage()
    panel = await screen.findByRole("region", { name: "Does the message help?" })
    expect(panel).toHaveTextContent("The message helps, and it is not chance")
    expect(panel).toHaveTextContent("900 entered; 880 of them have had their 14 days.")
    expect(within(panel).queryByRole("button")).toBeNull()
    early.unmount()

    h.response = { ...RESPONSE, experiment: stopped, numbers: { ...NUMBERS, experiment: { ...ran, endedOn: "2026-11-29", verdict: "helps" } } }
    const second = renderPage()
    panel = await screen.findByRole("region", { name: "Does the message help?" })
    expect(panel).toHaveTextContent("The message helps, and it is not chance")
    await userEvent.click(within(panel).getByRole("button", { name: "Keep a tenth without messages" }))
    expect(panel).toHaveTextContent("The answer above stays on this page.")
    second.unmount()

    // What the first said stays there beside the one after it.
    const answer = { key: "next-action-1", startedOn: "2026-06-01", endedOn: "2026-11-29", members: 900, counted: 900, among: two(share(40, 424), share(10, 424)), verdict: "helps" }
    h.response = { ...RESPONSE, experiment: { key: "next-action-2", controlShare: 0.1, startedOn: "2026-12-14", endedOn: null, before: answer } }
    renderPage()
    panel = await screen.findByRole("region", { name: "Does the message help?" })
    expect(panel).toHaveTextContent("Running: it is first counted tonight")
    expect(panel).toHaveTextContent("The experiment before, 1 Jun 2026 to 29 Nov 2026: The message helps, and it is not chance. Ran something: 9% of 424 with a message, 2% of 424 without.")
  })

  it("says how the nights went, what is connected, and runs one on request", async () => {
    renderPage()
    const runs = await screen.findByRole("region", { name: "Nightly runs" })
    expect(runs).toHaveTextContent("Connected: warehouse (yes) · recording tool (not yet) · mailing tool (yes)")
    expect(runs).toHaveTextContent("the copy to the warehouse: answered 503")
    expect(runs).toHaveTextContent("The times here are Israel's.")
    await userEvent.click(within(runs).getByRole("button", { name: "Run now" }))
    await waitFor(() => expect(h.calls.find((c) => c.method === "POST")?.url).toBe("/v1/admin/analytics/run"))
  })

  it("offers no run where runs do not start: a staging that shares the database", async () => {
    h.response = { ...RESPONSE, setup: { ...RESPONSE.setup, runsHere: false } }
    renderPage()
    const runs = await screen.findByRole("region", { name: "Nightly runs" })
    expect(runs).toHaveTextContent("Nothing is run from here")
    expect(within(runs).queryByRole("button", { name: "Run now" })).toBeNull()
  })

  it("says of a run that nobody heard of for an hour that they did not, and names what is not set up left to right in Hebrew too", async () => {
    h.response = {
      ...RESPONSE,
      runs: [{ id: "r0", started_by: "schedule", status: "running", started_at: "2026-11-01T02:30:00Z", finished_at: null, steps: null }],
      setup: { ...RESPONSE.setup, warehouse: { on: true, problems: ["ANALYTICS_WAREHOUSE_PROJECT_ID must be the Google Cloud project's id (the key file names one too)."] } },
    }
    renderPage()
    const runs = await screen.findByRole("region", { name: "Nightly runs" })
    expect(within(runs).getByText("No word for over an hour")).toBeInTheDocument()
    expect(within(runs).queryByText("Running")).toBeNull()
    expect(within(runs).getByRole("button", { name: "Run now" })).toHaveAttribute("aria-disabled", "false")
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByText(/ANALYTICS_WAREHOUSE_PROJECT_ID must be/)).toHaveAttribute("dir", "ltr")
    expect(screen.getByRole("region", { name: "הרצות ליליות" })).toHaveTextContent("מחסן (עוד לא)")
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("names the month the numbers are of, once that is not the one that runs", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-03T09:00:00Z"), toFake: ["Date"] })
    renderPage()
    expect(await screen.findByRole("button", { name: "Nov 2026" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "3 months to Nov 2026" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "This month" })).toBeNull()
    vi.useRealTimers()
  })

  it("is not offered where one account pays for everybody, and asks for nothing there", async () => {
    payer.loading = true
    const { rerender } = renderPage()
    expect(screen.getByText("Loading…")).toBeInTheDocument()
    payer.loading = false
    payer.on = true
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AdminNumbersPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText("The numbers are not offered here: one account pays for everybody.")).toBeInTheDocument()
    expect(h.calls).toEqual([])
  })

  it("says so when the payments are of an earlier run, and nothing when they are the run's own", async () => {
    expect(moneyUntil(NUMBERS)).toBeNull()
    const { unmount } = renderPage()
    await screen.findByText("Net revenue")
    expect(screen.queryByText(/The payments are from/)).toBeNull()
    unmount()
    const before = { ...NUMBERS, revenue: { ...NUMBERS.revenue!, until: "2026-11-27T02:30:05Z" } }
    expect(moneyUntil(before)).toBe("2026-11-27T02:30:05Z")
    expect(moneyUntil({ ...before, revenue: null })).toBeNull()
    // A run that could not read them is enough: a night, or one by hand later the same day.
    const of = (computedAt: string, until: string) => moneyUntil({ computedAt, revenue: { ...NUMBERS.revenue!, until } })
    expect(of("2026-11-28T02:40:00Z", "2026-11-27T02:31:00Z")).toBe("2026-11-27T02:31:00Z")
    expect(of("2026-11-28T02:40:00Z", "2026-11-28T02:31:00Z")).toBeNull()
    expect(of("2026-11-28T14:00:00Z", "2026-11-28T02:31:00Z")).toBe("2026-11-28T02:31:00Z")
    h.response = { ...RESPONSE, numbers: before }
    renderPage()
    expect(await screen.findByText("The payments are from 27 Nov 04:30: the payment provider could not be read since.")).toBeInTheDocument()
  })

  it("says under the sources since when the payments are not read, and nothing where they are the night's own", async () => {
    const source = { source: "direct", signedUp: 3, payers: 1, net: 10, cost: 1, value: 9, spend: null, payersOfSpend: 0, costPerPayer: null, valuePerPayer: 9, paybackMonths: null, neverPaysBack: false }
    h.sources = { asOf: "2026-11-28", computedAt: "2026-11-28T02:40:00Z", until: "2026-11-28T02:31:00Z", sources: [source], totals: null, retention: null }
    const { unmount } = renderPage()
    await waitFor(() => expect(screen.getByRole("region", { name: "Value by channel" })).toHaveTextContent("swing a lot. As of 28 Nov 2026."))
    unmount()
    h.sources = { ...h.sources, until: "2026-11-26T02:31:00Z" }
    renderPage()
    await waitFor(() => expect(screen.getByRole("region", { name: "Value by channel" })).toHaveTextContent("As of 28 Nov 2026; the payments are from 26 Nov 04:31."))
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByRole("region", { name: "ערך לפי ערוץ" })).toHaveTextContent("נכון ל־28 בנובמבר 2026; התשלומים נכונים ל־26 בנובמבר 04:31.")
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("where the deployment hides its provider details: no cost, no margin, no cost checks and no invoices", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-29T12:00:00Z"), toFake: ["Date"] })
    onTestFinished(() => { vi.useRealTimers() })
    surface.providerDetailsHidden = true
    // The numbers without their cost, as such a deployment answers them; a cost check is left out even if one still came.
    h.response = { ...RESPONSE, numbers: NUMBERS_WITHOUT_COST }
    h.sources = { asOf: "2026-11-28", computedAt: "2026-11-28T02:40:00Z", until: "2026-11-28T02:31:00Z", sources: [VALUE_SOURCE], totals: null, retention: null }
    renderPage()
    const checks = await screen.findByRole("region", { name: "Checked against the outside" })
    expect(within(checks).queryByRole("button", { name: "Enter provider invoices" })).toBeNull()
    expect(within(checks).queryByText("Model cost against provider invoices")).toBeNull()
    expect(within(checks).queryByText("Cost, counted two ways")).toBeNull()
    expect(within(checks).queryByRole("rowheader", { name: "KIE" })).toBeNull()
    expect(within(checks).getAllByText("Revenue against the payment provider").length).toBeGreaterThan(0)
    expect(tile("Net revenue")).toHaveTextContent("$412.00")
    expect(screen.queryByText("Model cost", { selector: "dt" })).toBeNull()
    expect(screen.queryByText("Gross margin", { selector: "dt" })).toBeNull()
    expect(tile("Paying customers")).toBeInTheDocument()

    const value = await screen.findByRole("table", { name: "Value by channel" })
    const heads = within(value).getAllByRole("columnheader").map((c) => c.textContent)
    expect(heads.some((t) => /Model cost|^Value|Left per paying customer|Months to pay back/.test(t ?? ""))).toBe(false)
    expect(heads.some((t) => /Cost per customer/.test(t ?? ""))).toBe(true)
    expect(within(value).getAllByRole("row")[1]!.querySelectorAll("td")).toHaveLength(5)
    const region = screen.getByRole("region", { name: "Value by channel" })
    expect(region).not.toHaveTextContent("what their runs cost us")
    expect(region).not.toHaveTextContent("payback")
    expect(region).not.toHaveTextContent("providers")
    // Nothing was asked of the invoices.
    expect(h.calls.some((c) => c.url.includes("provider-invoices"))).toBe(false)
  })

  it("reads numbers without their cost the same way, before the deployment's answer came", async () => {
    h.response = { ...RESPONSE, numbers: NUMBERS_WITHOUT_COST, checks: RESPONSE.checks.filter((c) => c.name !== "model-cost") }
    const { cost: _cost, payersCost: _payers, freeCost: _free, value: _value, valuePerSignup: _signup, valuePerPayer: _payer, marginPerPayer: _margin, paybackMonths: _payback, neverPaysBack: _never, ...withoutCost } = VALUE_SOURCE
    h.sources = { asOf: "2026-11-28", computedAt: "2026-11-28T02:40:00Z", until: "2026-11-28T02:31:00Z", sources: [withoutCost], totals: null, retention: null }
    renderPage()
    const value = await screen.findByRole("table", { name: "Value by channel" })
    expect(within(value).queryByRole("columnheader", { name: /Model cost/ })).toBeNull()
    expect(within(value).getAllByRole("row")[1]!.querySelectorAll("td")).toHaveLength(5)
    const checks = await screen.findByRole("region", { name: "Checked against the outside" })
    expect(within(checks).queryByRole("button", { name: "Enter provider invoices" })).toBeNull()
    expect(within(checks).queryByText("Cost, counted two ways")).toBeNull()
    expect(screen.queryByText("Model cost", { selector: "dt" })).toBeNull()
    expect(screen.queryByText("Gross margin", { selector: "dt" })).toBeNull()
  })

  it("with provider details shown the cost, the margin, the cost checks and the invoices are there", async () => {
    h.sources = { asOf: "2026-11-28", computedAt: "2026-11-28T02:40:00Z", until: "2026-11-28T02:31:00Z", sources: [VALUE_SOURCE], totals: null, retention: null }
    renderPage()
    const checks = await screen.findByRole("region", { name: "Checked against the outside" })
    expect(within(checks).getByRole("button", { name: "Enter provider invoices" })).toBeInTheDocument()
    expect(within(checks).getByText("Model cost against provider invoices")).toBeInTheDocument()
    expect(within(checks).getByText("Cost, counted two ways").closest("li")!).toHaveTextContent("Not made yet")
    expect(tile("Model cost")).toBeInTheDocument()
    expect(tile("Gross margin")).toBeInTheDocument()
    const value = await screen.findByRole("table", { name: "Value by channel" })
    expect(within(value).getByRole("columnheader", { name: /Model cost/ })).toBeInTheDocument()
    expect(within(value).getByRole("columnheader", { name: /Months to pay back/ })).toBeInTheDocument()
    expect(within(value).getAllByRole("row")[1]!.querySelectorAll("td")).toHaveLength(9)
    expect(screen.getByRole("region", { name: "Value by channel" })).toHaveTextContent("what their runs cost us")
  })

  it("counts one payment as one", () => {
    const one = (over: object) => checkDetail(check({ name: "payments", period: "now", ...over }))
    expect(one({ ok: true, ours: 1, theirs: 1, detail: { missing: 0, days: 3 } })).toEqual({ en: "The one payment of the last 3 days is there", he: "התשלום היחיד מ־3 הימים האחרונים נמצא" })
    expect(one({ ok: true, ours: 4, theirs: 4, detail: { missing: 0, days: 3 } }).en).toBe("All 4 payments of the last 3 days are there")
    expect(one({ ok: false, ours: 3, theirs: 4, detail: { missing: 1, missingUsd: 12, days: 3 } })).toEqual({ en: "One payment of the last 3 days is missing ($12.00)", he: "תשלום אחד מ־3 הימים האחרונים חסר ($12.00)" })
    expect(one({ ok: false, ours: 2, theirs: 4, detail: { missing: 2, missingUsd: 24 } }).he).toBe("2 תשלומים חסרים ($24.00)")
  })

  it("tells an admin how to ask the same numbers from their own assistant", async () => {
    renderPage()
    const panel = await screen.findByRole("region", { name: "Ask in your own words" })
    expect(panel).toHaveTextContent("It opens these numbers and nothing else")
    expect(panel).toHaveTextContent("never names or addresses")
  })

  it("reads in Hebrew, right to left", async () => {
    const { container } = renderPage()
    await screen.findByText("Net revenue")
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByRole("heading", { level: 1, name: "מספרים" })).toBeInTheDocument()
    expect(screen.getByText("הכנסה נטו")).toBeInTheDocument()
    expect(container.querySelector('[dir="rtl"][lang="he"]')).not.toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("says so before anything was counted, and offers the first run", async () => {
    h.response = { ...RESPONSE, numbers: { ...NUMBERS, asOf: null, computedAt: null }, checks: [], runs: [] }
    renderPage()
    expect(await screen.findByText(/have not been counted yet/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Run now" })).toBeEnabled()
    expect(screen.queryByText("Net revenue")).toBeNull()
  })

  it("offers no first run where nothing is run from", async () => {
    h.response = { ...RESPONSE, numbers: { ...NUMBERS, asOf: null, computedAt: null }, checks: [], runs: [], setup: { ...RESPONSE.setup, runsHere: false } }
    renderPage()
    expect(await screen.findByText("The numbers have not been counted yet. They are counted every night, in production.")).toBeInTheDocument()
    expect(screen.queryByText(/can be started here/)).toBeNull()
  })
})

describe("what the page works out", () => {
  it("is of the day the numbers were counted, not of today when nights have failed since", () => {
    expect(monthsOf("1", countedAt("2026-10-31"))).toEqual(["2026-10"])
    expect(monthsOf("3", countedAt("2026-01-01"))).toEqual(["2025-11", "2025-12", "2026-01"])
  })

  it("knows which checks are old: not those of a month that is over for long", () => {
    const made = (period: string, checkedAt: string) => lastMade({ period, checkedAt }, "2026-11-29")
    expect(made("now", "2026-11-29T02:40:00Z")).toBeNull()
    expect(made("now", "2026-11-28T02:40:00Z")).toBe("2026-11-28")
    expect(made("28 days", "2026-11-28T02:40:00Z")).toBe("2026-11-28")
    expect(made("before", "2026-11-20T02:40:00Z")).toBe("2026-11-20")
    expect(made("2026-10", "2026-11-28T02:40:00Z")).toBe("2026-11-28")
    expect(made("2026-09", "2026-10-31T02:40:00Z")).toBeNull()
    expect(lastMade({ period: "now", checkedAt: "2026-11-28T02:40:00Z" }, null)).toBeNull()
    expect(missingChecks([{ name: "revenue" }, { name: "risk" }])).toEqual(["payments", "recurring", "model-cost", "cost-agrees", "old-credits"])
  })

  it("has words for every state of the experiment", () => {
    for (const verdict of ["not-started", "running", "counted-tonight", "ending", "stopped", "helps", "hurts", "no-difference"]) {
      expect(verdictWords(verdict).en, verdict).not.toBe(verdict)
      expect(verdictWords(verdict).he, verdict).toMatch(/[א-ת]/)
    }
  })

  it("is the months of a period, this one the last, over a new year too", () => {
    expect(monthsOf("3", new Date("2027-01-15T00:00:00Z"))).toEqual(["2026-11", "2026-12", "2027-01"])
    expect(monthsOf("1", new Date("2026-11-30T23:00:00Z"))).toEqual(["2026-11"])
    expect(monthsOf("12", new Date("2026-11-30T00:00:00Z"))).toHaveLength(12)
  })

  it("adds up only dollars, and has no margin without revenue", () => {
    expect(moneyOf([money("2026-11"), money("2026-11", { currency: "eur", netMinor: 1_000_000 })], [], ["2026-11"])).toEqual({ net: 412, fees: 21.3, returned: 16, cost: 0, margin: 1 })
    expect(moneyOf([], [{ month: "2026-11", usd: 5 }], ["2026-11"])).toMatchObject({ net: 0, cost: 5, margin: null })
  })

  it("looks at the last month that is over, and at the open one only when there is no other", () => {
    expect(lastWholeMonth([month(), month({ month: "2026-11", open: true })])?.month).toBe("2026-10")
    expect(lastWholeMonth([month({ month: "2026-11", open: true })])?.month).toBe("2026-11")
    expect(lastWholeMonth([])).toBeNull()
  })

  it("keeps the newest two of each check, a month that is over and still waits, and has a sentence for every one", () => {
    expect(newestChecks(RESPONSE.checks, "2026-11").map((c) => `${c.name} ${c.period}`)).toEqual(["risk now", "payments now", "revenue 2026-11", "revenue 2026-10", "model-cost 2026-10"])
    const waiting = [check({ name: "model-cost", period: "2026-12", ok: null }), check({ name: "model-cost", period: "2026-11", ok: null }), check({ name: "model-cost", period: "2026-10" }), check({ name: "model-cost", period: "2026-09", ok: null })]
    // In December its invoices are not there yet; November's are owed; one before an answer was passed over.
    expect(newestChecks(waiting, "2026-12").map((c) => c.period)).toEqual(["2026-11", "2026-10"])
    expect(newestChecks(waiting, "2026-11").map((c) => c.period)).toEqual(["2026-10"])
    // With no answer of it at all, the newest month that is over is what is owed; with none over, the one that runs is all there is.
    expect(newestChecks(waiting.slice(0, 2), "2026-12").map((c) => c.period)).toEqual(["2026-11"])
    expect(newestChecks(waiting.slice(0, 1), "2026-12").map((c) => c.period)).toEqual(["2026-12"])
    expect(newestChecks([check({ name: "risk", period: "now", ok: null })], "2026-12").map((c) => c.period)).toEqual(["now"])
    expect(examplesOf(check({ name: "payments", ok: true, detail: { examples: ["ch_1"] } }))).toEqual([])
    expect(checkDetail(check({ name: "model-cost", period: "2026-11", ok: null }))).toEqual({ en: "Nov 2026: no invoices were entered", he: "נובמבר 2026: לא הוזנו חשבוניות" })
    // Plans that run are paid by something, also where what it is was not read yet.
    expect(checkDetail(check({ name: "recurring", ok: null, ours: null, theirs: null })).en).toBe("Nothing was paid for yet")
    expect(checkDetail(check({ name: "recurring", ok: null, ours: null, theirs: 29 })).en).toBe("Their invoices were not read since the plans were")
    for (const name of ["revenue", "payments", "recurring", "model-cost", "cost-agrees", "old-credits", "risk"]) {
      for (const ok of [true, false, null]) {
        const words = checkDetail(check({ name, ok }))
        expect(words.en, name).toMatch(/[a-z]/i)
        expect(words.he, name).toMatch(/[\u0590-\u05FF]/)
      }
    }
  })

  it("says until when the open month was compared, over how many days the payments were looked for, and whose money it is", () => {
    const open = checkDetail(check({ detail: { until: "2026-11-29T00:00:00.000Z" } }))
    expect(open.en).toBe("Nov 2026, until 28 Nov: $412.00 net here and in the provider's balance report, to the cent (every account, the company's own too)")
    expect(open.he).toBe("נובמבר 2026, עד 28 בנובמבר: $412.00 נטו אצלנו ובדוח היתרה של חברת הסליקה, עד הסנט (כל החשבונות, גם של החברה)")
    // Of a month that is over: all of it.
    expect(checkDetail(check({ period: "2026-10", detail: { until: "2026-11-01T00:00:00.000Z" } })).en).toMatch(/^Oct 2026: /)
    expect(checkDetail(check({ ok: false, theirs: 410, detail: { until: "2026-11-29T00:00:00.000Z" } })).en).toBe("Nov 2026, until 28 Nov: $412.00 here, $410.00 at the provider")
    const payments = check({ name: "payments", period: "now", ours: 42, theirs: 42, detail: { missing: 0, days: 120 } })
    expect(checkDetail(payments)).toEqual({ en: "All 42 payments of the last 120 days are there", he: "כל 42 התשלומים מ־120 הימים האחרונים נמצאים" })
    expect(checkDetail({ ...payments, ok: false, detail: { missing: 2, missingUsd: 24, days: 120 } }).en).toBe("2 payments of the last 120 days are missing ($24.00)")
  })

  it("says in words what of the money differs, a kind it has no words for too", () => {
    const words = checkDetail(check({ name: "revenue", ok: false, ours: 10, theirs: 12, detail: { differences: [{ category: "charge" }, { category: "payout_reversal" }, { category: "a_new_one" }, { category: "another_new_one" }] } }))
    expect(words.en).toBe("Nov 2026: $10.00 here, $12.00 at the provider; different in: payments, payouts that came back, another kind")
    expect(words.he).toBe("נובמבר 2026: $10.00 אצלנו, $12.00 אצל חברת הסליקה; שונה ב: תשלומים, העברות לבנק שחזרו, סוג אחר")
    expect(checkDetail(check({ name: "revenue", ok: false, detail: {} })).he).not.toContain("שונה")
  })

  it("offers of the experiment only what it is ready for", () => {
    const settings: ExperimentSettings = { key: "k", controlShare: 0.5, startedOn: null, endedOn: null, before: null }
    const over = { ...settings, startedOn: "2026-12-01", endedOn: "2027-03-01" }
    const result: ExperimentResult = { ...NUMBERS.experiment!, key: "k", startedOn: "2026-12-01", endedOn: "2027-03-01", members: 900, counted: 900, verdict: "helps" }
    expect(actionOf(settings, null)?.action).toBe("start")
    expect(actionOf({ ...settings, startedOn: "2026-12-01" }, null)?.action).toBe("stop")
    expect(actionOf(over, null)).toBeNull()
    expect(actionOf(over, { ...result, verdict: "ending" })).toBeNull()
    // An answer from before it was stopped, or of some, is not yet of everybody in it.
    expect(actionOf(over, { ...result, endedOn: null })).toBeNull()
    expect(actionOf(over, { ...result, counted: 899 })).toBeNull()
    expect(actionOf(over, result)?.action).toBe("hold-a-tenth")
  })

  it("says what the experiment does now, whatever the last night said", () => {
    const settings: ExperimentSettings = { key: "k", controlShare: 0.5, startedOn: "2026-11-29", endedOn: null, before: null }
    const result: ExperimentResult = { ...NUMBERS.experiment!, key: "k", startedOn: "2026-11-29", verdict: "running" }
    expect(verdictNow({ ...settings, startedOn: null }, null)).toBe("not-started")
    expect(verdictNow(settings, null)).toBe("counted-tonight")
    expect(verdictNow(settings, result)).toBe("running")
    expect(verdictNow({ ...settings, endedOn: "2026-11-29" }, null)).toBe("ending")
    expect(verdictNow({ ...settings, endedOn: "2026-12-20" }, result)).toBe("ending")
    expect(verdictNow({ ...settings, endedOn: "2026-12-20" }, { ...result, verdict: "helps" })).toBe("helps")
  })

  it("tells of no cost check where the deployment hides its provider details, and of every one elsewhere", () => {
    const all = [check({ name: "revenue" }), check({ name: "model-cost" }), check({ name: "cost-agrees" })]
    expect(checksTold(all, false)).toBe(all)
    expect(checksTold(all, true).map((c) => c.name)).toEqual(["revenue"])
    expect(missingChecks([], true)).toEqual(["revenue", "payments", "recurring", "old-credits", "risk"])
    expect(missingChecks([])).toContain("model-cost")
    expect(missingChecks([], false)).toContain("cost-agrees")
  })
})
