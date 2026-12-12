/**
 * Admin → Models, the table, as a server that hides its provider details
 * answers it: every price is what a run is charged, a price the platform sets
 * is shown with a neutral note and cannot be typed, a switch saves without a
 * price, and a price that cannot be charged exactly is refused with the
 * nearest prices that can be, each a button that puts it in the cell. Where
 * the server answers in stored prices, what a save sends is exactly what it
 * always was. Every figure here is made up, and so is which prices can be
 * charged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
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
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { toast } from "sonner"
import { ModelsTable } from "../models-table"

const VID = "video-model-a:1080p:10s"
const PIC = "image-model-b:2k"
const NONE = "video-model-c:720p"

interface Row {
  readonly id: string
  readonly model_identifier: string
  readonly display_name: string
  readonly category: string
  readonly credit_cost: number | null
  readonly is_enabled: boolean
  readonly tier_restriction: string | null
  readonly updated_at: string
  readonly price_editable?: boolean
}

const row = (over: Partial<Row> & { model_identifier: string }): Row => ({
  id: over.model_identifier,
  display_name: "",
  category: "video",
  credit_cost: 100,
  is_enabled: true,
  tier_restriction: null,
  updated_at: "",
  ...over,
})

/** The charged prices no stored price is charged exactly, with the nearest that are: made up for these tests. */
const NOT_CHARGEABLE: Readonly<Record<number, { below: number | null; above: number | null }>> = { 700: { below: 699, above: 702 } }

let rows: readonly Row[]

const fetchMock = vi.fn(async (...call: [url: string, init?: RequestInit]) => {
  const [url, init] = call
  const method = init?.method ?? "GET"
  const path = decodeURIComponent(new URL(url, "http://x").pathname)
  const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response
  if (method === "GET" && path === "/v1/admin/models") return reply({ data: rows })
  if (method === "PUT" && path.startsWith("/v1/admin/models/") && path.endsWith("/pricing")) {
    const sent = JSON.parse(String(init?.body)) as { creditCost?: number }
    const nearest = sent.creditCost === undefined ? undefined : NOT_CHARGEABLE[sent.creditCost]
    if (nearest) return reply({ error: { code: "validation_error", message: `A price of exactly ${sent.creditCost} credits cannot be charged here.`, nearest } }, 400)
    return reply({ data: { credit_cost: sent.creditCost ?? null } })
  }
  throw new Error(`unexpected fetch: ${method} ${url}`)
})

/** What each save sent, as the bytes went. */
const sentBodies = (): string[] => fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => String(init?.body))

function renderTable() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ModelsTable />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const lineOf = async (id: string) => (await screen.findByText(id)).closest("tr") as HTMLElement

beforeEach(() => {
  rows = [
    row({ model_identifier: VID, credit_cost: 682, price_editable: true }),
    row({ model_identifier: PIC, category: "image", credit_cost: 63, price_editable: false }),
    row({ model_identifier: NONE, credit_cost: null, price_editable: false }),
  ]
  fetchMock.mockClear()
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

describe("the Models table in charged prices", () => {
  it("shows what a run is charged, and a price the platform sets with a neutral note and no way to type it", async () => {
    renderTable()
    expect(await screen.findByText("Every price here is what a run is charged.")).toBeInTheDocument()
    expect(within(await lineOf(VID)).getByRole("button", { name: "Edit credit cost, current value 682" })).toBeInTheDocument()
    const pic = await lineOf(PIC)
    expect(within(pic).getByText("63")).toBeInTheDocument()
    expect(within(pic).getByText("This price is set by the platform and cannot be changed here.")).toBeInTheDocument()
    expect(within(pic).queryByRole("button", { name: /Edit credit cost/ })).toBeNull()
    expect(within(await lineOf(NONE)).getByText("—")).toBeInTheDocument()
    // The average is over the prices there are: a price that cannot be priced is no 0.
    expect(screen.getByText("Avg Credit Cost").nextElementSibling).toHaveTextContent("372.5")
    expect(screen.queryByText(/route|supplier|provider/i)).toBeNull()
  })

  it("saves a switch without a price, for a price the platform sets too", async () => {
    const user = userEvent.setup()
    renderTable()
    await user.click(within(await lineOf(PIC)).getByRole("switch", { name: `Enable ${PIC}` }))
    await user.click(within(await lineOf(PIC)).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentBodies()).toEqual([JSON.stringify({ isEnabled: false, tierRestriction: null })]))
    expect(toast.success).toHaveBeenCalledWith(`Updated ${PIC}`)
  })

  it("sends a price as typed; a refused one offers the nearest prices, and one of them saves", async () => {
    const user = userEvent.setup()
    renderTable()
    await user.click(within(await lineOf(VID)).getByRole("button", { name: "Edit credit cost, current value 682" }))
    const cost = screen.getByRole("spinbutton")
    await user.clear(cost)
    await user.type(cost, "700{Enter}")
    await user.click(within(await lineOf(VID)).getByRole("button", { name: "Save" }))
    const offer = await within(await lineOf(VID)).findByRole("alert")
    expect(offer).toHaveTextContent("A price of exactly 700 credits cannot be charged.")
    expect(offer).toHaveTextContent("The nearest prices that can be charged:")
    expect(within(offer).getAllByRole("button").map((b) => b.textContent)).toEqual(["699 credits", "702 credits"])
    expect(toast.error).not.toHaveBeenCalled()
    await user.click(within(offer).getByRole("button", { name: "Use 699 credits as the price" }))
    expect(within(await lineOf(VID)).queryByRole("alert")).toBeNull()
    expect(within(await lineOf(VID)).getByRole("button", { name: "Edit credit cost, current value 699" })).toBeInTheDocument()
    await user.click(within(await lineOf(VID)).getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(sentBodies()).toEqual([
        JSON.stringify({ creditCost: 700, isEnabled: true, tierRestriction: null }),
        JSON.stringify({ creditCost: 699, isEnabled: true, tierRestriction: null }),
      ]),
    )
    expect(toast.success).toHaveBeenCalledWith(`Updated ${VID}`)
  })
})

describe("the Models table in stored prices", () => {
  it("sends exactly what it always sent: the price with every save", async () => {
    rows = [row({ model_identifier: VID, credit_cost: 620 })]
    const user = userEvent.setup()
    renderTable()
    await user.click(within(await lineOf(VID)).getByRole("switch", { name: `Enable ${VID}` }))
    await user.click(within(await lineOf(VID)).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentBodies()).toEqual([JSON.stringify({ creditCost: 620, isEnabled: false, tierRestriction: null })]))
    expect(screen.queryByText("Every price here is what a run is charged.")).toBeNull()
    expect(screen.queryByText("This price is set by the platform and cannot be changed here.")).toBeNull()
  })
})
