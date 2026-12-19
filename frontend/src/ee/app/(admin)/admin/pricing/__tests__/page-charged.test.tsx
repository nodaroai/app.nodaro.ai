/**
 * Admin → Pricing, the AI model prices, as a server that hides its provider
 * details answers them: every price is what a run is charged, a price the
 * platform sets (or one that cannot be priced) is shown with a neutral note and
 * cannot be typed, the quick stats weigh only the prices there are, and a price
 * that cannot be charged exactly is refused with the nearest prices that can
 * be, each a button that puts it in the cell. Where the server answers in
 * stored prices the page is as it always was: every price typed, a refusal
 * told in a toast. Every figure here is made up, and so is which prices can be
 * charged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/ee/hooks/queries/use-billing-queries", () => ({ useBillingPlans: () => ({ data: PLANS_ON_SALE, isLoading: false }) }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { toast } from "sonner"
import { PLANS_ON_SALE } from "@/ee/lib/__tests__/plans-on-sale.fixture"
import AdminPricingPage from "../page"

const VID = "kling-a:1080p:10s"
const PIC = "flux-b:2k"
const NONE = "veo-c:720p"

interface Row {
  readonly id: string
  readonly model_identifier: string
  readonly display_name: string
  readonly category: string
  readonly credit_cost: number | null
  readonly is_enabled: boolean
  readonly tier_restriction: string | null
  readonly price_editable?: boolean
}

const row = (over: Partial<Row> & { model_identifier: string }): Row => ({
  id: over.model_identifier,
  display_name: "",
  category: "video",
  credit_cost: 100,
  is_enabled: true,
  tier_restriction: null,
  ...over,
})

/** The charged prices no stored price is charged exactly, with the nearest that are: made up for these tests. */
const NOT_CHARGEABLE: Readonly<Record<number, { below: number | null; above: number | null }>> = { 700: { below: 699, above: 702 } }
/** A price a server in stored prices refuses, with its own words. */
const REFUSED_IN_STORED = 9999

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
    if (sent.creditCost === REFUSED_IN_STORED) return reply({ error: { code: "validation_error", message: "That price was refused." } }, 400)
    return reply({ data: { credit_cost: sent.creditCost ?? null } })
  }
  throw new Error(`unexpected fetch: ${method} ${url}`)
})

/** What each save sent, as the bytes went. */
const sentBodies = (): string[] => fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => String(init?.body))

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminPricingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const lineOf = async (id: string) => (await screen.findByText(id)).closest("tr") as HTMLElement
const stat = (label: string) => screen.getByText(label).nextElementSibling

/** Opens the price of `id` at `shown`, types `price` and saves it. */
async function typeAndSave(user: ReturnType<typeof userEvent.setup>, id: string, shown: number, price: number) {
  await user.click(within(await lineOf(id)).getByRole("button", { name: String(shown) }))
  const cost = screen.getByRole("spinbutton")
  await user.clear(cost)
  await user.type(cost, `${price}{Enter}`)
  await user.click(within(await lineOf(id)).getByRole("button", { name: "Save" }))
}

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

describe("the AI model prices in charged prices", () => {
  it("shows what a run is charged, and a price the platform sets with a neutral note and no way to type it", async () => {
    renderPage()
    expect(await screen.findByText("Every price here is what a run is charged.")).toBeInTheDocument()
    expect(within(await lineOf(VID)).getByRole("button", { name: "682" })).toBeInTheDocument()
    const pic = await lineOf(PIC)
    expect(within(pic).getByText("63")).toBeInTheDocument()
    expect(within(pic).getByText("This price is set by the platform and cannot be changed here.")).toBeInTheDocument()
    expect(within(pic).queryByRole("button")).toBeNull()
    const none = await lineOf(NONE)
    expect(within(none).getByText("—")).toBeInTheDocument()
    expect(within(none).queryByRole("button")).toBeNull()
  })

  it("weighs the quick stats over the prices there are: a price that cannot be priced is no 0", async () => {
    renderPage()
    await lineOf(VID)
    expect(stat("Avg credit cost")).toHaveTextContent("372.5 credits")
    expect(stat("Cheapest video")).toHaveTextContent(`${VID} = 682 cr`)
    expect(stat("Most expensive video")).toHaveTextContent(`${VID} = 682 cr`)
    expect(stat("All images")).toHaveTextContent("63 credits")
    expect(stat("Enabled models")).toHaveTextContent("3 / 3")
  })

  it("sends a price as typed; a refused one offers the nearest prices, and one of them saves", async () => {
    const user = userEvent.setup()
    renderPage()
    await typeAndSave(user, VID, 682, 700)
    const offer = await within(await lineOf(VID)).findByRole("alert")
    expect(offer).toHaveTextContent("A price of exactly 700 credits cannot be charged.")
    expect(offer).toHaveTextContent("The nearest prices that can be charged:")
    expect(within(offer).getAllByRole("button").map((b) => b.textContent)).toEqual(["699 credits", "702 credits"])
    expect(toast.error).not.toHaveBeenCalled()
    await user.click(within(offer).getByRole("button", { name: "Use 699 credits as the price" }))
    expect(within(await lineOf(VID)).queryByRole("alert")).toBeNull()
    expect(within(await lineOf(VID)).getByRole("button", { name: "699" })).toBeInTheDocument()
    await user.click(within(await lineOf(VID)).getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(sentBodies()).toEqual([
        JSON.stringify({ creditCost: 700, isEnabled: true, tierRestriction: null }),
        JSON.stringify({ creditCost: 699, isEnabled: true, tierRestriction: null }),
      ]),
    )
    expect(toast.success).toHaveBeenCalledWith(`Updated ${VID} to 699 credits`)
  })
})

describe("the AI model prices in stored prices", () => {
  beforeEach(() => {
    rows = [row({ model_identifier: VID, credit_cost: 620 }), row({ model_identifier: PIC, category: "image", credit_cost: 63 })]
  })

  it("types every price and says nothing of charged prices", async () => {
    renderPage()
    expect(within(await lineOf(VID)).getByRole("button", { name: "620" })).toBeInTheDocument()
    expect(within(await lineOf(PIC)).getByRole("button", { name: "63" })).toBeInTheDocument()
    expect(screen.queryByText("Every price here is what a run is charged.")).toBeNull()
    expect(screen.queryByText("This price is set by the platform and cannot be changed here.")).toBeNull()
    expect(stat("Avg credit cost")).toHaveTextContent("341.5 credits")
  })

  it("sends exactly what it always sent, and tells a refusal in a toast", async () => {
    const user = userEvent.setup()
    renderPage()
    await typeAndSave(user, VID, 620, 640)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(`Updated ${VID} to 640 credits`))
    await typeAndSave(user, PIC, 63, REFUSED_IN_STORED)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("That price was refused."))
    expect(sentBodies()).toEqual([
      JSON.stringify({ creditCost: 640, isEnabled: true, tierRestriction: null }),
      JSON.stringify({ creditCost: REFUSED_IN_STORED, isEnabled: true, tierRestriction: null }),
    ])
    expect(within(await lineOf(PIC)).queryByRole("alert")).toBeNull()
  })
})
