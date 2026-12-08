/**
 * Admin → Models, the price sheet, with an installed plugin's words beside the
 * prices: its columns, cells, marks and names in the list, its note and link
 * under it, and its boxes, mark and words beside the price box for the price
 * opened, following the typing. The words are drawn as handed, never read;
 * every figure here is made up. Without them the sheet shows the floor, as the
 * rest of the page's tests check (page.test.tsx).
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

import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import type { PriceSheet, PriceSheetBeside, PriceSheetOpen, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import AdminModelsPage from "../page"

const VID = "vid-one:1080p:10s"
const PIC = "pic-one:2K"
const W = (en: string, he: string = en) => ({ en, he })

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

const what = { modelId: "vid-one", modelName: "Vid One", kind: "video", seconds: 10, resolution: "1080p", quality: null, withReference: false, withAudio: false, unit: { kind: "result" }, clean: true } as const

const BESIDE: PriceSheetBeside = {
  columns: [
    { key: "first", label: W("Column A head", "עמודה א׳ ראש") },
    { key: "second", label: W("Second figure", "נתון שני") },
  ],
  note: { text: W("Figures come from {link}. Made up.", "הנתונים מגיעים מ{link}. מומצאים."), link: { href: "/admin/panels/sample?view=prices", label: W("the sample panel", "הלוח לדוגמה") } },
  openTitle: W("What stands beside the price", "מה עומד ליד המחיר"),
  lines: {
    [VID]: {
      name: W("Vid One", "וידאו אחד"),
      pays: W("Value 7", "ערך 7"),
      cells: { first: { value: W("Value 8"), note: W("Column A", "עמודה א׳") }, second: { value: W("Value 9") } },
      mark: { tone: "bad", label: W("Mark X", "סימן X") },
    },
    [PIC]: { mark: { tone: "warn", label: W("Mark V") } },
  },
}

/** The plugin's words for a typed price: made up from it, so each price reads its own. */
const openAt = (base: number): PriceSheetOpen => ({
  sub: W("All per 10 seconds."),
  pays: W(`Note ${base}`),
  paysFigure: W(`Value ${base}`),
  figures: [
    { label: W("Column A"), value: W("Value 8"), note: W("Note A") },
    { label: W("Second figure"), value: W("Value 9") },
  ],
  mark: base < 800 ? { tone: "bad", title: W("Mark X"), text: W("Note X.") } : { tone: "good", title: W("Mark Y") },
})

let sheet: PriceSheet
let openOf: (base: number) => PriceSheetOpen | null

const fetchMock = vi.fn(async (url: string) => {
  const parsed = new URL(url, "http://x")
  const path = decodeURIComponent(parsed.pathname)
  const body =
    path === "/v1/admin/model-pricing/sheet"
      ? { data: sheet }
      : path === "/v1/admin/model-pricing/sheet/price"
        ? (() => {
            const base = Number(parsed.searchParams.get("baseCredits"))
            const charged = Math.ceil((base * 110) / 100)
            return { data: { id: parsed.searchParams.get("identifier"), baseCredits: base, chargedCredits: charged, routed: false, yields: { basic: Math.floor(4500 / charged) }, open: openOf(base) } }
          })()
        : path === "/v1/admin/model-pricing/changes"
          ? { data: [], next: null }
          : path === "/v1/admin/user-lookup"
            ? { data: [] }
            : undefined
  if (!body) throw new Error(`unexpected fetch: ${url}`)
  return { ok: true, status: 200, json: async () => body } as unknown as Response
})

const askedPrices = (): string[] =>
  fetchMock.mock.calls.flatMap(([url]) => {
    const parsed = new URL(url, "http://x")
    return parsed.pathname === "/v1/admin/model-pricing/sheet/price" ? [parsed.searchParams.get("baseCredits") ?? ""] : []
  })

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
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

beforeEach(() => {
  __forgetLanguage("en")
  sheet = {
    plans: [{ id: "basic", name: "Basic", monthlyCredits: 4500 }],
    plansFrom: "on-sale",
    rows: [
      row({ id: VID, baseCredits: 620, chargedCredits: 682, adminLocked: true, what, yields: { basic: 6 } }),
      row({ id: PIC, category: "image", baseCredits: 63, chargedCredits: 63, yields: { basic: 71 } }),
    ],
    beside: BESIDE,
  }
  openOf = openAt
  fetchMock.mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  __forgetLanguage(null)
})

describe("the list, with a plugin's words beside it", () => {
  it("draws its columns between State and Mark, each cell with the line under it, and 'No data' where it gave none", async () => {
    renderPage()
    const table = await list()
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent)
    expect(heads).toEqual(["Price", "Customer pays", "State", "Column A head", "Second figure", "Mark", "Action"])
    const vid = await lineOf("Value 7")
    expect(within(vid).getByText("682 credits per 10 seconds")).toBeInTheDocument()
    expect(within(vid).getByText("Value 8")).toBeInTheDocument()
    expect(within(vid).getByText("Column A")).toBeInTheDocument()
    expect(within(vid).getByText("Value 9")).toBeInTheDocument()
    expect(within(vid).getByText("Mark X")).toHaveClass("bg-red-100")
    const pic = await lineOf(PIC)
    expect(within(pic).getAllByText("No data")).toHaveLength(2)
    expect(within(pic).getByText("Mark V")).toHaveClass("bg-amber-100")
    expect(within(table).queryByText("Price floor")).toBeNull()
  })

  it("puts the note under the list, with its link where the text marks it", async () => {
    renderPage()
    await list()
    const link = screen.getByRole("link", { name: "the sample panel" })
    expect(link).toHaveAttribute("href", "/admin/panels/sample?view=prices")
    expect(link.closest("p")).toHaveTextContent("Figures come from the sample panel. Made up.")
  })

  it("shows a link to an address a panel may not link to as its label alone", async () => {
    sheet = { ...sheet, beside: { ...BESIDE, note: { text: W("See {link}."), link: { href: "javascript:alert(1)", label: W("this") } } } }
    renderPage()
    await list()
    expect(screen.getByText("this").closest("p")).toHaveTextContent("See this.")
    expect(screen.queryByRole("link", { name: "this" })).toBeNull()
  })

  it("names a price in Hebrew by the name the plugin hands, and finds it by either name", async () => {
    __forgetLanguage("he")
    const user = userEvent.setup()
    renderPage()
    const vid = await lineOf("וידאו אחד", "המחירים")
    expect(within(vid).getByRole("rowheader")).toHaveTextContent("וידאו אחד1080 · 10 שניות")
    expect(within(vid).getByText("סימן X")).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "עמודה א׳ ראש" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 2, name: "וידאו אחד · 1080 · 10 שניות" })).toBeInTheDocument()
    await user.type(screen.getByRole("searchbox", { name: "חיפוש" }), "וידאו אחד")
    expect(screen.getByText("מוצגים 1 מתוך 2 מחירים.")).toBeInTheDocument()
    await user.clear(screen.getByRole("searchbox", { name: "חיפוש" }))
    await user.type(screen.getByRole("searchbox", { name: "חיפוש" }), "vid one")
    expect(screen.getByText("מוצגים 1 מתוך 2 מחירים.")).toBeInTheDocument()
  })
})

describe("the price opened, with a plugin's words beside it", () => {
  const section = () => screen.getByRole("region", { name: "What stands beside the price" })

  it("asks for the saved price's words too, and draws 'Customer pays' and the plugin's boxes in one row, its mark and its words beside the price box", async () => {
    renderPage()
    const beside = await screen.findByRole("region", { name: "What stands beside the price" })
    expect(await within(beside).findByText("Value 620")).toBeInTheDocument()
    expect(within(beside).getByText("All per 10 seconds.")).toBeInTheDocument()
    const boxes = within(beside).getAllByRole("term").map((t) => t.textContent)
    expect(boxes).toEqual(["Customer pays", "Column A", "Second figure"])
    expect(within(beside).getByText("682 credits per 10 seconds")).toBeInTheDocument()
    expect(within(beside).getByText("Note A")).toBeInTheDocument()
    const mark = within(beside).getByRole("status")
    expect(mark).toHaveTextContent("Mark X")
    expect(mark).toHaveTextContent("Note X.")
    expect(mark).toHaveTextContent("This is only a mark. The save goes through as you typed it.")
    expect(mark).toHaveClass("border-2")
    expect(within(editor()).getByText(/Note 620/).parentElement).toHaveTextContent(/^credits per 10 seconds, Note 620$/)
    expect(askedPrices()).toContain("620")
    expect(screen.queryByRole("region", { name: "The floor beside the price" })).toBeNull()
  })

  it("follows the typing: the words beside the price box, the boxes and the mark are those of the price in the box", async () => {
    const user = userEvent.setup()
    renderPage()
    await within(await screen.findByRole("region", { name: "What stands beside the price" })).findByText("Value 620")
    const price = within(editor()).getByRole("spinbutton", { name: "Price" })
    await user.clear(price)
    await user.type(price, "980")
    expect(await within(editor()).findByText(/Note 980/)).toBeInTheDocument()
    await waitFor(() => expect(within(section()).getByRole("status")).toHaveTextContent("Mark Y"))
    expect(within(section()).getByText("Value 980")).toBeInTheDocument()
    // What the customer pays at it is the server's, never the screen's own.
    expect(within(section()).getByText("1,078 credits per 10 seconds")).toBeInTheDocument()
    expect(within(section()).getByRole("status")).not.toHaveClass("border-2")
  })

  it("where the plugin has no words for the price opened, shows the floor's section as before", async () => {
    openOf = () => null
    renderPage()
    const floor = await screen.findByRole("region", { name: "The floor beside the price" })
    expect(within(floor).getByText("The price you typed")).toBeInTheDocument()
    expect(within(editor()).queryByText(/that is/)).toBeNull()
    // The list keeps the plugin's columns.
    expect(screen.getByRole("columnheader", { name: "Column A head" })).toBeInTheDocument()
  })

  it("says a routed model's mark weighs the route's price", async () => {
    sheet = { ...sheet, rows: sheet.rows.map((r) => (r.id === VID ? { ...r, routed: true, routeBaseCredits: 900 } : r)) }
    renderPage()
    const beside = await screen.findByRole("region", { name: "What stands beside the price" })
    expect(await within(beside).findByText("Routed: the mark weighs the price the route charges, not the price you typed.")).toBeInTheDocument()
  })
})

describe("without a plugin's words", () => {
  it("shows the floor's column, mark, note and section, and asks nothing for the saved price", async () => {
    sheet = { ...sheet, beside: null, rows: sheet.rows.map((r) => (r.id === VID ? { ...r, floorCredits: 700 } : r)) }
    renderPage()
    const table = await list()
    expect(within(table).getByRole("columnheader", { name: "Price floor" })).toBeInTheDocument()
    const vid = await lineOf("Vid One")
    expect(within(vid).getByText("700 credits")).toBeInTheDocument()
    expect(within(vid).getByText("Below the floor")).toBeInTheDocument()
    expect(screen.getByText(/The price floor comes from the plugin installed on the server/)).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "The floor beside the price" })).toBeInTheDocument()
    expect(askedPrices()).toEqual([])
  })
})
