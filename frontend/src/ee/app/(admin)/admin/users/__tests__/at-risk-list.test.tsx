/**
 * Admin → Users, "At risk of leaving": who may leave and why, the day it was
 * counted, and the difference between nobody at risk and nothing counted yet.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import type { AtRiskPage, AtRiskRow } from "@/ee/components/admin/numbers/types"
import { ApiError } from "@/ee/components/admin/numbers/errors"
import { AtRiskList } from "../at-risk-list"

const surface = vi.hoisted(() => ({ providerDetailsHidden: false }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => surface.providerDetailsHidden }))

const row = (over: Partial<AtRiskRow> = {}): AtRiskRow => ({
  userId: "u-1", email: "dana@x.test", fullName: null, tier: "pro", score: 22, risk: "high", stage: "active", asOf: "2026-11-29", lastActiveOn: "2026-11-21",
  mainReason: { rule: "recency", points: -20, text: { en: "Last ran something 8 days ago.", he: "ההרצה האחרונה לפני 8 ימים." } }, netUsd: 41.2, valueUsd: 12.5, source: "direct", ...over,
}) as AtRiskRow

const onOpen = vi.fn()
const onPage = vi.fn()

beforeEach(() => {
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  onOpen.mockReset()
  onPage.mockReset()
  surface.providerDetailsHidden = false
})

const renderList = (data: AtRiskPage | undefined, over: { isLoading?: boolean; isWaiting?: boolean; error?: Error | null; blocked?: readonly string[]; page?: number } = {}) =>
  render(
    <MemoryRouter>
      <AtRiskList
        data={data}
        isLoading={over.isLoading ?? false}
        isWaiting={over.isWaiting ?? false}
        error={over.error ?? null}
        page={over.page ?? 0}
        pageSize={25}
        blockedIds={new Set(over.blocked ?? [])}
        onPage={onPage}
        onOpen={onOpen}
      />
    </MemoryRouter>,
  )

describe("the customers at risk of leaving", () => {
  it("are listed with the reason of each and the day it was counted, each opening the account", async () => {
    renderList({ total: 352, rows: [row()], asOf: "2026-11-29" }, { blocked: ["u-1"] })
    expect(screen.getByText("352 may leave. The ones worth most first, as of 29 Nov 2026.")).toBeInTheDocument()
    const line = screen.getByRole("link", { name: "dana@x.test" }).closest("tr")!
    expect(line).toHaveTextContent("Last ran something 8 days ago.")
    // What they are sorted by is there to be seen, beside what they paid.
    expect(line).toHaveTextContent("$41.20worth $12.50")
    expect(line).toHaveTextContent("22high risk")
    expect(within(line).getByText("Blocked")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "dana@x.test" })).toHaveAttribute("href", "/admin/users/u-1")
    await userEvent.click(within(line).getByText("Last ran something 8 days ago."))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it("may be nobody, which is not the same as nothing counted yet", () => {
    const { unmount } = renderList({ total: 0, rows: [], asOf: "2026-11-29" })
    expect(screen.getByText("Nobody here is at risk of leaving.")).toBeInTheDocument()
    expect(screen.getByText("As of 29 Nov 2026.")).toBeInTheDocument()
    expect(screen.queryByText(/may leave/)).toBeNull()
    unmount()
    renderList({ total: 0, rows: [], asOf: null })
    expect(screen.getByText("The numbers have not been counted yet: they are counted every night.")).toBeInTheDocument()
    expect(screen.queryByText(/may leave/)).toBeNull()
    expect(screen.queryByText("Nobody here is at risk of leaving.")).toBeNull()
  })

  it("may be one, which comes before nobody", () => {
    renderList({ total: 1, rows: [row()], asOf: "2026-11-29" })
    expect(screen.getByText("1 may leave, as of 29 Nov 2026.")).toBeInTheDocument()
  })

  it("say neither while the answer of another filter is on its way", () => {
    const { unmount } = renderList({ total: 0, rows: [], asOf: "2026-11-29" }, { isWaiting: true })
    expect(screen.queryByText("The numbers have not been counted yet: they are counted every night.")).toBeNull()
    expect(screen.queryByText("Nobody here is at risk of leaving.")).toBeNull()
    unmount()
    renderList({ total: 1, rows: [row({ lastActiveOn: null })], asOf: "2026-11-29" })
    // No day that is known is no proof of "never": visits are kept only from a day on.
    expect(screen.getByRole("link", { name: "dana@x.test" }).closest("tr")!).not.toHaveTextContent("never")
  })

  it("say nothing while they load, and why when they cannot", () => {
    const { unmount } = renderList(undefined, { isLoading: true })
    expect(screen.getByText("Loading…")).toBeInTheDocument()
    expect(screen.queryByRole("table")).toBeNull()
    unmount()
    renderList(undefined, { error: new ApiError({ en: "Could not be read", he: "לא ניתן לקרוא" }, 500) })
    expect(screen.getByRole("alert")).toHaveTextContent("Could not be read")
  })

  it("keep their rows when only the next read failed", () => {
    renderList({ total: 352, rows: [row()], asOf: "2026-11-29" }, { error: new Error("down") })
    expect(screen.getByRole("link", { name: "dana@x.test" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("It could not be read again just now: this is from before.")
  })

  it("say nothing of nobody on a page past the last one", () => {
    renderList({ total: 3, rows: [], asOf: "2026-11-29" }, { page: 1 })
    expect(screen.queryByText("Nobody here is at risk of leaving.")).toBeNull()
    expect(onPage).toHaveBeenCalledWith(0)
  })

  it("count nobody while the rows are those of the filter before", () => {
    const { container } = renderList({ total: 352, rows: [row()], asOf: "2026-11-29" }, { isWaiting: true })
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByText(/352/)).toBeNull()
  })

  it("read in Hebrew, the free plan too", async () => {
    renderList({ total: 1, rows: [row({ tier: "free" })], asOf: "2026-11-29" })
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    const line = screen.getByRole("link", { name: "dana@x.test" }).closest("tr")!
    expect(line).toHaveTextContent("חינם")
    expect(line).toHaveTextContent("22סיכון גבוה")
    expect(line).toHaveTextContent("שווי $12.50")
    expect(screen.getByText("לקוח אחד עלול לעזוב, נכון ל־29 בנובמבר 2026.")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("tell nothing of what each is worth where the deployment hides its provider details", () => {
    surface.providerDetailsHidden = true
    // As such a deployment serves them: without what each is worth.
    const { valueUsd: _value, ...served } = row()
    renderList({ total: 352, rows: [served as AtRiskRow], asOf: "2026-11-29" })
    expect(screen.getByText("352 may leave, as of 29 Nov 2026.")).toBeInTheDocument()
    const line = screen.getByRole("link", { name: "dana@x.test" }).closest("tr")!
    expect(line).toHaveTextContent("$41.20")
    expect(line).not.toHaveTextContent("worth")
    expect(screen.getByRole("columnheader", { name: "Net paid" })).toHaveAttribute("title", "After fees and refunds.")
    expect(document.body).not.toHaveTextContent(/cost us|worth/)
  })

  it("tell nothing of it either where a row still has it, once the deployment's answer came", () => {
    surface.providerDetailsHidden = true
    renderList({ total: 2, rows: [row()], asOf: "2026-11-29" })
    expect(screen.getByRole("link", { name: "dana@x.test" }).closest("tr")!).not.toHaveTextContent("worth")
  })

  it("off: say what each is worth, and that the list is sorted by it", () => {
    renderList({ total: 352, rows: [row()], asOf: "2026-11-29" })
    expect(screen.getByRole("columnheader", { name: "Net paid" }).getAttribute("title")).toMatch(/less what their runs cost us/)
    expect(screen.getByRole("link", { name: "dana@x.test" }).closest("tr")!).toHaveTextContent("worth $12.50")
  })
})
