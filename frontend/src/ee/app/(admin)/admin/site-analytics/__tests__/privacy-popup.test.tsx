/**
 * The privacy popup's versions side by side: one table per popup, a row per
 * version, the rate that decides each popup in bold, the difference between
 * the versions with its interval, and whether each version has been shown
 * often enough to read. Production's rows by default, staging's on a switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ConsentCountRow } from "@/ee/components/admin/consent/popup-rates"
import { answer } from "./fixtures"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true, hasCredits: () => true }))

import { PrivacyPopupSection } from "../privacy-popup-section"

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const ROWS: ConsentCountRow[] = [
  { mode: "in", version: 1, event: "shown", count: 400 },
  { mode: "in", version: 1, event: "accept", count: 200 },
  { mode: "in", version: 1, event: "reject", count: 150 },
  { mode: "in", version: 2, event: "shown", count: 400 },
  { mode: "in", version: 2, event: "accept", count: 240 },
  { mode: "in", version: 2, event: "reject", count: 120 },
  { mode: "in", version: 2, event: "custom-measure", count: 4 },
  { mode: "in", version: 2, event: "custom-none", count: 6 },
  { mode: "no", version: 1, event: "shown", count: 120 },
  { mode: "no", version: 1, event: "reject", count: 30 },
  { mode: "no", version: 1, event: "browsed", count: 90 },
  { mode: "no", version: 2, event: "shown", count: 130 },
  { mode: "no", version: 2, event: "reject", count: 13 },
  { mode: "no", version: 2, event: "welcome", count: 2 },
]

function serve(rows: readonly ConsentCountRow[] = ROWS) {
  fetchMock.mockImplementation((url: string) => {
    const env = new URL(url, "http://x").searchParams.get("env")
    return answer({ unavailable: false, from: "2026-11-04", to: "2026-12-01", env, rows: env === "staging" ? [] : rows })
  })
}

function renderSection(days: 7 | 28 | 90 = 28) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PrivacyPopupSection days={days} />
    </QueryClientProvider>,
  )
}

const table = (name: RegExp) => screen.getByRole("table", { name })
const row = (t: HTMLElement, label: RegExp) => within(t).getByRole("row", { name: label })

describe("Privacy popup", () => {
  it("shows a table for each popup, one row per version", async () => {
    serve()
    renderSection()
    expect(screen.getByRole("heading", { name: "Privacy popup" })).toBeInTheDocument()
    const banner = await screen.findByRole("table", { name: /EU banner/ })
    const notice = table(/Israel notice/)
    expect(within(row(banner, /Your choice about tracking/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(
      expect.arrayContaining(["400", "200", "150", "50%", "37.5%"]),
    )
    expect(within(row(banner, /Help us make Nodaro better/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(
      expect.arrayContaining(["400", "240", "120", "10", "60%", "30%"]),
    )
    // Browsing on is the notice's alone.
    expect(within(row(notice, /Your choice about tracking/)).getAllByRole("cell").map((c) => c.textContent)).toContain("90")
    expect(within(banner).queryByRole("columnheader", { name: "Browsed on" })).toBeNull()
    expect(within(notice).getByRole("columnheader", { name: "Browsed on" })).toBeInTheDocument()
  })

  it("bolds the accept rate on the banner and the reject rate on the notice", async () => {
    serve()
    renderSection()
    const banner = await screen.findByRole("table", { name: /EU banner/ })
    const notice = table(/Israel notice/)
    const bold = (t: HTMLElement) => within(t).getAllByRole("columnheader").filter((h) => h.querySelector("strong")).map((h) => h.textContent)
    expect(bold(banner)).toEqual(["Accept rate"])
    expect(bold(notice)).toEqual(["Reject rate"])
    expect(within(row(banner, /Help us make Nodaro better/)).getByText("60%").tagName).toBe("STRONG")
    expect(within(row(notice, /Help us make Nodaro better/)).getByText("10%").tagName).toBe("STRONG")
  })

  it("says how version 2 differs from version 1, and whether it can be read yet", async () => {
    serve()
    renderSection()
    const banner = await screen.findByRole("region", { name: "EU banner" })
    expect(within(banner).getByText(/Version 2 vs 1: \+10\.0 points \(95%: \+3\.1 to \+16\.9\)/)).toBeInTheDocument()
    expect(within(banner).getByText("Ready to read")).toBeInTheDocument()
    const notice = screen.getByRole("region", { name: "Israel notice" })
    expect(within(notice).getByText(/Version 2 vs 1: -15\.0 points/)).toBeInTheDocument()
    expect(within(notice).getByText(/120 of 400 shows/)).toBeInTheDocument()
    expect(within(notice).getByText(/130 of 400 shows/)).toBeInTheDocument()
    expect(within(notice).queryByText("Ready to read")).toBeNull()
  })

  it("draws no comparison where the counts do not add up, or where neither version has a deciding answer", async () => {
    serve([
      // The banner: more accepts than shows in version 1.
      { mode: "in", version: 1, event: "shown", count: 100 },
      { mode: "in", version: 1, event: "accept", count: 120 },
      { mode: "in", version: 2, event: "shown", count: 100 },
      { mode: "in", version: 2, event: "accept", count: 40 },
      // The notice: shown, never rejected, in either version.
      { mode: "no", version: 1, event: "shown", count: 50 },
      { mode: "no", version: 1, event: "accept", count: 5 },
      { mode: "no", version: 2, event: "shown", count: 60 },
    ])
    renderSection()
    const banner = await screen.findByRole("region", { name: "EU banner" })
    const notice = screen.getByRole("region", { name: "Israel notice" })
    expect(within(banner).queryByText(/Version 2 vs 1/)).toBeNull()
    expect(within(notice).queryByText(/Version 2 vs 1/)).toBeNull()
    // The progress toward a reading is still there.
    expect(within(banner).getAllByText(/100 of 400 shows/)).toHaveLength(2)
  })

  it("reads production's rows, and staging's on the switch", async () => {
    serve()
    const user = userEvent.setup()
    renderSection(7)
    await screen.findByRole("table", { name: /EU banner/ })
    const first = new URL(String(fetchMock.mock.calls[0]![0]), "http://x")
    expect(first.pathname).toBe("/v1/admin/consent/counts")
    expect(first.searchParams.get("env")).toBe("production")
    // Seven days, today included.
    const days = (Date.parse(first.searchParams.get("to")!) - Date.parse(first.searchParams.get("from")!)) / 86_400_000
    expect(days).toBe(6)

    await user.click(screen.getByRole("button", { name: "Staging" }))
    expect(screen.getByRole("button", { name: "Staging" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Production" })).toHaveAttribute("aria-pressed", "false")
    const lastEnv = () => new URL(String(fetchMock.mock.calls.at(-1)![0]), "http://x").searchParams.get("env")
    await waitFor(() => expect(lastEnv()).toBe("staging"))
    // Staging has no rows yet: both versions at nothing, never production's figures.
    await waitFor(() => expect(within(table(/EU banner/)).queryByText("400")).toBeNull())
    expect(within(row(table(/EU banner/), /Help us make Nodaro better/)).getAllByRole("cell")[0]!.textContent).toBe("0")
  })

  it("says the counts are not there yet before the platform release", async () => {
    fetchMock.mockImplementation(() => answer({ unavailable: true }))
    renderSection()
    expect(await screen.findByText("Not counted yet: the table arrives with the next platform release.")).toBeInTheDocument()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("says so when the counts cannot be read", async () => {
    fetchMock.mockImplementation(() => answer({ error: { message: "Failed to load the privacy popup's counts" } }, 500))
    renderSection()
    expect(await screen.findByText("Failed to load the privacy popup's counts")).toBeInTheDocument()
  })
})
