/**
 * Admin → Models: the price sheet (every price, its lock, the floor beside it
 * and a mark; the price opened with its save, its lock, its plan counts and
 * its history) and the Models table a link away. The panel blocks nothing:
 * a price below the floor saves as typed, and a floor that is not reported is
 * "No data", never 0.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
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
// A deployment that shows its provider details (the hidden one: page-beside.test.tsx).
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: {}, isLoading: false }) }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => false }))

import { toast } from "sonner"
import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import type { PriceChange, PriceSheet, PriceSheetRow, PriceSheetWhat } from "@/ee/lib/price-sheet-types"
import AdminModelsPage from "../page"

const ADMIN = "00000000-0000-4000-8000-0000000000a1"
/** An admin whose account has a name. */
const NAMED = "00000000-0000-4000-8000-0000000000a2"
/** An admin whose account cannot be read. */
const UNREAD = "00000000-0000-4000-8000-0000000000a3"
const KLING = "kling-4:1080p:10s"
const NANO = "nano-banana-pro:2k"
const FREE = "free-tool"

const row = (over: Partial<PriceSheetRow> & { id: string }): PriceSheetRow => ({
  category: "video",
  what: null,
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
  change({ id: "00000000-0000-4000-8000-00000000c003", old_credit_cost: 620, new_credit_cost: 650, old_admin_locked: true, changed_by: NAMED, changed_at: "2026-12-03T14:50:00.000Z", reason: "a try" }),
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
/** What the server answers for a price as typed, by "<id>|<credits>"; any other is priced by a rule made up for these tests and counted as the sheet counts. */
let openPrices: Record<string, () => Reply | Promise<Reply>>

const openPrice = (query: URLSearchParams): Reply | Promise<Reply> => {
  const id = query.get("identifier") ?? ""
  const base = Number(query.get("baseCredits"))
  const set = openPrices[`${id}|${base}`]
  if (set) return set()
  const charged = Math.ceil((base * 110) / 100)
  const yields = Object.fromEntries(sheet.plans.map((p) => [p.id, charged > 0 ? Math.floor(p.monthlyCredits / charged) : null]))
  return { body: { data: { id, baseCredits: base, chargedCredits: charged, routed: false, yields } } }
}

const OPEN_PRICE = "/v1/admin/model-pricing/sheet/price"

const fetchMock = vi.fn(async (...call: [url: string, init?: RequestInit]) => {
  const [url, init] = call
  const parsed = new URL(url, "http://x")
  const method = init?.method ?? "GET"
  const key = `${method} ${decodeURIComponent(parsed.pathname)}`
  const reply: Reply | undefined =
    key === "GET /v1/admin/model-pricing/sheet"
      ? { body: { data: sheet } }
      : key === `GET ${OPEN_PRICE}`
        ? await openPrice(parsed.searchParams)
      : key === "GET /v1/admin/model-pricing/changes"
        ? (changes[parsed.searchParams.get("identifier") ?? ""] ?? { body: { data: [], next: null } })
        : key === "GET /v1/admin/user-lookup"
          ? { body: { data: [{ id: ADMIN, email: "admin@example.com", fullName: null, role: "admin" }, { id: NAMED, email: "alex@example.com", fullName: "Alex Sample", role: "admin" }] } }
          : key === "GET /v1/admin/models"
            ? { body: [{ id: "r1", model_identifier: KLING, display_name: "", category: "video", credit_cost: 620, is_enabled: true, tier_restriction: null, updated_at: "" }] }
            : writes[key]?.()
  if (!reply) throw new Error(`unexpected fetch: ${method} ${url}`)
  const status = reply.status ?? 200
  return { ok: status < 400, status, json: async () => reply.body } as unknown as Response
})

const sentTo = (method: string, path: string): unknown[] =>
  fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? "GET") === method && decodeURIComponent(new URL(url, "http://x").pathname) === path).map(([, init]) => JSON.parse(String(init?.body)))

/** The prices the screen asked the server to weigh as typed, as "<id>|<credits>", in order. */
const askedPrices = (): string[] =>
  fetchMock.mock.calls.flatMap(([url]) => {
    const parsed = new URL(url, "http://x")
    return parsed.pathname === OPEN_PRICE ? [`${parsed.searchParams.get("identifier")}|${parsed.searchParams.get("baseCredits")}`] : []
  })

/** A reply the test gives by hand. */
function held(): { readonly reply: Promise<Reply>; readonly give: (reply: Reply) => void } {
  let give!: (reply: Reply) => void
  const reply = new Promise<Reply>((resolve) => {
    give = resolve
  })
  return { reply, give }
}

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
  openPrices = {}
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

  it("names the column of the Open buttons for a screen reader only", async () => {
    renderPage()
    const action = within(await list()).getByRole("columnheader", { name: "Action" })
    expect(within(action).getByText("Action")).toHaveClass("sr-only")
    expect(within(await list()).getByRole("columnheader", { name: "Mark" }).querySelector(".sr-only")).toBeNull()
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
    expect(screen.getByRole("button", { name: `Open below: ${KLING} · video` })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: `Open: ${NANO} · image` }))
    expect(screen.getByRole("heading", { level: 2, name: `${NANO} · image` })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: `Open below: ${NANO} · image` })).toHaveAttribute("aria-pressed", "true")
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
    expect(within(floor()).getByRole("status")).toHaveTextContent("Routed: the mark weighs the price the route charges, not the price you typed.")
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

describe("prices named by their model", () => {
  const what = (over: Partial<PriceSheetWhat> & { modelId: string; modelName: string }): PriceSheetWhat => ({
    kind: "video",
    seconds: null,
    resolution: null,
    quality: null,
    withReference: false,
    withAudio: false,
    unit: { kind: "result" },
    clean: true,
    ...over,
  })
  const VID = "vid-one:1080p:10s"
  const VID_AUDIO = "vid-one:1080p:10s:audio"
  const PIC = "pic-one:2K"
  const SAY = "say-one:per-1k-chars"
  const ODD = "vid-one:10s:surprise"
  const vidOne = { modelId: "vid-one", modelName: "Vid One" }

  /** The line of the list that holds `text` in one of its own elements. */
  const lineOf = async (text: string, listName?: string) => (await within(await list(listName)).findByText(text)).closest("tr") as HTMLElement

  beforeEach(() => {
    sheet = {
      ...sheet,
      rows: [
        row({ id: PIC, category: "image", baseCredits: 63, chargedCredits: 63, what: what({ modelId: "pic-one", modelName: "Pic One", kind: "image", resolution: "2K" }) }),
        row({ id: SAY, category: "audio", baseCredits: 12, chargedCredits: 14, what: what({ modelId: "say-one", modelName: "Say One", kind: "voice", unit: { kind: "characters", per: 1000 } }) }),
        row({ id: VID, baseCredits: 620, chargedCredits: 682, what: what({ ...vidOne, seconds: 10, resolution: "1080p" }) }),
        row({ id: ODD, baseCredits: 300, chargedCredits: 330, what: what({ ...vidOne, seconds: 10, clean: false }) }),
        row({ id: FREE, category: "other", baseCredits: 0, chargedCredits: 0 }),
      ],
    }
    changes = {}
  })

  it("names each price by its model, with its request under it and what one price buys beside the credits", async () => {
    renderPage()
    const pic = await lineOf("Pic One")
    expect(within(pic).getByRole("rowheader")).toHaveTextContent("Pic One2K · image")
    expect(within(pic).getByText("63 credits per image")).toBeInTheDocument()
    // The id is not shown where the name and the request say which price it is.
    expect(within(pic).queryByText(PIC)).toBeNull()

    const say = await lineOf("Say One")
    expect(within(say).getByRole("rowheader")).toHaveTextContent("Say Oneaudio")
    expect(within(say).getByText("14 credits per 1,000 characters")).toBeInTheDocument()

    const vid = (await lineOf("682 credits per 10 seconds")) as HTMLElement
    expect(within(vid).getByRole("rowheader")).toHaveTextContent("Vid One1080 · 10 seconds")

    // An id not read whole: the model, and the rest of the id as it is; no unit is guessed.
    const odd = await lineOf("10s:surprise")
    expect(within(odd).getByRole("rowheader")).toHaveTextContent("Vid One10s:surprise")
    expect(within(odd).getByText("330 credits")).toBeInTheDocument()

    // An id of no model in the catalog reads as before.
    const free = await line(FREE)
    expect(within(free).getByRole("rowheader")).toHaveTextContent(`${FREE}other`)
  })

  it("opens a price under its name and request, and says the unit beside the price box", async () => {
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole("heading", { level: 2, name: "Pic One · 2K · image" })).toBeInTheDocument()
    expect(within(editor()).getByText("credits per image")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open below: Pic One · 2K · image" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "Open: Vid One · 1080 · 10 seconds" }))
    expect(screen.getByRole("heading", { level: 2, name: "Vid One · 1080 · 10 seconds" })).toBeInTheDocument()
    expect(within(editor()).getByText("credits per 10 seconds")).toBeInTheDocument()
    // What the customer pays at the saved price is said with its unit too.
    expect(within(floor()).getByText("682 credits")).toBeInTheDocument()
    expect(within(floor()).getByText("per 10 seconds")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open: Vid One · 10s:surprise" }))
    expect(screen.getByRole("heading", { level: 2, name: "Vid One · 10s:surprise" })).toBeInTheDocument()
    expect(within(editor()).getByText("credits")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: `Open: ${FREE} · other` }))
    expect(screen.getByRole("heading", { level: 2, name: `${FREE} · other` })).toBeInTheDocument()
  })

  it("searches by the model's name, and still by the id", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "vid one")
    expect(screen.getByText("Showing 2 of 5 prices.")).toBeInTheDocument()
    expect(within(await list()).queryByText("Pic One")).toBeNull()
    await user.clear(screen.getByRole("searchbox", { name: "Search" }))
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "per-1k")
    expect(screen.getByText("Showing 1 of 5 prices.")).toBeInTheDocument()
    expect(within(await list()).getByText("Say One")).toBeInTheDocument()
  })

  it("two prices that read the same are told apart by their ids", async () => {
    sheet = { ...sheet, rows: [...sheet.rows, row({ id: VID_AUDIO, baseCredits: 700, chargedCredits: 770, what: what({ ...vidOne, seconds: 10, resolution: "1080p", withAudio: true }) })] }
    renderPage()
    const plain = await line(VID)
    const withSound = await line(VID_AUDIO)
    expect(within(plain).getByRole("rowheader")).toHaveTextContent(`Vid One1080 · 10 seconds${VID}`)
    expect(within(withSound).getByRole("rowheader")).toHaveTextContent(`Vid One1080 · 10 seconds${VID_AUDIO}`)
    expect(screen.getByRole("button", { name: `Open: Vid One · 1080 · 10 seconds (${VID_AUDIO})` })).toBeInTheDocument()
    // A price that reads like no other shows no id.
    expect(within(await list()).queryByText(PIC)).toBeNull()
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^Pic One · 2K · image$/)
    // The one open says which of the two it is: its id stands under its heading too.
    await userEvent.setup().click(screen.getByRole("button", { name: `Open: Vid One · 1080 · 10 seconds (${VID_AUDIO})` }))
    const heading = screen.getByRole("heading", { level: 2 })
    expect(heading).toHaveTextContent(`Vid One · 1080 · 10 seconds${VID_AUDIO}`)
    expect(within(heading).getByText(VID_AUDIO)).toHaveAttribute("dir", "ltr")
  })

  it("says it in Hebrew: the size, the seconds and the unit", async () => {
    __forgetLanguage("he")
    renderPage()
    const vid = await lineOf("682 קרדיטים ל-10 שניות", "המחירים")
    expect(within(vid).getByRole("rowheader")).toHaveTextContent("Vid One1080 · 10 שניות")
    expect(within(await lineOf("Pic One", "המחירים")).getByText("63 קרדיטים לתמונה")).toBeInTheDocument()
    expect(within(await lineOf("Say One", "המחירים")).getByText("14 קרדיטים לכל 1,000 תווים")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 2, name: "Pic One · 2K · תמונה" })).toBeInTheDocument()
    expect(screen.getByText("קרדיטים לתמונה")).toBeInTheDocument()
  })
})

describe("the price opened", () => {
  it("marks a typed price below the floor, and saves it as typed", async () => {
    const user = userEvent.setup()
    writes[`PUT /v1/admin/models/${KLING}/pricing`] = () => {
      sheet = withRow(KLING, { baseCredits: 500, chargedCredits: 550, yields: { basic: 8, pro: 41 } })
      return { body: { credit_cost: 500, admin_locked: true } }
    }
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole("spinbutton", { name: "Price" })
    expect(price).toHaveValue("620")
    expect(within(editor()).getByText("Saved")).toBeInTheDocument()

    await user.clear(price)
    await user.type(price, "500")
    expect(within(editor()).getByText("Not saved yet")).toBeInTheDocument()
    expect(within(floor()).getByRole("status")).toHaveTextContent("The price is below the floor")
    expect(within(floor()).getByRole("status")).toHaveTextContent("200 credits short of the floor.")
    expect(within(floor()).getByRole("status")).toHaveTextContent("This is only a mark. The save goes through as you typed it.")
    // The plans are counted at the price in the box (500, charged 550), with the count at the saved price beside each.
    const plans = screen.getByRole("region", { name: "How many such videos each plan’s monthly credits give" })
    expect(await within(plans).findByText("8 videos")).toBeInTheDocument()
    expect(within(plans).getByText("41 videos")).toBeInTheDocument()
    expect(within(plans).getByText("At the saved price: 6")).toBeInTheDocument()
    expect(within(plans).getByText("At the saved price: 33")).toBeInTheDocument()
    expect(askedPrices()).toContain(`${KLING}|500`)

    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    expect(await within(editor()).findByText("The price was saved.")).toBeInTheDocument()
    expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([{ creditCost: 500 }])
    expect(within(editor()).getByText("Saved")).toBeInTheDocument()
    expect(within(editor()).getByText("The customer pays today: 550 credits")).toBeInTheDocument()
    // Saved: the box holds the saved price again, and nothing stands beside the counts.
    expect(within(plans).getByText("8 videos")).toBeInTheDocument()
    expect(within(plans).queryByText(/At the saved price/)).toBeNull()
  })

  it("keeps what is typed as a number: nothing typed is 0 at once, a fraction is rounded down, a minus is 0", async () => {
    const user = userEvent.setup()
    writes[`PUT /v1/admin/models/${KLING}/pricing`] = () => ({ body: { credit_cost: 0, admin_locked: true } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole<HTMLInputElement>("spinbutton", { name: "Price" })
    await user.clear(price)
    expect(price.value).toBe("0")
    expect(within(editor()).getByText("Not saved yet")).toBeInTheDocument()
    // The mark weighs the 0 that is read, as any other price.
    expect(within(floor()).getByRole("status")).toHaveTextContent("700 credits short of the floor.")
    // A digit typed after that 0 is the digit alone.
    await user.type(price, "5")
    expect(price.value).toBe("5")
    // Pasted with a fraction: read rounded down, and the box reads the number once the typing ends.
    fireEvent.change(price, { target: { value: "12.7" } })
    expect(price).toHaveAttribute("aria-valuenow", "12")
    fireEvent.blur(price)
    expect(price.value).toBe("12")
    fireEvent.change(price, { target: { value: "12.x" } })
    expect(price.value).toBe("12")
    fireEvent.change(price, { target: { value: "-3" } })
    expect(price.value).toBe("0")
    // Nothing is refused for what it is: the 0 that is read saves as any price.
    expect(within(editor()).getByRole("alert")).toBeEmptyDOMElement()
    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([{ creditCost: 0 }]))
  })

  it("a fraction typed key by key is rounded down, never read as more digits of the price: 1, 2, a point, 5 is 12", async () => {
    const user = userEvent.setup()
    writes[`PUT /v1/admin/models/${KLING}/pricing`] = () => ({ body: { credit_cost: 12, admin_locked: true } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole<HTMLInputElement>("spinbutton", { name: "Price" })
    await user.clear(price)
    for (const key of ["1", "2", ".", "5"]) await user.keyboard(key)
    // The point and the digit after it stay in the box while they are typed; the price held is 12, and the mark weighs 12.
    expect(price.value).toBe("12.5")
    expect(price).toHaveAttribute("aria-valuenow", "12")
    expect(within(floor()).getByRole("status")).toHaveTextContent("688 credits short of the floor.")
    // One more digit is one more digit of the fraction, never of the price.
    await user.keyboard("7")
    expect(price).toHaveAttribute("aria-valuenow", "12")
    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo("PUT", `/v1/admin/models/${KLING}/pricing`)).toEqual([{ creditCost: 12 }]))
    // The typing has ended: the box reads the price held.
    expect(price.value).toBe("12")
  })

  it("reads a price as the screen writes it, typed key by key or pasted: '1,250' is 1250 and '١٢' is 12; a stray key never turns it into 0 or another number", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole<HTMLInputElement>("spinbutton", { name: "Price" })
    const held = () => price.getAttribute("aria-valuenow")
    // Typed key by key: the comma is passed over.
    await user.clear(price)
    for (const key of ["1", ",", "2", "5", "0"]) await user.keyboard(key)
    expect(held()).toBe("1250")
    expect(price.value).toBe("1250")
    // Pasted over the whole box.
    for (const [pasted, read] of [["1,250", "1250"], ["١٢", "12"], ["1 250", "1250"]] as const) {
      await user.clear(price)
      await user.paste(pasted)
      expect(held(), pasted).toBe(read)
    }
    // A letter after 12 is not read: 12 stays.
    await user.clear(price)
    await user.type(price, "12a")
    expect(held()).toBe("12")
    expect(price.value).toBe("12")
    // "1e5", key by key: never 100000, never 0.
    await user.clear(price)
    await user.type(price, "1e5")
    expect(held()).not.toBe("100000")
    expect(held()).not.toBe("0")
    expect(held()).toBe("15")
    // Pasted whole over a price: the price before stays.
    await user.tripleClick(price)
    await user.paste("1e5")
    expect(held()).toBe("15")
  })

  it("the arrow keys move the price by one credit, never below 0", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole<HTMLInputElement>("spinbutton", { name: "Price" })
    await user.click(price)
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowDown}")
    expect(price.value).toBe("621")
    await user.clear(price)
    await user.keyboard("{ArrowDown}")
    expect(price.value).toBe("0")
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
    expect(within(editor()).getByRole("spinbutton", { name: "Price" })).toHaveValue("980")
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

    await user.click(screen.getByRole("button", { name: `Open: ${FREE} · other` }))
    const free = screen.getByRole("region", { name: "How many such results each plan’s monthly credits give" })
    // A price of 0 gives 0 of them: never "free" in a count's place.
    expect(within(free).getAllByText("0 results")).toHaveLength(2)
    // Nothing was typed: the counts are the sheet's own, and the server was asked for no other.
    expect(within(free).queryByText(/At the saved price/)).toBeNull()
    expect(askedPrices()).toEqual([])
  })
})

describe("the plans as a price is typed", () => {
  const plansRegion = () => screen.getByRole("region", { name: "How many such videos each plan’s monthly credits give" })
  const typePrice = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const price = within(editor()).getByRole("spinbutton", { name: "Price" })
    await user.clear(price)
    if (text !== "") await user.type(price, text)
  }

  it("shows the counts from before, dimmed, until the server's count for the price in the box arrives", async () => {
    const user = userEvent.setup()
    const answer = held()
    openPrices[`${KLING}|700`] = () => answer.reply
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const plans = plansRegion()
    const counts = plans.querySelector("[aria-busy]") as HTMLElement
    expect(counts).toHaveAttribute("aria-busy", "false")
    await typePrice(user, "700")
    await waitFor(() => expect(askedPrices()).toContain(`${KLING}|700`))
    // Not the screen's own count: what was there stays, marked as waiting, with the saved count beside it.
    expect(counts).toHaveAttribute("aria-busy", "true")
    expect(within(plans).getByText("6 videos")).toBeInTheDocument()
    expect(within(plans).getByText("At the saved price: 6")).toBeInTheDocument()
    answer.give({ body: { data: { id: KLING, baseCredits: 700, chargedCredits: 770, routed: false, yields: { basic: 5, pro: 29 } } } })
    expect(await within(plans).findByText("5 videos")).toBeInTheDocument()
    expect(within(plans).getByText("29 videos")).toBeInTheDocument()
    expect(within(plans).getByText("At the saved price: 33")).toBeInTheDocument()
    expect(counts).toHaveAttribute("aria-busy", "false")
    // Back at the saved price: the sheet's own counts, and nothing beside them.
    await typePrice(user, "620")
    await waitFor(() => expect(within(plans).queryByText(/At the saved price/)).toBeNull())
    expect(within(plans).getByText("6 videos")).toBeInTheDocument()
    expect(counts).toHaveAttribute("aria-busy", "false")
    expect(askedPrices()).not.toContain(`${KLING}|620`)
  })

  it("asks once the typing rests, for the price in the box, not for every key", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await typePrice(user, "1234")
    expect(await within(plansRegion()).findByText("3 videos")).toBeInTheDocument()
    // The box was emptied and four digits typed: five changes, and the last one is the one weighed. (On a host
    // slow enough to rest between two keys an earlier one is asked too; never one for every key.)
    expect(askedPrices().at(-1)).toBe(`${KLING}|1234`)
    expect(askedPrices().length).toBeLessThan(5)
  })

  it("a price of 0 gives 0 of them", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await typePrice(user, "")
    const plans = plansRegion()
    await waitFor(() => expect(within(plans).getAllByText("0 videos")).toHaveLength(2))
    expect(within(plans).getByText("At the saved price: 6")).toBeInTheDocument()
    expect(within(plans).queryByText("Free")).toBeNull()
  })

  it("a model on the alternate route keeps its counts whatever is typed: the route sets what is charged", async () => {
    const user = userEvent.setup()
    sheet = withRow(KLING, { routed: true, chargedCredits: 1500, routeBaseCredits: 1364, yields: { basic: 3, pro: 15 } })
    openPrices[`${KLING}|640`] = () => ({ body: { data: { id: KLING, baseCredits: 640, chargedCredits: 1500, routed: true, yields: { basic: 3, pro: 15 } } } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await typePrice(user, "640")
    const plans = plansRegion()
    expect(await within(plans).findByText("At the saved price: 3")).toBeInTheDocument()
    await waitFor(() => expect(plans.querySelector("[aria-busy]")).toHaveAttribute("aria-busy", "false"))
    expect(within(plans).getByText("3 videos")).toBeInTheDocument()
    expect(within(plans).getByText("15 videos")).toBeInTheDocument()
  })

  it("says so when the count for the price in the box could not be read, and counts nothing itself", async () => {
    const user = userEvent.setup()
    openPrices[`${KLING}|700`] = () => ({ status: 500, body: { error: { code: "internal_error", message: "The price list could not be read or written just now. Try again." } } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await typePrice(user, "700")
    const plans = plansRegion()
    expect(await within(plans).findByText("The price list could not be read or written just now. Try again.")).toBeInTheDocument()
    expect(within(plans).getByRole("alert")).toHaveTextContent("The price list could not be read or written just now. Try again.")
    // The counts shown are still the saved price's, marked as not this price's.
    expect(within(plans).getByText("6 videos")).toBeInTheDocument()
    expect(plans.querySelector("[aria-busy]")).toHaveAttribute("aria-busy", "true")
  })

  it("says it in Hebrew", async () => {
    __forgetLanguage("he")
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · וידאו` })
    const price = screen.getByRole("spinbutton", { name: "המחיר" })
    await user.clear(price)
    const plans = screen.getByRole("region", { name: "כמה סרטונים כאלה נותנים הקרדיטים החודשיים של כל מנוי" })
    await waitFor(() => expect(within(plans).getAllByText("0 סרטונים")).toHaveLength(2))
    expect(within(plans).getByText("במחיר השמור: 6")).toBeInTheDocument()
    expect(within(plans).getByText("לפי המחיר שבתיבה למעלה, מעוגל כלפי מטה. מנוי חודשי ומנוי שנתי נותנים אותם קרדיטים בחודש.")).toBeInTheDocument()
    expect(screen.getByText('מקלידים מחיר ורואים מיד את הסימון ואת המנויים למטה. שום דבר לא נשמר עד שלוחצים "שמירה". שמירה נרשמת בהיסטוריה ונועלת את המחיר.')).toBeInTheDocument()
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
    // Who: the first name where the account has a name, else its address.
    expect(await within(rows[0]!).findByText("Alex")).toBeInTheDocument()
    expect(within(rows[0]!).queryByText(/Sample/)).toBeNull()
    expect(within(rows[0]!).getByText("Already at this price")).toBeInTheDocument()
    expect(await within(rows[1]!).findByText("admin@example.com")).toBeInTheDocument()
    expect(within(rows[1]!).getByText("Changed in the panel")).toBeInTheDocument()
    expect(within(rows[1]!).getByRole("button", { name: "Undo: put the price back to 980 credits" })).toBeInTheDocument()
    expect(within(rows[2]!).getByText("The system")).toBeInTheDocument()
    expect(within(rows[2]!).getByText("System update")).toBeInTheDocument()
    // An old change: the price moved again since it (980, then 620), and an undo still puts it back to the 840 before it.
    expect(within(rows[2]!).getByRole("button", { name: "Undo: put the price back to 840 credits" })).toHaveTextContent("Undo")
    expect(within(history()).queryByText("The price changed again since")).toBeNull()
    expect(within(history()).getByText('Every change: who, when, from what to what. "Undo" puts the price back to what it was before that change.')).toBeInTheDocument()
    expect(within(within(table).getByRole("columnheader", { name: "Action" })).getByText("Action")).toHaveClass("sr-only")
  })

  it("says 'just now' for a change of the last minute, and 'an admin' where the account cannot be read", async () => {
    changes = {
      [KLING]: {
        body: {
          data: [
            change({ id: "00000000-0000-4000-8000-00000000c010", old_credit_cost: 700, new_credit_cost: 620, changed_by: UNREAD, changed_at: new Date().toISOString() }),
            change({ id: "00000000-0000-4000-8000-00000000c009", old_credit_cost: 980, new_credit_cost: 700 }),
          ],
          next: null,
        },
      },
    }
    renderPage()
    const table = await screen.findByRole("table", { name: "Changes to the price" })
    const rows = within(table).getAllByRole("row").slice(1)
    expect(within(rows[0]!).getByRole("rowheader")).toHaveTextContent("Just now")
    expect(within(rows[0]!).getByText("An admin")).toBeInTheDocument()
    expect(within(rows[1]!).getByRole("rowheader")).toHaveTextContent("3.12.2026, 16:40")
  })

  it("says 'עכשיו' in Hebrew", async () => {
    __forgetLanguage("he")
    changes = { [KLING]: { body: { data: [change({ id: "00000000-0000-4000-8000-00000000c010", changed_at: new Date().toISOString() })], next: null } } }
    renderPage()
    const table = await screen.findByRole("table", { name: "השינויים במחיר" })
    expect(within(table).getAllByRole("rowheader")[0]).toHaveTextContent("עכשיו")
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
    await waitFor(() => expect(within(editor()).getByRole("spinbutton", { name: "Price" })).toHaveValue("980"))
    // The price alone, and only while it is still the one shown when the button was pressed.
    expect(sentTo("POST", `/v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`)).toEqual([{ scope: "price", ifCurrentCredits: 620 }])
    expect(await within(history()).findByText("The change was undone.")).toBeInTheDocument()
    expect(await within(editor()).findByText("Saved")).toBeInTheDocument()
  })

  it("undoes an old change too: the price becomes what it was before that change, whatever it was changed to since", async () => {
    const user = userEvent.setup()
    const SEED_CHANGE = "00000000-0000-4000-8000-00000000c001"
    writes[`POST /v1/admin/model-pricing/changes/${SEED_CHANGE}/revert`] = () => {
      sheet = withRow(KLING, { baseCredits: 840, chargedCredits: 924 })
      return { body: { data: { credit_cost: 840, admin_locked: true }, reverted: SEED_CHANGE, outcome: "reverted", kept: [] } }
    }
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: put the price back to 840 credits" }))
    await waitFor(() => expect(within(editor()).getByRole("spinbutton", { name: "Price" })).toHaveValue("840"))
    expect(sentTo("POST", `/v1/admin/model-pricing/changes/${SEED_CHANGE}/revert`)).toEqual([{ scope: "price", ifCurrentCredits: 620 }])
    expect(await within(history()).findByText("The change was undone.")).toBeInTheDocument()
    // The price is 840 now: the change that left 840 behind has nothing to put back, and the others do.
    await waitFor(() => expect(within(history()).queryByRole("button", { name: "Undo: put the price back to 840 credits" })).toBeNull())
    expect(within(history()).getByRole("button", { name: "Undo: put the price back to 980 credits" })).toBeInTheDocument()
    expect(within(history()).getByRole("button", { name: "Undo: put the price back to 620 credits" })).toBeInTheDocument()
  })

  it("a change that cleared a lock and moved no price is undone by locking again, as before", async () => {
    const user = userEvent.setup()
    const UNLOCK = "00000000-0000-4000-8000-00000000c020"
    sheet = withRow(KLING, { adminLocked: false })
    changes = { [KLING]: { body: { data: [change({ id: UNLOCK, old_credit_cost: 620, new_credit_cost: 620, old_admin_locked: true, new_admin_locked: false, source: "unlock" })], next: null } } }
    writes[`POST /v1/admin/model-pricing/changes/${UNLOCK}/revert`] = () => ({ body: { data: { credit_cost: 620, admin_locked: true }, reverted: UNLOCK, outcome: "reverted", kept: [] } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: lock the price again" }))
    expect(await within(history()).findByText("The change was undone.")).toBeInTheDocument()
    // Not an undo of a price: no scope, no price seen.
    expect(sentTo("POST", `/v1/admin/model-pricing/changes/${UNLOCK}/revert`)).toEqual([{}])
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

  it("says the price changed meanwhile when it is no longer the one shown, and shows the price as it is now; and says when the price was created again meanwhile", async () => {
    const user = userEvent.setup()
    // Another admin saved 700 after this screen read 620: the server leaves the price, and answers the row as it is.
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => {
      sheet = withRow(KLING, { baseCredits: 700, chargedCredits: 770 })
      return { body: { data: { credit_cost: 700 }, reverted: null, outcome: "nothing", kept: ["credit_cost"] } }
    }
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    await user.click(await within(history()).findByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("The price changed meanwhile, so it was not put back. The screen now shows the current price.")).toBeInTheDocument()
    expect(within(history()).queryByText("The change was undone.")).toBeNull()
    await waitFor(() => expect(within(editor()).getByRole("spinbutton", { name: "Price" })).toHaveValue("700"))
    expect(await within(await line(KLING)).findByText("770 credits")).toBeInTheDocument()
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({ body: { data: null, reverted: null, outcome: "exists", kept: [] } })
    await user.click(within(history()).getByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("This price was created again meanwhile, so nothing was changed.")).toBeInTheDocument()
  })

  it("a price typed and not saved stays in the box after locking again or a price changed meanwhile; an undo that puts a price back shows that price", async () => {
    const user = userEvent.setup()
    const UNLOCK = "00000000-0000-4000-8000-00000000c020"
    sheet = withRow(KLING, { adminLocked: false })
    changes = {
      [KLING]: {
        body: {
          data: [change({ id: UNLOCK, old_credit_cost: 620, new_credit_cost: 620, old_admin_locked: true, new_admin_locked: false, source: "unlock" }), change({ id: ADMIN_CHANGE })],
          next: null,
        },
      },
    }
    writes[`POST /v1/admin/model-pricing/changes/${UNLOCK}/revert`] = () => ({ body: { data: { credit_cost: 620, admin_locked: true }, reverted: UNLOCK, outcome: "reverted", kept: [] } })
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({ body: { data: { credit_cost: 700 }, reverted: null, outcome: "nothing", kept: ["credit_cost"] } })
    renderPage()
    await screen.findByRole("heading", { level: 2, name: `${KLING} · video` })
    const price = within(editor()).getByRole<HTMLInputElement>("spinbutton", { name: "Price" })
    await user.clear(price)
    await user.type(price, "555")
    await user.click(await within(history()).findByRole("button", { name: "Undo: lock the price again" }))
    expect(await within(history()).findByText("The change was undone.")).toBeInTheDocument()
    expect(price.value).toBe("555")
    await user.click(within(history()).getByRole("button", { name: "Undo: put the price back to 980 credits" }))
    expect(await within(history()).findByText("The price changed meanwhile, so it was not put back. The screen now shows the current price.")).toBeInTheDocument()
    expect(price.value).toBe("555")
    writes[`POST /v1/admin/model-pricing/changes/${ADMIN_CHANGE}/revert`] = () => ({ body: { data: { credit_cost: 980, admin_locked: true }, reverted: ADMIN_CHANGE, outcome: "reverted", kept: [] } })
    await user.click(within(history()).getByRole("button", { name: "Undo: put the price back to 980 credits" }))
    await waitFor(() => expect(price.value).toBe("980"))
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
