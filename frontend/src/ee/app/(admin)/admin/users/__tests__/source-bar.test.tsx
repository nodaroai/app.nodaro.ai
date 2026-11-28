/**
 * "Where they came from" and "What each source is worth": a chip per source
 * with its count and share, a click filters and a second click clears, the
 * unknown chip is no source, and the worth table prints only what it can.
 */
import { describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { SourceRow, SourcesResponse } from "@/ee/components/admin/journey/source-api"
import { SourceBar, shareText } from "../source-bar"
import { averageRevenueText, SourceWorthTable } from "../source-worth-table"

const row = (over: Partial<SourceRow> & { key: string }): SourceRow => ({
  channel: null,
  source: null,
  users: 0,
  paid: 0,
  eligible: 0,
  active: 0,
  revenue: [],
  ...over,
})

const DATA: SourcesResponse = {
  unavailable: false,
  total: 100,
  sources: [
    row({ key: "ai-assistant:chatgpt", channel: "ai-assistant", source: "chatgpt", users: 30, paid: 3, eligible: 10, active: 4, revenue: [{ currency: "usd", amount: 72, customers: 3 }] }),
    row({ key: "direct", channel: "direct", users: 10 }),
    row({ key: "unknown", users: 60, paid: 1, eligible: 60, active: 6 }),
  ],
}

describe("SourceBar", () => {
  it("shows each source with its count and share", () => {
    render(<SourceBar data={DATA} selectedKey={null} onSelect={() => undefined} />)
    const chatgpt = screen.getByRole("button", { name: /ChatGPT/ })
    expect(within(chatgpt).getByText("30")).toBeInTheDocument()
    expect(within(chatgpt).getByText("30%")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Unknown \(before tracking\)/ })).toHaveClass("border-dashed")
    expect(screen.getByTestId("source-bar").children).toHaveLength(3)
    expect(screen.queryByText(/Showing/)).toBeNull()
  })

  it("a click picks the source, a click on the picked one clears it", async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const { rerender } = render(<SourceBar data={DATA} selectedKey={null} onSelect={onSelect} />)
    await user.click(screen.getByRole("button", { name: /ChatGPT/ }))
    expect(onSelect).toHaveBeenLastCalledWith("ai-assistant:chatgpt")

    rerender(<SourceBar data={DATA} selectedKey="ai-assistant:chatgpt" onSelect={onSelect} />)
    expect(screen.getByRole("button", { name: /ChatGPT/ })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText(/Showing/)).toHaveTextContent("Showing ChatGPT · Clear")
    await user.click(screen.getByRole("button", { name: /ChatGPT/ }))
    expect(onSelect).toHaveBeenLastCalledWith(null)
    await user.click(screen.getByRole("button", { name: "Clear" }))
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it("says when the counts are not on the database yet, and when nobody signed up", () => {
    const { rerender } = render(<SourceBar data={{ unavailable: true }} selectedKey={null} onSelect={() => undefined} />)
    expect(screen.getByText(/not on this database yet/)).toBeInTheDocument()
    rerender(<SourceBar data={{ unavailable: false, total: 0, sources: [] }} selectedKey={null} onSelect={() => undefined} />)
    expect(screen.getByText("Nobody signed up in this range.")).toBeInTheDocument()
  })

  it("prints a share as a whole percent, a sliver as under one", () => {
    expect(shareText(1, 3)).toBe("33%")
    expect(shareText(1, 400)).toBe("<1%")
    expect(shareText(0, 10)).toBe("0%")
    expect(shareText(3, 0)).toBe("0%")
  })
})

describe("SourceWorthTable", () => {
  it("per source: paying and active shares, and the average a paying customer paid", () => {
    render(<SourceWorthTable data={DATA} />)
    const chatgpt = screen.getByText("ChatGPT").closest("tr")!
    expect(within(chatgpt).getByText("(10%)")).toBeInTheDocument()
    expect(within(chatgpt).getByText("(40%)")).toBeInTheDocument()
    expect(within(chatgpt).getByText("$24.00")).toBeInTheDocument()
    // Nobody from Direct signed up 30 days ago or more: no share to give.
    const direct = screen.getByText("Direct").closest("tr")!
    expect(within(direct).getAllByText("-").length).toBeGreaterThanOrEqual(2)
  })

  it("says the revenue is gross: refunds are not taken off", () => {
    render(<SourceWorthTable data={DATA} />)
    expect(screen.getByRole("columnheader", { name: /Avg gross revenue per customer/ })).toBeInTheDocument()
    expect(screen.getByText(/refunds are not taken off/)).toBeInTheDocument()
  })

  it("averages each currency on its own customers", () => {
    expect(
      averageRevenueText([
        { currency: "usd", amount: 50, customers: 2 },
        { currency: "eur", amount: 9, customers: 1 },
      ]),
    ).toBe("$25.00 · €9.00")
    expect(averageRevenueText([])).toBe("-")
  })

  it("renders nothing without data", () => {
    const { container } = render(<SourceWorthTable data={{ unavailable: true }} />)
    expect(container).toBeEmptyDOMElement()
  })
})
