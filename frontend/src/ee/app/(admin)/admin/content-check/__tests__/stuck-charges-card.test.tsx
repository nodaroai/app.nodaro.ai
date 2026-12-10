import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { StuckCharge } from "@/ee/lib/content-check-api"

const h = vi.hoisted(() => ({ list: vi.fn(), act: vi.fn(), credits: true }))

vi.mock("@/lib/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => h.credits,
}))
vi.mock("@/ee/lib/content-check-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/content-check-api")>()),
  fetchStuckCharges: h.list,
  actOnStuckCharge: h.act,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

import { toast } from "sonner"
import { StuckChargesCard, formatAge } from "../stuck-charges-card"

const CHARGE: StuckCharge = {
  checkId: "00000000-0000-4000-8000-0000000000c1",
  jobId: "00000000-0000-4000-8000-0000000000a1",
  blockedAt: "2026-12-10T08:00:00.000Z",
  ageMinutes: 185,
  holdCredits: 40,
  attempts: 3,
  lastReason: "settle_not_landed",
  nextRetryAt: "2026-12-10T11:30:00.000Z",
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <StuckChargesCard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  h.credits = true
  h.list.mockReset().mockResolvedValue({ rows: [CHARGE], canAct: true })
  h.act.mockReset().mockResolvedValue("kept")
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.warning).mockClear()
  vi.mocked(toast.error).mockClear()
})
afterEach(() => cleanup())

describe("StuckChargesCard", () => {
  it("lists each stuck charge with its job, age, hold, tries and reason", async () => {
    renderCard()
    const table = await screen.findByRole("table", { name: "Stuck charges" })
    expect(within(table).getByRole("link", { name: /00000000/ })).toHaveAttribute("href", `/admin/job/${CHARGE.jobId}`)
    expect(within(table).getByText("3 h 5 min")).toBeInTheDocument()
    expect(within(table).getByText("40")).toBeInTheDocument()
    expect(within(table).getByText("Settle did not land")).toBeInTheDocument()
  })

  it("settles one now, and says what it did", async () => {
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: `Settle the charge of job ${CHARGE.jobId} now` }))
    await waitFor(() => expect(h.act).toHaveBeenCalledWith(CHARGE.checkId, "settle"))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Settled: the charge is kept."))
  })

  it("asks twice before a refund", async () => {
    h.act.mockResolvedValue("refunded")
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: `Refund the charge of job ${CHARGE.jobId}` }))
    expect(h.act).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Confirm refund" }))
    await waitFor(() => expect(h.act).toHaveBeenCalledWith(CHARGE.checkId, "refund"))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Refunded: the hold was given back."))
  })

  it("a settle that has not landed, or found the run refunded, is not a success", async () => {
    h.act.mockResolvedValue("pending")
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: `Settle the charge of job ${CHARGE.jobId} now` }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("The settle did not land yet. It will be tried again automatically."))
    expect(toast.success).not.toHaveBeenCalled()
    h.act.mockResolvedValue("refunded")
    fireEvent.click(screen.getByRole("button", { name: `Settle the charge of job ${CHARGE.jobId} now` }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("Already refunded: the hold was given back before the settle, so nothing was charged."))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("a refund still in progress says it will be finished automatically", async () => {
    h.act.mockResolvedValue("refund_pending")
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: `Refund the charge of job ${CHARGE.jobId}` }))
    fireEvent.click(screen.getByRole("button", { name: "Confirm refund" }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("The refund is still in progress and will be finished automatically."))
  })

  it("shows an admin who is not a platform operator the list alone: no action, and why", async () => {
    h.list.mockResolvedValue({ rows: [CHARGE], canAct: false })
    renderCard()
    await screen.findByRole("table", { name: "Stuck charges" })
    expect(screen.queryByRole("button", { name: /Settle the charge/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Refund the charge/ })).not.toBeInTheDocument()
    expect(screen.getByText("Only a platform operator can settle or refund a charge.")).toBeInTheDocument()
  })

  it("is not shown, and asks for nothing, without credits", () => {
    h.credits = false
    const { container } = renderCard()
    expect(container).toBeEmptyDOMElement()
    expect(h.list).not.toHaveBeenCalled()
  })

  it("reads an age as minutes, hours or days", () => {
    expect(formatAge(45)).toBe("45 min")
    expect(formatAge(312)).toBe("5 h 12 min")
    expect(formatAge(3 * 24 * 60 + 4 * 60 + 7)).toBe("3 d 4 h")
  })
})
