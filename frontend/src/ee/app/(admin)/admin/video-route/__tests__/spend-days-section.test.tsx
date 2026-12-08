/**
 * Admin → Video route, "Daily spend check": every routed send is recorded in
 * the environment that made it, and the route's account is shared by all of
 * them, so the table shows this environment's bills beside every
 * environment's, and the account's spend is set against the sum: production
 * recorded 3.12, dev 27.25, the account spent 30.37 — no gap.
 */
import { describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
import type { VideoRouteSpendDay } from "@/ee/lib/video-route-api"
import { SpendDaysSection } from "../spend-days-section"

const day = (over: Partial<VideoRouteSpendDay> = {}): VideoRouteSpendDay => ({
  day: "2026-11-24",
  recordedUsd: 3.12,
  lossesUsd: 0,
  allEnvironmentsUsd: 30.37,
  byEnv: { production: 3.12, dev: 27.25 },
  actualUsd: 30.37,
  videoSeconds: null,
  unexplainedUsd: 0,
  overRecordedUsd: 0,
  jobs: 1,
  failedJobs: 0,
  at: "2026-11-25T00:20:00.000Z",
  ...over,
})

/** The cells of the one body row, by their column's heading. */
function cells(): Record<string, string> {
  const table = screen.getByRole("table")
  const heads = within(table).getAllByRole("columnheader").map((th) => th.textContent ?? "")
  const row = within(table).getAllByRole("row")[1]!
  const values = within(row).getAllByRole("cell").map((td) => td.textContent ?? "")
  return Object.fromEntries(heads.map((head, i) => [head, values[i] ?? ""]))
}

describe("the daily spend check", () => {
  it("shows this environment's bills beside every environment's, and no gap when they explain the account's spend", () => {
    render(<SpendDaysSection days={[day()]} />)
    expect(cells()).toMatchObject({
      "Recorded (this environment)": "$3.12",
      "Recorded (all environments)": "$30.37dev $27.25 · production $3.12",
      "Route reports": "$30.37",
      "Account beyond all environments": "$0.00",
    })
  })

  it("says the gap does not take off the known other spend (the account check does)", () => {
    render(<SpendDaysSection days={[day()]} />)
    expect(screen.getByRole("columnheader", { name: "Account beyond all environments" })).toHaveAttribute("title", expect.stringContaining("known other spend on the account (set in the settings) is not taken off here"))
    expect(screen.getByText(/This column does not take the known other spend set in the settings off the account's spend\./)).toBeInTheDocument()
  })

  it("the gap is what the account spent beyond every environment's bills, and is signed when the bills come to more", () => {
    render(<SpendDaysSection days={[day({ actualUsd: 40, unexplainedUsd: 9.63 }), day({ day: "2026-11-23", actualUsd: 28, unexplainedUsd: -2.37 })]} />)
    const rows = within(screen.getByRole("table")).getAllByRole("row")
    expect(within(rows[1]!).getAllByRole("cell").at(-1)).toHaveTextContent("$9.63")
    expect(within(rows[2]!).getAllByRole("cell").at(-1)).toHaveTextContent("−$2.37")
  })

  it("a day kept before every environment's bills were recorded shows no total and no gap (its gap was against this environment alone)", () => {
    render(<SpendDaysSection days={[day({ allEnvironmentsUsd: undefined, byEnv: undefined, unexplainedUsd: 27.25 })]} />)
    expect(cells()).toMatchObject({ "Recorded (this environment)": "$3.12", "Recorded (all environments)": "-", "Account beyond all environments": "-" })
  })

  it("shows this environment's routed image jobs, and counts them in what every environment recorded", () => {
    render(<SpendDaysSection days={[day({ recordedUsd: 2, imagesUsd: 0.5, imageJobs: 1, allEnvironmentsUsd: 2.5, byEnv: { production: 2.5 }, actualUsd: 2.5, unexplainedUsd: 0 })]} />)
    expect(cells()).toMatchObject({
      "Recorded (this environment)": "$2.00",
      "Routed images (this environment)": "$0.50 (1)",
      "Recorded (all environments)": "$2.50production $2.50",
      "Account beyond all environments": "$0.00",
    })
  })

  it("names routed images not billed yet (at their quote, or with no figure) and those lost after the route billed them", () => {
    render(<SpendDaysSection days={[day({ imagesUsd: 4, imageJobs: 1, imageLossUsd: 4, imageLossJobs: 1, imagePendingUsd: 0.4, imageUnpriced: 1 })]} />)
    expect(cells()["Routed images (this environment)"]).toBe("$4.00 (1)+$0.40 not billed yet, at quote+1 with no figurelost $4.00 (1): did not complete")
  })

  it("says so when no day was checked yet", () => {
    render(<SpendDaysSection days={[]} />)
    expect(screen.getByText("No day checked yet.")).toBeInTheDocument()
    expect(screen.queryByRole("table")).toBeNull()
  })
})
