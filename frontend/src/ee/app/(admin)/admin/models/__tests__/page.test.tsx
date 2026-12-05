/**
 * Admin → Models: the price sheet (every price, its lock, the floor beside it
 * and a mark; the price opened with its save, its lock, its plan counts and
 * its history) and the Models table a link away. The panel blocks nothing:
 * a price below the floor saves as typed, and a floor that is not reported is
 * "No data", never 0.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

const h = vi.hoisted(() => ({ credits: true }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => h.credits,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { toast } from "sonner"
import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import type { PriceChange, PriceSheet, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import AdminModelsPage from "../page"

const ADMIN = "00000000-0000-4000-8000-0000000000a1"
const KLING = "kling-4:1080p:10s"
const NANO = "nano-banana-pro:2k"
const FREE = "free-tool"

const row = (over: Partial<PriceSheetRow> & { id: string }): PriceSheetRow => ({
  category: "video",
  isEnabled: true,
  baseCredits: 100,
  chargedCredits: 100,
  routed: false,
  routeBaseCredits: null,
  seededBaseCredits: null,
  adminLocked: false,
  floorCredits: null,
  yields: {},
  ...over,
})

const ROWS: readonly PriceSheetRow[] = [
  row({ id: KLING, baseCredits: 620, chargedCredits: 682, seededBaseCredits: 980, adminLocked: true, floorCredits: 700, yields: { basic: 6, pro: 33 } }),
  row({ id: NANO, category: "image", baseCredits: 63, chargedCredits: 63, seededBaseCredits: 63, yields: { basic: 71, pro: 365 } }),
  row({ id: FREE, category: "other", baseCredits: 0, chargedCredits: 0, yields: { basic: null, pro: null } }),
]

const change = (over: Partial<PriceChange> & { id: string }): PriceChange => ({
  model_identifier: KLING,
  change_kind: "updated",
  old_credit_cost: 980,
  new_credit_cost: 620,
  old_is_enabled: true,
  new_is_enabled: true,
  old_tier_restriction: null,
  new_tier_restriction: null,
  old_admin_locked: false,
  new_admin_locked: true,
  category: "video",
  source: "admin",
  changed_by: ADMIN,
  reason: null,
  reverts: null,
  changed_at: "2026-12-03T14:40:00.000Z",
  ...over,
})

const KLING_CHANGES: readonly PriceChange[] = [
  // A switch alone: not the price's history.
  change({ id: "00000000-0000-4000-8000-00000000c004", old_credit_cost: 620, new_credit_cost: 620, old_admin_locked: true, new_admin_locked: true, new_is_enabled: false, changed_at: "2026-12-03T15:00:00.000Z" }),
  change({ id: "00000000-0000-4000-8000-00000000c003", old_credit_cost: 620, new_credit_cost: 650, old_admin_locked: true, changed_at: "2026-12-03T14:50:00.000Z", reason: "a try" }),
  change({ id: "00000000-0000-4000-8000-00000000c002" }),
  change({ id: "00000000-0000-4000-8000-00000000c001", old_credit_cost: 840, new_credit_cost: 980, new_admin_locked: false, source: "seed", changed_by: null, changed_at: "2026-11-20T07:05:00.000Z" }),
]

interface Reply {
  readonly status?: number
  readonly body: unknown
}
let sheet: PriceSheet
let changes: Record<string, Reply>
let writes: Record<string, () => Reply>

const fetchMock = vi.fn(async (...call: [url: string, init?: RequestInit]) => {
  const [url, init] = call
  const parsed = new URL(url, "http://x")
  const method = init?.method ?? "GET"
  const key = `${method} ${decodeURIComponent(parsed.pathname)}`
  const reply: Reply | undefined =
    key === "GET /v1/admin/model-pricing/sheet"
      ? { body: { data: sheet } }
      : key === "GET /v1/admin/model-pricing/changes"
        ? (changes[parsed.searchParams.get("identifier") ?? ""] ?? { body: { data: [], next: null } })
        : key === "GET /v1/admin/user-lookup"
          ? { body: { data: [{ id: ADMIN, email: "admin@example.com", fullName: null, role: "admin" }] } }
          : key === "GET /v1/admin/models"
            ? { body: [{ id: "r1", model_identifier: KLING, display_name: "", category: "video", credit_cost: 620, is_enabled: true, tier_restriction: null, updated_at: "" }] }
            : writes[key]?.()
  if (!reply) throw new Error(`unexpected fetch: ${method} ${url}`)
  const status = reply.status ?? 200
  return { ok: status < 400, status, json: async () => reply.body } as unknown as Response
})

const sentTo = (method: string, path: string): unknown[] =>
  fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? "GET") === method && decodeURIComponent(new URL(url, "http://x").pathname) === path).map(([, init]) => JSON.parse(String(init?.body)))

/** The sheet as the server answers it after a write to one row. */
const withRow = (id: string, over: Partial<PriceSheetRow>): PriceSheet => ({ ...sheet, rows: sheet.rows.map((r) => (r.id === id ? { ...r, ...over } : r)) })

function renderPage(path = "/admin/models") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AdminModelsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const list = (name = "The prices") => screen.findByRole("table", { name })
const line = async (id: string, listName?: string) => (await within(await list(listName)).findByText(id)).closest("tr") as HTMLElement
const editor = () => screen.getByRole("region", { name: "Customer price" })
const floor = () => screen.getByRole("region", { name: "The floor beside the price" })
const history = () => screen.getByRole("region", { name: "Price history" })

beforeEach(() => {
  h.credits = true
  __forgetLanguage("en")
  sheet = { plans: [{ id: "basic", name: "Basic", monthlyCredits: 4500 }, { id: "pro", name: "Pro", monthlyCredits: 23000 }], plansFrom: "on-sale", rows: ROWS }
  changes = { [KLING]: { body: { data: KLING_CHANGES, next: null } } }
  writes = {}
  fetchMock.mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  __forgetLanguage(null)
})

describe("the list of prices", () => {
  it("shows what the customer pays, the lock, the floor and the mark of each price", async () => {
    renderPage()
    const kling = await line(KLING)
    expect(within(kling).getByText("682 credits")).toBeInTheDocument()
    expect(within(kling).getByText("Price in the panel: 620")).toBeInTheDocument()
    expect(within(kling).getByText("Locked")).toBeInTheDocument()
    expect(within(kling).getByText("700 credits")).toBeInTheDocument()
    expect(within(kling).getByText("Below the floor")).toBeInTheDocument()

    const nano = await line(NANO)
    expect(within(nano).queryByText(/Price in the panel/)).toBeNull()
    expect(within(nano).getByText("Set by the system")).toBeInTheDocument()
    // No floor reported: no data, and no mark; never 0.
    expect(within(nano).getAllByText("No data")).toHaveLength(2)
    expect(within(nano).queryByText("0 credits")).toBeNull()
    expect(screen.getByText("Showing 3 of 3 prices.")).toBeInTheDocument()
  })

  it("filters by type and searches the id", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.click(screen.getByRole("button", { name: "Images" }))
    expect(screen.getByText("Showing 1 of 3 prices.")).toBeInTheDocument()
    expect(within(await list()).queryByText(KLING)).toBeNull()
    await user.click(screen.getByRole("button", { name: "All" }))
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "KLING")
    expect(screen.getByText("Showing 1 of 3 prices.")).toBeInTheDocument()
    expect(within(await list()).getByText(KLING)).toBeInTheDocument()
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "-nothing")
    expect(screen.getByText("No prices match the filter.")).toBeInTheDocument()
  })

  it("opens the first price below, and another on its button", async () => {
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: `Open below: ${KLING}` })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: `Open: ${NANO}` }))
    expect(screen.getByRole("heading", { level: 2, name: `${NANO} · image` })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: `Open below: ${NANO}` })).toHaveAttribute("aria-pressed", "true")
  })

  it("a model on the alternate route shows the route's price with its mark, and its plan counts follow that price", async () => {
    const user = userEvent.setup()
    // The row's own 620 is below the 700 floor; the route's 1,364 is not, and the route's price is what is charged.
    sheet = withRow(KLING, { routed: true, chargedCredits: 1500, routeBaseCredits: 1364, yields: { basic: 3, pro: 15 } })
    renderPage()
    const kling = await line(KLING)
    expect(within(kling).getByText("1,500 credits")).toBeInTheDocument()
    expect(within(kling).getByText("Routed: the route sets the price")).toBeInTheDocument()
    expect(within(kling).getByText("Above the floor")).toBeInTheDocument()
    expect(within(floor()).getByRole("status")).toHaveTextContent("664 credits above the floor.")
    expect(within(floor()).getByRole("status")).toHaveTextContent("Routed: the mark weighs the price the route charges against the floor")
    expect(within(editor()).getByText("Routed: the route sets the price")).toBeInTheDocument()
    expect(within(editor()).getByText("The customer pays today: 1,500 credits")).toBeInTheDocument()
    const plans = screen.getByRole("region", { name: "How many such videos each plan’s monthly credits give" })
    expect(within(plans).getByText("3 videos")).toBeInTheDocument()
    // Saving the row's own price is never refused for it.
    writes[`PUT /v1/admin/models/${KLING}/pricing`] = () => ({ body: { credit_cost: 640 } })
    await user.clear(within(editor()).getByRole("spinbutton", { name: "Price" }))
    await user.type(within(editor()).getByRole("spinbutton", { name: "Price" }), "640")
    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([{ creditCost: 640 }]))
    expect(within(await line(NANO)).queryByText("Routed: the route sets the price")).toBeNull()
  })

  it("speaks Hebrew, and a floor that is not reported is 'אין נתון'", async () => {
    __forgetLanguage("he")
    renderPage()
    expect(await screen.findByRole("heading", { level: 1, name: "מחירון" })).toBeInTheDocument()
    const nano = await line(NANO, "המחירים")
    expect(within(nano).getAllByText("אין נתון")).toHaveLength(2)
    expect(within(await line(KLING, "המחירים")).getByText("מתחת לרצפה")).toBeInTheDocument()
    expect(within(await line(KLING, "המחירים")).getByText("682 קרדיטים")).toBeInTheDocument()
  })
})

describe("the price opened", () => {
  it("marks a typed price below the floor, and saves it as typed", async () => {
    const user = userEvent.setup()
    writes[`PUT /v1/admin/models/${KLING}/pricing`] = () => {
      sheet = withRow(KLING, { baseCredits: 500, chargedCredits: 550 })
      return { body: { credit_cost: 500, admin_locked: true } }
    }
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole("spinbutton", { name: "Price" })
    expect(price).toHaveValue(620)
    expect(within(editor()).getByText("Saved")).toBeInTheDocument()

    await user.clear(price)
    await user.type(price, "500")
    expect(within(editor()).getByText("Not saved yet")).toBeInTheDocument()
    expect(within(floor()).getByRole("status")).toHaveTextContent("The price is below the floor")
    expect(within(floor()).getByRole("status")).toHaveTextContent("200 credits short of the floor.")
    expect(within(floor()).getByRole("status")).toHaveTextContent("This is only a mark. The save goes through as you typed it.")
    expect(screen.getByText("The count for the price you typed shows once it is saved.")).toBeInTheDocument()

    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    expect(await within(editor()).findByText("The price was saved.")).toBeInTheDocument()
    expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([{ creditCost: 500 }])
    expect(within(editor()).getByText("Saved")).toBeInTheDocument()
    expect(within(editor()).getByText("The customer pays today: 550 credits")).toBeInTheDocument()
  })

  it("sends nothing that is not a price, and says so", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.clear(within(editor()).getByRole("spinbutton", { name: "Price" }))
    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    expect(within(editor()).getByRole("alert")).toHaveTextContent("A price is a whole number of credits, 0 or more.")
    expect(within(floor()).getByRole("status")).toHaveTextContent("No data on the price floor")
    expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([])
  })

  it("goes back to the price the system sets: the lock is cleared and the price follows", async () => {
    const user = userEvent.setup()
    writes[`POST /v1/admin/models/${KLING}/pricing/follow-seeded`] = () => {
      sheet = withRow(KLING, { baseCredits: 980, chargedCredits: 1078, adminLocked: false })
      return { body: { data: { credit_cost: 980, admin_locked: false }, seededCredits: 980 } }
    }
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    expect(within(editor()).getByText("Locked: a system update will not overwrite it")).toBeInTheDocument()
    expect(within(editor()).getByText("This price was set here, in the panel. The system sets today: 980 credits.")).toBeInTheDocument()
    await user.click(within(editor()).getByRole("button", { name: "Go back to the price the system sets" }))
    expect(await within(editor()).findByText("Unlocked: the price is back to 980 credits.")).toBeInTheDocument()
    expect(sentTo("POST", `/v1/admin/models/${KLING}/pricing/follow-seeded`)).toEqual([{}])
    expect(within(editor()).getByRole("spinbutton", { name: "Price" })).toHaveValue(980)
    expect(await within(editor()).findByText("Set by the system")).toBeInTheDocument()
    expect(within(editor()).queryByRole("button", { name: "Go back to the price the system sets" })).toBeNull()
  })

  it("says what is left when the system sets no price for the row", async () => {
    const user = userEvent.setup()
    sheet = withRow(KLING, { seededBaseCredits: null })
    writes[`POST /v1/admin/models/${KLING}/pricing/follow-seeded`] = () => ({ body: { data: { credit_cost: 620, admin_locked: false }, seededCredits: null } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    expect(within(editor()).getByText("This price was set here, in the panel. The system sets today: No data.")).toBeInTheDocument()
    await user.click(within(editor()).getByRole("button", { name: "Go back to the price the system sets" }))
    expect(await within(editor()).findByText("Unlocked. The system sets no price for this row, so the price stays as it is.")).toBeInTheDocument()
  })

  it("counts what each plan's credits give at the saved price", async () => {
    const user = userEvent.setup()
    sheet = { ...sheet, plansFrom: "tiers" }
    renderPage()
    const plans = await screen.findByRole("region", { name: "How many such videos each plan’s monthly credits give" })
    expect(within(plans).getByText("6 videos")).toBeInTheDocument()
    expect(within(plans).getByText("33 videos")).toBeInTheDocument()
    expect(within(plans).getByText("4,500 credits a month")).toBeInTheDocument()
    expect(within(plans).getByText("The plans on sale could not be read just now, so these are the plan tiers’ credits.")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: `Open: ${FREE}` }))
    const free = screen.getByRole("region", { name: "How many such results each plan’s monthly credits give" })
    expect(within(free).getAllByText("Free")).toHaveLength(2)
  })
})

describe("the price's history", () => {
  it("lists the changes of the price and its lock, says who, and offers an undo where the price was something else", async () => {
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const table = await within(history()).findByRole("table", { name: "Changes to the price" })
    const rows = within(table).getAllByRole("row").slice(1)
    // The switch alone is not listed.
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("3.12.2026, 16:50")
    expect(rows[0]).toHaveTextContent("a try")
    expect(within(rows[0]!).getByText("Already at this price")).toBeInTheDocument()
    expect(await within(rows[1]!).findByText("admin@example.com")).toBeInTheDocument()
    expect(within(rows[1]!).getByText("Changed in the panel")).toBeInTheDocument()
    expect(within(rows[1]!).getByRole("button", { name: "Undo: put the price back to 980 credits" })).toBeInTheDocument()
    expect(within(rows[2]!).getByText("The system")).toBeInTheDocument()
    expect(within(rows[2]!).getByText("System update")).toBeInTheDocument()
    // The price that change set (980) is not the price now (620): an undo would keep it, so none is offered.
    expect(within(rows[2]!).getByText("The price changed again since")).toBeInTheDocument()
    expect(within(rows[2]!).queryByRole("button")).toBeNull()
  })

  const ADMIN_CHANGE = "00000000-0000-4000-8000-00000000c002"

  it("undoes a change: the price becomes what it was before it, and says so", async () => {
    const user = userEvent.setup()
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => {
      sheet = withRow(KLING, { baseCredits: 980, chargedCredits: 1078 })
      return { body: { data: { credit_cost: 980, admin_locked: true }, reverted: ADMIN_CHANGE, outcome: "reverted", kept: [] } }
    }
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: put the price back to 980 credits" }))
    await waitFor(() => expect(within(editor()).getByRole("spinbutton", { name: "Price" })).toHaveValue(980))
    expect(sentTo("POST", `/v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`)).toEqual([{}])
    expect(await within(history()).findByText("The change was undone.")).toBeInTheDocument()
    expect(await within(editor()).findByText("Saved")).toBeInTheDocument()
  })

  it("says which parts an undo left because they changed again since", async () => {
    const user = userEvent.setup()
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({
      body: { data: { credit_cost: 620, admin_locked: true }, reverted: ADMIN_CHANGE, outcome: "reverted", kept: ["credit_cost"] },
    })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("The change was undone, but for the price: changed again since that change, it stays as now.")).toBeInTheDocument()
  })

  it("says when the price had been deleted and was created again, and when there was nothing to undo", async () => {
    const user = userEvent.setup()
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({
      body: { data: { credit_cost: 980 }, reverted: ADMIN_CHANGE, outcome: "recreated", kept: [] },
    })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("This price had been deleted since, so it was created again with the values it had before the change.")).toBeInTheDocument()
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({ body: { data: null, reverted: null, outcome: "nothing", kept: [] } })
    await user.click(within(history()).getByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("Nothing to undo: this change moved nothing an undo puts back.")).toBeInTheDocument()
  })

  it("says nothing was undone when every part changed again since, and when the price was created again meanwhile", async () => {
    const user = userEvent.setup()
    // Another admin undid the same change first: the price is back already.
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({
      body: { data: { credit_cost: 620 }, reverted: null, outcome: "nothing", kept: ["credit_cost"] },
    })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("Nothing was undone: what the change moved has changed again since.")).toBeInTheDocument()
    expect(within(history()).queryByText("The change was undone.")).toBeNull()
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({ body: { data: null, reverted: null, outcome: "exists", kept: [] } })
    await user.click(within(history()).getByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("This price was created again meanwhile, so nothing was changed.")).toBeInTheDocument()
  })

  it("says when the database has no history yet", async () => {
    changes = { [KLING]: { status: 503, body: { error: { code: "not_available", message: "The price list's history is not in this database yet." } } } }
    renderPage()
    expect(await screen.findByText("The history is not in this database yet. It starts after the next release.")).toBeInTheDocument()
  })
})

describe("Admin → Models", () => {
  it("links the price sheet to the Models table, and back", async () => {
    renderPage()
    expect(await screen.findByRole("link", { name: "All models: on, off and plan limits" })).toHaveAttribute("href", "/admin/models?view=table")
  })

  it("shows the Models table on its link, with a way back to the price list", async () => {
    renderPage("/admin/models?view=table")
    expect(await screen.findByRole("heading", { level: 1, name: "Model Pricing" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Price list" })).toHaveAttribute("href", "/admin/models")
  })

  it("the Models table takes a price past its usual ceiling as typed, marks it and saves it", async () => {
    vi.mocked(toast.error).mockClear()
    vi.mocked(toast.warning).mockClear()
    const user = userEvent.setup()
    writes[`PUT /v1/admin/models/${KLING}/pricing`] = () => ({ body: { model_identifier: KLING, credit_cost: 900000 } })
    renderPage("/admin/models?view=table")
    await user.click(await screen.findByRole("button", { name: /Edit credit cost, current value 620/ }))
    const cost = screen.getByRole("spinbutton")
    await user.clear(cost)
    await user.type(cost, "900000{Enter}")
    expect(screen.getByRole("button", { name: "Edit credit cost, current value 900000, above the usual ceiling" })).toHaveTextContent("above usual ceiling")
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([{ creditCost: 900000, isEnabled: true, tierRestriction: null }]))
  })

  it("is the Models table alone where there are no credits", async () => {
    h.credits = false
    renderPage()
    expect(await screen.findByRole("heading", { level: 1, name: "Model Pricing" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Price list" })).toBeNull()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/model-pricing/sheet"))).toBe(false)
  })
})
