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
import type { AdminPricingPage, ContentRow, ModelOption, PricingPageContent, RowReport } from "@/ee/lib/pricing-page-admin-types"
import { axeViolations } from "@/test/axe"
import AdminPricingPagePage from "../page"
import { PICKER_LIMIT } from "../rows-section"

const ADMIN = "00000000-0000-4000-8000-0000000000a1"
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

beforeEach(() => {
  __forgetLanguage("en")
  stored = { content: CONTENT, saved: { at: "2026-12-05T08:42:00.000Z", by: ADMIN }, view: { page: page(), rows: REPORTS, models: MODELS }, unavailable: null }
  previewPage = page()
  replacedNext = null
  fetchMock.mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  __forgetLanguage(null)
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
    expect(await screen.findAllByText("Last saved: 5.12.2026, 10:42 · admin@example.com")).not.toHaveLength(0)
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
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "Move Nano Banana 2 up" }))
    for (const name of ["Seedance 2", "Nano Banana 2", "gone"]) await user.click(screen.getByRole("checkbox", { name: `Shown on the cards: ${name}` }))
    await user.type(within(await lineOf("Seedance 2")).getByRole("textbox", { name: "Display name" }), "Seedance")
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]!)
    await waitFor(() => expect(sentTo("PUT", "/v1/admin/pricing-page")).toHaveLength(1))
    const saved = sentTo("PUT", "/v1/admin/pricing-page")[0]!.content
    expect(saved.rows.map((r) => [r.modelId, r.shown, r.name])).toEqual([["nano-banana-2", false, ""], ["seedance-2", false, "Seedance"], ["gone", false, ""]])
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
    await user.click(screen.getByRole("checkbox", { name: "Shown on the cards: Seedance 2" }))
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
    const picker = screen.getByRole("region", { name: "Pick a model from the system" })
    expect(within(picker).getByRole("status")).toHaveTextContent(`Showing ${PICKER_LIMIT} of ${PICKER_LIMIT + 10}. Search to narrow it down.`)
    expect(screen.getAllByRole("button", { name: /^Add Model / })).toHaveLength(PICKER_LIMIT)
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "Model 6")
    expect(within(picker).getByRole("status")).toBeEmptyDOMElement()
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
})

describe("the screen", () => {
  it("reads in Hebrew too", async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsTable()
    await user.click(screen.getByRole("button", { name: "עברית" }))
    expect(await screen.findByRole("heading", { level: 1, name: "תוכן דף המחירים" })).toBeInTheDocument()
  })

  it("has no accessibility violations (WCAG 2.0 A and AA)", async () => {
    const { container } = renderPage()
    await rowsTable()
    await screen.findAllByText("Last saved: 5.12.2026, 10:42 · admin@example.com")
    expect(await axeViolations(container)).toEqual([])
  })
})
