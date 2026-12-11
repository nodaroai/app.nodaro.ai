/**
 * Admin → Models, the price sheet in charged prices: what a server that hides
 * its provider details answers. The admin sees and types the price the
 * customer pays and nothing before it: the list shows no price in the panel,
 * no route and no mark; a price typed is weighed and saved as a charged price
 * (never a stored one); a price that cannot be charged exactly is told with
 * the nearest prices that can be, each a button that puts it in the box; a
 * price the platform sets is shown with a neutral note and nothing to type;
 * the lock and the history speak in charged prices. Every figure here is made
 * up, and so is which prices can be charged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
}))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { providerDetailsHidden: true }, isLoading: false }) }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => true }))

import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import type { ChargedPriceSheet, ChargedSheetRow, NearestPrices, PriceChange } from "@/ee/lib/price-sheet-types"
import AdminModelsPage from "../page"

const VID = "vid-one:1080p:10s"
const PIC = "pic-one:2K"

const what = { modelId: "vid-one", modelName: "Vid One", kind: "video", seconds: 10, resolution: "1080p", quality: null, withReference: false, withAudio: false, unit: { kind: "result" }, clean: true } as const

const row = (over: Partial<ChargedSheetRow> & { id: string }): ChargedSheetRow => ({
  category: "video",
  what: null,
  isEnabled: true,
  chargedCredits: 100,
  seededChargedCredits: null,
  adminLocked: false,
  priceEditable: true,
  yields: {},
  ...over,
})

/** The charged prices no stored price is charged exactly, with the nearest that are: made up for these tests. */
const NOT_CHARGEABLE: Readonly<Record<number, NearestPrices>> = { 700: { below: 699, above: 702 }, 5: { below: null, above: 6 } }

const CHANGE: PriceChange = {
  id: "00000000-0000-4000-8000-00000000c001",
  model_identifier: VID,
  change_kind: "updated",
  old_credit_cost: 650,
  new_credit_cost: 682,
  old_is_enabled: true,
  new_is_enabled: true,
  old_tier_restriction: null,
  new_tier_restriction: null,
  old_admin_locked: false,
  new_admin_locked: true,
  category: "video",
  source: "admin",
  changed_by: null,
  reason: null,
  reverts: null,
  changed_at: "2026-11-01T10:00:00.000Z",
  charged_at_current_rule: true,
}

let sheet: ChargedPriceSheet

const fetchMock = vi.fn(async (...call: [url: string, init?: RequestInit]) => {
  const [url, init] = call
  const parsed = new URL(url, "http://x")
  const method = init?.method ?? "GET"
  const key = `${method} ${decodeURIComponent(parsed.pathname)}`
  const sent = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {}
  const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response
  if (key === "GET /v1/admin/model-pricing/sheet") return reply({ data: sheet })
  if (key === "GET /v1/admin/model-pricing/sheet/price") {
    const price = Number(parsed.searchParams.get("chargedCredits"))
    const nearest = NOT_CHARGEABLE[price] ?? null
    return reply({ data: { id: parsed.searchParams.get("identifier"), chargedCredits: price, yields: { basic: nearest || price === 0 ? null : Math.floor(4500 / price) }, nearest } })
  }
  if (key === "GET /v1/admin/model-pricing/changes") return reply({ data: parsed.searchParams.get("identifier") === VID ? [CHANGE] : [], next: null })
  if (key === "GET /v1/admin/user-lookup") return reply({ data: [] })
  if (key === `PUT /v1/admin/models/${VID}/pricing`) {
    const price = Number(sent.creditCost)
    const nearest = NOT_CHARGEABLE[price]
    if (nearest) return reply({ error: { code: "validation_error", message: `A price of exactly ${price} credits cannot be charged here.`, nearest } }, 400)
    return reply({ data: { credit_cost: price, admin_locked: true, price_editable: true } })
  }
  if (key === `POST /v1/admin/models/${VID}/pricing/follow-seeded`) return reply({ data: { credit_cost: 550, admin_locked: false, price_editable: true }, seededCredits: 550 })
  if (key === `POST /v1/admin/model-pricing/changes/${CHANGE.id}/revert`) return reply({ data: { credit_cost: 650, admin_locked: true, price_editable: true }, outcome: "reverted", kept: [] })
  throw new Error(`unexpected fetch: ${method} ${url}`)
})

const sentTo = (method: string, path: string): unknown[] =>
  fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? "GET") === method && decodeURIComponent(new URL(url, "http://x").pathname) === path).map(([, init]) => JSON.parse(String(init?.body)))

/** The charged prices the screen asked the server to weigh as typed, in order. */
const askedPrices = (): string[] =>
  fetchMock.mock.calls.flatMap(([url]) => {
    const parsed = new URL(url, "http://x")
    return parsed.pathname === "/v1/admin/model-pricing/sheet/price" ? [parsed.searchParams.get("chargedCredits") ?? ""] : []
  })

/** No request names a stored price: not in its address, not in its body. */
const namesNoStoredPrice = (): boolean => fetchMock.mock.calls.every(([url, init]) => !String(url).includes("baseCredits") && !String(init?.body ?? "").includes("baseCredits"))

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/admin/models"]}>
        <AdminModelsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const list = (name = "The prices") => screen.findByRole("table", { name })
const lineOf = async (text: string, name?: string) => (await within(await list(name)).findByText(text)).closest("tr") as HTMLElement
const editor = () => screen.getByRole("region", { name: "Customer price" })
const box = () => within(editor()).getByRole("spinbutton", { name: "Price" })

beforeEach(() => {
  __forgetLanguage("en")
  sheet = {
    prices: "charged",
    plans: [{ id: "basic", name: "Basic", monthlyCredits: 4500 }],
    plansFrom: "on-sale",
    rows: [
      row({ id: VID, chargedCredits: 682, seededChargedCredits: 550, adminLocked: true, what, yields: { basic: 6 } }),
      row({ id: PIC, category: "image", chargedCredits: 63, priceEditable: false, yields: { basic: 71 } }),
    ],
  }
  fetchMock.mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  __forgetLanguage(null)
})

describe("the list in charged prices", () => {
  it("shows what each price is charged and nothing before it: no price in the panel, no route, no mark", async () => {
    renderPage()
    const table = await list()
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Price", "Customer pays", "State", "Action"])
    const vid = await lineOf("Vid One")
    expect(within(vid).getByText("682 credits per 10 seconds")).toBeInTheDocument()
    expect(within(vid).getByText("Locked")).toBeInTheDocument()
    expect(within(table).queryByText(/in the panel/i)).toBeNull()
    expect(within(table).queryByText(/routed|floor/i)).toBeNull()
  })

  it("says of a price the platform sets that it cannot be changed here", async () => {
    renderPage()
    const pic = await lineOf(PIC)
    expect(within(pic).getByText("63 credits")).toBeInTheDocument()
    expect(within(pic).getByText("Cannot be changed here")).toBeInTheDocument()
  })
})

describe("a price typed here", () => {
  it("opens at what it is charged, with its lock and its history in charged prices, and asks nothing for the saved price", async () => {
    renderPage()
    await list()
    expect(box()).toHaveValue("682")
    expect(within(editor()).getByText("The customer pays today: 682 credits")).toBeInTheDocument()
    expect(within(editor()).getByText("This price was set here, in the panel. The system sets today: 550 credits.")).toBeInTheDocument()
    const history = screen.getByRole("region", { name: "Price history" })
    const changed = (await within(history).findByText("650 credits")).closest("tr") as HTMLElement
    expect(within(changed).getByText("682 credits")).toBeInTheDocument()
    expect(within(history).getByText("Each price here is what it charges today, not what was charged at the time of the change.")).toBeInTheDocument()
    expect(askedPrices()).toEqual([])
  })

  it("is weighed as a charged price, and the plans are counted at it", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.clear(box())
    await user.type(box(), "900")
    await waitFor(() => expect(askedPrices()).toContain("900"))
    const plans = screen.getByRole("region", { name: /each plan’s monthly credits give/ })
    expect(await within(plans).findByText("5 videos")).toBeInTheDocument()
    expect(screen.queryByText(/cannot be charged/)).toBeNull()
    expect(namesNoStoredPrice()).toBe(true)
  })

  it("that cannot be charged exactly is told at once, with the nearest prices to put in the box", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.clear(box())
    await user.type(box(), "700")
    expect(await within(editor()).findByText("A price of exactly 700 credits cannot be charged.")).toBeInTheDocument()
    expect(within(editor()).getByText("The nearest prices that can be charged:")).toBeInTheDocument()
    await user.click(within(editor()).getByRole("button", { name: "Put 702 credits in the box" }))
    expect(box()).toHaveValue("702")
    await waitFor(() => expect(askedPrices()).toContain("702"))
    await waitFor(() => expect(within(editor()).queryByText(/cannot be charged/)).toBeNull())
    expect(sentTo("PUT", `/v1/admin/models/${VID}/pricing`)).toEqual([])
  })

  it("offers the one side there is where there is no price below", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.clear(box())
    await user.type(box(), "5")
    expect(await within(editor()).findByText("The nearest price that can be charged:")).toBeInTheDocument()
    expect(within(editor()).getAllByRole("button", { name: /in the box$/ }).map((b) => b.textContent)).toEqual(["6 credits"])
  })

  it("is saved as typed; a refused save names the nearest prices, and one of them saves", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.clear(box())
    await user.type(box(), "700")
    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo("PUT", `/v1/admin/models/${VID}/pricing`)).toEqual([{ creditCost: 700 }]))
    await waitFor(() => expect(within(editor()).getByRole("alert")).toHaveTextContent("A price of exactly 700 credits cannot be charged."))
    // Said once: beside the save, not again over the nearest prices.
    expect(within(editor()).getAllByText("A price of exactly 700 credits cannot be charged.")).toHaveLength(1)
    await user.click(within(editor()).getByRole("button", { name: "Put 699 credits in the box" }))
    await user.click(within(editor()).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo("PUT", `/v1/admin/models/${VID}/pricing`)).toEqual([{ creditCost: 700 }, { creditCost: 699 }]))
    expect(await within(editor()).findByText("The price was saved.")).toBeInTheDocument()
    expect(namesNoStoredPrice()).toBe(true)
  })

  it("goes back to the system's price at what that price is charged", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    await user.click(within(editor()).getByRole("button", { name: "Go back to the price the system sets" }))
    expect(await within(editor()).findByText("Unlocked: the price is back to 550 credits.")).toBeInTheDocument()
    expect(box()).toHaveValue("550")
  })

  it("undoes a change with the charged price shown, and puts the price back in the box", async () => {
    const user = userEvent.setup()
    renderPage()
    await list()
    const history = screen.getByRole("region", { name: "Price history" })
    await user.click(await within(history).findByRole("button", { name: "Undo: put the price back to 650 credits" }))
    await waitFor(() => expect(sentTo("POST", `/v1/admin/model-pricing/changes/${CHANGE.id}/revert`)).toEqual([{ scope: "price", ifCurrentCredits: 682 }]))
    expect(await within(history).findByText("The change was undone.")).toBeInTheDocument()
    expect(box()).toHaveValue("650")
  })
})

describe("a price the platform sets", () => {
  it("is shown with what it is charged and a neutral note: nothing to type, no lock, no history asked", async () => {
    const user = userEvent.setup()
    renderPage()
    const pic = await lineOf(PIC)
    await user.click(within(pic).getByRole("button"))
    await waitFor(() => expect(within(editor()).getByText("The customer pays today: 63 credits")).toBeInTheDocument())
    expect(within(editor()).getByText("This price is set by the platform and cannot be changed here.")).toBeInTheDocument()
    expect(within(editor()).queryByRole("spinbutton")).toBeNull()
    expect(within(editor()).queryByRole("button")).toBeNull()
    expect(screen.queryByRole("region", { name: "Price history" })).toBeNull()
    expect(screen.getByText("By the price above, rounded down. Monthly and yearly plans give the same credits each month.")).toBeInTheDocument()
    const asked = fetchMock.mock.calls.map(([url]) => new URL(url, "http://x"))
    expect(asked.some((u) => u.pathname === "/v1/admin/model-pricing/changes" && u.searchParams.get("identifier") === PIC)).toBe(false)
    expect(screen.queryByText(/route|supplier|provider/i)).toBeNull()
  })

  it("says so in Hebrew too", async () => {
    __forgetLanguage("he")
    const user = userEvent.setup()
    renderPage()
    const pic = await lineOf(PIC, "המחירים")
    expect(within(pic).getByText("אי אפשר לשנות כאן")).toBeInTheDocument()
    await user.click(within(pic).getByRole("button"))
    expect(await screen.findByText("המחיר הזה נקבע בפלטפורמה, ואי אפשר לשנות אותו כאן.")).toBeInTheDocument()
  })
})
