import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { ContentCheckList, ContentCheckListRow, ContentCheckSettingsView, ContentCheckSummary } from "@/ee/lib/content-check-api"

const h = vi.hoisted(() => ({
  settings: vi.fn(),
  save: vi.fn(),
  summary: vi.fn(),
  daily: vi.fn(),
  checks: vi.fn(),
  models: vi.fn(),
  accounts: vi.fn(),
  review: vi.fn(),
}))

vi.mock("@/lib/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => false,
}))
vi.mock("@/ee/lib/content-check-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/content-check-api")>()),
  fetchContentCheckSettings: h.settings,
  saveContentCheckSettings: h.save,
  fetchContentCheckSummary: h.summary,
  fetchContentCheckDaily: h.daily,
  fetchContentChecks: h.checks,
  fetchContentCheckModels: h.models,
  fetchContentCheckAccounts: h.accounts,
  reviewContentCheck: h.review,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// Whether the deployment hides its provider details (the server's HIDE_PROVIDER_DETAILS), and whether that is known yet.
const deployment = vi.hoisted(() => ({ hidesProviderDetails: false, surfaceLoading: false }))
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({
    surface: deployment.hidesProviderDetails ? { providerDetailsHidden: true } : {},
    isLoading: deployment.surfaceLoading,
  }),
}))
// useProviderDetailsHidden is the real one: it reads this surface, and /config.js.

import { toast } from "sonner"
import { ContentCheckApiError } from "@/ee/lib/content-check-api"
import { supplierLabelOf } from "../format"
import AdminContentCheck from "../page"

const ENFORCE_SAYS = "A failing request is refused before it is sent and not charged, or sent with its text adjusted; a failing result is withheld and refunded."
const MODES = [
  { value: "off", label: "Off", consequence: "Nothing is checked." },
  { value: "record", label: "Record only", consequence: "Every check is recorded." },
  { value: "enforce", label: "Enforce", consequence: ENFORCE_SAYS },
]

function view(overrides: Partial<ContentCheckSettingsView> = {}): ContentCheckSettingsView {
  return {
    settings: { request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} },
    updatedAt: "2026-12-01T10:00:00.000Z",
    environment: "staging",
    checker: {
      id: "test-checker",
      onFailure: "continue",
      maxWaitMs: 20_000,
      suppliers: ["alternate-route", "fal", "replicate", "kie"],
      settingFields: [
        { key: "alpha", label: "Alpha strength", help: "How hard alpha looks.", kind: "number", min: 1, max: 10, integer: true, default: 4 },
        { key: "beta", label: "Beta style", kind: "select", options: [{ value: "one", label: "One" }, { value: "two", label: "Two" }], default: "one" },
      ],
    },
    checkerSettings: { alpha: 4, beta: "one" },
    modes: MODES,
    canSave: true,
    ...overrides,
  }
}

const counts = { pass: 0, would_block: 0, would_rewrite: 0, rewritten: 0, blocked: 0, skipped: 0 }
function summary(overrides: Partial<ContentCheckSummary> = {}): ContentCheckSummary {
  return {
    total: 3,
    byDecision: { ...counts, pass: 2, would_block: 1 },
    byHook: {
      request: { total: 2, byDecision: { ...counts, pass: 1, would_block: 1 }, medianLatencyMs: 420 },
      result: { total: 1, byDecision: { ...counts, pass: 1 }, medianLatencyMs: 1500 },
    },
    skipped: 0,
    skippedShare: 0,
    skippedWithError: 0,
    providerCredits: 1.5,
    reviewed: { correct: 0, wrong: 0 },
    severe: 0,
    ...overrides,
  }
}

const ROW_ID = "00000000-0000-4000-8000-0000000000c1"
const ROW_B = "00000000-0000-4000-8000-0000000000c2"
const ROW_NEXT_PAGE = "00000000-0000-4000-8000-0000000000c3"
function row(overrides: Partial<ContentCheckListRow> = {}): ContentCheckListRow {
  return { ...list().rows[0]!, ...overrides }
}
function list(): ContentCheckList {
  return {
    total: 1,
    rows: [
      {
        id: ROW_ID,
        createdAt: "2026-12-07T09:30:00.000Z",
        hook: "request",
        supplier: "fal",
        model: "model-a",
        jobType: "generate-image",
        jobId: "00000000-0000-4000-8000-0000000000a1",
        userId: "00000000-0000-4000-8000-0000000000b1",
        email: "someone@example.com",
        mode: "record",
        decision: "would_block",
        severe: false,
        checkError: null,
        textReplaced: null,
        level: "high",
        checkerVerdict: "block",
        itemsChecked: 1,
        latencyMs: 400,
        skipReason: null,
        chargeKept: null,
        review: null,
        reviewedAt: null,
      },
    ],
  }
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminContentCheck />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset()
  deployment.hidesProviderDetails = false
  deployment.surfaceLoading = false
  vi.mocked(toast.error).mockClear()
  h.settings.mockResolvedValue(view())
  h.summary.mockResolvedValue(summary())
  h.daily.mockResolvedValue([])
  h.checks.mockResolvedValue(list())
  h.models.mockResolvedValue(["model-a"])
  h.accounts.mockResolvedValue([])
})

/** A promise the test settles. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** The list answers each page once; asked again, it never answers (so the page shows what the cache holds). */
function answerEachPageOnce(pages: Record<number, ContentCheckList>) {
  const asked = new Set<number>()
  h.checks.mockImplementation(async (params: { offset: number }) => {
    if (asked.has(params.offset)) return new Promise<never>(() => undefined)
    asked.add(params.offset)
    return pages[params.offset] ?? { total: 0, rows: [] }
  })
}

const pressedOf = (table: HTMLElement, rowText: string, label: string): string | null => {
  const tr = within(table).getAllByRole("row").find((r) => r.textContent?.includes(rowText))
  if (!tr) throw new Error(`no row with ${rowText}`)
  return within(tr).getByRole("button", { name: label }).getAttribute("aria-pressed")
}

afterEach(cleanup)

describe("Admin → Content Check", () => {
  it("with no checker installed, offers only a save that turns every check off", async () => {
    // A row saved before the default provider's mode existed: it reads as off, and a save says so.
    const saved = { request: "record" as const, result: "off" as const, suppliers: { alternateRoute: true, fal: false, replicate: false }, checker: { alpha: 5 } }
    h.settings.mockResolvedValue(view({ checker: null, checkerSettings: {}, settings: saved as unknown as ContentCheckSettingsView["settings"] }))
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => view({ checker: null, checkerSettings: {}, settings: body.settings }))
    renderPage()
    expect(await screen.findByText(/No content checker is installed on this deployment\./)).toBeTruthy()
    expect(screen.queryByText("Checker settings")).toBeNull()
    const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement
    expect(save().disabled).toBe(true)
    fireEvent.click(screen.getByRole("switch", { name: "Alternate route" }))
    expect(save().disabled).toBe(true)
    expect(screen.getByText("With no checker installed, set every check to Off to save.")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Request check"), { target: { value: "off" } })
    expect(save().disabled).toBe(false)
    // The default provider's own mode is a check too.
    fireEvent.change(screen.getByLabelText("KIE requests"), { target: { value: "record" } })
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText("KIE requests"), { target: { value: "off" } })
    expect(save().disabled).toBe(false)
    fireEvent.click(save())
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0].settings).toEqual({ request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} })
  })

  // The default provider (decided 2026-12-10): a request mode of its own, off until an admin sets it; results never.
  it("offers the default provider's own request mode, off by default, and says its results are never checked", async () => {
    h.settings.mockResolvedValue(view({ resultSuppliers: ["alternate-route", "fal", "replicate"] }))
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => view({ settings: body.settings }))
    renderPage()
    const kie = (await screen.findByLabelText("KIE requests")) as HTMLSelectElement
    expect(kie.value).toBe("off")
    expect(screen.queryByRole("switch", { name: "KIE" })).toBeNull()
    expect(screen.getByTestId("result-suppliers").textContent).toBe("Checks results from Alternate route, fal and Replicate only.")
    expect(screen.getByText("Its own mode: the Request check does not apply to KIE. Results from KIE are never checked.")).toBeTruthy()
    fireEvent.change(kie, { target: { value: "enforce" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0].settings).toMatchObject({ request: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "enforce" } })
  })

  it("a checker that does not judge the default provider: only Off can be chosen (and saved), and the page says why", async () => {
    const listed = view().checker!
    for (const suppliers of [["alternate-route", "fal", "replicate"], undefined]) {
      h.settings.mockResolvedValue(view({ checker: { ...listed, suppliers: suppliers as never } }))
      renderPage()
      const kie = (await screen.findByLabelText("KIE requests")) as HTMLSelectElement
      expect(kie.disabled, String(suppliers)).toBe(false)
      const options = Object.fromEntries([...kie.options].map((o) => [o.value, o.disabled]))
      expect(options, String(suppliers)).toEqual({ off: false, record: true, enforce: true })
      expect(screen.getByText("The installed checker does not check KIE, so its requests are never checked here.")).toBeTruthy()
      cleanup()
    }
  })

  it("marks every supplier the installed checker does not judge: turned off only, never on", async () => {
    const listed = view().checker!
    h.settings.mockResolvedValue(view({
      checker: { ...listed, suppliers: ["fal", "kie"] },
      notJudged: ["alternate-route", "replicate"],
      settings: { ...view().settings, suppliers: { alternateRoute: true, fal: false, replicate: false, kie: "off" } },
    }))
    renderPage()
    const route = (await screen.findByRole("switch", { name: "Alternate route" })) as HTMLButtonElement
    const replicate = screen.getByRole("switch", { name: "Replicate" }) as HTMLButtonElement
    const fal = screen.getByRole("switch", { name: "fal" }) as HTMLButtonElement
    expect(screen.getAllByText("not checked by the installed checker")).toHaveLength(2)
    // On, it can be turned off; off, it cannot be turned on. A judged one is as before.
    expect(route.disabled).toBe(false)
    expect(replicate.disabled).toBe(true)
    expect(fal.disabled).toBe(false)
    expect(((screen.getByLabelText("KIE requests")) as HTMLSelectElement).disabled).toBe(false)
    expect([...((screen.getByLabelText("KIE requests")) as HTMLSelectElement).options].every((o) => !o.disabled)).toBe(true)
  })

  it("a stored mode the installed checker no longer judges can be set back to Off and saved", async () => {
    const listed = view().checker!
    h.settings.mockResolvedValue(view({ checker: { ...listed, suppliers: ["fal"] }, settings: { ...view().settings, suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "enforce" } } }))
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => view({ settings: body.settings }))
    renderPage()
    const kie = (await screen.findByLabelText("KIE requests")) as HTMLSelectElement
    expect(kie.value).toBe("enforce")
    fireEvent.change(kie, { target: { value: "off" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0].settings.suppliers.kie).toBe("off")
  })

  it("a row (or a server) from before the default provider's mode reads it as off", async () => {
    h.settings.mockResolvedValue(view({ settings: { ...view().settings, suppliers: { alternateRoute: true, fal: false, replicate: false } } }))
    renderPage()
    expect(((await screen.findByLabelText("KIE requests")) as HTMLSelectElement).value).toBe("off")
  })

  it("names each supplier as the installed plugin does, in the settings, the filters and the checks; the neutral label otherwise", async () => {
    h.settings.mockResolvedValue(view({ supplierLabels: { "alternate-route": "Example Route", kie: "Example Default" } }))
    h.checks.mockResolvedValue({ total: 2, rows: [row(), row({ id: ROW_B, supplier: "kie", model: "model-k" })] })
    renderPage()
    expect(await screen.findByRole("switch", { name: "Example Route" })).toBeTruthy()
    expect(screen.getByLabelText("Example Default requests")).toBeTruthy()
    expect(screen.getByRole("switch", { name: "fal" })).toBeTruthy()
    expect(screen.getByTestId("result-suppliers").textContent).toContain("Example Route, fal and Replicate only.")
    const supplierFilter = screen.getByLabelText("Supplier") as HTMLSelectElement
    expect([...supplierFilter.options].map((o) => o.textContent)).toEqual(["Every supplier", "Example Route", "fal", "Replicate", "Example Default"])
    const table = await screen.findByRole("table", { name: "Checks" })
    await waitFor(() => expect(within(table).getByText("Example Default")).toBeTruthy())
    expect(within(table).getAllByText("fal").length).toBeGreaterThan(0)
  })

  it("draws the checker's settings from what it declares, showing its default where nothing is saved", async () => {
    renderPage()
    const alpha = (await screen.findByLabelText("Alpha strength")) as HTMLInputElement
    expect(alpha.value).toBe("4")
    expect(screen.getByText("How hard alpha looks.")).toBeTruthy()
    expect(screen.getByText("Takes a whole number from 1 to 10.")).toBeTruthy()
    expect((screen.getByLabelText("Beta style") as HTMLSelectElement).value).toBe("one")
    expect(screen.getAllByText("Record only", { selector: "option" })).toHaveLength(3)
  })

  it("saves with the time it read, and sends only the settings the checker declares", async () => {
    h.settings.mockResolvedValue(view({ settings: { ...view().settings, checker: { beta: "two", gone: 7 } }, checkerSettings: { alpha: 4, beta: "two" } }))
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => view({ settings: body.settings, updatedAt: "2026-12-08T10:00:00.000Z" }))
    renderPage()
    const alpha = await screen.findByLabelText("Alpha strength")
    fireEvent.change(alpha, { target: { value: "7" } })
    fireEvent.change(screen.getByLabelText("Request check"), { target: { value: "record" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0]).toEqual({
      settings: { request: "record", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: { beta: "two", alpha: 7 } },
      expectedUpdatedAt: "2026-12-01T10:00:00.000Z",
    })
  })

  it("offers Enforce for each hook, says what it does, and saves it per hook", async () => {
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => view({ settings: body.settings, updatedAt: "2026-12-08T10:00:00.000Z" }))
    renderPage()
    const request = (await screen.findByLabelText("Request check")) as HTMLSelectElement
    expect(screen.getAllByText("Enforce", { selector: "option" })).toHaveLength(3)
    fireEvent.change(request, { target: { value: "enforce" } })
    expect(screen.getByText(`Enforce: ${ENFORCE_SAYS}`)).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Result check"), { target: { value: "record" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0].settings).toMatchObject({ request: "enforce", result: "record" })
  })

  it("counts, lists and badges the blocked and rewritten checks enforce writes", async () => {
    h.summary.mockResolvedValue(summary({
      total: 5,
      byDecision: { ...counts, pass: 2, blocked: 2, rewritten: 1 },
      byHook: {
        request: { total: 4, byDecision: { ...counts, pass: 1, blocked: 2, rewritten: 1 }, medianLatencyMs: 420 },
        result: { total: 1, byDecision: { ...counts, pass: 1 }, medianLatencyMs: 1500 },
      },
    }))
    h.daily.mockResolvedValue([{ day: "2026-12-07", counts: { ...counts, blocked: 2, rewritten: 1 } }])
    h.checks.mockResolvedValue({
      total: 2,
      rows: [
        row({ id: ROW_ID, mode: "enforce", decision: "blocked", email: "first@example.com" }),
        row({ id: ROW_B, mode: "enforce", decision: "rewritten", textReplaced: true, email: "second@example.com" }),
      ],
    })
    renderPage()
    const perDecision = await screen.findByRole("table", { name: "Checks per decision and hook" })
    const line = (label: string) => within(perDecision).getAllByRole("row").find((r) => r.querySelector("th")?.textContent === label)!
    expect(within(line("Blocked")).getAllByRole("cell").map((c) => c.textContent)).toEqual(["2", "0", "2"])
    expect(within(line("Rewritten")).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "0", "1"])
    const checks = await screen.findByRole("table", { name: "Checks" })
    expect(within(checks).getByText("Blocked")).toBeTruthy()
    expect(within(checks).getByText("Rewritten")).toBeTruthy()
    // Both are among the flagged decisions the list asks for by default, and each can be asked for alone.
    expect(h.checks.mock.calls[0]![0].decisions).toBeUndefined()
    for (const decision of ["blocked", "rewritten"] as const) {
      fireEvent.change(screen.getByLabelText("Decision"), { target: { value: decision } })
      await waitFor(() => expect(h.checks.mock.calls.some(([p]) => p.decisions?.length === 1 && p.decisions[0] === decision)).toBe(true))
    }
  })

  it("offers Held files on a blocked result with a held copy alone (none held, another hold state, a blocked request, or any other decision has none)", async () => {
    const ROW_D = "00000000-0000-4000-8000-0000000000c4"
    const ROW_E = "00000000-0000-4000-8000-0000000000c5"
    h.checks.mockResolvedValue({
      total: 5,
      rows: [
        row({ id: ROW_ID, hook: "result", mode: "enforce", decision: "blocked", email: "first@example.com", heldState: "held", heldCount: 2 }),
        row({ id: ROW_B, hook: "request", mode: "enforce", decision: "blocked", email: "second@example.com", heldState: "held", heldCount: 1 }),
        row({ id: ROW_NEXT_PAGE, hook: "result", mode: "record", decision: "would_block", email: "third@example.com" }),
        row({ id: ROW_D, hook: "result", mode: "enforce", decision: "blocked", email: "fourth@example.com", heldState: "purged", heldCount: 1 }),
        row({ id: ROW_E, hook: "result", mode: "enforce", decision: "blocked", email: "fifth@example.com", heldState: "held", heldCount: 0 }),
      ],
    })
    renderPage()
    const checks = await screen.findByRole("table", { name: "Checks" })
    await within(checks).findByText("first@example.com")
    const rowOf = (id: string) => checks.querySelector(`tr[data-check-id="${id}"]`) as HTMLElement
    expect(within(rowOf(ROW_ID)).getByRole("button", { name: "Held files" })).toBeTruthy()
    expect(within(rowOf(ROW_B)).queryByRole("button", { name: "Held files" })).toBeNull()
    expect(within(rowOf(ROW_NEXT_PAGE)).queryByRole("button", { name: "Held files" })).toBeNull()
    expect(within(rowOf(ROW_D)).queryByRole("button", { name: "Held files" })).toBeNull()
    expect(within(rowOf(ROW_E)).queryByRole("button", { name: "Held files" })).toBeNull()
  })

  it("refuses a value the setting does not take before sending it", async () => {
    renderPage()
    fireEvent.change(await screen.findByLabelText("Alpha strength"), { target: { value: "11" } })
    expect(screen.getByText("Enter a value this setting takes.")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("asks for a reload when someone else saved first", async () => {
    h.save.mockRejectedValue(new ContentCheckApiError("stale_settings", "Someone else changed these settings. Reload.", 409))
    renderPage()
    fireEvent.change(await screen.findByLabelText("Result check"), { target: { value: "record" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByRole("button", { name: "Reload" })).toBeTruthy()
  })

  it("shows the form read-only to an admin who is not a platform operator", async () => {
    h.settings.mockResolvedValue(view({ canSave: false }))
    renderPage()
    expect(await screen.findByText("Only a platform operator can change these settings.")).toBeTruthy()
    expect((screen.getByLabelText("Request check") as HTMLSelectElement).disabled).toBe(true)
  })

  it("sends a review, and pressing the pressed one clears it", async () => {
    // The server keeps the call, so the list asked again after a review carries it.
    let stored: "correct" | "wrong" | null = null
    h.checks.mockImplementation(async () => {
      const page = list()
      return { ...page, rows: page.rows.map((row) => ({ ...row, review: stored })) }
    })
    h.review.mockImplementation(async (id: string, review: "correct" | "wrong" | null) => {
      stored = review
      return { id, review, reviewedBy: review === null ? null : "x", reviewedAt: review === null ? null : "2026-12-08T10:00:00.000Z" }
    })
    renderPage()
    const table = await screen.findByRole("table", { name: "Checks" })
    const wrong = () => within(table).getByRole("button", { name: "Wrong" })
    fireEvent.click(wrong())
    await waitFor(() => expect(h.review).toHaveBeenCalledWith(ROW_ID, "wrong"))
    await waitFor(() => expect(wrong().getAttribute("aria-pressed")).toBe("true"))
    await waitFor(() => expect((wrong() as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(wrong())
    await waitFor(() => expect(h.review).toHaveBeenLastCalledWith(ROW_ID, null))
    await waitFor(() => expect(wrong().getAttribute("aria-pressed")).toBe("false"))
  })

  it("puts a refused review back on the page it was made on, never on the page shown since", async () => {
    answerEachPageOnce({
      0: { total: 60, rows: [row({ id: ROW_ID, email: "first@example.com" })] },
      50: { total: 60, rows: [row({ id: ROW_NEXT_PAGE, email: "second@example.com" })] },
    })
    const sent = deferred<never>()
    h.review.mockReturnValue(sent.promise)
    renderPage()
    const table = await screen.findByRole("table", { name: "Checks" })
    await screen.findByText("first@example.com")
    fireEvent.click(within(table).getByRole("button", { name: "Wrong" }))
    await waitFor(() => expect(pressedOf(table, "first@example.com", "Wrong")).toBe("true"))
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    await screen.findByText("second@example.com")
    sent.reject(new Error("refused"))
    // The hook says so after putting the row back: once it has, the put-back is done.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("refused"))
    // The page shown keeps its own rows.
    expect(screen.getByText("second@example.com")).toBeTruthy()
    expect(screen.queryByText("first@example.com")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Prev" }))
    await screen.findByText("first@example.com")
    await waitFor(() => expect(pressedOf(screen.getByRole("table", { name: "Checks" }), "first@example.com", "Wrong")).toBe("false"))
  })

  it("a refused review puts back only its own row: a later review on another row stands", async () => {
    answerEachPageOnce({
      0: { total: 2, rows: [row({ id: ROW_ID, email: "first@example.com" }), row({ id: ROW_B, email: "second@example.com" })] },
    })
    const first = deferred<never>()
    const second = deferred<{ id: string; review: "wrong"; reviewedBy: string; reviewedAt: string }>()
    h.review.mockImplementation((id: string) => (id === ROW_ID ? first.promise : second.promise))
    renderPage()
    const table = await screen.findByRole("table", { name: "Checks" })
    await screen.findByText("second@example.com")
    const rowWith = (text: string) => within(table).getAllByRole("row").find((r) => r.textContent?.includes(text))!
    fireEvent.click(within(rowWith("first@example.com")).getByRole("button", { name: "Wrong" }))
    fireEvent.click(within(rowWith("second@example.com")).getByRole("button", { name: "Wrong" }))
    await waitFor(() => expect(h.review).toHaveBeenCalledTimes(2))
    first.reject(new Error("refused"))
    // Said even though a later review was made since.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("refused"))
    expect(pressedOf(table, "first@example.com", "Wrong")).toBe("false")
    expect(pressedOf(table, "second@example.com", "Wrong")).toBe("true")
    second.resolve({ id: ROW_B, review: "wrong", reviewedBy: "x", reviewedAt: "2026-12-08T10:00:00.000Z" })
    await new Promise((r) => setTimeout(r, 0))
    expect(pressedOf(table, "second@example.com", "Wrong")).toBe("true")
  })

  it("reads the range's models once, not with each page of checks", async () => {
    h.checks.mockResolvedValue({ ...list(), total: 60 })
    renderPage()
    await screen.findByRole("table", { name: "Checks" })
    await waitFor(() => expect(h.models).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    await waitFor(() => expect(h.checks.mock.calls.some(([p]) => p.offset === 50)).toBe(true))
    expect(h.models).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("option", { name: "model-a" })).toBeTruthy()
  })

  it("shows each account's flagged runs over its runs checked, beside its flagged checks", async () => {
    // 20 flagged checks over 12 runs: a run flagged at both hooks counts once, so the share is 6 of 12, never past 100%.
    h.accounts.mockResolvedValue([
      { userId: "00000000-0000-4000-8000-0000000000b1", email: "someone@example.com", flagged: 20, flaggedRuns: 6, runs: 12, lastAt: "2026-12-07T09:30:00.000Z" },
    ])
    renderPage()
    const table = await screen.findByRole("table", { name: "Accounts with flagged checks" })
    expect(within(table).getByRole("columnheader", { name: "Share" })).toBeTruthy()
    expect(within(table).getByRole("columnheader", { name: "Flagged checks" })).toBeTruthy()
    expect(await within(table).findByText("50.0%")).toBeTruthy()
    expect(within(table).getByText("20")).toBeTruthy()
  })

  it("shows what a check that cannot answer does, and the longest wait, read-only", async () => {
    renderPage()
    expect(await screen.findByText("the run continues")).toBeTruthy()
    expect(screen.getByText("When a check cannot answer:")).toBeTruthy()
    expect(screen.getByText("20 s")).toBeTruthy()
    cleanup()
    h.settings.mockResolvedValue(view({ checker: { ...view().checker!, onFailure: "block", maxWaitMs: 7_500 } }))
    renderPage()
    expect(await screen.findByText("the run is stopped")).toBeTruthy()
    expect(screen.getByText("7.5 s")).toBeTruthy()
  })

  it("says what decided each check: what the item was, its place among the items read, and the request field it came from", async () => {
    h.checks.mockResolvedValue({
      total: 3,
      rows: [
        row({ decision: "blocked", decidingItem: { index: 2, kind: "image", role: "field_a" } }),
        // A record from before the kind was kept: its place alone.
        row({ id: ROW_B, decision: "blocked", decidingItem: { index: 0, kind: null, role: null } }),
        row({ id: ROW_NEXT_PAGE }),
      ],
    })
    renderPage()
    const table = await screen.findByRole("table", { name: "Checks" })
    const cellOf = (id: string) => {
      const tr = table.querySelector(`tr[data-check-id="${id}"]`)!
      const at = within(table).getAllByRole("columnheader").findIndex((th) => th.textContent === "Deciding item")
      return tr.querySelectorAll("td")[at]!
    }
    await waitFor(() => expect(cellOf(ROW_ID).textContent).toBe("Picture, item 3field_a"))
    expect(cellOf(ROW_B).textContent).toBe("Item 1")
    expect(cellOf(ROW_NEXT_PAGE).textContent).toBe("—")
    // The note on how items are counted, only where a check on the page names one.
    expect(screen.getByText(/^Deciding item: the item the check's record points at/)).toBeTruthy()
  })

  it("shows no note on deciding items when no check on the page names one", async () => {
    renderPage()
    await screen.findByRole("table", { name: "Checks" })
    expect(screen.queryByText(/^Deciding item: /)).toBeNull()
  })

  it("counts the skipped checks that could not answer, and notes why on each", async () => {
    h.summary.mockResolvedValue(summary({ skipped: 2, skippedWithError: 1 }))
    h.checks.mockResolvedValue({ total: 1, rows: [row({ decision: "skipped", checkError: "malformed", checkerVerdict: null })] })
    renderPage()
    const figure = (await screen.findByText("Skipped with an error", { selector: "dt" })).parentElement!
    expect(within(figure).getByText("1")).toBeTruthy()
    const table = await screen.findByRole("table", { name: "Checks" })
    expect(within(table).getByText("No answer: unreadable answer")).toBeTruthy()
  })

  it("finds the skipped checks that could not answer from the decision filter", async () => {
    renderPage()
    await waitFor(() => expect(h.checks).toHaveBeenCalled())
    fireEvent.change(screen.getByLabelText("Decision"), { target: { value: "skipped_error" } })
    await waitFor(() => expect(h.checks.mock.calls.some(([p]) => p.errored === true)).toBe(true))
    const asked = h.checks.mock.calls.find(([p]) => p.errored === true)![0]
    expect(asked.decisions).toEqual(["skipped"])
    expect(asked.offset).toBe(0)
  })

  it("names the default filter with the four flagged decisions", async () => {
    renderPage()
    expect(await screen.findByRole("option", { name: "Flagged (would block, would rewrite, rewritten, blocked)" })).toBeTruthy()
  })

  it("asks for the flagged checks by default, and the severe ones from the banner", async () => {
    h.summary.mockResolvedValue(summary({ severe: 2 }))
    renderPage()
    await waitFor(() => expect(h.checks).toHaveBeenCalled())
    const first = h.checks.mock.calls[0]![0]
    expect(first.decisions).toBeUndefined()
    expect(first.offset).toBe(0)
    expect(first.limit).toBe(50)
    fireEvent.click(await screen.findByRole("button", { name: "Show them" }))
    await waitFor(() => expect(h.checks.mock.calls.some(([p]) => p.severe === true)).toBe(true))
  })

  it("says the server's own sentence while the reports are not there", async () => {
    const unavailable = new ContentCheckApiError("content_check_reports_unavailable", "Content check reports need the database update that ships with the next production release.", 503)
    h.checks.mockRejectedValue(unavailable)
    h.summary.mockRejectedValue(unavailable)
    renderPage()
    expect((await screen.findAllByText(unavailable.message)).length).toBeGreaterThan(0)
  })

  it("asks for nothing over a range it refuses, and says why", async () => {
    renderPage()
    await waitFor(() => expect(h.checks).toHaveBeenCalled())
    h.checks.mockClear()
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-01" } })
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-01" } })
    expect(await screen.findByText("Pick 31 days or fewer")).toBeTruthy()
    expect(h.checks).not.toHaveBeenCalled()
  })

  it("names the suppliers and what the checks cost upstream where the deployment shows its provider details", async () => {
    renderPage()
    expect(await screen.findByText("Whether the content check runs on the generations sent to each supplier, and what it recorded.")).toBeTruthy()
    expect(await screen.findByRole("switch", { name: "Alternate route" })).toBeTruthy()
    expect(screen.getByText("Suppliers checked")).toBeTruthy()
    expect(screen.getByLabelText("Supplier")).toBeTruthy()
    const table = await screen.findByRole("table", { name: "Checks" })
    expect(within(table).getByRole("columnheader", { name: "Supplier" })).toBeTruthy()
    const figure = (await screen.findByText("Provider credits", { selector: "dt" })).parentElement!
    expect(within(figure).getByText("1.5")).toBeTruthy()
  })
})

/** The settings as a server that hides its provider details serves them: no supplier, by switch, list or name. */
function servedHidden(overrides: Partial<ContentCheckSettingsView> = {}): ContentCheckSettingsView {
  const full = view()
  const { suppliers: _switches, ...settings } = full.settings
  const { suppliers: _judged, ...checker } = full.checker!
  return { ...full, settings, checker, ...overrides }
}

/** The summary as such a server serves it: nothing the checks cost upstream. */
function summaryServedHidden(): ContentCheckSummary {
  const { providerCredits: _credits, ...served } = summary()
  return served
}

/** Every supplier's neutral name, the word itself, and what the checks cost upstream. */
const SUPPLIER_WORDS = /\bfal\b|Replicate|\bKIE\b|Alternate route|supplier|provider/i

/** The page's visible text and its controls' names (a select's options included). */
const pageText = (): string => document.body.textContent ?? ""

async function settled() {
  await screen.findByRole("table", { name: "Checks" })
  await screen.findByRole("table", { name: "Checks per decision and hook" })
  await screen.findByLabelText("Request check")
}

describe("Admin → Content Check where the deployment hides its provider details", () => {
  beforeEach(() => {
    deployment.hidesProviderDetails = true
    h.settings.mockResolvedValue(servedHidden())
    h.summary.mockResolvedValue(summaryServedHidden())
  })

  it("names no supplier and no cost upstream anywhere, a row a server still sent with its supplier included", async () => {
    renderPage()
    await settled()
    expect(screen.getByText("Whether the content check runs on generations, and what it recorded.")).toBeTruthy()
    // The hooks and the checker stay.
    expect(screen.getByLabelText("Result check")).toBeTruthy()
    expect(screen.getByLabelText("Alpha strength")).toBeTruthy()
    expect(screen.queryAllByRole("switch")).toHaveLength(0)
    expect(screen.queryByText("Suppliers checked")).toBeNull()
    expect(screen.queryByTestId("result-suppliers")).toBeNull()
    expect(screen.queryByLabelText(/requests$/)).toBeNull()
    expect(screen.queryByLabelText("Supplier")).toBeNull()
    const table = screen.getByRole("table", { name: "Checks" })
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Time", "Hook", "Decision", "Level", "Checker verdict", "Deciding item", "Model", "User", "Job", "Review"])
    expect(screen.queryByText("Provider credits")).toBeNull()
    expect(pageText()).not.toMatch(SUPPLIER_WORDS)
    // The list never asks by supplier.
    expect(h.checks.mock.calls.every(([p]) => p.supplier === undefined)).toBe(true)
  })

  it("names no supplier for a check sent without one, wherever a label is asked", () => {
    expect(supplierLabelOf(undefined, { fal: "Example Supplier" })).toBe("—")
    expect(supplierLabelOf("fal", undefined)).toBe("fal")
  })

  it("reads checks the server sent without a supplier", async () => {
    const { supplier: _supplier, ...bare } = row({ decision: "blocked" })
    h.checks.mockResolvedValue({ total: 1, rows: [bare] })
    renderPage()
    const table = await screen.findByRole("table", { name: "Checks" })
    expect(within(table).getByText("Blocked")).toBeTruthy()
    expect(within(table).getByText("someone@example.com")).toBeTruthy()
  })

  it("saves the hooks and the checker's settings without naming a supplier", async () => {
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => servedHidden({ settings: body.settings, updatedAt: "2026-12-08T10:00:00.000Z" }))
    renderPage()
    fireEvent.change(await screen.findByLabelText("Alpha strength"), { target: { value: "7" } })
    fireEvent.change(screen.getByLabelText("Request check"), { target: { value: "enforce" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0]).toEqual({ settings: { request: "enforce", result: "off", checker: { alpha: 7 } }, expectedUpdatedAt: "2026-12-01T10:00:00.000Z" })
    expect(Object.keys(h.save.mock.calls[0]![0].settings)).not.toContain("suppliers")
    // What the server answered is the page's again: nothing to save.
    expect(await screen.findByText("No changes")).toBeTruthy()
  })

  it("with no checker installed, offers the save that turns both hooks off, naming no supplier", async () => {
    h.settings.mockResolvedValue(servedHidden({ checker: null, checkerSettings: {}, settings: { request: "record", result: "off", checker: {} } }))
    h.save.mockImplementation(async (body: { settings: ContentCheckSettingsView["settings"] }) => servedHidden({ checker: null, checkerSettings: {}, settings: body.settings }))
    renderPage()
    const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement
    fireEvent.change(await screen.findByLabelText("Result check"), { target: { value: "record" } })
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText("Request check"), { target: { value: "off" } })
    fireEvent.change(screen.getByLabelText("Result check"), { target: { value: "off" } })
    expect(save().disabled).toBe(false)
    fireEvent.click(save())
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1))
    expect(h.save.mock.calls[0]![0].settings).toEqual({ request: "off", result: "off", checker: {} })
  })
})

describe("Admin → Content Check before the deployment has said whether it hides its provider details", () => {
  it("names no supplier and no cost upstream while the deployment's surface loads", async () => {
    deployment.surfaceLoading = true
    renderPage()
    await settled()
    expect(screen.queryAllByRole("switch")).toHaveLength(0)
    expect(screen.queryByLabelText("Supplier")).toBeNull()
    expect(screen.queryByText("Provider credits")).toBeNull()
    expect(pageText()).not.toMatch(SUPPLIER_WORDS)
  })

  it("a surface that could not be read never brings them back on a server that serves none", async () => {
    // The surface answered nothing: not loading, not hidden. The server's settings name no supplier.
    h.settings.mockResolvedValue(servedHidden())
    h.summary.mockResolvedValue(summaryServedHidden())
    renderPage()
    await settled()
    await waitFor(() => expect(screen.queryByLabelText("Supplier")).toBeNull())
    expect(screen.queryAllByRole("switch")).toHaveLength(0)
    expect(screen.queryByText("Provider credits")).toBeNull()
    expect(pageText()).not.toMatch(SUPPLIER_WORDS)
  })
})

describe("Admin → Content Check where /config.js says whether the deployment hides its provider details", () => {
  /** /config.js as start.sh writes it at boot. */
  const WRITTEN = { apiUrl: "https://app.example.com", supabaseAnonKey: "anon" }

  afterEach(() => {
    delete window.__NODARO_RUNTIME__
  })

  it("names the suppliers before the surface has answered, where it was written without saying they are hidden", async () => {
    window.__NODARO_RUNTIME__ = WRITTEN
    deployment.surfaceLoading = true
    renderPage()
    expect(await screen.findByRole("switch", { name: "Alternate route" })).toBeTruthy()
    expect(screen.getByLabelText("Supplier")).toBeTruthy()
    const table = await screen.findByRole("table", { name: "Checks" })
    expect(within(table).getByRole("columnheader", { name: "Supplier" })).toBeTruthy()
  })

  it("names none where it says they are hidden, though the surface does not say so", async () => {
    window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
    renderPage()
    await settled()
    expect(screen.queryAllByRole("switch")).toHaveLength(0)
    expect(screen.queryByLabelText("Supplier")).toBeNull()
    expect(screen.queryByText("Provider credits")).toBeNull()
    expect(pageText()).not.toMatch(SUPPLIER_WORDS)
  })
})
