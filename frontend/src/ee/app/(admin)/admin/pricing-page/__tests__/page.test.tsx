/**
 * Admin → Pricing page: the cards' rows with their live figures (from the
 * server, also for changes not saved yet), the struck prices with how each will
 * look, the save (never blocked, with who saved and when), and the screen's
 * accessibility.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { PricingPage, PricingPageCardModel, PricingPageSetting } from "@nodaro/shared/pricing-page"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
}))

import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import { _resetPanelLanguageForTests, panelLanguage, setPanelLanguage } from "@/ee/lib/admin-panel-language"
import { useLocaleStore } from "@/lib/locale-store"
import type { AdminPricingPage, ContentRow, ModelOption, PricingPageContent, RowReport } from "@/ee/lib/pricing-page-admin-types"
import { axeViolations } from "@/test/axe"
import AdminPricingPagePage from "../page"
import { PICKER_LIMIT } from "../rows-section"

const ADMIN = "00000000-0000-4000-8000-0000000000a1"
/** "Last saved" as the drawing words it ("today, " when the save is today's). */
const LAST_SAVED = /^Last saved: (today, )?5\.12\.2026, at 10:42 · admin@example\.com$/
const LOCALES = { default: "", byLocale: {} }
const text = (value: string) => ({ default: value, byLocale: {} })
const setting = (over: Partial<PricingPageSetting> = {}): PricingPageSetting => ({ seconds: null, resolution: null, quality: null, withReference: false, withAudio: false, isDefault: false, ...over })

const MODELS: readonly ModelOption[] = [
  {
    id: "seedance-2",
    name: "Seedance 2",
    maker: { id: "bytedance", name: "ByteDance" },
    kind: "video",
    requests: [
      { priceId: "seedance-2:8s:480p", setting: setting({ seconds: 8, resolution: "480p" }), unit: { kind: "result" }, clean: true, credits: 418, enabled: true },
      { priceId: "seedance-2:8s:720p", setting: setting({ seconds: 8, resolution: "720p" }), unit: { kind: "result" }, clean: true, credits: 902, enabled: true },
    ],
  },
  { id: "nano-banana-2", name: "Nano Banana 2", maker: { id: "google", name: "Google" }, kind: "image", requests: [{ priceId: "nano-banana-2:2K", setting: setting({ resolution: "2K" }), unit: { kind: "result" }, clean: true, credits: 55, enabled: true }] },
  { id: "suno-v5", name: "Suno V5", maker: { id: "suno", name: "Suno" }, kind: "music", requests: [{ priceId: "suno-v5", setting: setting({ isDefault: true }), unit: { kind: "result" }, clean: true, credits: 33, enabled: true }] },
]

const row = (key: string, modelId: string, priceId: string, over: Partial<ContentRow> = {}): ContentRow => ({ key, modelId, priceId, shown: true, name: "", note: "", names: {}, notes: {}, ...over })

const CONTENT: PricingPageContent = {
  rows: [row("r1", "seedance-2", "seedance-2:8s:720p"), row("r2", "nano-banana-2", "nano-banana-2:2K"), row("r3", "gone", "gone:5s")],
  tableHidden: [],
  recommendedPlanId: "pro",
  struck: { plans: {}, packs: {} },
  start: { makes: "video", images: 50, videos: 5 },
}

const report = (key: string, credits: number, basic: number, pro: number): RowReport => ({ key, problem: null, credits, perPlan: { basic, pro }, perPack: { "topup-10": 3 } })
const REPORTS: readonly RowReport[] = [report("r1", 902, 4, 25), report("r2", 55, 81, 418), { key: "r3", problem: "no-model", credits: null, perPlan: {}, perPack: {} }]

const card = (priceId: string): PricingPageCardModel => ({
  priceId, modelId: "m", maker: null, logoUrl: null, kind: "video", name: text("M"), note: LOCALES, setting: setting(), unit: { kind: "result" }, credits: 1, perPlan: {}, perPack: {}, planPlace: "headline", packPlace: "shown",
})

function page(over: Partial<PricingPage> = {}): PricingPage {
  const features = { watermark: false, privateCreations: true, allModels: true, videoSecondsLimit: null, parallelRuns: 4, storageBytes: 1 }
  return {
    contract: 1,
    currency: "USD",
    recommendedPlanId: "pro",
    plans: [
      { id: "basic", name: "Basic", credits: 4500, monthly: { price: 12, priceId: "pb", struck: null }, yearly: { price: 120, perMonth: 10, priceId: "pby", struck: { price: 12, source: "monthly-price", label: LOCALES }, savesPerYear: 24 }, features },
      { id: "pro", name: "Pro", credits: 23000, monthly: { price: 59, priceId: "pp", struck: null }, yearly: { price: 588, perMonth: 49, priceId: "ppy", struck: { price: 59, source: "monthly-price", label: LOCALES }, savesPerYear: 120 }, features },
    ],
    freePlan: null,
    packs: [{ id: "topup-10", price: 10, credits: 3300, priceId: "pt", struck: null }],
    customAmount: { min: 5, max: 1000, points: [] },
    cardModels: [card("seedance-2:8s:720p"), card("nano-banana-2:2K")],
    tableModels: [],
    startingValues: { makes: "video", imagesPerMonth: 50, videosPerMonth: 5, source: "admin" },
    facts: { packValidityDays: 90, packsNeedPlanForSiteTools: true, failedResultRefunded: true },
    generatedAt: "2026-12-06T00:00:00.000Z",
    ...over,
  }
}

interface Reply {
  readonly status?: number
  readonly body: unknown
}
let stored: AdminPricingPage
let previewPage: PricingPage
/** The save the next save replaces (another admin saved meanwhile), or none. */
let replacedNext: { at: string; by: string } | null = null

/** A save, as the server answers it; the next read is what was saved. */
function saveReply(content: PricingPageContent): Reply {
  const saved = { at: "2026-12-06T09:00:00.000Z", by: ADMIN }
  stored = { ...stored, content, saved, isDefault: false }
  return { body: { content, saved, replaced: replacedNext } }
}

const fetchMock = vi.fn(async (...call: [url: string, init?: RequestInit]) => {
  const [url, init] = call
  const method = init?.method ?? "GET"
  const key = `${method} ${new URL(url, "http://x").pathname}`
  if (key === "GET /v1/admin/pricing-page/experiment") {
    return Response.json({ revision: 0, bPercent: 0, subscriberPack: false, report: {
      A: { visitors: 15, viewers: { guests: 8, newAccounts: 4, existingAccounts: 2, subscribers: 1 }, revenue: 12, newSubscribers: 1 },
    } })
  }
  const reply: Reply | undefined =
    key === "GET /v1/admin/pricing-page"
      ? { body: stored }
      : key === "POST /v1/admin/pricing-page/preview"
        ? { body: { view: { page: previewPage, rows: REPORTS }, unavailable: null } }
        : key === "PUT /v1/admin/pricing-page"
          ? saveReply(JSON.parse(String(init?.body)).content)
          : key === "GET /v1/admin/pricing-page/changes"
            ? { body: { data: [{ id: "c1", changedAt: "2026-12-05T08:42:00.000Z", changedBy: ADMIN, before: null, after: CONTENT }] } }
            : key === "GET /v1/admin/user-lookup"
              ? { body: { data: [{ id: ADMIN, email: "admin@example.com", fullName: null, role: "admin" }] } }
              : undefined
  if (!reply) throw new Error(`unexpected fetch: ${method} ${url}`)
  const status = reply.status ?? 200
  return { ok: status < 400, status, json: async () => reply.body } as unknown as Response
})

const sentTo = (method: string, path: string): Array<{ content: PricingPageContent; basedOn?: string | null }> =>
  fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? "GET") === method && new URL(url, "http://x").pathname === path).map(([, init]) => JSON.parse(String(init?.body)))

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/admin/pricing-page"]}>
        <AdminPricingPagePage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const rowsTable = () => screen.findByRole("table", { name: "The rows on the cards" })
const lineOf = async (name: string) => (await within(await rowsTable()).findAllByText(name))[0]!.closest("tr") as HTMLElement

const PANEL_LANGUAGE_KEY = "nodaro-admin-panel-lang"
const appLocale = useLocaleStore.getState().locale

beforeEach(() => {
  setPanelLanguage("en")
  stored = { content: CONTENT, saved: { at: "2026-12-05T08:42:00.000Z", by: ADMIN }, view: { page: page(), rows: REPORTS, models: MODELS }, unavailable: null }
  previewPage = page()
  replacedNext = null
  fetchMock.mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  __forgetLanguage(null)
  window.localStorage.removeItem(PANEL_LANGUAGE_KEY)
  _resetPanelLanguageForTests()
  useLocaleStore.setState({ locale: appLocale })
})

describe("the rows on the cards", () => {
  it("shows each row's model, request, wording and live figures, read only, and the first as the card's big number", async () => {
    renderPage()
    const seedance = await lineOf("Seedance 2")
    expect(within(seedance).getByText("The card's big number")).toBeInTheDocument()
    expect(within(seedance).getByRole("combobox", { name: "The request it is priced at" })).toHaveValue("seedance-2:8s:720p")
    expect(within(seedance).getByText("902 credits per result")).toBeInTheDocument()
    expect(within(seedance).getByText("Basic ≈ 4")).toBeInTheDocument()
    expect(within(seedance).getByText("Pro ≈ 25")).toBeInTheDocument()
    expect(within(seedance).getByText("Read only")).toBeInTheDocument()
  })

  it("marks a row the page leaves off, and why", async () => {
    renderPage()
    const gone = await lineOf("gone")
    expect(within(gone).getByText("Left off the page: this model is no longer in the system.")).toBeInTheDocument()
  })

  it("says who saved last and when", async () => {
    renderPage()
    expect(await screen.findAllByText(LAST_SAVED)).not.toHaveLength(0)
  })

  it("adds a model from the search, asks the figures of the content not saved yet, and saves it", async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "Add a model" }))
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "suno")
    await user.click(screen.getByRole("button", { name: "Add Suno V5" }))
    expect(await lineOf("Suno V5")).toBeInTheDocument()
    expect(screen.getAllByText("Unsaved changes").length).toBeGreaterThan(0)
    await waitFor(() => expect(sentTo("POST", "/v1/admin/pricing-page/preview").at(-1)?.content.rows.map((r) => r.modelId)).toEqual(["seedance-2", "nano-banana-2", "gone", "suno-v5"]), { timeout: 3000 })

    await user.click(screen.getAllByRole("button", { name: "Save" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    expect(sentTo("PUT", "/v1/admin/pricing-page")[0]!.content.rows.at(-1)).toMatchObject({ modelId: "suno-v5", priceId: "suno-v5", shown: true })
    expect(await screen.findAllByText("Saved. The pages update within a few minutes.")).not.toHaveLength(0)
  })

  it("moves, hides and rewords a row, and saves whatever the content says, even no row shown", async () => {
    const user = userEvent.setup()
    previewPage = page({ cardModels: [] })
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "Move Nano Banana 2 up" }))
    for (const name of ["Seedance 2", "Nano Banana 2", "gone"]) await user.click(screen.getByRole("switch", { name: `Shown in the block: ${name}` }))
    await user.type(within(await lineOf("Seedance 2")).getByRole("textbox", { name: "Display name" }), "Seedance")
    // Only the first save bar says no row is shown, as in the drawing.
    expect(await screen.findAllByText("No row is shown: the block will show the plans with no models.", undefined, { timeout: 3000 })).toHaveLength(1)
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    const saved = sentTo("PUT", "/v1/admin/pricing-page")[0]!.content
    expect(saved.rows.map((r) => [r.modelId, r.shown, r.name])).toEqual([["nano-banana-2", false, ""], ["seedance-2", false, "Seedance"], ["gone", false, ""]])
  })

  it("draws the line after the four rows the cards show, with its two ends' words; a row the page leaves off is not one of them", async () => {
    // a, a row the page leaves off, b, c, d, e: the cards show a, b, c and d, and e is the first under "more".
    const [a, gone, b] = [CONTENT.rows[0]!, CONTENT.rows[2]!, CONTENT.rows[1]!]
    const rows = [a, gone, b, row("r4", "suno-v5", "suno-v5"), row("r5", "seedance-2", "seedance-2:8s:480p"), row("r6", "nano-banana-2", "nano-banana-2:2K")]
    stored = { ...stored, content: { ...CONTENT, rows } }
    renderPage()
    const lines = within(await rowsTable()).getAllByRole("row")
    const line = lines.findIndex((r) => r.textContent?.includes("↑ Shown at first on every card (the first four rows)"))
    expect(lines[line]).toHaveTextContent('↓ Under "More models"')
    // The header row, then a, the left-off row, b, c and d: the line comes right after d.
    expect(line).toBe(6)
    expect(lines[5]).toHaveTextContent("Seedance 2")
    expect(lines[7]).toHaveTextContent("Nano Banana 2")
    expect(within(lines[1]!).getByText("The card's big number")).toBeInTheDocument()
  })

  it("words each request as the drawing does, a music model's as one song", async () => {
    stored = { ...stored, content: { ...CONTENT, rows: [...CONTENT.rows, row("r4", "suno-v5", "suno-v5")] } }
    renderPage()
    expect(within(await lineOf("Seedance 2")).getByRole("option", { name: "8 s, 720p · 902 credits per result" })).toBeInTheDocument()
    expect(within(await lineOf("Suno V5")).getByRole("option", { name: "one song · 33 credits per result" })).toBeInTheDocument()
  })
})

describe("the environment and a save made meanwhile", () => {
  it("says which environment the content is shown in", async () => {
    stored = { ...stored, environment: "staging" }
    renderPage()
    expect(await screen.findByText("This content is shown in the environment: staging")).toBeInTheDocument()
  })

  it("sends the save the draft started from, saves anyway, and names a save it replaced", async () => {
    const user = userEvent.setup()
    replacedNext = { at: "2026-12-06T08:00:00.000Z", by: ADMIN }
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("switch", { name: "Shown in the block: Seedance 2" }))
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    expect(sentTo("PUT", "/v1/admin/pricing-page")[0]!.basedOn).toBe("2026-12-05T08:42:00.000Z")
    expect((await screen.findAllByText(/^This save replaced one by admin@example.com from .+. The earlier one is kept in the history.$/)).length).toBeGreaterThan(0)
  })
})

describe("the model picker", () => {
  it("says how many it found past the ones it lists, and asks for a search", async () => {
    const user = userEvent.setup()
    const many = Array.from({ length: PICKER_LIMIT + 10 }, (_, i) => ({ ...MODELS[2]!, id: `model-${i}`, name: `Model ${i}` }))
    stored = { ...stored, view: { ...stored.view!, models: many } }
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "Add a model" }))
    // A dialog, as the drawing has it, and not a modal one.
    const picker = screen.getByRole("dialog", { name: "Pick a model from the system" })
    expect(picker).not.toHaveAttribute("aria-modal")
    expect(within(picker).getByRole("status")).toHaveTextContent(`Showing ${PICKER_LIMIT} of ${PICKER_LIMIT + 10}. Search to narrow it down.`)
    expect(screen.getAllByRole("button", { name: /^Add Model / })).toHaveLength(PICKER_LIMIT)
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "Model 6")
    expect(within(picker).getByRole("status")).toBeEmptyDOMElement()
  })

  it("has no accessibility violations while open (WCAG 2.0 A and AA)", async () => {
    const user = userEvent.setup()
    const { container } = renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "Add a model" }))
    await screen.findByRole("dialog", { name: "Pick a model from the system" })
    expect(await axeViolations(container)).toEqual([])
  })
})

describe("the default content", () => {
  it("is marked while nothing is saved, and saving it stores it as it is", async () => {
    const user = userEvent.setup()
    stored = { ...stored, saved: null, isDefault: true }
    renderPage()
    expect(await screen.findByText("Default, not saved yet")).toBeInTheDocument()
    expect(screen.getAllByText("Not saved yet: the page shows the defaults.").length).toBeGreaterThan(0)
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    expect(sentTo("PUT", "/v1/admin/pricing-page")[0]!.content).toEqual(CONTENT)
    await waitFor(() => expect(screen.queryByText("Default, not saved yet")).not.toBeInTheDocument())
  })
})

describe("focus", () => {
  it("stays on a control that stays: a move past an end does nothing, and after an add or a removal it is on Add a model", async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsTable()
    const up = screen.getByRole("button", { name: "Move Seedance 2 up" })
    expect(up).toHaveAttribute("aria-disabled", "true")
    await user.click(up)
    expect(up).toHaveFocus()
    expect(within(await rowsTable()).getAllByRole("row")[1]).toHaveTextContent("Seedance 2")

    await user.click(screen.getByRole("button", { name: "Add a model" }))
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "suno")
    await user.click(screen.getByRole("button", { name: "Add Suno V5" }))
    expect(screen.getByRole("button", { name: "Add a model" })).toHaveFocus()

    await user.click(screen.getByRole("button", { name: "Remove Suno V5" }))
    expect(screen.getByRole("button", { name: "Add a model" })).toHaveFocus()
  })
})

describe("struck prices", () => {
  it("shows how each will look, and marks a price that will not show because it is not above the actual price", async () => {
    const user = userEvent.setup()
    renderPage()
    const plans = await screen.findByRole("table", { name: "Plans" })
    const pro = within(plans).getByRole("rowheader", { name: /Pro/ }).closest("tr") as HTMLElement
    expect(within(pro).getAllByText("$59").length).toBeGreaterThan(0)
    await user.type(within(pro).getByRole("textbox", { name: "Struck price, monthly billing, Pro" }), "20")
    expect(await within(pro).findByText("Not shown on the page: needs a number above the actual price", undefined, { timeout: 3000 })).toBeInTheDocument()
  })

  it("has the drawing's headers and lines under each field", async () => {
    renderPage()
    const plans = await screen.findByRole("table", { name: "Plans" })
    expect(within(plans).getByRole("columnheader", { name: "Plan, and its actual price" })).toBeInTheDocument()
    expect(within(plans).getByRole("columnheader", { name: "Struck, yearly billing" })).toBeInTheDocument()
    const pro = within(plans).getByRole("rowheader", { name: /Pro/ }).closest("tr") as HTMLElement
    expect(within(pro).getAllByText("Shown struck through beside the actual price")).toHaveLength(2)
    expect(within(pro).getByText("Empty: $59, the monthly-billing price, shows struck through")).toBeInTheDocument()
    expect(within(pro).getByText("Shows beside a struck price written here. Each language has its own label.")).toBeInTheDocument()
    expect(within(pro).getByRole("textbox", { name: "Struck price, yearly billing, Pro" })).toBeInTheDocument()
    const packs = screen.getByRole("table", { name: "Credit packs" })
    expect(within(packs).getByRole("columnheader", { name: "Pack" })).toBeInTheDocument()
    expect(within(packs).getByText("Shown struck through beside the actual price")).toBeInTheDocument()
  })

  it("has one label field a row, written for the screen's language, each language keeping its own", async () => {
    const user = userEvent.setup()
    stored = { ...stored, content: { ...CONTENT, struck: { plans: { pro: { monthly: "69", yearly: "", label: { en: "Launch price" } } }, packs: {} } } }
    renderPage()
    const proRow = async () => within(await screen.findByRole("table", { name: /Plans|מנויים/ })).getByRole("rowheader", { name: /Pro/ }).closest("tr") as HTMLElement
    const english = within(await proRow()).getByRole("textbox", { name: "Label, Pro" })
    expect(english).toHaveValue("Launch price")
    expect(english).toHaveAttribute("placeholder", "e.g. Launch price")
    await user.click(screen.getByRole("button", { name: "עברית" }))
    const hebrew = within(await proRow()).getByRole("textbox", { name: "תווית, Pro" })
    expect(hebrew).toHaveValue("")
    expect(hebrew).toHaveAttribute("placeholder", "למשל: מחיר השקה")
    await user.type(hebrew, "מחיר השקה")
    await user.click(screen.getAllByRole("button", { name: "שמירה" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    expect(sentTo("PUT", "/v1/admin/pricing-page")[0]!.content.struck.plans.pro).toEqual({ monthly: "69", yearly: "", label: { en: "Launch price", he: "מחיר השקה" } })
  })
})

describe("the screen", () => {
  it("reads in Hebrew too, and its switch is the plugin panels' one choice", async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "עברית" }))
    expect(await screen.findByRole("heading", { level: 1, name: "תוכן דף המחירים" })).toBeInTheDocument()
    expect(panelLanguage()).toBe("he")
    expect(window.localStorage.getItem(PANEL_LANGUAGE_KEY)).toBe("he")
  })

  it("opens in the interface's language, as the price router's panel does: Hebrew for a Hebrew interface, whatever the numbers screens were last read in", async () => {
    window.localStorage.removeItem(PANEL_LANGUAGE_KEY)
    _resetPanelLanguageForTests()
    __forgetLanguage("en")
    useLocaleStore.setState({ locale: "he" })
    renderPage()
    const title = await screen.findByRole("heading", { level: 1, name: "תוכן דף המחירים" })
    expect(title.closest("[dir]")).toHaveAttribute("dir", "rtl")
  })

  it("opens in English for an interface in another language", async () => {
    window.localStorage.removeItem(PANEL_LANGUAGE_KEY)
    _resetPanelLanguageForTests()
    __forgetLanguage("he")
    useLocaleStore.setState({ locale: "de" })
    renderPage()
    expect(await screen.findByRole("heading", { level: 1, name: "Pricing page content" })).toBeInTheDocument()
  })

  it("opens in the language last picked on a plugin panel", async () => {
    setPanelLanguage("he")
    useLocaleStore.setState({ locale: "en" })
    renderPage()
    expect(await screen.findByRole("heading", { level: 1, name: "תוכן דף המחירים" })).toBeInTheDocument()
  })

  it("has no accessibility violations (WCAG 2.0 A and AA)", async () => {
    const { container } = renderPage()
    await rowsTable()
    await screen.findAllByText(LAST_SAVED)
    expect(await axeViolations(container)).toEqual([])
  })
})

describe("the comparison with other makers", () => {
  it("is typed row by row, says it is not shown until it reads whole, and is saved as typed", async () => {
    const user = userEvent.setup()
    const { container } = renderPage()
    const section = (await screen.findByRole("heading", { name: "Comparison with other makers" })).closest("section") as HTMLElement
    expect(within(section).queryByRole("status")).toBeNull()
    await user.type(within(section).getByRole("textbox", { name: "Our name" }), "Us")
    expect(within(section).getByRole("status")).toHaveTextContent("Not shown: something is missing")
    await user.selectOptions(within(section).getByRole("combobox", { name: "Our plan" }), "pro")
    await user.selectOptions(within(section).getByRole("combobox", { name: "Counted in (a model on the cards)" }), "seedance-2:8s:720p")
    await user.click(within(section).getAllByRole("button", { name: "Add a row" })[0]!)
    const table = within(section).getByRole("table", { name: "Other makers’ plans" })
    await user.type(within(table).getByRole("textbox", { name: "Maker" }), "Maker A")
    await user.type(within(table).getByRole("textbox", { name: "Price a month" }), "soon")
    await user.type(within(table).getByRole("textbox", { name: "Logo address (https)" }), "https://cdn.example.com/a.svg")
    await user.click(within(table).getByRole("checkbox", { name: "In the strip" }))
    expect(await axeViolations(container)).toEqual([])
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    expect(sentTo("PUT", "/v1/admin/pricing-page")[0]!.content.comparison).toMatchObject({
      ours: "Us", planId: "pro", priceId: "seedance-2:8s:720p", rivals: [{ maker: "Maker A", price: "soon", band: true, logoUrl: "https://cdn.example.com/a.svg" }], lacking: [],
    })
  })
})

it("separates pricing viewers by their first view and keeps the empty variant at zero", async () => {
  renderPage()
  const rows = await screen.findAllByText("Unique pricing viewers")
  expect(rows.map(row => row.nextElementSibling?.textContent)).toEqual(["15", "0"])
  const group = within(rows[0]!.closest("dl")!)
  expect(group.getByText("Guests").nextElementSibling).toHaveTextContent("8")
  expect(group.getByText(/New accounts/).nextElementSibling).toHaveTextContent("4")
  expect(group.getByText(/Older accounts/).nextElementSibling).toHaveTextContent("2")
  expect(group.getByText(/Active subscribers/).nextElementSibling).toHaveTextContent("1")
})
