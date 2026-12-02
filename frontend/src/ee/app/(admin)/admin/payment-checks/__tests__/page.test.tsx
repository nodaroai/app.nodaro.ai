/**
 * Admin → Payment checks: the purchases of a period with how each ended, the
 * filters as the route is asked them, one purchase's attempts, answers and
 * path on the chart, and the two things an admin can do about a lock. The
 * policy's words and chart are an invented vocabulary (fixtures.ts): the page
 * says and draws whatever the server sends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

const h = vi.hoisted(() => ({ admin: true }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => h.admin,
  hasCredits: () => true,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { toast } from "sonner"
import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import type { UserJourney, UserJourneyResponse } from "@/ee/components/admin/journey/types"
import type { AttemptView, GuardStep, LockView, PaymentChecks, PurchaseView } from "@/ee/lib/payment-checks-types"
import AdminPaymentChecksPage from "../page"
import { VOCABULARY } from "./fixtures"

/** A moment of the admin's own clock, so what the page shows does not depend on where the test runs. */
const at = (day: number, hour: number, minute: number, month = 11): string => new Date(2026, month, day, hour, minute).toISOString()

const OPEN: GuardStep = { question: "account_locked", answer: false }
const ONE_NO: GuardStep = { question: "rule_one", answer: false }
const UNSETTLED: GuardStep = { question: "settled", answer: false }
/** A "no" whose detail the vocabulary has words for. */
const SOFT_NO: GuardStep = { question: "rule_two", answer: false, detail: "soft_no" }

const attempt = (over: Partial<AttemptView>): AttemptView => ({
  id: "a-1", occurredAt: at(1, 14, 31), succeeded: false, refusedBy: null, cardBrand: "visa", cardLast4: "4242", outcome: "retry", rule: null, steps: [], ...over,
})
const purchase = (over: Partial<PurchaseView>): PurchaseView => ({
  ref: "pi_1", userId: "u-1", email: "someone@example.com", accountCreatedAt: null, product: "plan", amountMinor: 1200, currency: "usd",
  occurredAt: at(1, 14, 31), outcome: "paid", attempts: [], requestSteps: [], lock: null, stripeUrl: null, arrival: null, ...over,
})

const LOCK_ID = "00000000-0000-4000-8000-00000000a001"
const BUYER = "00000000-0000-4000-8000-0000000000b1"
const LINKED = "00000000-0000-4000-8000-0000000000b2"
const lock = (over: Partial<LockView> = {}): LockView => ({
  id: LOCK_ID, userId: BUYER, reason: "rule_two", lockedAt: at(1, 14, 31), expiresAt: at(2, 14, 31), releasedAt: null, freezeSpending: false, active: true, ...over,
})

/** Rule two matched its only attempt: the account is locked. */
const LOCKED = purchase({
  ref: "pi_locked", userId: BUYER, email: "newbuyer77@example.com", accountCreatedAt: at(1, 14, 29), outcome: "locked", lock: lock(),
  attempts: [attempt({ id: "a-locked", cardBrand: "amex", cardLast4: "2518", refusedBy: "stripe", outcome: "locked", rule: "rule_two", steps: [OPEN, ONE_NO, UNSETTLED, { question: "rule_two", answer: true }] })],
})
const PAID = purchase({
  ref: "pi_paid", userId: "u-maya", email: "maya@example.com", product: "credits", amountMinor: 1000, occurredAt: at(1, 13, 5),
  attempts: [attempt({ id: "a-paid", occurredAt: at(1, 13, 5), succeeded: true, outcome: "paid", steps: [OPEN, ONE_NO, { question: "settled", answer: true }] })],
})
/** The bank declined the first attempt; the second went through on the same card. */
const PAID_SECOND = purchase({
  ref: "pi_second", userId: "u-noam", email: "noam@example.com", product: "upgrade", amountMinor: 2900, occurredAt: at(1, 11, 48),
  attempts: [
    attempt({ id: "a-bank", occurredAt: at(1, 11, 46), cardBrand: "mastercard", cardLast4: "0491", refusedBy: "bank", steps: [OPEN, ONE_NO, UNSETTLED, SOFT_NO] }),
    attempt({ id: "a-then-paid", occurredAt: at(1, 11, 48), cardBrand: "mastercard", cardLast4: "0491", succeeded: true, outcome: "paid", steps: [OPEN, ONE_NO, { question: "settled", answer: true }] }),
  ],
})
/** A request to open the billing portal, refused while a linked account is locked: no product, no amount, no attempt. */
const REFUSED = purchase({
  ref: "req_refused", userId: "u-second", email: "second-account@example.com", product: null, amountMinor: null, currency: null, occurredAt: at(1, 10, 20),
  outcome: "refused", requestSteps: [{ question: "account_locked", answer: true }], lock: lock({ id: "00000000-0000-4000-8000-00000000a002", userId: LINKED, reason: "rule_one" }),
})

const body = (over: Partial<PaymentChecks> = {}): PaymentChecks => ({
  ready: true, truncated: false, counts: { all: 4, paid: 2, locked: 1, refused: 1, declined: 0 }, purchases: [LOCKED, PAID, PAID_SECOND, REFUSED], vocabulary: VOCABULARY, ...over,
})

const CHECKS = "/v1/admin/payment-checks"
const RELEASE = `/v1/admin/purchase-locks/${LOCK_ID}/release`
const BLOCK = `/v1/admin/users/${BUYER}/block`

interface Reply {
  readonly status?: number
  readonly body: unknown
}
/** What GET …/payment-checks answers; a write changes it, as the server would. */
let checks: PaymentChecks = body()
let writes: Record<string, () => Reply> = {}
/** What GET /v1/admin/users/:id/journey answers, by account; an account not here has no tracking yet. */
let journeys: Record<string, UserJourneyResponse> = {}

const JOURNEY = /^\/v1\/admin\/users\/([^/]+)\/journey$/

const fetchMock = vi.fn(async (...call: [url: string, init?: RequestInit]) => {
  const [url, init] = call
  const path = new URL(url, "http://x").pathname
  const method = init?.method ?? "GET"
  const journeyOf = method === "GET" ? JOURNEY.exec(path)?.[1] : undefined
  const reply: Reply | undefined =
    method === "GET" && path === CHECKS
      ? { body: { data: checks } }
      : journeyOf !== undefined
        ? { body: journeys[decodeURIComponent(journeyOf)] ?? { unavailable: true } }
        : writes[`${method} ${path}`]?.()
  if (!reply) throw new Error(`unexpected fetch: ${method} ${url}`)
  const status = reply.status ?? 200
  return { ok: status < 400, status, json: async () => reply.body } as unknown as Response
})

/** The questions the list was asked, oldest first. */
const asked = (): URL[] =>
  fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? "GET") === "GET" && String(url).startsWith(CHECKS)).map(([url]) => new URL(url, "http://x"))
const lastAsked = (): URL => asked()[asked().length - 1]!
const sent = (path: string): unknown[] =>
  fetchMock.mock.calls.filter(([url, init]) => init?.method === "POST" && url === path).map(([, init]) => JSON.parse(String(init?.body)))

const dayStart = (month: number, day: number): string => new Date(2026, month, day, 0, 0, 0, 0).toISOString()
const dayEnd = (month: number, day: number): string => new Date(2026, month, day, 23, 59, 59, 999).toISOString()

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminPaymentChecksPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const list = () => screen.findByRole("region", { name: "Purchases" })
const detail = () => screen.getByRole("region", { name: "Purchase details" })
const row = async (email: string) => within(await list()).getByRole("button", { name: new RegExp(email.replace(".", "\\.")) })
const part = (key: string) => detail().querySelector(`[data-k="${key}"]`)
/** The answers to the rules' questions, as their list says them (the buyer's story has a list of its own). */
const answers = () =>
  within(within(detail()).getByRole("list", { name: "How this attempt fared against the rules" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent)
/** The answer said beside a question. */
const answerOf = (question: string) => within(detail()).getByText(question).nextElementSibling
const whyLocked = () => within(detail()).queryByText("Why it locked:")?.closest("p") ?? null

beforeEach(() => {
  vi.clearAllMocks()
  // "Today" is 1 December 2026, on the admin's own clock; timers stay real.
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 11, 1, 12, 0, 0))
  vi.stubGlobal("fetch", fetchMock)
  __forgetLanguage("en")
  h.admin = true
  checks = body()
  journeys = {}
  writes = {
    [`POST ${RELEASE}`]: () => {
      checks = body({ purchases: [{ ...LOCKED, lock: lock({ active: false, releasedAt: at(1, 15, 0) }) }, PAID, PAID_SECOND, REFUSED] })
      return { body: { data: { lockId: LOCK_ID, userId: BUYER, released: true } } }
    },
    [`POST ${BLOCK}`]: () => ({ body: { data: { blocked: true, signInBlocked: true, warning: null } } }),
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the list", () => {
  it("shows each purchase with how it ended, and counts every outcome", async () => {
    renderPage()
    const rows = within(await list()).getAllByRole("button")
    expect(rows.map((r) => r.textContent)).toEqual([
      "newbuyer77@example.comLockedPlan · $12.00 · 1 Dec 2026, 14:31",
      "maya@example.comPaidCredits · $10.00 · 1 Dec 2026, 13:05",
      "noam@example.comPaid on attempt 2Plan change · $29.00 · 1 Dec 2026, 11:48",
      // A refused portal request has no product and no amount: neither is written, as "null" or as a dash.
      "second-account@example.comRefused1 Dec 2026, 10:20",
    ])
    expect(within(await list()).getByText("4 purchases")).toBeInTheDocument()
    const outcomes = within(screen.getByRole("group", { name: "Outcome" })).getAllByRole("button")
    expect(outcomes.map((b) => b.textContent)).toEqual(["All · 4", "Paid · 2", "Locked · 1", "Refused · 1", "Declined · 0"])
  })

  it("says so when no purchase matches, and when only the newest checks are shown", async () => {
    checks = body({ purchases: [], counts: { all: 0, paid: 0, locked: 0, refused: 0, declined: 0 }, truncated: true })
    renderPage()
    expect(await screen.findByText("No purchases match these filters. Widen the period or clear the search.")).toBeInTheDocument()
    expect(screen.getByText(/the newest are shown\. Narrow the period to see the rest\./)).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Purchase details" })).toBeNull()
  })

  it("shows a plain note, not an error, before the database has the tables", async () => {
    checks = body({ ready: false, purchases: [], counts: { all: 0, paid: 0, locked: 0, refused: 0, declined: 0 } })
    renderPage()
    expect(await screen.findByText("Payment checks are not available on this database yet. They start after the next release.")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("search")).toBeNull()
  })

  it("shows the server's sentence when the list cannot be read", async () => {
    checks = body()
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 403, json: async () => ({ error: { code: "forbidden", message: "Admin access required." } }) }) as unknown as Response)
    renderPage()
    expect(await screen.findByRole("alert")).toHaveTextContent("Admin access required.")
  })

  it("renders nothing and asks for nothing on a build without the admin panel", async () => {
    h.admin = false
    const { container } = renderPage()
    expect(container).toBeEmptyDOMElement()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("the filters", () => {
  it("asks for the last 7 days and every outcome first", async () => {
    renderPage()
    await list()
    const first = asked()[0]!
    expect(first.searchParams.get("from")).toBe(dayStart(10, 25))
    expect(first.searchParams.get("to")).toBe(dayEnd(11, 1))
    expect(first.searchParams.get("outcome")).toBe("all")
    expect(first.searchParams.has("q")).toBe(false)
    expect(screen.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true")
  })

  it("a quick period sets both days: today alone, then no days at all", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.click(screen.getByRole("button", { name: "Today" }))
    await waitFor(() => expect(lastAsked().searchParams.get("from")).toBe(dayStart(11, 1)))
    expect(lastAsked().searchParams.get("to")).toBe(dayEnd(11, 1))
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01")

    await user.click(within(screen.getByRole("group", { name: "Period" })).getByRole("button", { name: "All" }))
    await waitFor(() => expect(lastAsked().searchParams.has("from")).toBe(false))
    expect(lastAsked().searchParams.has("to")).toBe(false)
    expect(screen.getByLabelText("From")).toHaveValue("")
    expect(screen.getByLabelText("To")).toHaveValue("")
  })

  it("one date on the wrong side of the other picks that single day", async () => {
    renderPage()
    await list()
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-20" } })
    await waitFor(() => expect(lastAsked().searchParams.get("from")).toBe(dayStart(10, 20)))
    expect(lastAsked().searchParams.get("to")).toBe(dayEnd(11, 1))
    // No quick period is these two days.
    expect(within(screen.getByRole("group", { name: "Period" })).queryByRole("button", { pressed: true })).toBeNull()

    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-10" } })
    expect(screen.getByLabelText("From")).toHaveValue("2026-11-10")
    await waitFor(() => expect(lastAsked().searchParams.get("from")).toBe(dayStart(10, 10)))
    expect(lastAsked().searchParams.get("to")).toBe(dayEnd(10, 10))

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-15" } })
    expect(screen.getByLabelText("To")).toHaveValue("2026-11-15")
  })

  it("a day typed on the keyboard is taken when the field is left, not at each keystroke", async () => {
    renderPage()
    await list()
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-25" } })
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-30" } })
    await waitFor(() => expect(lastAsked().searchParams.get("to")).toBe(dayEnd(10, 30)))
    const before = asked().length
    const to = screen.getByLabelText("To")
    // Typing "28" into the day passes through the 2nd, which is before From.
    fireEvent.keyDown(to, { key: "2" })
    fireEvent.change(to, { target: { value: "2026-11-02" } })
    expect(screen.getByLabelText("From")).toHaveValue("2026-11-25")
    fireEvent.keyDown(to, { key: "8" })
    fireEvent.change(to, { target: { value: "2026-11-28" } })
    expect(to).toHaveValue("2026-11-28")
    expect(asked().length).toBe(before)

    fireEvent.blur(to)
    await waitFor(() => expect(lastAsked().searchParams.get("to")).toBe(dayEnd(10, 28)))
    expect(lastAsked().searchParams.get("from")).toBe(dayStart(10, 25))
  })

  it("a typed day is also taken on Enter, and a year still being typed is not taken for a day", async () => {
    renderPage()
    await list()
    const from = screen.getByLabelText("From")
    const was = (from as HTMLInputElement).value
    const before = asked().length
    fireEvent.keyDown(from, { key: "2" })
    fireEvent.change(from, { target: { value: "0002-11-25" } })
    fireEvent.blur(from)
    expect(from).toHaveValue(was)
    expect(asked().length).toBe(before)

    fireEvent.keyDown(from, { key: "2" })
    fireEvent.change(from, { target: { value: "2026-11-20" } })
    fireEvent.keyDown(from, { key: "Enter" })
    await waitFor(() => expect(lastAsked().searchParams.get("from")).toBe(dayStart(10, 20)))
  })

  it("an outcome narrows the list to it", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.click(screen.getByRole("button", { name: "Locked · 1" }))
    await waitFor(() => expect(lastAsked().searchParams.get("outcome")).toBe("locked"))
    expect(screen.getByRole("button", { name: "Locked · 1" })).toHaveAttribute("aria-pressed", "true")
  })

  it("sends the search once typing rests, trimmed", async () => {
    renderPage()
    await list()
    const search = screen.getByLabelText("Search")
    fireEvent.change(search, { target: { value: "m" } })
    fireEvent.change(search, { target: { value: " maya " } })
    await waitFor(() => expect(lastAsked().searchParams.get("q")).toBe("maya"))
    // The letter typed on the way was never asked for.
    expect(asked().map((u) => u.searchParams.get("q")).filter((q) => q !== null)).toEqual(["maya"])
  })
})

describe("one purchase", () => {
  it("opens on the newest, with each question's answer in the policy's words, the verdict and the path", async () => {
    renderPage()
    await list()
    expect(within(detail()).getByRole("link", { name: "newbuyer77@example.com" })).toHaveAttribute("href", `/admin/users/${BUYER}`)
    expect(within(detail()).getByText("Signed up 2 minutes before buying")).toBeInTheDocument()
    expect(answers()).toEqual(["Is the account held?No", "Does rule one match?No", "Did it settle?No", "Does rule two match?Yes"])
    // A "yes" whose turn ends at the lock is said in the lock's colour.
    expect(answerOf("Does rule two match?")).toHaveClass("text-red-700")
    expect(within(detail()).getByText("The account was locked.")).toBeInTheDocument()
    // The attempt that locked is said by its rule, in the policy's words.
    expect(within(detail()).getByRole("button", { name: /Amex •••• 2518.*rule two matched/ })).toHaveAttribute("aria-pressed", "true")
    expect(whyLocked()).toHaveTextContent("Why it locked: rule two matched")
    expect(part("e_two")).toHaveAttribute("data-on", "true")
    expect(part("lock")).toHaveAttribute("data-on", "true")
    expect(part("finished")).toHaveAttribute("data-on", "false")
  })

  it("shows the purchase picked: its steps, its verdict and its path in words", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await row("maya@example.com"))
    expect(await row("maya@example.com")).toHaveAttribute("aria-pressed", "true")
    expect(within(detail()).getByRole("link", { name: "maya@example.com" })).toHaveAttribute("href", "/admin/users/u-maya")
    expect(answers()).toEqual(["Is the account held?No", "Does rule one match?No", "Did it settle?Yes"])
    // A "yes" whose turn ends at a completed purchase is said in the good colour.
    expect(answerOf("Did it settle?")).toHaveClass("text-green-700")
    expect(within(detail()).getByText("The purchase completed normally.")).toBeInTheDocument()
    const chart = within(detail()).getByRole("img")
    expect(chart).toHaveAccessibleName(
      "Flowchart of the purchase-lock rules. The path taken: Is the account held? No. Does rule one match? No. Did it settle? Yes. The purchase completed normally.",
    )
    // The chart draws the policy's own boxes and words.
    expect(within(chart).getByText("Settled?")).toBeInTheDocument()
    expect(chart).toHaveAttribute("viewBox", VOCABULARY.chart.viewBox)
    expect(part("finished")).toHaveAttribute("data-on", "true")
    expect(part("lock")).toHaveAttribute("data-on", "false")
    // A purchase that went through has no lock to release and nobody to block.
    expect(within(detail()).queryByRole("button", { name: "Release the lock" })).toBeNull()
    expect(within(detail()).queryByRole("button", { name: "Block the account" })).toBeNull()
  })

  it("shows each attempt of a purchase on its own, and an answer the vocabulary has words for in those words", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await row("noam@example.com"))
    const first = within(detail()).getByRole("button", { name: /Mastercard •••• 0491.*Bank declined/ })
    expect(within(detail()).getByRole("button", { name: /Mastercard •••• 0491.*Paid/ })).toHaveAttribute("aria-pressed", "true")
    expect(within(detail()).getByText("The purchase completed normally.")).toBeInTheDocument()

    await user.click(first)
    expect(first).toHaveAttribute("aria-pressed", "true")
    expect(answers()).toEqual(["Is the account held?No", "Does rule one match?No", "Did it settle?No", "Does rule two match?No, softly"])
    expect(within(detail()).getByText("No lock. The customer may try again.")).toBeInTheDocument()
    expect(part("e_loop")).toHaveAttribute("data-on", "true")
    expect(part("finished")).toHaveAttribute("data-on", "false")
  })

  it("a rule that locked a payment that went through is said first", async () => {
    const paidButLocked = purchase({
      ref: "pi_rule_paid", userId: BUYER, email: "both@example.com", outcome: "locked", lock: lock({ reason: "rule_one" }),
      attempts: [attempt({ id: "a-rule-paid", succeeded: true, outcome: "locked", rule: "rule_one", steps: [OPEN, { question: "rule_one", answer: true }] })],
    })
    checks = body({ purchases: [paidButLocked] })
    renderPage()
    await list()
    expect(within(detail()).getByRole("button", { name: /Visa •••• 4242.*rule one matched/ })).toBeInTheDocument()
    expect(within(detail()).queryByRole("button", { name: /Paid/ })).toBeNull()
    expect(whyLocked()).toHaveTextContent("Why it locked: rule one matched")
  })

  it("a rule the vocabulary does not know is said as Locked, and no reason is guessed for the lock", async () => {
    const unknown = { ...LOCKED, lock: lock({ reason: "rule_nine" }), attempts: [{ ...LOCKED.attempts[0]!, rule: "rule_nine" }] }
    checks = body({ purchases: [unknown] })
    renderPage()
    await list()
    expect(within(detail()).getByRole("button", { name: /Amex •••• 2518\s*Locked$/ })).toBeInTheDocument()
    expect(whyLocked()).toBeNull()
    expect(within(detail()).getByText(/Locked until:/)).toBeInTheDocument()
  })

  it("opens a locked purchase on the attempt that locked it, not on a later one made on a page still open", async () => {
    const user = userEvent.setup()
    const later = attempt({ id: "a-later", occurredAt: at(1, 14, 33), cardBrand: "visa", cardLast4: "1111", refusedBy: "bank", outcome: "refused", steps: [{ question: "account_locked", answer: true, detail: "page_was_open" }] })
    checks = body({ purchases: [{ ...LOCKED, attempts: [...LOCKED.attempts, later] }, PAID, PAID_SECOND, REFUSED] })
    renderPage()
    await list()
    expect(within(detail()).getByRole("button", { name: /Amex •••• 2518.*rule two matched/ })).toHaveAttribute("aria-pressed", "true")
    expect(within(detail()).getByText("The account was locked.")).toBeInTheDocument()

    await user.click(within(detail()).getByRole("button", { name: /Visa •••• 1111/ }))
    expect(answers()).toEqual(["Is the account held?Yes"])
    expect(within(detail()).getByText(/The account was already locked: this attempt was made on a payment page opened before the lock\. The payment did not go through\./)).toBeInTheDocument()
    // It lit the chart's held path: no payment page was refused, and it locked nothing.
    expect(part("qa")).toHaveAttribute("data-on", "true")
    expect(part("stopped")).toHaveAttribute("data-on", "false")
    expect(part("lock")).toHaveAttribute("data-on", "false")
  })

  it("an account that is never locked: the chart lights no lock, and the verdict says why", async () => {
    const exempt = purchase({
      ref: "pi_exempt", userId: "u-admin", email: "admin@example.com", occurredAt: at(1, 15, 30),
      attempts: [attempt({ id: "a-exempt", occurredAt: at(1, 15, 30), succeeded: true, outcome: "paid", steps: [OPEN, { question: "rule_one", answer: true, detail: "never_locked" }] })],
    })
    checks = body({ purchases: [exempt, PAID] })
    renderPage()
    await list()
    expect(answers()).toEqual(["Is the account held?No", "Does rule one match?Yes"])
    // A "yes" that locked nothing is said plainly.
    expect(answerOf("Does rule one match?")).toHaveClass("text-muted-foreground")
    expect(within(detail()).getByText(/This account is never locked \(an admin or a protected account\), so no lock was placed\. The purchase completed\./)).toBeInTheDocument()
    expect(part("qb")).toHaveAttribute("data-on", "true")
    expect(part("lock")).toHaveAttribute("data-on", "false")
    expect(part("e_one")).toHaveAttribute("data-on", "false")
    expect(within(detail()).getByRole("img").getAttribute("aria-label")).toContain("so no lock was placed")
  })

  it("an attempt the rules could not check: said plainly, no path traced on the chart", async () => {
    const unjudged = purchase({
      ref: "pi_unjudged", userId: "u-unjudged", email: "unjudged@example.com", occurredAt: at(1, 15, 40),
      attempts: [attempt({ id: "a-unjudged", occurredAt: at(1, 15, 40), succeeded: false, outcome: "retry", steps: [{ question: "account_locked", answer: false, detail: "not_judged" }] })],
    })
    checks = body({ purchases: [unjudged, PAID] })
    renderPage()
    await list()
    expect(answers()).toEqual(["Is the account held?No"])
    expect(within(detail()).getByText(/The rules could not check this attempt, so no lock was placed. The payment did not go through./)).toBeInTheDocument()
    // No path is traced: the chart is shown whole, as for an attempt with no steps.
    expect(part("qa")).toHaveAttribute("data-on", "true")
    expect(part("lock")).toHaveAttribute("data-on", "true")
  })

  it("links to the payment in Stripe, where a refund is made, and to nowhere else", async () => {
    const user = userEvent.setup()
    checks = body({
      purchases: [
        { ...LOCKED, stripeUrl: "https://dashboard.stripe.com/payments/pi_locked" },
        { ...PAID, stripeUrl: "https://dashboard.stripe.com/test/payments/pi_paid" },
        { ...PAID_SECOND, stripeUrl: "https://evil.example/payments/pi_second" },
        REFUSED,
      ],
    })
    renderPage()
    await list()
    const link = within(detail()).getByRole("link", { name: "Open in Stripe" })
    expect(link).toHaveAttribute("href", "https://dashboard.stripe.com/payments/pi_locked")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")

    // A purchase that went through has nothing to release or block, and still opens in Stripe.
    await user.click(await row("maya@example.com"))
    expect(within(detail()).getByRole("link", { name: "Open in Stripe" })).toHaveAttribute("href", "https://dashboard.stripe.com/test/payments/pi_paid")
    // An address that is not Stripe's is not linked.
    await user.click(await row("noam@example.com"))
    expect(within(detail()).queryByRole("link", { name: "Open in Stripe" })).toBeNull()
    // A refused request never reached a payment.
    await user.click(await row("second-account@example.com"))
    expect(within(detail()).queryByRole("link", { name: "Open in Stripe" })).toBeNull()
  })

  it("draws a refused request from its own steps, with no attempts and no product name", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await row("second-account@example.com"))
    expect(within(detail()).getByText("The payment page never opened, so there are no payment attempts.")).toBeInTheDocument()
    expect(answers()).toEqual(["Is the account held?Yes"])
    expect(answerOf("Is the account held?")).toHaveClass("text-red-700")
    expect(within(detail()).getByText("Purchase refused. The payment page never opened.")).toBeInTheDocument()
    expect(part("stopped")).toHaveAttribute("data-on", "true")
    expect(part("qb")).toHaveAttribute("data-on", "false")
    expect(whyLocked()).toHaveTextContent("Why it locked: rule one matched")
    expect(within(detail()).getByRole("link", { name: "The lock is on a linked account" })).toHaveAttribute("href", `/admin/users/${LINKED}`)
    expect(detail()).not.toHaveTextContent("null")
  })

  it("with no path to draw, lights the whole chart and names its questions", async () => {
    checks = body({ purchases: [purchase({ ref: "pi_none", outcome: "declined", attempts: [], requestSteps: [] })] })
    renderPage()
    await list()
    expect(within(detail()).getByRole("img")).toHaveAccessibleName(
      "Flowchart of the purchase-lock rules. Its questions: Is the account held? Does rule one match? Did it settle? Does rule two match?",
    )
    expect(part("lock")).toHaveAttribute("data-on", "true")
    expect(part("finished")).toHaveAttribute("data-on", "true")
  })
})

describe("with no purchase policy loaded on the server", () => {
  it("lists the purchases and their steps by key, and says why there is no chart in its place", async () => {
    checks = body({ vocabulary: null })
    renderPage()
    await list()
    expect(answers()).toEqual(["account_lockedNo", "rule_oneNo", "settledNo", "rule_twoYes"])
    expect(within(detail()).getByText("The account was locked.")).toBeInTheDocument()
    // The rule is not known: the attempt is said as locked, and no reason is guessed.
    expect(within(detail()).getByRole("button", { name: /Amex •••• 2518\s*Locked$/ })).toBeInTheDocument()
    expect(whyLocked()).toBeNull()
    expect(within(detail()).getByText("No purchase policy is loaded on this server, so the rules cannot be drawn.")).toBeInTheDocument()
    expect(within(detail()).queryByRole("img")).toBeNull()
    // What an admin can do does not depend on the policy.
    expect(within(detail()).getByRole("button", { name: "Release the lock" })).toBeInTheDocument()
  })

  it("reads a server that sends no vocabulary at all the same way", async () => {
    checks = { ...body(), vocabulary: undefined } as unknown as PaymentChecks
    renderPage()
    await list()
    expect(within(detail()).getByText("No purchase policy is loaded on this server, so the rules cannot be drawn.")).toBeInTheDocument()
  })

  it("says the note in Hebrew too", async () => {
    __forgetLanguage("he")
    checks = body({ vocabulary: null })
    renderPage()
    const hebrew = await screen.findByRole("region", { name: "פרטי הרכישה" })
    expect(within(hebrew).getByText("לא נטען בשרת הזה כלל רכישה, ולכן אי אפשר לשרטט את הכללים.")).toBeInTheDocument()
  })
})

describe("what an admin can do", () => {
  it("Release the lock posts to that lock at once, says so, and the list is read again", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    const before = asked().length
    await user.click(within(detail()).getByRole("button", { name: "Release the lock" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The lock was released."))
    expect(sent(RELEASE)).toEqual([{}])
    await waitFor(() => expect(asked().length).toBeGreaterThan(before))
    // The list read again says the lock is no longer in force.
    await waitFor(() => expect(within(detail()).queryByRole("button", { name: "Release the lock" })).toBeNull())
    expect(within(detail()).getByText(/Lock released:/)).toHaveTextContent("Lock released: 1 Dec 2026, 15:00")
  })

  it("says a lock is not open any more, and reads the list again", async () => {
    const user = userEvent.setup()
    writes[`POST ${RELEASE}`] = () => ({ status: 404, body: { error: { code: "not_found", message: "This lock is not open." } } })
    renderPage()
    await list()
    const before = asked().length
    await user.click(within(detail()).getByRole("button", { name: "Release the lock" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This lock is not open any more."))
    expect(toast.success).not.toHaveBeenCalled()
    await waitFor(() => expect(asked().length).toBeGreaterThan(before))
  })

  it("Block the account asks first, and does nothing on No", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.click(within(detail()).getByRole("button", { name: "Block the account" }))
    expect(within(detail()).getByText("Block this account? It is signed out and cannot sign in again until it is unblocked.")).toBeInTheDocument()
    await user.click(within(detail()).getByRole("button", { name: "No" }))
    expect(within(detail()).getByRole("button", { name: "Block the account" })).toBeInTheDocument()
    expect(sent(BLOCK)).toEqual([])
  })

  it("on Yes it blocks the buyer with the reason, says so, and the list is read again", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    const before = asked().length
    await user.click(within(detail()).getByRole("button", { name: "Block the account" }))
    await user.click(within(detail()).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The account was blocked."))
    expect(sent(BLOCK)).toEqual([{ reason: "Purchase lock: suspected card testing" }])
    await waitFor(() => expect(asked().length).toBeGreaterThan(before))
    expect(within(detail()).queryByRole("button", { name: "Block the account" })).toBeNull()
    expect(within(detail()).getByRole("status")).toHaveTextContent("The account was blocked.")
  })

  it("a block that left the sign-in open keeps the button, for the press the server asks for", async () => {
    const user = userEvent.setup()
    const warning = "The account is blocked, but blocking its sign-in failed. Press Block again to retry."
    writes[`POST ${BLOCK}`] = () => ({ body: { data: { blocked: true, signInBlocked: false, warning } } })
    renderPage()
    await list()
    await user.click(within(detail()).getByRole("button", { name: "Block the account" }))
    await user.click(within(detail()).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(warning))
    expect(toast.success).not.toHaveBeenCalled()
    expect(within(detail()).getByRole("button", { name: "Block the account" })).toBeInTheDocument()
    expect(within(detail()).queryByText("The account was blocked.")).toBeNull()
  })

  it("a lock that sits on a linked account says whose it is, and asks before it is released", async () => {
    const user = userEvent.setup()
    const linkedRelease = "/v1/admin/purchase-locks/00000000-0000-4000-8000-00000000a002/release"
    writes[`POST ${linkedRelease}`] = () => ({ body: { data: { lockId: "00000000-0000-4000-8000-00000000a002", userId: LINKED, released: true } } })
    renderPage()
    await user.click(await row("second-account@example.com"))
    expect(within(detail()).queryByRole("button", { name: "Release the lock" })).toBeNull()
    await user.click(within(detail()).getByRole("button", { name: "Release the linked account's lock" }))
    expect(within(detail()).getByText(/This lock is on another account, linked to this one\. Release it\?/)).toBeInTheDocument()
    expect(sent(linkedRelease)).toEqual([])
    await user.click(within(detail()).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(sent(linkedRelease)).toEqual([{}]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The lock was released."))
  })

  it("Release stays busy until the list is read again: a lock the screen has not caught up with cannot be released twice", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.click(within(detail()).getByRole("button", { name: "Release the lock" }))
    await waitFor(() => expect(within(detail()).queryByRole("button", { name: "Release the lock" })).toBeNull())
    expect(sent(RELEASE)).toEqual([{}])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("shows the server's refusal when the account cannot be blocked", async () => {
    const user = userEvent.setup()
    writes[`POST ${BLOCK}`] = () => ({ status: 403, body: { error: { code: "forbidden", message: "You cannot block an admin." } } })
    renderPage()
    await list()
    await user.click(within(detail()).getByRole("button", { name: "Block the account" }))
    await user.click(within(detail()).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You cannot block an admin."))
    expect(within(detail()).getByRole("button", { name: "Block the account" })).toBeInTheDocument()
  })
})

describe("who bought", () => {
  const KZ = { country: "KZ", device: "desktop", channel: "organic-search", source: "google" } as const

  /** Came from a Google search to the Spanish page, signed up, opened a payment page for Basic; came back the next day to the MCP page. */
  const BUYER_JOURNEY: UserJourney = {
    unavailable: false,
    user: { id: BUYER, email: "newbuyer77@example.com", createdAt: at(1, 14, 29), firstTouch: null, lastTouch: null },
    arrival: { channel: "organic-search", source: "google", medium: null, campaign: null, site: "nodaro.ai", landingPath: "/es", referrerHost: "google.com", clickIdKind: null, at: at(1, 14, 20) },
    search: null,
    estimatedQueries: null,
    where: { country: "KZ", device: "desktop" },
    timing: { visits: 2, firstVisitAt: at(1, 14, 20), signedUpAt: at(1, 14, 29), paidAt: null, signupAfterMs: null, paidAfterMs: null },
    paid: null,
    visits: [
      {
        id: "v1", startedAt: at(1, 14, 20), channel: "organic-search", source: "google", campaign: null, site: "nodaro.ai", landingPath: "/es", referrerHost: "google.com",
        items: [
          { kind: "page", at: at(1, 14, 20), site: "nodaro.ai", path: "/es", title: null },
          { kind: "event", at: at(1, 14, 29), name: "signup", props: {} },
          { kind: "event", at: at(1, 14, 30), name: "checkout_started", props: { variant: "Basic" } },
        ],
      },
      { id: "v2", startedAt: at(2, 9, 0), channel: "direct", source: null, campaign: null, site: "nodaro.ai", landingPath: "/mcp", referrerHost: null, items: [] },
    ],
    truncated: false,
  }

  const story = () => within(detail()).findByRole("region", { name: "Who bought, and how they got here" })
  const fact = (region: HTMLElement, label: string) => within(region).getByText(label).nextElementSibling?.textContent

  it("each purchase in the list says where its buyer came from: the country, the way in, the device", async () => {
    checks = body({ purchases: [{ ...LOCKED, arrival: KZ }, PAID, PAID_SECOND, REFUSED] })
    renderPage()
    expect((await row("newbuyer77@example.com")).textContent).toContain("Kazakhstan · Google search · Computer")
    // A buyer with no tracked visit has no such line.
    expect((await row("maya@example.com")).textContent).toBe("maya@example.comPaidCredits · $10.00 · 1 Dec 2026, 13:05")
  })

  it("the purchase picked tells where they came from and what they did before paying, in order", async () => {
    journeys = { [BUYER]: BUYER_JOURNEY }
    renderPage()
    await list()
    const region = await story()
    await within(region).findByText("Kazakhstan")
    expect(fact(region, "Country")).toBe("Kazakhstan")
    expect(fact(region, "Device")).toBe("Computer")
    expect(fact(region, "Came through")).toBe("Google search")
    expect(fact(region, "First page")).toBe("nodaro.ai/es (Spanish)")
    expect(fact(region, "Before buying")).toBe("1 visit, 1 page · first visit 11 minutes before buying")
    expect(fact(region, "After buying")).toBe("Came back once: 2 Dec 2026, 09:00 (/mcp)")
    const steps = within(within(region).getByRole("list", { name: "What they did, in order" })).getAllByRole("listitem")
    expect(steps.map((li) => li.textContent)).toEqual([
      "14:20First visit · Google search · nodaro.ai/es · 1 page",
      "14:29Signed up",
      "14:30Opened a payment page for Basic",
    ])
    expect(within(region).getByRole("link", { name: "The full journey on the account's page" })).toHaveAttribute("href", `/admin/users/${BUYER}`)
    expect(within(region).getByRole("link", { name: "Watch the recordings of the visits (Clarity)" })).toHaveAttribute("target", "_blank")
    // The rules' own answers are still their own list.
    expect(answers()).toEqual(["Is the account held?No", "Does rule one match?No", "Did it settle?No", "Does rule two match?Yes"])
  })

  it("says it in Hebrew too", async () => {
    __forgetLanguage("he")
    journeys = { [BUYER]: BUYER_JOURNEY }
    renderPage()
    const hebrew = await screen.findByRole("region", { name: "פרטי הרכישה" })
    const region = await within(hebrew).findByRole("region", { name: "מי קנה, ואיך הגיע" })
    await within(region).findByText("קזחסטן")
    expect(fact(region, "מכשיר")).toBe("מחשב")
    expect(fact(region, "הגיע דרך")).toBe("חיפוש בגוגל")
    expect(fact(region, "דף הכניסה")).toBe("nodaro.ai/es (ספרדית)")
    expect(fact(region, "לפני הקנייה")).toBe("ביקור אחד, דף אחד · ביקור ראשון 11 דקות לפני הקנייה")
    const steps = within(within(region).getByRole("list", { name: "מה עשה, לפי הסדר" })).getAllByRole("listitem")
    expect(steps.map((li) => li.textContent)).toEqual(["14:20ביקור ראשון · חיפוש בגוגל · nodaro.ai/es · דף אחד", "14:29נרשם", "14:30פתח דף תשלום ל־Basic"])
  })

  it("says so when no visit of the buyer was tracked, and when visits are not tracked at all", async () => {
    journeys = { [BUYER]: { ...BUYER_JOURNEY, arrival: null, where: null, visits: [] } }
    renderPage()
    await list()
    expect(await within(await story()).findByText(/No visit of this buyer was tracked/)).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(await row("maya@example.com"))
    expect(await within(await story()).findByText("Visits are not tracked on this database yet.")).toBeInTheDocument()
  })
})

describe("Hebrew and English", () => {
  it("opens in the language chosen, and the toggle turns the whole page, the policy's words included", async () => {
    const user = userEvent.setup()
    __forgetLanguage("he")
    renderPage()
    const title = await screen.findByRole("heading", { level: 1, name: "בדיקת רכישות" })
    const page = title.closest("[dir]")!
    expect(page).toHaveAttribute("dir", "rtl")
    expect(page).toHaveAttribute("lang", "he")
    const hebrew = await screen.findByRole("region", { name: "פרטי הרכישה" })
    expect(within(hebrew).getByText("החשבון ננעל.")).toBeInTheDocument()
    const hebrewAnswers = within(within(hebrew).getByRole("list", { name: "איך הניסיון עמד בכללים" })).getAllByRole("listitem")
    expect(hebrewAnswers.map((li) => li.textContent)).toEqual(["החשבון מוחזק?לא", "כלל אחד מתאים?לא", "זה הוסדר?לא", "כלל שתיים מתאים?כן"])
    expect(within(hebrew).getByRole("button", { name: /כלל שתיים התאים/ })).toHaveAttribute("aria-pressed", "true")
    expect(within(within(hebrew).getByRole("img")).getByText("כלל אחד?")).toBeInTheDocument()
    // The email stays left to right inside the right-to-left page.
    expect(within(hebrew).getByRole("link", { name: "newbuyer77@example.com" })).toHaveAttribute("dir", "ltr")

    await user.click(screen.getByRole("button", { name: "English" }))
    expect(screen.getByRole("heading", { level: 1, name: "Payment checks" })).toBeInTheDocument()
    expect(page).toHaveAttribute("dir", "ltr")
    expect(page).toHaveAttribute("lang", "en")
    expect(within(detail()).getByText("The account was locked.")).toBeInTheDocument()
    expect(within(within(detail()).getByRole("img")).getByText("Rule one?")).toBeInTheDocument()
    expect(within(detail()).getByRole("img")).toHaveAttribute("direction", "ltr")
  })
})
