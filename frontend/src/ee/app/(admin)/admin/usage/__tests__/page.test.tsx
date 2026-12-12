/**
 * Admin → Usage: where the deployment hides its provider details the page has
 * no Provider column, and names no provider even from a row that carries one
 * (the database answers each row with none there: get_admin_usage_logs,
 * migration 947). Elsewhere the Provider column is there.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"

const h = vi.hoisted(() => ({ hidden: false }))
const LOG = {
  id: "l1",
  user_email: "someone@example.com",
  action: "generate-image",
  provider: "kie",
  day: null,
  credits_charged: 12,
  credits_used: 12,
  log_count: 1,
  created_at: "2026-11-29T10:00:00Z",
}

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({ useAdminUsageLogs: () => ({ data: [LOG], isLoading: false }) }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => h.hidden }))

const AdminUsagePage = (await import("../page")).default

beforeEach(() => {
  h.hidden = false
})

describe("Admin → Usage", () => {
  it("names no provider where the deployment hides its provider details", () => {
    h.hidden = true
    render(<AdminUsagePage />)
    const table = screen.getByRole("table")
    expect(within(table).queryByRole("columnheader", { name: "Provider" })).toBeNull()
    expect(within(table).queryByText("kie")).toBeNull()
    expect(within(table).getByText("generate-image")).toBeInTheDocument()
    // One cell less in the row, as in the head.
    expect(within(table).getAllByRole("columnheader")).toHaveLength(within(table).getAllByRole("row")[1]!.querySelectorAll("td").length)
  })

  it("off: each row names its provider", () => {
    render(<AdminUsagePage />)
    const table = screen.getByRole("table")
    expect(within(table).getByRole("columnheader", { name: "Provider" })).toBeInTheDocument()
    expect(within(table).getByText("kie")).toBeInTheDocument()
  })
})
